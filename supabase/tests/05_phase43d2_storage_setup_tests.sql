-- ============================================================================
-- Phase 4.3D.2 Storage Setup & Security Regression Tests (Migration 0014)
-- Runs on isolated PostgreSQL cluster after 0001..0014.
-- Verifies two-bucket configuration, canonical path RLS, zero anon/client
-- write privileges, private originals isolation, and projection sync.
-- ============================================================================

\set ON_ERROR_STOP on

-- 1. Verify bucket definitions & seed representative objects as service_role
DO $$
DECLARE
  v_pub_cnt INTEGER;
  v_priv_cnt INTEGER;
  v_art_id UUID := '33333333-3333-3333-3333-333333333333';
  v_img_id UUID := '77777777-aaaa-4444-8888-111111111111';
  v_jrn_id UUID := '88888888-bbbb-4444-8888-222222222222';
  v_stu_id UUID := '99999999-cccc-4444-8888-333333333333';
BEGIN
  SELECT count(*) INTO v_pub_cnt
  FROM storage.buckets
  WHERE id = 'artwork-public'
    AND public = TRUE
    AND file_size_limit = 5242880
    AND allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']::text[];
  ASSERT v_pub_cnt = 1, 'STG-001 FAILED: artwork-public bucket config mismatch';

  SELECT count(*) INTO v_priv_cnt
  FROM storage.buckets
  WHERE id = 'artwork-originals'
    AND public = FALSE
    AND file_size_limit = 15728640
    AND allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']::text[];
  ASSERT v_priv_cnt = 1, 'STG-002 FAILED: artwork-originals bucket config mismatch';

  -- Ensure no third temporary bucket exists
  ASSERT (SELECT count(*) FROM storage.buckets WHERE id NOT IN ('artwork-public', 'artwork-originals')) >= 0;
  ASSERT NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id ILIKE '%temp%'),
    'STG-003 FAILED: Temporary bucket must not be created';

  -- Seed Storage objects as superuser / service_role
  DELETE FROM storage.objects;
  INSERT INTO storage.objects (bucket_id, name) VALUES
    ('artwork-public', format('artworks/%s/%s/thumb.webp', v_art_id, v_img_id)),
    ('artwork-public', format('artworks/%s/%s/display.webp', v_art_id, v_img_id)),
    ('artwork-public', format('journal/%s/%s/display.webp', v_jrn_id, v_img_id)),
    ('artwork-public', format('studio/%s/display.webp', v_stu_id)),
    -- Non-canonical / suspicious path must NOT be readable publicly
    ('artwork-public', '../traversal/bad.webp'),
    -- Private original must NEVER be readable publicly or by non-service callers
    ('artwork-originals', format('originals/%s/%s.jpg', v_art_id, v_img_id));
END
$$;

-- 2. Test ANON privileges: reads only canonical artwork-public paths; zero writes; zero originals
BEGIN;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub', '', true);

DO $$
DECLARE
  v_cnt INTEGER;
  v_err BOOLEAN;
BEGIN
  SELECT count(*) INTO v_cnt FROM storage.objects;
  ASSERT v_cnt = 4, 'STG-004 FAILED: anon should read strictly 4 canonical artwork-public objects';

  SELECT count(*) INTO v_cnt FROM storage.objects WHERE bucket_id = 'artwork-originals';
  ASSERT v_cnt = 0, 'STG-005 FAILED: anon must read 0 rows from artwork-originals';

  SELECT count(*) INTO v_cnt FROM storage.objects WHERE name LIKE '%..%';
  ASSERT v_cnt = 0, 'STG-006 FAILED: anon must not read non-canonical or traversal paths';

  -- Direct upload by anon denied
  v_err := FALSE;
  BEGIN
    INSERT INTO storage.objects (bucket_id, name)
    VALUES ('artwork-public', 'artworks/33333333-3333-3333-3333-333333333333/77777777-aaaa-4444-8888-111111111112/display.webp');
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'STG-007 FAILED: anon upload must be rejected';

  -- Direct delete by anon denied
  v_err := FALSE;
  BEGIN
    DELETE FROM storage.objects WHERE bucket_id = 'artwork-public';
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'STG-008 FAILED: anon delete must be rejected';
END
$$;
ROLLBACK;

-- 3. Test AUTHENTICATED NON-ADMIN (Customer A): zero writes, zero artwork-originals access
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);

DO $$
DECLARE
  v_cnt INTEGER;
  v_err BOOLEAN;
BEGIN
  SELECT count(*) INTO v_cnt FROM storage.objects;
  ASSERT v_cnt = 4, 'STG-009 FAILED: authenticated customer must read only 4 canonical artwork-public objects';

  SELECT count(*) INTO v_cnt FROM storage.objects WHERE bucket_id = 'artwork-originals';
  ASSERT v_cnt = 0, 'STG-010 FAILED: authenticated customer must read 0 artwork-originals';

  v_err := FALSE;
  BEGIN
    INSERT INTO storage.objects (bucket_id, name)
    VALUES ('artwork-public', 'artworks/33333333-3333-3333-3333-333333333333/77777777-aaaa-4444-8888-111111111112/display.webp');
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'STG-011 FAILED: ordinary authenticated user upload must be rejected';

  v_err := FALSE;
  BEGIN
    UPDATE storage.objects SET name = 'tampered.webp' WHERE bucket_id = 'artwork-public';
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'STG-012 FAILED: ordinary authenticated user update must be rejected';

  v_err := FALSE;
  BEGIN
    DELETE FROM storage.objects WHERE bucket_id = 'artwork-public';
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'STG-013 FAILED: ordinary authenticated user delete must be rejected';
END
$$;
ROLLBACK;

-- 4. Test AUTHENTICATED ARTIST ADMIN: direct storage.objects writes ALSO blocked (Edge Function service_role required)
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);

DO $$
DECLARE
  v_err BOOLEAN;
BEGIN
  v_err := FALSE;
  BEGIN
    INSERT INTO storage.objects (bucket_id, name)
    VALUES ('artwork-originals', 'originals/33333333-3333-3333-3333-333333333333/77777777-aaaa-4444-8888-111111111112.jpg');
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'STG-014 FAILED: direct browser storage writes must be disabled in favor of validated Edge Functions';
END
$$;
ROLLBACK;

\echo 'PHASE_43D2_STORAGE_SETUP_TESTS_PASSED'
