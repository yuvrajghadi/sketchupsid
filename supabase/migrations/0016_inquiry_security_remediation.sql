-- ============================================================================
-- Sid's Artverse — Phase 4.4C Migration 0016
-- Remediates Phase 4.4B Audit Findings F-01 through F-05:
--   F-01: Dual IP + hashed-phone rate limiting without trusting spoofed headers
--   F-02: Canonical SHA-256 payload digest binding & TTL expiry on idempotency
--   F-03: 64-bit transaction-scoped advisory lock preventing guest race duplicates
--   F-04: Bounded non-blocking stale rate-limit retention cleanup (24h TTL)
--   F-05: Direct SQL validation limits independent of Edge Function checks
-- ============================================================================

-- 1. Idempotency digest & expiration columns + SQL defense-in-depth checks (F-02, F-05)
ALTER TABLE public.customer_inquiries
  ADD COLUMN IF NOT EXISTS idempotency_payload_hash TEXT NULL,
  ADD COLUMN IF NOT EXISTS idempotency_expires_at TIMESTAMPTZ NULL;

ALTER TABLE public.customer_inquiries
  DROP CONSTRAINT IF EXISTS customer_inquiries_subject_len_chk,
  DROP CONSTRAINT IF EXISTS customer_inquiries_message_len_chk,
  DROP CONSTRAINT IF EXISTS customer_inquiries_medium_len_chk,
  DROP CONSTRAINT IF EXISTS customer_inquiries_idempotency_fmt_chk;

ALTER TABLE public.customer_inquiries
  ADD CONSTRAINT customer_inquiries_subject_len_chk
    CHECK (subject IS NULL OR char_length(subject) <= 200),
  ADD CONSTRAINT customer_inquiries_message_len_chk
    CHECK (char_length(message) <= 4000),
  ADD CONSTRAINT customer_inquiries_medium_len_chk
    CHECK (medium_request IS NULL OR char_length(medium_request) <= 120),
  ADD CONSTRAINT customer_inquiries_idempotency_fmt_chk
    CHECK (idempotency_key IS NULL OR idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$');

ALTER TABLE public.inquiry_framing_configs
  DROP CONSTRAINT IF EXISTS inquiry_framing_configs_snapshot_size_chk;

ALTER TABLE public.inquiry_framing_configs
  ADD CONSTRAINT inquiry_framing_configs_snapshot_size_chk
    CHECK (pg_column_size(configuration_snapshot) <= 16384);

-- Index supporting bounded stale rate-limit sweeps (F-04)
CREATE INDEX IF NOT EXISTS inquiry_rate_limits_last_sub_idx
  ON private.inquiry_rate_limits (last_submission_at ASC);

-- 2. Dedicated atomic rate-limit enforcement + bounded cleanup RPC (F-01, F-02, F-04)
CREATE OR REPLACE FUNCTION private.apply_rate_limit_bucket(
  p_bucket_key TEXT,
  p_max_attempts INTEGER,
  p_window_seconds INTEGER
)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = private, pg_temp
AS $$
DECLARE
  v_rl private.inquiry_rate_limits%ROWTYPE;
  v_window_secs INTEGER := GREATEST(10, LEAST(86400, COALESCE(p_window_seconds, 900)));
  v_max INTEGER := GREATEST(1, LEAST(1000, COALESCE(p_max_attempts, 5)));
BEGIN
  IF NULLIF(trim(COALESCE(p_bucket_key, '')), '') IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO private.inquiry_rate_limits (bucket_key, window_started_at, attempt_count, last_submission_at)
  VALUES (p_bucket_key, NOW(), 1, NOW())
  ON CONFLICT (bucket_key) DO NOTHING
  RETURNING * INTO v_rl;

  IF NOT FOUND THEN
    SELECT rl.*
    INTO v_rl
    FROM private.inquiry_rate_limits rl
    WHERE rl.bucket_key = p_bucket_key
    FOR UPDATE;

    IF v_rl.window_started_at + make_interval(secs => v_window_secs) <= NOW() THEN
      UPDATE private.inquiry_rate_limits
        SET window_started_at = NOW(),
            attempt_count = 1,
            last_submission_at = NOW()
        WHERE bucket_key = p_bucket_key;
    ELSIF v_rl.attempt_count >= v_max THEN
      RAISE EXCEPTION 'RATE_LIMIT_EXCEEDED' USING ERRCODE = 'P0001';
    ELSE
      UPDATE private.inquiry_rate_limits
        SET attempt_count = v_rl.attempt_count + 1,
            last_submission_at = NOW()
        WHERE bucket_key = p_bucket_key;
    END IF;
  END IF;
END;
$$;

-- Opportunistic bounded cleanup helper (removes expired rows strictly older than retention >= window)
CREATE OR REPLACE FUNCTION private.cleanup_stale_inquiry_rate_limits(
  p_retention_seconds INTEGER DEFAULT 86400,
  p_batch_limit INTEGER DEFAULT 100
)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = private, pg_temp
AS $$
DECLARE
  v_deleted INTEGER := 0;
  v_retention INTEGER := GREATEST(3600, LEAST(2592000, COALESCE(p_retention_seconds, 86400)));
  v_limit INTEGER := GREATEST(1, LEAST(500, COALESCE(p_batch_limit, 100)));
BEGIN
  DELETE FROM private.inquiry_rate_limits rl
  WHERE rl.bucket_key IN (
    SELECT stale.bucket_key
    FROM private.inquiry_rate_limits stale
    WHERE stale.last_submission_at < NOW() - make_interval(secs => v_retention)
    ORDER BY stale.last_submission_at ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  );
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

-- Service-role RPC so invalid/conflicting HTTP probes consume rate-limit budget in a committed txn
CREATE OR REPLACE FUNCTION public.consume_inquiry_rate_limit(
  p_ip_bucket_key TEXT DEFAULT NULL,
  p_phone_bucket_key TEXT DEFAULT NULL,
  p_rate_limit_max INTEGER DEFAULT 5,
  p_rate_limit_window_seconds INTEGER DEFAULT 900,
  p_retention_seconds INTEGER DEFAULT 86400
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
BEGIN
  PERFORM private.cleanup_stale_inquiry_rate_limits(p_retention_seconds, 50);

  IF NULLIF(trim(COALESCE(p_ip_bucket_key, '')), '') IS NOT NULL THEN
    PERFORM private.apply_rate_limit_bucket(
      trim(p_ip_bucket_key),
      COALESCE(p_rate_limit_max, 5),
      COALESCE(p_rate_limit_window_seconds, 900)
    );
  END IF;

  IF NULLIF(trim(COALESCE(p_phone_bucket_key, '')), '') IS NOT NULL THEN
    PERFORM private.apply_rate_limit_bucket(
      trim(p_phone_bucket_key),
      COALESCE(p_rate_limit_max, 5),
      COALESCE(p_rate_limit_window_seconds, 900)
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_inquiry_rate_limit(TEXT, TEXT, INTEGER, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_inquiry_rate_limit(TEXT, TEXT, INTEGER, INTEGER, INTEGER)
  TO service_role;

-- 3. Replace submit_public_inquiry() with hardened F-01..F-05 implementation (dropping old 17-arg signature first)
DROP FUNCTION IF EXISTS public.submit_public_inquiry(
  TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, INTEGER, INTEGER, JSONB, BIGINT
);

CREATE OR REPLACE FUNCTION public.submit_public_inquiry(
  p_customer_name TEXT,
  p_phone TEXT,
  p_email TEXT DEFAULT NULL,
  p_inquiry_type TEXT DEFAULT 'artwork',
  p_artwork_id UUID DEFAULT NULL,
  p_subject TEXT DEFAULT NULL,
  p_message TEXT DEFAULT NULL,
  p_medium_request TEXT DEFAULT NULL,
  p_requested_width NUMERIC DEFAULT NULL,
  p_requested_height NUMERIC DEFAULT NULL,
  p_source TEXT DEFAULT 'website',
  p_idempotency_key TEXT DEFAULT NULL,
  p_rate_limit_key TEXT DEFAULT NULL,
  p_rate_limit_max INTEGER DEFAULT 5,
  p_rate_limit_window_seconds INTEGER DEFAULT 900,
  p_framing_snapshot JSONB DEFAULT NULL,
  p_estimated_total_paise BIGINT DEFAULT NULL,
  p_phone_rate_limit_key TEXT DEFAULT NULL,
  p_idempotency_ttl_seconds INTEGER DEFAULT 86400
)
RETURNS TABLE (
  id UUID,
  inquiry_number TEXT,
  customer_id UUID,
  artwork_id UUID,
  inquiry_type TEXT,
  status TEXT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  deduplicated BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_catalog, pg_temp
AS $$
DECLARE
  v_idem_key TEXT := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_ip_rate_key TEXT := NULLIF(trim(COALESCE(p_rate_limit_key, '')), '');
  v_phone_rate_key TEXT := NULLIF(trim(COALESCE(p_phone_rate_limit_key, '')), '');
  v_name TEXT := trim(COALESCE(p_customer_name, ''));
  v_phone TEXT := trim(COALESCE(p_phone, ''));
  v_phone_digits TEXT;
  v_email TEXT := NULLIF(lower(trim(COALESCE(p_email, ''))), '');
  v_subject TEXT := NULLIF(trim(COALESCE(p_subject, '')), '');
  v_message TEXT := NULLIF(trim(COALESCE(p_message, '')), '');
  v_medium TEXT := NULLIF(trim(COALESCE(p_medium_request, '')), '');
  v_idem_ttl INTEGER := GREATEST(60, LEAST(2592000, COALESCE(p_idempotency_ttl_seconds, 86400)));
  v_window_secs INTEGER := GREATEST(10, LEAST(86400, COALESCE(p_rate_limit_window_seconds, 900)));
  v_max_attempts INTEGER := COALESCE(p_rate_limit_max, 5);
  v_payload_canonical TEXT;
  v_payload_hash TEXT;
  v_existing public.customer_inquiries%ROWTYPE;
  v_art_title TEXT;
  v_customer_id UUID;
  v_customer_email TEXT;
  v_inquiry_number TEXT;
  v_created public.customer_inquiries%ROWTYPE;
BEGIN
  -- 1) F-05 Direct SQL Input Validation (independent of Edge Function)
  IF char_length(v_name) < 1 OR char_length(v_name) > 120 THEN
    RAISE EXCEPTION 'Customer full_name must be between 1 and 120 characters' USING ERRCODE = 'check_violation';
  END IF;

  v_phone_digits := regexp_replace(v_phone, '[^0-9]', '', 'g');
  IF char_length(v_phone_digits) < 7 OR char_length(v_phone_digits) > 15 THEN
    RAISE EXCEPTION 'Phone number must contain between 7 and 15 digits' USING ERRCODE = 'check_violation';
  END IF;

  IF v_email IS NOT NULL THEN
    IF char_length(v_email) > 180 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
      RAISE EXCEPTION 'Invalid email format or length' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF p_inquiry_type NOT IN ('artwork', 'custom_framing', 'commission', 'general') THEN
    RAISE EXCEPTION 'Unsupported inquiry_type: %', p_inquiry_type USING ERRCODE = 'check_violation';
  END IF;

  IF p_source NOT IN ('website', 'whatsapp', 'other') THEN
    RAISE EXCEPTION 'Unsupported source: %', p_source USING ERRCODE = 'check_violation';
  END IF;

  IF v_subject IS NOT NULL AND char_length(v_subject) > 200 THEN
    RAISE EXCEPTION 'subject exceeds maximum length of 200 characters' USING ERRCODE = 'check_violation';
  END IF;

  IF v_medium IS NOT NULL AND char_length(v_medium) > 120 THEN
    RAISE EXCEPTION 'medium_request exceeds maximum length of 120 characters' USING ERRCODE = 'check_violation';
  END IF;

  IF p_requested_width IS NOT NULL AND p_requested_width <= 0 THEN
    RAISE EXCEPTION 'requested_width must be positive' USING ERRCODE = 'check_violation';
  END IF;
  IF p_requested_height IS NOT NULL AND p_requested_height <= 0 THEN
    RAISE EXCEPTION 'requested_height must be positive' USING ERRCODE = 'check_violation';
  END IF;
  IF p_estimated_total_paise IS NOT NULL AND p_estimated_total_paise < 0 THEN
    RAISE EXCEPTION 'estimated_total_paise must be non-negative' USING ERRCODE = 'check_violation';
  END IF;

  IF p_framing_snapshot IS NOT NULL AND pg_column_size(p_framing_snapshot) > 16384 THEN
    RAISE EXCEPTION 'framing_snapshot exceeds 16 KB limit' USING ERRCODE = 'check_violation';
  END IF;

  IF v_idem_key IS NOT NULL AND v_idem_key !~ '^[A-Za-z0-9._:-]{8,128}$' THEN
    RAISE EXCEPTION 'idempotency_key must match ^[A-Za-z0-9._:-]{8,128}$' USING ERRCODE = 'check_violation';
  END IF;

  IF v_message IS NULL THEN
    IF p_inquiry_type IN ('commission', 'general') THEN
      RAISE EXCEPTION 'Inquiry message is required for % inquiries', p_inquiry_type USING ERRCODE = 'check_violation';
    END IF;
    v_message := 'Inquiry for ' || COALESCE(v_subject, 'Studio Artwork');
  END IF;

  IF char_length(v_message) > 4000 THEN
    RAISE EXCEPTION 'message exceeds maximum length of 4000 characters' USING ERRCODE = 'check_violation';
  END IF;

  -- Default secondary phone bucket in SQL when not explicitly supplied by Edge Function (F-01)
  IF v_phone_rate_key IS NULL THEN
    v_phone_rate_key := 'phone:' || encode(sha256(convert_to('inquiry-phone-v2:' || v_phone_digits, 'UTF8')), 'hex');
  END IF;

  -- Compute deterministic SHA-256 digest binding idempotency_key to canonical payload (F-02)
  v_payload_canonical := concat_ws(
    '|',
    v_name,
    v_phone_digits,
    COALESCE(v_email, ''),
    p_inquiry_type,
    COALESCE(p_artwork_id::text, ''),
    COALESCE(v_subject, ''),
    v_message,
    COALESCE(v_medium, ''),
    COALESCE(p_requested_width::text, ''),
    COALESCE(p_requested_height::text, ''),
    p_source,
    COALESCE(p_framing_snapshot::text, ''),
    COALESCE(p_estimated_total_paise::text, '')
  );
  v_payload_hash := encode(sha256(convert_to(v_payload_canonical, 'UTF8')), 'hex');

  -- 2) F-02 Serialized Idempotency Check with Digest Binding & Expiration
  IF v_idem_key IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('sids_artverse_idem'), hashtext(v_idem_key));

    SELECT ci.*
    INTO v_existing
    FROM public.customer_inquiries ci
    WHERE ci.idempotency_key = v_idem_key
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      IF v_existing.idempotency_expires_at IS NOT NULL AND v_existing.idempotency_expires_at <= NOW() THEN
        RAISE EXCEPTION 'IDEMPOTENCY_EXPIRED' USING ERRCODE = 'P0003';
      END IF;
      IF v_existing.idempotency_payload_hash IS DISTINCT FROM v_payload_hash THEN
        RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = 'P0003';
      END IF;

      RETURN QUERY SELECT
        v_existing.id,
        v_existing.inquiry_number,
        v_existing.customer_id,
        v_existing.artwork_id,
        v_existing.inquiry_type,
        v_existing.status,
        v_existing.created_at,
        v_existing.updated_at,
        TRUE;
      RETURN;
    END IF;
  END IF;

  -- 3) F-01 + F-04 Persistent Dual Rate Limiting & Opportunistic Bounded Cleanup
  IF v_max_attempts > 0 THEN
    PERFORM public.consume_inquiry_rate_limit(
      v_ip_rate_key,
      v_phone_rate_key,
      v_max_attempts,
      v_window_secs,
      GREATEST(v_window_secs, 86400)
    );
  END IF;

  -- 4) Verify non-archived artwork reference if provided
  IF p_artwork_id IS NOT NULL THEN
    SELECT a.title
    INTO v_art_title
    FROM public.artworks a
    WHERE a.id = p_artwork_id
      AND a.is_archived = FALSE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ARTWORK_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    IF v_subject IS NULL THEN
      v_subject := v_art_title;
    END IF;
  END IF;

  -- 5) F-03 Advisory-locked Guest Customer Linking (never links or modifies auth_user_id accounts)
  PERFORM pg_advisory_xact_lock(hashtext('sids_artverse_guest_phone'), hashtext(v_phone_digits));

  SELECT c.id, c.email
  INTO v_customer_id, v_customer_email
  FROM public.customers c
  WHERE c.auth_user_id IS NULL
    AND regexp_replace(c.phone, '[^0-9]', '', 'g') = v_phone_digits
  ORDER BY c.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.customers (auth_user_id, full_name, email, phone)
    VALUES (NULL, v_name, v_email, v_phone)
    RETURNING public.customers.id INTO v_customer_id;
  ELSIF v_customer_email IS NULL AND v_email IS NOT NULL THEN
    UPDATE public.customers
      SET email = v_email
      WHERE public.customers.id = v_customer_id;
  END IF;

  -- 6) Generate sequence inquiry reference & persist inquiry + optional framing snapshot
  v_inquiry_number :=
    'INQ-' || to_char(timezone('UTC', NOW()), 'YYYYMMDD') || '-' || lpad(nextval('private.inquiry_number_seq')::text, 5, '0');

  INSERT INTO public.customer_inquiries (
    inquiry_number,
    customer_id,
    inquiry_type,
    artwork_id,
    status,
    subject,
    message,
    medium_request,
    requested_width,
    requested_height,
    source,
    idempotency_key,
    idempotency_payload_hash,
    idempotency_expires_at
  ) VALUES (
    v_inquiry_number,
    v_customer_id,
    p_inquiry_type,
    p_artwork_id,
    'new',
    v_subject,
    v_message,
    v_medium,
    p_requested_width,
    p_requested_height,
    p_source,
    v_idem_key,
    CASE WHEN v_idem_key IS NOT NULL THEN v_payload_hash ELSE NULL END,
    CASE WHEN v_idem_key IS NOT NULL THEN NOW() + make_interval(secs => v_idem_ttl) ELSE NULL END
  )
  RETURNING * INTO v_created;

  IF p_framing_snapshot IS NOT NULL THEN
    INSERT INTO public.inquiry_framing_configs (
      inquiry_id,
      artwork_id,
      configuration_snapshot,
      estimated_total_paise
    ) VALUES (
      v_created.id,
      p_artwork_id,
      p_framing_snapshot,
      p_estimated_total_paise
    );
  END IF;

  RETURN QUERY SELECT
    v_created.id,
    v_created.inquiry_number,
    v_created.customer_id,
    v_created.artwork_id,
    v_created.inquiry_type,
    v_created.status,
    v_created.created_at,
    v_created.updated_at,
    FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_public_inquiry(
  TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, INTEGER, INTEGER, JSONB, BIGINT, TEXT, INTEGER
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.submit_public_inquiry(
  TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, INTEGER, INTEGER, JSONB, BIGINT, TEXT, INTEGER
) TO service_role;
