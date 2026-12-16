-- ============================================================================
-- Sid's Artverse — Phase 4.4E Migration 0017
-- Remediates Phase 4.4D Independent Security Review Findings:
--   NEW-04: Explicit least-privilege revocations on private.* functions/schema
--   NEW-04: Reject NULL p_inquiry_type / p_source & non-object JSONB snapshots
--   NEW-01/NEW-03: IP-bound secondary phone rate-limit bucket & safe retention
--   F-02 polish: Unambiguous jsonb_build_array canonical digest + pg_catalog search_path
-- ============================================================================

-- 1. Enforce strict least privilege on private schema objects (NEW-04)
-- Note: authenticated requires USAGE (without CREATE) on private solely for RLS policies invoking
-- SECURITY DEFINER helper private.current_customer_id(); anon has zero schema privileges.
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
REVOKE CREATE ON SCHEMA private FROM authenticated;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

REVOKE ALL ON FUNCTION private.apply_rate_limit_bucket(TEXT, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.apply_rate_limit_bucket(TEXT, INTEGER, INTEGER)
  TO service_role;

REVOKE ALL ON FUNCTION private.cleanup_stale_inquiry_rate_limits(INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.cleanup_stale_inquiry_rate_limits(INTEGER, INTEGER)
  TO service_role;

REVOKE ALL ON TABLE private.inquiry_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE private.inquiry_rate_limits TO service_role;

REVOKE ALL ON SEQUENCE private.inquiry_number_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE private.inquiry_number_seq TO service_role;

-- 2. Enforce JSON object structure for inquiry framing snapshots at table level (NEW-04)
ALTER TABLE public.inquiry_framing_configs
  DROP CONSTRAINT IF EXISTS inquiry_framing_configs_snapshot_obj_chk;

ALTER TABLE public.inquiry_framing_configs
  ADD CONSTRAINT inquiry_framing_configs_snapshot_obj_chk
    CHECK (jsonb_typeof(configuration_snapshot) = 'object');

-- 3. Harden rate-limit RPC retention invariant & search_path order (pg_catalog first)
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
SET search_path = pg_catalog, public, private, pg_temp
AS $$
DECLARE
  v_window_secs INTEGER := GREATEST(10, LEAST(86400, COALESCE(p_rate_limit_window_seconds, 900)));
  v_effective_retention INTEGER := GREATEST(
    v_window_secs,
    GREATEST(3600, LEAST(2592000, COALESCE(p_retention_seconds, 86400)))
  );
BEGIN
  PERFORM private.cleanup_stale_inquiry_rate_limits(v_effective_retention, 50);

  IF NULLIF(trim(COALESCE(p_ip_bucket_key, '')), '') IS NOT NULL THEN
    PERFORM private.apply_rate_limit_bucket(
      trim(p_ip_bucket_key),
      COALESCE(p_rate_limit_max, 5),
      v_window_secs
    );
  END IF;

  IF NULLIF(trim(COALESCE(p_phone_bucket_key, '')), '') IS NOT NULL THEN
    PERFORM private.apply_rate_limit_bucket(
      trim(p_phone_bucket_key),
      COALESCE(p_rate_limit_max, 5),
      v_window_secs
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_inquiry_rate_limit(TEXT, TEXT, INTEGER, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_inquiry_rate_limit(TEXT, TEXT, INTEGER, INTEGER, INTEGER)
  TO service_role;

-- 4. Replace submit_public_inquiry() closing SQL 3-valued NULL & JSONB validation gaps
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
SET search_path = pg_catalog, public, private, pg_temp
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
  -- 1) Explicit SQL Input Validation (guards NULL via IS NULL before IN checks)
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

  IF p_inquiry_type IS NULL OR p_inquiry_type NOT IN ('artwork', 'custom_framing', 'commission', 'general') THEN
    RAISE EXCEPTION 'Unsupported inquiry_type' USING ERRCODE = 'check_violation';
  END IF;

  IF p_source IS NULL OR p_source NOT IN ('website', 'whatsapp', 'other') THEN
    RAISE EXCEPTION 'Unsupported source' USING ERRCODE = 'check_violation';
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

  IF p_framing_snapshot IS NOT NULL THEN
    IF jsonb_typeof(p_framing_snapshot) <> 'object' THEN
      RAISE EXCEPTION 'framing_snapshot must be a JSON object' USING ERRCODE = 'check_violation';
    END IF;
    IF pg_column_size(p_framing_snapshot) > 16384 THEN
      RAISE EXCEPTION 'framing_snapshot exceeds 16 KB limit' USING ERRCODE = 'check_violation';
    END IF;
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

  -- Bind SQL default phone bucket to trusted IP key when available to isolate cross-IP griefing
  IF v_phone_rate_key IS NULL THEN
    IF v_ip_rate_key IS NOT NULL THEN
      v_phone_rate_key :=
        'ip-phone:' || encode(sha256(convert_to('inquiry-ip-phone-v1:' || v_ip_rate_key || ':' || v_phone_digits, 'UTF8')), 'hex');
    ELSE
      v_phone_rate_key :=
        'phone:' || encode(sha256(convert_to('inquiry-phone-v2:' || v_phone_digits, 'UTF8')), 'hex');
    END IF;
  END IF;

  -- Unambiguous canonical JSON array digest binding idempotency_key to exact payload
  v_payload_canonical := jsonb_build_array(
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
  )::text;
  v_payload_hash := encode(sha256(convert_to(v_payload_canonical, 'UTF8')), 'hex');

  -- 2) Serialized Idempotency Check with Digest Binding & Expiration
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

  -- 3) Persistent Dual Rate Limiting & Opportunistic Bounded Cleanup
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

  -- 5) Advisory-locked Guest Customer Linking (never links or modifies auth_user_id accounts)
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
