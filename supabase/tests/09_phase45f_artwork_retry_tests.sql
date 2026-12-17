-- ============================================================================
-- Phase 4.5F Artwork Creation Rollback & Retry Consistency SQL Tests
-- Runs on isolated PostgreSQL cluster after migrations 0001..0017.
-- Verifies database slug uniqueness, archived uniqueness, recoverable
-- retry on retained artwork ID without duplicate rows/images, and print sizes.
-- ============================================================================

\set ON_ERROR_STOP on

DO $$
DECLARE
  v_admin_uid UUID := 'aaaaaaaa-45f0-4000-8000-000000000001';
  v_art_id UUID := 'bbbbbbbb-45f0-4000-8000-000000000001';
  v_archived_id UUID := 'bbbbbbbb-45f0-4000-8000-000000000002';
  v_img_id UUID;
  v_slug_conflict BOOLEAN := FALSE;
  v_count INTEGER;
BEGIN
  -- Provision test admin user + claim context
  INSERT INTO auth.users (id, email)
  VALUES (v_admin_uid, 'artist-45f@sidsartverse.test')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.admin_users (id, role, is_active)
  VALUES (v_admin_uid, 'artist_admin', TRUE)
  ON CONFLICT (id) DO UPDATE SET is_active = TRUE;

  -- Simulate authenticated admin session in PostgreSQL
  PERFORM set_config('request.jwt.claim.sub', v_admin_uid::text, TRUE);
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', v_admin_uid::text,
    'role', 'authenticated',
    'aal', 'aal2'
  )::text, TRUE);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- 1. Create active artwork with explicit slug + print size (simulating metadata insert before media upload)
  INSERT INTO public.artworks (
    id, slug, title, availability_status, base_price_paise, is_archived
  ) VALUES (
    v_art_id, 'phase45f-monsoon-study', 'Phase 4.5F Monsoon Study',
    'available', 4200000, FALSE
  );

  INSERT INTO public.artwork_print_sizes (artwork_id, code, label, width_inches, height_inches, price_paise)
  VALUES (v_art_id, 'ed-16x20', 'Edition (16" x 20")', 16, 20, 1000000);

  -- 2. Verify archived artwork slug uniqueness remains strictly enforced (root cause of NEW-45E-01 if delete() were used)
  INSERT INTO public.artworks (
    id, slug, title, availability_status, base_price_paise, is_archived
  ) VALUES (
    v_archived_id, 'phase45f-archived-slug', 'Archived Piece',
    'available', 2500000, TRUE
  );

  BEGIN
    INSERT INTO public.artworks (
      slug, title, availability_status, base_price_paise, is_archived
    ) VALUES (
      'phase45f-archived-slug', 'Reused Slug Attempt',
      'available', 2500000, FALSE
    );
  EXCEPTION WHEN unique_violation THEN
    v_slug_conflict := TRUE;
  END;
  ASSERT v_slug_conflict, '45F-01 FAILED: archived artwork slug must remain globally unique';

  -- 3. Simulate recoverable retry: UPDATE retained v_art_id with exact same original slug + attach primary artwork_images row
  UPDATE public.artworks
  SET title = 'Phase 4.5F Monsoon Study', slug = 'phase45f-monsoon-study', base_price_paise = 4500000
  WHERE id = v_art_id AND is_archived = FALSE;

  INSERT INTO public.artwork_images (
    artwork_id, display_path, thumbnail_path, original_path, alt_text, sort_order
  ) VALUES (
    v_art_id,
    'artworks/' || v_art_id || '/11111111-1111-4111-8111-111111111111/display.webp',
    'artworks/' || v_art_id || '/11111111-1111-4111-8111-111111111111/thumb.webp',
    'originals/' || v_art_id || '/11111111-1111-4111-8111-111111111111.jpg',
    'Phase 4.5F Monsoon Study',
    0
  )
  RETURNING id INTO v_img_id;

  -- Verify single active artwork, preserved print size, single artwork_images row, and synced public projection
  SELECT count(*) INTO v_count FROM public.artworks WHERE slug = 'phase45f-monsoon-study' AND is_archived = FALSE;
  ASSERT v_count = 1, '45F-02 FAILED: expected exactly 1 active artwork for retried slug';

  SELECT count(*) INTO v_count FROM public.artwork_print_sizes WHERE artwork_id = v_art_id;
  ASSERT v_count = 1, '45F-03 FAILED: print_sizes must remain preserved after retry update';

  SELECT count(*) INTO v_count FROM public.artwork_images WHERE artwork_id = v_art_id;
  ASSERT v_count = 1, '45F-04 FAILED: expected exactly 1 artwork_images row on retried artwork';

  SELECT count(*) INTO v_count FROM public.public_artwork_image_catalogue WHERE id = v_img_id AND artwork_id = v_art_id;
  ASSERT v_count = 1, '45F-05 FAILED: public_artwork_image_catalogue projection must reflect retried image';

  EXECUTE 'RESET ROLE';
  RAISE NOTICE 'PHASE_45F_ARTWORK_RETRY_SQL_TESTS_PASSED';
END $$;

\echo 'PHASE_45F_ARTWORK_RETRY_TESTS_PASSED'
