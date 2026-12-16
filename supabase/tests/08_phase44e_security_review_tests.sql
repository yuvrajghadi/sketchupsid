-- ============================================================================
-- Phase 4.4E Security Review Remediation SQL Tests (Migration 0017)
-- Runs on isolated PostgreSQL cluster after 0001..0017.
-- Verifies NEW-01, NEW-03, and NEW-04 directly inside PostgreSQL.
-- ============================================================================

\set ON_ERROR_STOP on

DO $$
DECLARE
  v_art_id UUID := 'a0000001-0000-4000-8000-000000000045';
  v_rec RECORD;
  v_err BOOLEAN;
  v_deleted INTEGER;
BEGIN
  -- 1. NEW-04 PostgreSQL Privilege Inspection Assertions
  ASSERT NOT has_schema_privilege('anon', 'private', 'USAGE'),
    'REV-01 FAILED: anon must not have USAGE on private schema';
  ASSERT NOT has_schema_privilege('anon', 'private', 'CREATE'),
    'REV-02 FAILED: anon must not have CREATE on private schema';
  ASSERT NOT has_schema_privilege('authenticated', 'private', 'CREATE'),
    'REV-03 FAILED: authenticated must not have CREATE on private schema';
  ASSERT has_schema_privilege('authenticated', 'private', 'USAGE'),
    'REV-04 FAILED: authenticated needs USAGE on private strictly for RLS helper resolution';

  ASSERT NOT has_function_privilege('anon', 'private.apply_rate_limit_bucket(text, integer, integer)', 'EXECUTE'),
    'REV-05 FAILED: anon must not execute private.apply_rate_limit_bucket';
  ASSERT NOT has_function_privilege('authenticated', 'private.apply_rate_limit_bucket(text, integer, integer)', 'EXECUTE'),
    'REV-06 FAILED: authenticated must not execute private.apply_rate_limit_bucket';
  ASSERT NOT has_function_privilege('anon', 'private.cleanup_stale_inquiry_rate_limits(integer, integer)', 'EXECUTE'),
    'REV-07 FAILED: anon must not execute private.cleanup_stale_inquiry_rate_limits';
  ASSERT NOT has_function_privilege('authenticated', 'private.cleanup_stale_inquiry_rate_limits(integer, integer)', 'EXECUTE'),
    'REV-08 FAILED: authenticated must not execute private.cleanup_stale_inquiry_rate_limits';
  ASSERT NOT has_table_privilege('authenticated', 'private.inquiry_rate_limits', 'SELECT'),
    'REV-09 FAILED: authenticated must not select private.inquiry_rate_limits';
  ASSERT NOT has_sequence_privilege('authenticated', 'private.inquiry_number_seq', 'USAGE'),
    'REV-10 FAILED: authenticated must not use private.inquiry_number_seq';

  ASSERT has_function_privilege('service_role', 'private.apply_rate_limit_bucket(text, integer, integer)', 'EXECUTE'),
    'REV-11 FAILED: service_role must retain execute on private.apply_rate_limit_bucket';
  ASSERT has_function_privilege('service_role', 'private.cleanup_stale_inquiry_rate_limits(integer, integer)', 'EXECUTE'),
    'REV-12 FAILED: service_role must retain execute on private.cleanup_stale_inquiry_rate_limits';

  -- 2. NEW-04 Explicit Rejection of NULL p_inquiry_type & p_source (check_violation 23514, never 23502)
  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.submit_public_inquiry(
      p_customer_name => 'NullType',
      p_phone => '+91 98200 55511',
      p_inquiry_type => NULL,
      p_message => 'Valid msg'
    );
  EXCEPTION WHEN check_violation THEN
    v_err := TRUE;
  END;
  ASSERT v_err, 'REV-13 FAILED: NULL p_inquiry_type must raise check_violation cleanly';

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.submit_public_inquiry(
      p_customer_name => 'NullSource',
      p_phone => '+91 98200 55512',
      p_source => NULL,
      p_message => 'Valid msg'
    );
  EXCEPTION WHEN check_violation THEN
    v_err := TRUE;
  END;
  ASSERT v_err, 'REV-14 FAILED: NULL p_source must raise check_violation cleanly';

  -- 3. NEW-04 Non-Object JSONB Rejections (array, number scalar, string scalar) & Valid Empty/Bounded Objects
  INSERT INTO public.artworks (id, slug, title, availability_status, base_price_paise, is_archived)
  VALUES (v_art_id, 'phase44e-artwork', 'Phase 44E Canvas', 'available', 1500000, FALSE)
  ON CONFLICT (id) DO NOTHING;

  FOREACH v_rec IN ARRAY ARRAY[
    ROW('["array"]'::jsonb),
    ROW('123'::jsonb),
    ROW('"scalar-string"'::jsonb)
  ] LOOP
    v_err := FALSE;
    BEGIN
      PERFORM * FROM public.submit_public_inquiry(
        p_customer_name => 'JsonCheck',
        p_phone => '+91 98200 55513',
        p_artwork_id => v_art_id,
        p_message => 'Valid msg',
        p_framing_snapshot => v_rec.f1
      );
    EXCEPTION WHEN check_violation THEN
      v_err := TRUE;
    END;
    ASSERT v_err, 'REV-15 FAILED: non-object JSONB snapshot must raise check_violation';
  END LOOP;

  -- Valid empty JSON object is allowed and persisted cleanly
  SELECT * INTO v_rec FROM public.submit_public_inquiry(
    p_customer_name => 'EmptySnapshotOk',
    p_phone => '+91 98200 55514',
    p_artwork_id => v_art_id,
    p_message => 'Valid msg with empty snapshot object',
    p_framing_snapshot => '{}'::jsonb,
    p_rate_limit_key => 'ip:rev-test-1'
  );
  ASSERT v_rec.id IS NOT NULL, 'REV-16 FAILED: empty JSON object framing_snapshot should succeed';

  -- Table constraint also rejects direct array insert into inquiry_framing_configs
  v_err := FALSE;
  BEGIN
    INSERT INTO public.inquiry_framing_configs (inquiry_id, artwork_id, configuration_snapshot)
    VALUES (v_rec.id, v_art_id, '["direct-array"]'::jsonb);
  EXCEPTION WHEN check_violation THEN
    v_err := TRUE;
  END;
  ASSERT v_err, 'REV-17 FAILED: inquiry_framing_configs CHECK constraint must reject non-object JSONB';

  -- 4. NEW-01/NEW-04 Safe Retention Clamp inside consume_inquiry_rate_limit
  INSERT INTO private.inquiry_rate_limits (bucket_key, window_started_at, attempt_count, last_submission_at)
  VALUES ('long-window-bucket', NOW() - interval '2 hours', 5, NOW() - interval '2 hours');

  -- Even if caller passes p_retention_seconds => 3600 with p_rate_limit_window_seconds => 86400,
  -- effective retention clamps to >= 86400 so the active bucket is NOT deleted!
  PERFORM public.consume_inquiry_rate_limit('ip:rev-clamp-probe', NULL, 5, 86400, 3600);
  ASSERT EXISTS (
    SELECT 1 FROM private.inquiry_rate_limits WHERE bucket_key = 'long-window-bucket'
  ), 'REV-18 FAILED: consume_inquiry_rate_limit must clamp retention >= window_seconds';

  -- 5. NEW-01/NEW-03 IP-Bound Phone Bucket Isolation in SQL
  -- Exhaust IP_A + victim phone, then verify IP_B + same victim phone succeeds cleanly
  PERFORM * FROM public.submit_public_inquiry(
    p_customer_name => 'Attacker',
    p_phone => '+91 98200 99000',
    p_inquiry_type => 'general',
    p_message => 'Attempt 1 from IP_A',
    p_rate_limit_key => 'ip:attacker-a',
    p_rate_limit_max => 1
  );

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.submit_public_inquiry(
      p_customer_name => 'Attacker',
      p_phone => '+91 98200 99000',
      p_inquiry_type => 'general',
      p_message => 'Attempt 2 from IP_A',
      p_rate_limit_key => 'ip:attacker-a',
      p_rate_limit_max => 1
    );
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    v_err := TRUE;
  END;
  ASSERT v_err, 'REV-19 FAILED: second attempt on IP_A should hit rate limit';

  SELECT * INTO v_rec FROM public.submit_public_inquiry(
    p_customer_name => 'Legit Collector',
    p_phone => '+91 98200 99000',
    p_inquiry_type => 'general',
    p_message => 'Legitimate inquiry from IP_B',
    p_rate_limit_key => 'ip:legit-b',
    p_rate_limit_max => 1
  );
  ASSERT v_rec.id IS NOT NULL, 'REV-20 FAILED: victim phone on different trusted IP_B must NOT be locked out';

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
END
$$;

-- Verify authenticated still cannot call private rate-limit functions AND RLS helper still works
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', true);
DO $$
DECLARE
  v_err BOOLEAN := FALSE;
  v_cnt INTEGER;
BEGIN
  BEGIN
    PERFORM private.cleanup_stale_inquiry_rate_limits(86400, 10);
  EXCEPTION WHEN insufficient_privilege THEN
    v_err := TRUE;
  END;
  ASSERT v_err, 'REV-21 FAILED: authenticated must fail with insufficient_privilege on cleanup_stale_inquiry_rate_limits';

  -- Customer orders RLS policy using private.current_customer_id() must execute without error
  SELECT count(*) INTO v_cnt FROM public.orders;
  ASSERT v_cnt >= 0, 'REV-22 FAILED: customer RLS query using private.current_customer_id() failed';
END
$$;
ROLLBACK;

\echo 'PHASE_44E_SECURITY_REVIEW_TESTS_PASSED'
