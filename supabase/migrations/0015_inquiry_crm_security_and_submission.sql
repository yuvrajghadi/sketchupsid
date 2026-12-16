-- ============================================================================
-- Sid's Artverse — Phase 4.4A Migration 0015
-- Inquiry CRM Security Hardening, Delete Preservation & Transactional Submission
-- ============================================================================

-- 1. Enforce historical preservation on inquiries & framing snapshots
REVOKE DELETE ON public.customer_inquiries, public.inquiry_framing_configs FROM PUBLIC, anon, authenticated;

-- Replace broad FOR ALL admin policy with command-specific policies (no DELETE)
DROP POLICY IF EXISTS customer_inquiries_admin_all ON public.customer_inquiries;
DROP POLICY IF EXISTS customer_inquiries_admin_select ON public.customer_inquiries;
DROP POLICY IF EXISTS customer_inquiries_admin_insert ON public.customer_inquiries;
DROP POLICY IF EXISTS customer_inquiries_admin_update ON public.customer_inquiries;

CREATE POLICY customer_inquiries_admin_select ON public.customer_inquiries
  FOR SELECT TO authenticated
  USING (public.is_artist_admin());

CREATE POLICY customer_inquiries_admin_insert ON public.customer_inquiries
  FOR INSERT TO authenticated
  WITH CHECK (public.is_artist_admin());

CREATE POLICY customer_inquiries_admin_update ON public.customer_inquiries
  FOR UPDATE TO authenticated
  USING (public.is_artist_admin())
  WITH CHECK (public.is_artist_admin());

-- Ensure inquiry_framing_configs remains strictly read-only for artist_admin via RLS
REVOKE INSERT, UPDATE, DELETE ON public.inquiry_framing_configs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.inquiry_framing_configs TO authenticated;
GRANT ALL ON public.customer_inquiries, public.inquiry_framing_configs TO service_role;

-- 2. Idempotency key & private rate-limiting infrastructure (never PostgREST-exposed)
ALTER TABLE public.customer_inquiries
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS customer_inquiries_idempotency_uidx
  ON public.customer_inquiries (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO service_role;

CREATE SEQUENCE IF NOT EXISTS private.inquiry_number_seq
  AS BIGINT
  START WITH 1001
  INCREMENT BY 1;

REVOKE ALL ON SEQUENCE private.inquiry_number_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE private.inquiry_number_seq TO service_role;

CREATE TABLE IF NOT EXISTS private.inquiry_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attempt_count INTEGER NOT NULL DEFAULT 1 CHECK (attempt_count >= 1),
  last_submission_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

REVOKE ALL ON TABLE private.inquiry_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE private.inquiry_rate_limits TO service_role;

-- 3. Transactional Public Inquiry Submission RPC (strictly service_role ONLY)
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
  p_estimated_total_paise BIGINT DEFAULT NULL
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
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_idem_key TEXT := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_rate_key TEXT := NULLIF(trim(COALESCE(p_rate_limit_key, '')), '');
  v_name TEXT := trim(COALESCE(p_customer_name, ''));
  v_phone TEXT := trim(COALESCE(p_phone, ''));
  v_phone_digits TEXT;
  v_email TEXT := NULLIF(lower(trim(COALESCE(p_email, ''))), '');
  v_subject TEXT := NULLIF(trim(COALESCE(p_subject, '')), '');
  v_message TEXT := NULLIF(trim(COALESCE(p_message, '')), '');
  v_medium TEXT := NULLIF(trim(COALESCE(p_medium_request, '')), '');
  v_existing public.customer_inquiries%ROWTYPE;
  v_rl private.inquiry_rate_limits%ROWTYPE;
  v_window_secs INTEGER := GREATEST(10, LEAST(86400, COALESCE(p_rate_limit_window_seconds, 900)));
  v_max_attempts INTEGER := COALESCE(p_rate_limit_max, 5);
  v_art_title TEXT;
  v_customer_id UUID;
  v_customer_email TEXT;
  v_inquiry_number TEXT;
  v_created public.customer_inquiries%ROWTYPE;
BEGIN
  -- 1) Idempotent replay returns existing inquiry before touching rate limiters or inserts
  IF v_idem_key IS NOT NULL THEN
    IF char_length(v_idem_key) > 128 THEN
      RAISE EXCEPTION 'idempotency_key exceeds maximum length (128)' USING ERRCODE = 'check_violation';
    END IF;

    SELECT ci.*
    INTO v_existing
    FROM public.customer_inquiries ci
    WHERE ci.idempotency_key = v_idem_key
    LIMIT 1;

    IF FOUND THEN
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

  -- 2) Validate caller inputs against table check constraints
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

  IF p_requested_width IS NOT NULL AND p_requested_width <= 0 THEN
    RAISE EXCEPTION 'requested_width must be positive' USING ERRCODE = 'check_violation';
  END IF;
  IF p_requested_height IS NOT NULL AND p_requested_height <= 0 THEN
    RAISE EXCEPTION 'requested_height must be positive' USING ERRCODE = 'check_violation';
  END IF;
  IF p_estimated_total_paise IS NOT NULL AND p_estimated_total_paise < 0 THEN
    RAISE EXCEPTION 'estimated_total_paise must be non-negative' USING ERRCODE = 'check_violation';
  END IF;

  IF v_message IS NULL THEN
    IF p_inquiry_type IN ('commission', 'general') THEN
      RAISE EXCEPTION 'Inquiry message is required for % inquiries', p_inquiry_type USING ERRCODE = 'check_violation';
    END IF;
    v_message := 'Inquiry for ' || COALESCE(v_subject, 'Studio Artwork');
  END IF;

  -- 3) Persistent rate-limit enforcement (atomic insert vs locked update)
  IF v_rate_key IS NOT NULL AND v_max_attempts > 0 THEN
    INSERT INTO private.inquiry_rate_limits (bucket_key, window_started_at, attempt_count, last_submission_at)
    VALUES (v_rate_key, NOW(), 1, NOW())
    ON CONFLICT (bucket_key) DO NOTHING
    RETURNING * INTO v_rl;

    IF NOT FOUND THEN
      SELECT rl.*
      INTO v_rl
      FROM private.inquiry_rate_limits rl
      WHERE rl.bucket_key = v_rate_key
      FOR UPDATE;

      IF v_rl.window_started_at + make_interval(secs => v_window_secs) <= NOW() THEN
        UPDATE private.inquiry_rate_limits
          SET window_started_at = NOW(),
              attempt_count = 1,
              last_submission_at = NOW()
          WHERE bucket_key = v_rate_key;
      ELSIF v_rl.attempt_count >= v_max_attempts THEN
        RAISE EXCEPTION 'RATE_LIMIT_EXCEEDED' USING ERRCODE = 'P0001';
      ELSE
        UPDATE private.inquiry_rate_limits
          SET attempt_count = v_rl.attempt_count + 1,
              last_submission_at = NOW()
          WHERE bucket_key = v_rate_key;
      END IF;
    END IF;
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

  -- 5) Link safely ONLY to an existing unauthenticated guest customer record (never mutate auth_user_id accounts)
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

  -- 6) Generate unique human-readable reference & insert inquiry + optional framing config
  v_inquiry_number :=
    'INQ-' || to_char(timezone('UTC', NOW()), 'YYYYMMDD') || '-' || lpad(nextval('private.inquiry_number_seq')::text, 5, '0');

  BEGIN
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
      idempotency_key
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
      v_idem_key
    )
    RETURNING * INTO v_created;
  EXCEPTION WHEN unique_violation THEN
    IF v_idem_key IS NOT NULL THEN
      SELECT ci.* INTO v_existing
      FROM public.customer_inquiries ci
      WHERE ci.idempotency_key = v_idem_key
      LIMIT 1;
      IF FOUND THEN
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
    RAISE;
  END;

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
  TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, INTEGER, INTEGER, JSONB, BIGINT
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.submit_public_inquiry(
  TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, INTEGER, INTEGER, JSONB, BIGINT
) TO service_role;
