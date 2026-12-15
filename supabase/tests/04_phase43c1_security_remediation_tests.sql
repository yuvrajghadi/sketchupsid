-- ============================================================================
-- Phase 4.3C.1 Security Remediation Regression Tests (Migration 0013)
-- Runs inside an isolated local PostgreSQL cluster after 0001..0013 + 01..03.
-- Tests actual privilege behavior, SECURITY INVOKER views, private schema
-- helper relocation, sync triggers, AAL2 MFA helper, and RLS isolation.
-- ============================================================================

\set ON_ERROR_STOP on

-- Seed archived artwork + sensitive studio policy configs as superuser/service_role
-- to verify projections exclude archived images & internal config columns.
DO $$
DECLARE
  v_archived_art_id UUID := '45454545-4545-4545-4545-454545454545';
  v_archived_img_id UUID := '46464646-4646-4646-4646-464646464646';
  v_unlinked_uid UUID := 'cccccccc-0000-0000-0000-000000000003';
  v_view_opts TEXT[];
BEGIN
  -- Verify both views have explicit security_invoker = true in pg_class.reloptions
  SELECT reloptions INTO v_view_opts
  FROM pg_class
  WHERE relnamespace = 'public'::regnamespace AND relname = 'public_artwork_images';
  ASSERT 'security_invoker=true' = ANY(v_view_opts),
    'TEST FAILED: public_artwork_images must have security_invoker=true';

  SELECT reloptions INTO v_view_opts
  FROM pg_class
  WHERE relnamespace = 'public'::regnamespace AND relname = 'public_studio_settings';
  ASSERT 'security_invoker=true' = ANY(v_view_opts),
    'TEST FAILED: public_studio_settings must have security_invoker=true';

  -- Verify original_path and tax/shipping/cod_configuration do not exist on projection objects
  ASSERT NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN ('public_artwork_images', 'public_artwork_image_catalogue')
      AND column_name = 'original_path'
  ), 'TEST FAILED: original_path must not exist on public image projections';

  ASSERT NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN ('public_studio_settings', 'public_studio_profile')
      AND column_name IN ('tax_configuration', 'shipping_configuration', 'cod_configuration')
  ), 'TEST FAILED: private config columns must not exist on public studio projections';

  -- Seed sensitive studio configurations and an archived artwork image
  UPDATE public.studio_settings
  SET tax_configuration = '{"approved":true,"gstPercent":12,"secretRate":true}'::jsonb,
      shipping_configuration = '{"approved":true,"flatPaise":50000}'::jsonb,
      cod_configuration = '{"approved":true,"enabled":false,"internalRule":"hidden"}'::jsonb
  WHERE id = 1;

  INSERT INTO public.artworks (
    id, slug, title, availability_status, is_archived
  ) VALUES (
    v_archived_art_id, 'archived-private-study', 'Archived Study', 'unavailable', TRUE
  );

  INSERT INTO public.artwork_images (
    id, artwork_id, original_path, display_path, thumbnail_path, alt_text
  ) VALUES (
    v_archived_img_id,
    v_archived_art_id,
    'artwork-originals/archived-secret.tiff',
    'artwork-display/archived-display.webp',
    'artwork-thumbnails/archived-thumb.webp',
    'Archived Image'
  );

  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_unlinked_uid, 'no-customer@example.com', '{"role":"artist_admin"}'::jsonb);
END
$$;

-- ============================================================================
-- Scenarios 1-5, 11, 12: Anonymous User Boundary & Privilege Verification
-- ============================================================================
BEGIN;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT set_config('request.jwt.claims', '{}', true);

DO $$
DECLARE
  v_cnt INTEGER;
  v_err BOOLEAN;
  v_display TEXT;
  v_studio_name TEXT;
BEGIN
  -- 1. Anonymous user can read approved public artwork image metadata (non-archived only)
  SELECT count(*), min(display_path)
  INTO v_cnt, v_display
  FROM public.public_artwork_images;
  ASSERT v_cnt = 1 AND v_display = 'artwork-display/shivaji.webp',
    'SCENARIO 1 FAILED: anon must read only non-archived public_artwork_images';

  -- 2. Anonymous user cannot access base artwork_images / original_path
  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.artwork_images;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'SCENARIO 2 FAILED: anon must be denied base artwork_images';

  -- 3. Anonymous user can read approved public studio settings
  SELECT count(*), min(studio_name)
  INTO v_cnt, v_studio_name
  FROM public.public_studio_settings;
  ASSERT v_cnt = 1 AND v_studio_name = 'Sid''s Artverse',
    'SCENARIO 3 FAILED: anon must read public_studio_settings';

  -- 4 & 5. Anonymous user cannot read base studio_settings (tax/shipping/cod configs)
  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.studio_settings;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'SCENARIO 4/5 FAILED: anon must be denied base studio_settings';

  -- Anonymous cannot mutate public projection tables directly
  v_err := FALSE;
  BEGIN
    INSERT INTO public.public_studio_profile (
      id, studio_name, artist_name, display_artist_name, studio_title, tagline,
      hero_headline, artist_biography, artist_philosophy, painting_techniques,
      exhibition_info, artist_portrait_path, email, instagram_url, location,
      currency_code, mat_price_per_sqft_paise, glazing_rates
    ) VALUES (
      1, 'Hacked', 'Hacked', 'Hacked', 'Hacked', 'Hacked',
      'Hacked', '', '', '', '', '', '', '', '', 'INR', 0, '[]'::jsonb
    );
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'TEST FAILED: anon must not write to public_studio_profile';

  -- 10 & 11. Anonymous cannot execute private.current_customer_id() or public.is_artist_admin()
  v_err := FALSE;
  BEGIN
    PERFORM private.current_customer_id();
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'SCENARIO 10 FAILED: anon must not access private.current_customer_id()';

  v_err := FALSE;
  BEGIN
    PERFORM public.is_artist_admin();
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'SCENARIO 11 FAILED: anon must not execute is_artist_admin()';

  v_err := FALSE;
  BEGIN
    PERFORM public.is_artist_admin_aal2();
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'SCENARIO 11 FAILED: anon must not execute is_artist_admin_aal2()';
END
$$;
ROLLBACK;

-- ============================================================================
-- Scenarios 6, 8, 9, 10, 11, 13: Authenticated Customer A & Unlinked User
-- ============================================================================
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
SELECT set_config('request.jwt.claims', '{"aal":"aal2","user_metadata":{"role":"artist_admin"}}', true);

DO $$
DECLARE
  v_cnt INTEGER;
  v_err BOOLEAN;
  v_cust_id UUID;
BEGIN
  -- 6. Authenticated non-admin cannot access private base tables or admin data
  SELECT count(*) INTO v_cnt FROM public.admin_users;
  ASSERT v_cnt = 0, 'SCENARIO 6 FAILED: customer saw admin_users';

  SELECT count(*) INTO v_cnt FROM public.studio_settings;
  ASSERT v_cnt = 0, 'SCENARIO 6 FAILED: customer saw base studio_settings';

  SELECT count(*) INTO v_cnt FROM public.artwork_images;
  ASSERT v_cnt = 0, 'SCENARIO 6 FAILED: customer saw base artwork_images';

  SELECT count(*) INTO v_cnt FROM public.customer_inquiries;
  ASSERT v_cnt = 0, 'SCENARIO 6 FAILED: customer saw customer_inquiries';

  SELECT count(*) INTO v_cnt FROM public.payment_events;
  ASSERT v_cnt = 0, 'SCENARIO 6 FAILED: customer saw payment_events';

  SELECT count(*) INTO v_cnt FROM public.inventory;
  ASSERT v_cnt = 0, 'SCENARIO 6 FAILED: customer saw inventory';

  SELECT count(*) INTO v_cnt FROM public.audit_logs;
  ASSERT v_cnt = 0, 'SCENARIO 6 FAILED: customer saw audit_logs';

  -- Customer CAN still read approved public views via SECURITY INVOKER
  SELECT count(*) INTO v_cnt FROM public.public_artwork_images;
  ASSERT v_cnt = 1, 'Customer should read 1 non-archived public_artwork_images row';
  SELECT count(*) INTO v_cnt FROM public.public_studio_settings;
  ASSERT v_cnt = 1, 'Customer should read 1 public_studio_settings row';

  -- Customer cannot write to public projection tables
  v_err := FALSE;
  BEGIN
    UPDATE public.public_studio_profile SET checkout_enabled = TRUE WHERE id = 1;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'SCENARIO 6 FAILED: customer updated public_studio_profile';

  -- 8. Customer A cannot read Customer B records (customers & customer_addresses)
  SELECT count(*) INTO v_cnt FROM public.customers;
  ASSERT v_cnt = 1, 'SCENARIO 8 FAILED: Customer A should see strictly 1 customer row';
  SELECT count(*) INTO v_cnt FROM public.customers WHERE id = 'bbbbbbbb-1111-1111-1111-111111111111';
  ASSERT v_cnt = 0, 'SCENARIO 8 FAILED: Customer A saw Customer B profile';

  SELECT count(*) INTO v_cnt FROM public.customer_addresses;
  ASSERT v_cnt = 0, 'SCENARIO 8 FAILED: Customer A saw Customer B addresses';

  -- 9. Customer A cannot access Customer B orders (or related order_items/payments/shipments)
  SELECT count(*) INTO v_cnt FROM public.orders WHERE id = 'bbbbbbbb-2222-2222-2222-222222222222';
  ASSERT v_cnt = 0, 'SCENARIO 9 FAILED: Customer A saw Customer B order';

  -- 10. current_customer_id() moved out of public & returns strictly caller's own ID
  SELECT private.current_customer_id() INTO v_cust_id;
  ASSERT v_cust_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'SCENARIO 10 FAILED: private.current_customer_id() returned wrong customer ID';

  -- 11. Forged metadata + aal2 must NEVER elevate to artist_admin
  ASSERT public.is_artist_admin() = FALSE,
    'SCENARIO 11 FAILED: Non-admin passed is_artist_admin()';
  ASSERT public.is_artist_admin_aal2() = FALSE,
    'SCENARIO 11 FAILED: Non-admin passed is_artist_admin_aal2()';

  -- 13. Inventory RPCs and order mutation protections remain intact
  v_err := FALSE;
  BEGIN
    PERFORM public.reserve_order_inventory('77777777-7777-7777-7777-777777777777'::uuid);
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'SCENARIO 13 FAILED: authenticated customer called reserve_order_inventory()';

  v_err := FALSE;
  BEGIN
    PERFORM public.confirm_order_inventory_sale('77777777-7777-7777-7777-777777777777'::uuid);
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'SCENARIO 13 FAILED: authenticated customer called confirm_order_inventory_sale()';
END
$$;

-- Unlinked authenticated user gets NULL from private.current_customer_id() and 0 orders
SELECT set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-000000000003', true);
DO $$
DECLARE
  v_cnt INTEGER;
BEGIN
  ASSERT private.current_customer_id() IS NULL,
    'SCENARIO 10 FAILED: Unlinked user must receive NULL from private.current_customer_id()';
  SELECT count(*) INTO v_cnt FROM public.orders;
  ASSERT v_cnt = 0, 'SCENARIO 9 FAILED: Unlinked user must see 0 orders';
END
$$;
ROLLBACK;

-- ============================================================================
-- Scenarios 7 & 11 (Admin + AAL2): Artist Admin Access & Sync Triggers
-- ============================================================================
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
SELECT set_config('request.jwt.claims', '{"aal":"aal1"}', true);

DO $$
DECLARE
  v_cnt INTEGER;
  v_tagline TEXT;
  v_new_img_id UUID := '47474747-4747-4747-4747-474747474747';
  v_tax JSONB;
BEGIN
  -- 7. Artist admin with AAL1 retains base table access (non-lockout) while is_artist_admin_aal2() is FALSE
  ASSERT public.is_artist_admin() = TRUE,
    'SCENARIO 7 FAILED: Admin must pass is_artist_admin() during AAL1';
  ASSERT public.is_artist_admin_aal2() = FALSE,
    'SCENARIO 7/MFA FAILED: is_artist_admin_aal2() must be FALSE at AAL1';

  SELECT tax_configuration INTO v_tax FROM public.studio_settings WHERE id = 1;
  ASSERT (v_tax ->> 'gstPercent') = '12',
    'SCENARIO 7 FAILED: Admin must still read private studio_settings configurations';

  SELECT count(*) INTO v_cnt FROM public.artwork_images;
  ASSERT v_cnt = 2, 'SCENARIO 7 FAILED: Admin must read all artwork_images rows';

  -- Admin updates studio_settings and inserts into artwork_images -> triggers sync public projections
  UPDATE public.studio_settings SET tagline = 'Updated Studio Tagline' WHERE id = 1;
  SELECT tagline INTO v_tagline FROM public.public_studio_settings WHERE id = 1;
  ASSERT v_tagline = 'Updated Studio Tagline',
    'SCENARIO 7 FAILED: studio_settings update did not sync to public_studio_settings';

  INSERT INTO public.artwork_images (
    id, artwork_id, original_path, display_path, thumbnail_path, alt_text, sort_order
  ) VALUES (
    v_new_img_id,
    '33333333-3333-3333-3333-333333333333',
    'artwork-originals/new-secret.tiff',
    'artwork-display/new-display.webp',
    'artwork-thumbnails/new-thumb.webp',
    'Synced Image',
    1
  );

  SELECT count(*) INTO v_cnt FROM public.public_artwork_images WHERE id = v_new_img_id;
  ASSERT v_cnt = 1, 'SCENARIO 7 FAILED: artwork_images insert did not sync to public_artwork_images';

  -- Elevate session claim to AAL2 -> is_artist_admin_aal2() becomes TRUE
  PERFORM set_config('request.jwt.claims', '{"aal":"aal2"}', true);
  ASSERT public.is_artist_admin_aal2() = TRUE,
    'SCENARIO 7/MFA FAILED: Admin with AAL2 claim must pass is_artist_admin_aal2()';
END
$$;
ROLLBACK;

-- ============================================================================
-- Scenario 12: Verify Catalog Function & Trigger Privilege Matrix
-- ============================================================================
DO $$
BEGIN
  -- public.current_customer_id must no longer exist
  ASSERT to_regprocedure('public.current_customer_id()') IS NULL,
    'SCENARIO 10/12 FAILED: public.current_customer_id() must be removed from public schema';

  -- private schema must not be usable by anon
  ASSERT NOT has_schema_privilege('anon', 'private', 'USAGE'),
    'SCENARIO 12 FAILED: anon must not have USAGE on private schema';

  -- Service-role-only RPCs and sync trigger functions must deny PUBLIC, anon, authenticated
  ASSERT NOT has_function_privilege('public', 'public.reserve_inventory_item(uuid, uuid, integer)', 'EXECUTE');
  ASSERT NOT has_function_privilege('anon', 'public.reserve_inventory_item(uuid, uuid, integer)', 'EXECUTE');
  ASSERT NOT has_function_privilege('authenticated', 'public.reserve_inventory_item(uuid, uuid, integer)', 'EXECUTE');
  ASSERT has_function_privilege('service_role', 'public.reserve_inventory_item(uuid, uuid, integer)', 'EXECUTE');

  ASSERT NOT has_function_privilege('authenticated', 'public.reserve_order_inventory(uuid)', 'EXECUTE');
  ASSERT NOT has_function_privilege('authenticated', 'public.release_order_inventory(uuid, text)', 'EXECUTE');
  ASSERT NOT has_function_privilege('authenticated', 'public.confirm_order_inventory_sale(uuid)', 'EXECUTE');
  ASSERT NOT has_function_privilege('authenticated', 'public.expire_unpaid_order_reservations(integer)', 'EXECUTE');
  ASSERT NOT has_function_privilege('authenticated', 'public.sync_public_artwork_image_catalogue()', 'EXECUTE');
  ASSERT NOT has_function_privilege('authenticated', 'public.sync_public_studio_profile()', 'EXECUTE');

  -- Public and anon must not execute admin/customer helpers
  ASSERT NOT has_function_privilege('public', 'public.is_artist_admin()', 'EXECUTE');
  ASSERT NOT has_function_privilege('anon', 'public.is_artist_admin()', 'EXECUTE');
  ASSERT NOT has_function_privilege('public', 'public.is_artist_admin_aal2()', 'EXECUTE');
  ASSERT NOT has_function_privilege('anon', 'public.is_artist_admin_aal2()', 'EXECUTE');
  ASSERT NOT has_function_privilege('public', 'private.current_customer_id()', 'EXECUTE');
  ASSERT NOT has_function_privilege('anon', 'private.current_customer_id()', 'EXECUTE');
END
$$;

\echo 'PHASE_43C1_SECURITY_REMEDIATION_TESTS_PASSED'
