-- ============================================================================
-- Phase 4.4C Security Remediation SQL Tests (Migration 0016)
-- Runs on isolated PostgreSQL cluster after 0001..0016.
-- Verifies F-01..F-05 directly inside PostgreSQL independent of Edge runtime.
-- ============================================================================

\set ON_ERROR_STOP on

DO $$
DECLARE
  v_art_id UUID := 'a0000001-0000-4000-8000-000000000044';
  v_rec RECORD;
  v_err BOOLEAN;
  v_big_snapshot JSONB;
  v_deleted INTEGER;
  v_stored_hash TEXT;
BEGIN
  INSERT INTO public.artworks (id, slug, title, availability_status, base_price_paise, is_archived)
  VALUES (v_art_id, 'phase44c-artwork', 'Phase 44C Horizon', 'available', 1800000, FALSE)
  ON CONFLICT (id) DO NOTHING;

  -- 1. F-05 Direct SQL Input Bounds (bypassing Edge Function completely)
  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.submit_public_inquiry(
      p_customer_name => 'Collector',
      p_phone => '+91 98200 33111',
      p_subject => repeat('S', 201),
      p_message => 'Valid msg'
    );
  EXCEPTION WHEN check_violation THEN v_err := TRUE;
  END;
  ASSERT v_err, 'REM-01 FAILED: subject > 200 chars must fail in SQL';

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.submit_public_inquiry(
      p_customer_name => 'Collector',
      p_phone => '+91 98200 33111',
      p_message => repeat('M', 4001)
    );
  EXCEPTION WHEN check_violation THEN v_err := TRUE;
  END;
  ASSERT v_err, 'REM-02 FAILED: message > 4000 chars must fail in SQL';

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.submit_public_inquiry(
      p_customer_name => 'Collector',
      p_phone => '+91 98200 33111',
      p_inquiry_type => 'commission',
      p_medium_request => repeat('X', 121),
      p_message => 'Valid msg'
    );
  EXCEPTION WHEN check_violation THEN v_err := TRUE;
  END;
  ASSERT v_err, 'REM-03 FAILED: medium_request > 120 chars must fail in SQL';

  v_big_snapshot := jsonb_build_object('padding', repeat('Z', 17000));
  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.submit_public_inquiry(
      p_customer_name => 'Collector',
      p_phone => '+91 98200 33111',
      p_artwork_id => v_art_id,
      p_message => 'Valid msg',
      p_framing_snapshot => v_big_snapshot
    );
  EXCEPTION WHEN check_violation THEN v_err := TRUE;
  END;
  ASSERT v_err, 'REM-04 FAILED: framing_snapshot > 16 KB must fail in SQL';

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.submit_public_inquiry(
      p_customer_name => 'Collector',
      p_phone => '+91 98200 33111',
      p_message => 'Valid msg',
      p_idempotency_key => 'bad key!'
    );
  EXCEPTION WHEN check_violation THEN v_err := TRUE;
  END;
  ASSERT v_err, 'REM-05 FAILED: malformed idempotency_key must fail in SQL';

  -- 2. F-02 Idempotency Payload Digest Binding & Conflict / Expiration Rejection
  SELECT * INTO v_rec FROM public.submit_public_inquiry(
    p_customer_name => 'Diya Sen',
    p_phone => '+91 98400 11223',
    p_inquiry_type => 'artwork',
    p_artwork_id => v_art_id,
    p_message => 'Initial inquiry text',
    p_idempotency_key => 'rem-idem-key-0001',
    p_rate_limit_key => NULL,
    p_rate_limit_max => 2,
    p_idempotency_ttl_seconds => 3600
  );

  SELECT idempotency_payload_hash INTO v_stored_hash
  FROM public.customer_inquiries WHERE id = v_rec.id;
  ASSERT v_stored_hash IS NOT NULL AND char_length(v_stored_hash) = 64,
    'REM-06 FAILED: SHA-256 payload hash must be persisted with idempotent inquiry';

  -- Conflicting payload with SAME key raises P0003 IDEMPOTENCY_CONFLICT
  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.submit_public_inquiry(
      p_customer_name => 'Diya Sen',
      p_phone => '+91 98400 11223',
      p_inquiry_type => 'artwork',
      p_artwork_id => v_art_id,
      p_message => 'Tampered different message',
      p_idempotency_key => 'rem-idem-key-0001',
      p_rate_limit_key => NULL,
      p_rate_limit_max => 2
    );
  EXCEPTION WHEN SQLSTATE 'P0003' THEN v_err := TRUE;
  END;
  ASSERT v_err, 'REM-07 FAILED: Reusing idempotency key with different payload must raise P0003';

  -- Expired idempotency key cannot silently return old record
  UPDATE public.customer_inquiries
    SET idempotency_expires_at = NOW() - interval '1 minute'
    WHERE id = v_rec.id;

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.submit_public_inquiry(
      p_customer_name => 'Diya Sen',
      p_phone => '+91 98400 11223',
      p_inquiry_type => 'artwork',
      p_artwork_id => v_art_id,
      p_message => 'Initial inquiry text',
      p_idempotency_key => 'rem-idem-key-0001',
      p_rate_limit_key => NULL,
      p_rate_limit_max => 2
    );
  EXCEPTION WHEN SQLSTATE 'P0003' THEN v_err := TRUE;
  END;
  ASSERT v_err, 'REM-08 FAILED: Expired idempotency key must reject instead of returning old row';

  -- 3. F-01 Secondary Hashed Phone Bucket Throttling (even with NULL IP header)
  PERFORM * FROM public.submit_public_inquiry(
    p_customer_name => 'Diya Sen',
    p_phone => '919840011223',
    p_inquiry_type => 'general',
    p_message => 'Second submission on phone',
    p_idempotency_key => 'rem-idem-key-0002',
    p_rate_limit_key => NULL,
    p_rate_limit_max => 2
  );

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.submit_public_inquiry(
      p_customer_name => 'Diya Sen',
      p_phone => '+91-98400-11223',
      p_inquiry_type => 'general',
      p_message => 'Third submission on same normalized digits',
      p_idempotency_key => 'rem-idem-key-0003',
      p_rate_limit_key => NULL,
      p_rate_limit_max => 2
    );
  EXCEPTION WHEN SQLSTATE 'P0001' THEN v_err := TRUE;
  END;
  ASSERT v_err, 'REM-09 FAILED: Secondary hashed phone bucket must throttle repeated missing-IP submissions';

  ASSERT NOT EXISTS (
    SELECT 1 FROM private.inquiry_rate_limits WHERE bucket_key LIKE '%9840011223%'
  ), 'REM-10 FAILED: Raw phone digits must never appear in rate limit bucket_key';

  -- 4. F-04 Bounded Cleanup Preserves Active Windows & Deletes Only Stale Rows
  INSERT INTO private.inquiry_rate_limits (bucket_key, window_started_at, attempt_count, last_submission_at)
  VALUES
    ('stale-bucket-rem', NOW() - interval '26 hours', 3, NOW() - interval '26 hours'),
    ('active-bucket-rem', NOW() - interval '5 minutes', 2, NOW() - interval '5 minutes');

  v_deleted := private.cleanup_stale_inquiry_rate_limits(86400, 100);
  ASSERT v_deleted >= 1, 'REM-11 FAILED: Stale rate limit row must be cleaned up';
  ASSERT NOT EXISTS (SELECT 1 FROM private.inquiry_rate_limits WHERE bucket_key = 'stale-bucket-rem'),
    'REM-12 FAILED: Stale row still present after cleanup';
  ASSERT EXISTS (SELECT 1 FROM private.inquiry_rate_limits WHERE bucket_key = 'active-bucket-rem'),
    'REM-13 FAILED: Active rate limit row must never be deleted by cleanup';
END
$$;

-- Verify anon & authenticated still have zero execute/table access on private rate limit helpers
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', true);
DO $$
DECLARE v_err BOOLEAN := FALSE;
BEGIN
  BEGIN
    PERFORM public.consume_inquiry_rate_limit('x', 'y', 5, 900, 86400);
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'REM-14 FAILED: authenticated must not execute consume_inquiry_rate_limit';
END
$$;
ROLLBACK;

\echo 'PHASE_44C_INQUIRY_REMEDIATION_TESTS_PASSED'
