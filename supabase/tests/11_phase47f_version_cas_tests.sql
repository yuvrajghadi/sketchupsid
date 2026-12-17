-- ============================================================================
-- Phase 4.7F — Version Enforcement Trigger, Dual Mandatory CAS, and Direct URL
-- CAS SQL Regression Tests (Migrations 0001..0019)
-- ============================================================================

\set ON_ERROR_STOP on

DO $$
DECLARE
  v_admin_uid UUID := 'aaaaaaaa-47f0-4000-8000-000000000001';
  v_cust_uid UUID := 'aaaaaaaa-47f0-4000-8000-000000000002';
  v_art_id UUID := 'bbbbbbbb-47f0-4000-8000-000000000001';
  v_img_id UUID := 'dddddddd-47f0-4000-8000-000000000001';
  v_rec RECORD;
  v_ver INTEGER;
  v_err BOOLEAN;
BEGIN
  INSERT INTO auth.users (id, email) VALUES
    (v_admin_uid, 'admin-47f@sidsartverse.test'),
    (v_cust_uid, 'cust-47f@sidsartverse.test')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.admin_users (id, role, is_active)
  VALUES (v_admin_uid, 'artist_admin', TRUE)
  ON CONFLICT (id) DO UPDATE SET is_active = TRUE;

  INSERT INTO public.artworks (id, slug, title, availability_status, base_price_paise, is_archived)
  VALUES (v_art_id, 'phase47f-cas-work', 'Phase 4.7F Work', 'available', 1500000, FALSE)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.artwork_images (
    id, artwork_id, original_path, display_path, thumbnail_path, alt_text, sort_order, version
  ) VALUES (
    v_img_id,
    v_art_id,
    'originals/' || v_art_id || '/' || v_img_id || '.jpg',
    'artworks/' || v_art_id || '/' || v_img_id || '/display.webp',
    'artworks/' || v_art_id || '/' || v_img_id || '/thumb.webp',
    'Initial Alt',
    0,
    1
  ) ON CONFLICT (id) DO NOTHING;

  -- 1. Universal DB trigger blocks direct path UPDATE without exact version + 1
  v_err := FALSE;
  BEGIN
    UPDATE public.artwork_images
    SET display_path = 'https://cdn.example/unversioned.jpg',
        thumbnail_path = 'https://cdn.example/unversioned.jpg'
    WHERE id = v_img_id;
  EXCEPTION WHEN serialization_failure THEN
    v_err := TRUE;
  END;
  IF NOT v_err THEN
    RAISE EXCEPTION 'FAIL: direct artwork_images path update bypassed CAS version trigger';
  END IF;

  -- 2. Non-path update (e.g., alt_text or artworks metadata) does NOT bump version unnecessarily
  UPDATE public.artwork_images SET alt_text = 'Metadata Alt Update' WHERE id = v_img_id;
  UPDATE public.artworks SET title = 'Phase 4.7F Updated Title' WHERE id = v_art_id;
  SELECT version INTO v_ver FROM public.artwork_images WHERE id = v_img_id;
  IF v_ver <> 1 THEN
    RAISE EXCEPTION 'FAIL: metadata-only update modified image version (expected 1, got %)', v_ver;
  END IF;

  -- 3. commit_artwork_image_replacement rejects missing/invalid expected_version or expected_display_path
  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.commit_artwork_image_replacement(
      v_img_id, 'originals/a/b.jpg', 'artworks/a/b/display.webp', 'artworks/a/b/thumb.webp',
      NULL, 100, 100, NULL, 'artworks/' || v_art_id || '/' || v_img_id || '/display.webp'
    );
  EXCEPTION WHEN check_violation THEN
    v_err := TRUE;
  END;
  IF NOT v_err THEN RAISE EXCEPTION 'FAIL: omitted expected_version allowed'; END IF;

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.commit_artwork_image_replacement(
      v_img_id, 'originals/a/b.jpg', 'artworks/a/b/display.webp', 'artworks/a/b/thumb.webp',
      NULL, 100, 100, 1, NULL
    );
  EXCEPTION WHEN check_violation THEN
    v_err := TRUE;
  END;
  IF NOT v_err THEN RAISE EXCEPTION 'FAIL: omitted expected_display_path allowed'; END IF;

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.commit_artwork_image_replacement(
      v_img_id, 'originals/a/b.jpg', 'artworks/a/b/display.webp', 'artworks/a/b/thumb.webp',
      NULL, 100, 100, 1, 'originals/leak.jpg'
    );
  EXCEPTION WHEN check_violation THEN
    v_err := TRUE;
  END;
  IF NOT v_err THEN RAISE EXCEPTION 'FAIL: originals/ path accepted as expected_display_path'; END IF;

  -- 4. commit_artwork_direct_image_url privilege isolation (anon + non-admin denied)
  IF has_function_privilege('anon', 'public.commit_artwork_direct_image_url(UUID,UUID,TEXT,INTEGER,TEXT)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: anon allowed to execute commit_artwork_direct_image_url';
  END IF;

  -- Admin authenticated call succeeds with CAS increment (1 -> 2), preserves private original_path, syncs view
  PERFORM set_config('request.jwt.claim.sub', v_admin_uid::text, TRUE);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid::text, 'role', 'authenticated', 'aal', 'aal2')::text, TRUE);

  SELECT * INTO v_rec
  FROM public.commit_artwork_direct_image_url(
    v_art_id,
    v_img_id,
    'https://cdn.example/artwork-public/custom.webp',
    1,
    'artworks/' || v_art_id || '/' || v_img_id || '/display.webp'
  );
  IF v_rec.version <> 2 THEN
    RAISE EXCEPTION 'FAIL: direct URL CAS update did not increment version to 2';
  END IF;

  SELECT version INTO v_ver FROM public.public_artwork_images WHERE id = v_img_id;
  IF v_ver <> 2 THEN
    RAISE EXCEPTION 'FAIL: public_artwork_images did not sync version=2 after direct URL CAS';
  END IF;

  -- Original path remains strictly preserved after direct URL update
  IF NOT EXISTS (
    SELECT 1 FROM public.artwork_images
    WHERE id = v_img_id AND original_path = ('originals/' || v_art_id || '/' || v_img_id || '.jpg')
  ) THEN
    RAISE EXCEPTION 'FAIL: direct URL update altered private original_path';
  END IF;

  -- Stale version=1 direct URL update rejected with serialization_failure
  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.commit_artwork_direct_image_url(
      v_art_id,
      v_img_id,
      'https://cdn.example/artwork-public/stale.webp',
      1,
      'artworks/' || v_art_id || '/' || v_img_id || '/display.webp'
    );
  EXCEPTION WHEN serialization_failure THEN
    v_err := TRUE;
  END;
  IF NOT v_err THEN
    RAISE EXCEPTION 'FAIL: stale direct URL CAS update succeeded';
  END IF;

  -- Direct URL update rejecting originals/ or data: URI
  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.commit_artwork_direct_image_url(
      v_art_id,
      v_img_id,
      'originals/' || v_art_id || '/secret.jpg',
      2,
      'https://cdn.example/artwork-public/custom.webp'
    );
  EXCEPTION WHEN check_violation THEN
    v_err := TRUE;
  END;
  IF NOT v_err THEN
    RAISE EXCEPTION 'FAIL: direct URL update accepted private originals/ path';
  END IF;

  -- Non-admin caller rejected with insufficient_privilege
  PERFORM set_config('request.jwt.claim.sub', v_cust_uid::text, TRUE);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_cust_uid::text, 'role', 'authenticated', 'aal', 'aal1')::text, TRUE);
  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.commit_artwork_direct_image_url(
      v_art_id,
      v_img_id,
      'https://cdn.example/artwork-public/hacked.webp',
      2,
      'https://cdn.example/artwork-public/custom.webp'
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_err := TRUE;
  END;
  IF NOT v_err THEN
    RAISE EXCEPTION 'FAIL: non-admin executed commit_artwork_direct_image_url';
  END IF;

  RAISE NOTICE 'PHASE_4_7F_SQL_TESTS_PASSED';
END;
$$;
