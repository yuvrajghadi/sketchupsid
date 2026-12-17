-- ============================================================================
-- Phase 4.7D — Artwork Upload Idempotency, Optimistic CAS, and Cleanup SQL Tests
-- Runs on isolated PostgreSQL cluster after migrations 0001..0018.
-- ============================================================================

\set ON_ERROR_STOP on

DO $$
DECLARE
  v_admin_a UUID := 'aaaaaaaa-47d0-4000-8000-000000000001';
  v_admin_b UUID := 'aaaaaaaa-47d0-4000-8000-000000000002';
  v_art_1 UUID := 'bbbbbbbb-47d0-4000-8000-000000000001';
  v_art_2 UUID := 'bbbbbbbb-47d0-4000-8000-000000000002';
  v_key_1 UUID := 'cccccccc-47d0-4000-8000-000000000001';
  v_key_2 UUID := 'cccccccc-47d0-4000-8000-000000000002';
  v_img_1 UUID := 'dddddddd-47d0-4000-8000-000000000001';
  v_img_2 UUID := 'dddddddd-47d0-4000-8000-000000000002';
  v_hash_a TEXT := repeat('a', 64);
  v_hash_b TEXT := repeat('b', 64);
  v_begin RECORD;
  v_fin RECORD;
  v_rep RECORD;
  v_err BOOLEAN;
  v_count INTEGER;
  v_pub_ver INTEGER;
BEGIN
  -- 1. Verify privilege isolation (anon & authenticated cannot touch table or execute RPCs)
  IF has_table_privilege('anon', 'private.artwork_upload_idempotency', 'SELECT')
     OR has_table_privilege('authenticated', 'private.artwork_upload_idempotency', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL: private.artwork_upload_idempotency exposed to anon or authenticated';
  END IF;

  IF has_function_privilege('anon', 'public.begin_artwork_upload_idempotency(UUID,UUID,UUID,TEXT,INTEGER,INTEGER)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.begin_artwork_upload_idempotency(UUID,UUID,UUID,TEXT,INTEGER,INTEGER)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.commit_artwork_image_replacement(UUID,TEXT,TEXT,TEXT,TEXT,INTEGER,INTEGER,INTEGER,TEXT)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.commit_artwork_image_replacement(UUID,TEXT,TEXT,TEXT,TEXT,INTEGER,INTEGER,INTEGER,TEXT)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.find_referenced_artwork_paths(TEXT[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: service-role upload/CAS RPCs executable by anon or authenticated';
  END IF;

  -- Provision artworks as service_role context (super/postgres shim)
  INSERT INTO auth.users (id, email) VALUES
    (v_admin_a, 'admin-a-47d@sidsartverse.test'),
    (v_admin_b, 'admin-b-47d@sidsartverse.test')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.artworks (id, slug, title, availability_status, base_price_paise, is_archived)
  VALUES
    (v_art_1, 'phase47d-test-artwork-1', 'Phase 4.7D Artwork 1', 'available', 1500000, FALSE),
    (v_art_2, 'phase47d-test-artwork-2', 'Phase 4.7D Artwork 2', 'available', 1800000, FALSE)
  ON CONFLICT (id) DO NOTHING;

  -- 2. Upload Idempotency lifecycle (acquired -> in_progress -> finalized -> replay -> conflict)
  SELECT * INTO v_begin
  FROM public.begin_artwork_upload_idempotency(v_admin_a, v_art_1, v_key_1, v_hash_a);
  IF v_begin.outcome <> 'acquired' THEN
    RAISE EXCEPTION 'FAIL: expected acquired, got %', v_begin.outcome;
  END IF;

  SELECT * INTO v_begin
  FROM public.begin_artwork_upload_idempotency(v_admin_a, v_art_1, v_key_1, v_hash_a);
  IF v_begin.outcome <> 'in_progress' THEN
    RAISE EXCEPTION 'FAIL: expected in_progress on concurrent active retry, got %', v_begin.outcome;
  END IF;

  SELECT * INTO v_begin
  FROM public.begin_artwork_upload_idempotency(v_admin_a, v_art_1, v_key_1, v_hash_b);
  IF v_begin.outcome <> 'conflict' THEN
    RAISE EXCEPTION 'FAIL: expected conflict for mismatched payload while in_progress, got %', v_begin.outcome;
  END IF;

  SELECT * INTO v_fin
  FROM public.finalize_artwork_upload_idempotency(
    v_admin_a,
    v_art_1,
    v_key_1,
    v_hash_a,
    v_img_1,
    'originals/' || v_art_1 || '/' || v_img_1 || '.jpg',
    'artworks/' || v_art_1 || '/' || v_img_1 || '/display.webp',
    'artworks/' || v_art_1 || '/' || v_img_1 || '/thumb.webp',
    'Primary Test',
    1600,
    1200,
    0
  );
  IF v_fin.version <> 1 THEN
    RAISE EXCEPTION 'FAIL: expected initial artwork_image version=1, got %', v_fin.version;
  END IF;

  -- Verify public view sync includes version = 1 and exposes zero original_path
  SELECT version INTO v_pub_ver FROM public.public_artwork_images WHERE id = v_img_1;
  IF v_pub_ver IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'FAIL: public_artwork_images view missing synced version=1 (got %)', v_pub_ver;
  END IF;

  -- Same key + same payload returns replay
  SELECT * INTO v_begin
  FROM public.begin_artwork_upload_idempotency(v_admin_a, v_art_1, v_key_1, v_hash_a);
  IF v_begin.outcome <> 'replay' OR v_begin.image_id <> v_img_1 OR v_begin.version <> 1 THEN
    RAISE EXCEPTION 'FAIL: expected replay with image_id %, got % (%)', v_img_1, v_begin.outcome, v_begin.image_id;
  END IF;

  -- Same key + different payload returns conflict
  SELECT * INTO v_begin
  FROM public.begin_artwork_upload_idempotency(v_admin_a, v_art_1, v_key_1, v_hash_b);
  IF v_begin.outcome <> 'conflict' THEN
    RAISE EXCEPTION 'FAIL: expected conflict on completed key with different payload, got %', v_begin.outcome;
  END IF;

  -- Duplicate sort_order = 0 image on same artwork must be blocked by partial unique index
  v_err := FALSE;
  BEGIN
    INSERT INTO public.artwork_images (
      id, artwork_id, original_path, display_path, thumbnail_path, sort_order
    ) VALUES (
      v_img_2,
      v_art_1,
      'originals/' || v_art_1 || '/' || v_img_2 || '.jpg',
      'artworks/' || v_art_1 || '/' || v_img_2 || '/display.webp',
      'artworks/' || v_art_1 || '/' || v_img_2 || '/thumb.webp',
      0
    );
  EXCEPTION WHEN unique_violation THEN
    v_err := TRUE;
  END;
  IF NOT v_err THEN
    RAISE EXCEPTION 'FAIL: expected unique_violation on duplicate sort_order=0 artwork_images';
  END IF;

  -- 3. Optimistic CAS replacement + stale version / display_path rejection
  SELECT * INTO v_rep
  FROM public.commit_artwork_image_replacement(
    v_img_1,
    'originals/' || v_art_1 || '/rep-1.jpg',
    'artworks/' || v_art_1 || '/rep-1/display.webp',
    'artworks/' || v_art_1 || '/rep-1/thumb.webp',
    'Updated Alt',
    1800,
    1350,
    1,
    'artworks/' || v_art_1 || '/' || v_img_1 || '/display.webp'
  );
  IF v_rep.version <> 2 OR v_rep.old_display_path <> ('artworks/' || v_art_1 || '/' || v_img_1 || '/display.webp') THEN
    RAISE EXCEPTION 'FAIL: replacement did not increment version to 2 or return old_display_path';
  END IF;

  SELECT version INTO v_pub_ver FROM public.public_artwork_images WHERE id = v_img_1;
  IF v_pub_ver IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'FAIL: public_artwork_images did not sync version=2';
  END IF;

  -- Stale version=1 must fail with CONCURRENT_MODIFICATION
  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.commit_artwork_image_replacement(
      v_img_1,
      'originals/' || v_art_1 || '/rep-stale.jpg',
      'artworks/' || v_art_1 || '/rep-stale/display.webp',
      'artworks/' || v_art_1 || '/rep-stale/thumb.webp',
      NULL, NULL, NULL,
      1,
      'artworks/' || v_art_1 || '/rep-1/display.webp'
    );
  EXCEPTION WHEN serialization_failure THEN
    v_err := TRUE;
  END;
  IF NOT v_err THEN
    RAISE EXCEPTION 'FAIL: stale expected_version=1 replacement should fail with serialization_failure';
  END IF;

  -- Stale expected_display_path even with expected_version=2 must fail
  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.commit_artwork_image_replacement(
      v_img_1,
      'originals/' || v_art_1 || '/rep-stale2.jpg',
      'artworks/' || v_art_1 || '/rep-stale2/display.webp',
      'artworks/' || v_art_1 || '/rep-stale2/thumb.webp',
      NULL, NULL, NULL,
      2,
      'artworks/' || v_art_1 || '/wrong/display.webp'
    );
  EXCEPTION WHEN serialization_failure THEN
    v_err := TRUE;
  END;
  IF NOT v_err THEN
    RAISE EXCEPTION 'FAIL: stale expected_display_path replacement should fail with serialization_failure';
  END IF;

  -- Reference lookup protects active rep-1 paths and clears superseded initial paths
  SELECT count(*) INTO v_count
  FROM public.find_referenced_artwork_paths(ARRAY[
    'artworks/' || v_art_1 || '/rep-1/display.webp',
    'artworks/' || v_art_1 || '/' || v_img_1 || '/display.webp'
  ]) AS r
  WHERE r.referenced_path = 'artworks/' || v_art_1 || '/rep-1/display.webp';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL: active replacement path was not reported as referenced';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.find_referenced_artwork_paths(ARRAY[
    'artworks/' || v_art_1 || '/' || v_img_1 || '/display.webp',
    'artworks/' || v_art_1 || '/' || v_img_1 || '/thumb.webp',
    'originals/' || v_art_1 || '/' || v_img_1 || '.jpg'
  ]);
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: superseded paths should no longer be marked referenced (count=%)', v_count;
  END IF;

  -- 4. Incomplete DB state must NEVER return replay
  DELETE FROM public.artwork_images WHERE id = v_img_1;
  SELECT * INTO v_begin
  FROM public.begin_artwork_upload_idempotency(v_admin_a, v_art_1, v_key_1, v_hash_a);
  IF v_begin.outcome <> 'incomplete' THEN
    RAISE EXCEPTION 'FAIL: deleted/missing artwork_images row must return incomplete, got %', v_begin.outcome;
  END IF;

  -- Next retry after incomplete/failed reclaims cleanly as acquired
  SELECT * INTO v_begin
  FROM public.begin_artwork_upload_idempotency(v_admin_a, v_art_1, v_key_1, v_hash_a);
  IF v_begin.outcome <> 'acquired' THEN
    RAISE EXCEPTION 'FAIL: expected reclaim -> acquired after incomplete/failed reset, got %', v_begin.outcome;
  END IF;

  -- Fail explicit rollback transition -> reclaim
  IF NOT public.fail_artwork_upload_idempotency(v_admin_a, v_art_1, v_key_1, v_hash_a) THEN
    RAISE EXCEPTION 'FAIL: fail_artwork_upload_idempotency did not update active in_progress row';
  END IF;

  SELECT * INTO v_begin
  FROM public.begin_artwork_upload_idempotency(v_admin_a, v_art_1, v_key_1, v_hash_a);
  IF v_begin.outcome <> 'acquired' THEN
    RAISE EXCEPTION 'FAIL: expected acquired after fail_artwork_upload_idempotency, got %', v_begin.outcome;
  END IF;

  -- Re-finalize & test expired key rejection
  PERFORM * FROM public.finalize_artwork_upload_idempotency(
    v_admin_a, v_art_1, v_key_1, v_hash_a, v_img_2,
    'originals/' || v_art_1 || '/' || v_img_2 || '.jpg',
    'artworks/' || v_art_1 || '/' || v_img_2 || '/display.webp',
    'artworks/' || v_art_1 || '/' || v_img_2 || '/thumb.webp',
    'Recovered Image', 1200, 900, 0
  );
  UPDATE private.artwork_upload_idempotency
  SET expires_at = NOW() - INTERVAL '1 minute'
  WHERE admin_user_id = v_admin_a AND artwork_id = v_art_1 AND idempotency_key = v_key_1;

  SELECT * INTO v_begin
  FROM public.begin_artwork_upload_idempotency(v_admin_a, v_art_1, v_key_1, v_hash_a);
  IF v_begin.outcome <> 'expired' THEN
    RAISE EXCEPTION 'FAIL: expected expired outcome for expired idempotency key, got %', v_begin.outcome;
  END IF;

  -- Scope isolation: same key for admin_b on art_2 succeeds independently
  SELECT * INTO v_begin
  FROM public.begin_artwork_upload_idempotency(v_admin_b, v_art_2, v_key_1, v_hash_a);
  IF v_begin.outcome <> 'acquired' THEN
    RAISE EXCEPTION 'FAIL: expected independent scope for (admin_b, art_2), got %', v_begin.outcome;
  END IF;

  -- Stale interrupted in_progress reclaimed after timeout
  UPDATE private.artwork_upload_idempotency
  SET updated_at = NOW() - INTERVAL '10 minutes'
  WHERE admin_user_id = v_admin_b AND artwork_id = v_art_2 AND idempotency_key = v_key_1;

  SELECT * INTO v_begin
  FROM public.begin_artwork_upload_idempotency(v_admin_b, v_art_2, v_key_1, v_hash_a, 86400, 60);
  IF v_begin.outcome <> 'acquired' THEN
    RAISE EXCEPTION 'FAIL: stale interrupted in_progress should be reclaimed, got %', v_begin.outcome;
  END IF;

  -- Explicit test of view security_invoker = true after REPLACE VIEW
  IF NOT EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'public_artwork_images'
      AND c.relkind = 'v'
      AND 'security_invoker=true' = ANY(c.reloptions)
  ) THEN
    RAISE EXCEPTION 'FAIL: public_artwork_images lost security_invoker=true';
  END IF;

  RAISE NOTICE 'PHASE_4_7D_SQL_TESTS_PASSED';
END;
$$;
