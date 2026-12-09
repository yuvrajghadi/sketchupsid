-- ============================================================================
-- Phase 4.1A Negative RLS & Access Control Security Test Suite (SEC-01 .. SEC-12)
-- Executed against local PostgreSQL 16 verification cluster.
-- ============================================================================

\set ON_ERROR_STOP on

-- Seed minimal extra entities for Customer B & Draft Journal / Private Inquiry verification
DO $$
DECLARE
  v_cust_b_uid UUID := 'bbbbbbbb-0000-0000-0000-000000000002';
  v_cust_b_id UUID := 'bbbbbbbb-1111-1111-1111-111111111111';
  v_cust_a_id UUID := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  v_order_b_id UUID := 'bbbbbbbb-2222-2222-2222-222222222222';
BEGIN
  INSERT INTO auth.users (id, email) VALUES (v_cust_b_uid, 'collector.b@example.com');
  INSERT INTO public.customers (id, auth_user_id, full_name, email, phone)
  VALUES (v_cust_b_id, v_cust_b_uid, 'Rohan Deshmukh', 'collector.b@example.com', '+919900112233');

  INSERT INTO public.customer_addresses (customer_id, recipient_name, phone, address_line_1, city, state, postal_code, is_default)
  VALUES (v_cust_b_id, 'Rohan Deshmukh', '+919900112233', '404 Heritage Wing', 'Pune', 'Maharashtra', '411001', TRUE);

  INSERT INTO public.orders (
    id, order_number, customer_id, status, payment_status, fulfillment_status,
    payment_method, subtotal_paise, total_paise, address_snapshot
  ) VALUES (
    v_order_b_id, 'ORD-2026-CUSTB', v_cust_b_id, 'placed', 'pending_cod', 'unfulfilled',
    'cod', 1800000, 1800000, '{"city":"Pune"}'::jsonb
  );

  INSERT INTO public.journal_entries (slug, title, excerpt, content, status)
  VALUES
    ('published-studio-note', 'Published Note', 'Public excerpt', 'Public content', 'published'),
    ('secret-draft-note', 'Unpublished Draft Note', 'Private excerpt', 'Internal draft text', 'draft');

  INSERT INTO public.customer_inquiries (
    inquiry_number, customer_id, inquiry_type, message, source
  ) VALUES (
    'INQ-001', v_cust_a_id, 'artwork', 'Interested in canvas frame detail.', 'website'
  );

  INSERT INTO public.artwork_images (
    artwork_id, original_path, display_path, thumbnail_path, alt_text
  ) VALUES (
    '33333333-3333-3333-3333-333333333333',
    'artwork-originals/shivaji-master.tiff',
    'artwork-display/shivaji.webp',
    'artwork-thumbnails/shivaji-thumb.webp',
    'Royal Portrait'
  );
END
$$;

-- Helper block: test ANON boundary
BEGIN;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub', '', true);

DO $$
DECLARE
  v_cnt INTEGER;
  v_err BOOLEAN;
BEGIN
  -- Public reads allowed:
  SELECT count(*) INTO v_cnt FROM public.artworks;
  ASSERT v_cnt = 2, 'anon should read unarchived artworks';

  SELECT count(*) INTO v_cnt FROM public.journal_entries;
  ASSERT v_cnt = 1, 'anon must see ONLY published journal entries (not drafts)';

  SELECT count(*) INTO v_cnt FROM public.public_studio_settings;
  ASSERT v_cnt = 1, 'anon can read public_studio_settings view';

  SELECT count(*) INTO v_cnt FROM public.public_artwork_images;
  ASSERT v_cnt = 1, 'anon can read public_artwork_images view';

  -- SEC-03 / SEC-09 / Unauthenticated PII blocks:
  FOREACH v_cnt IN ARRAY ARRAY[1] LOOP END LOOP;

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.customers;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'anon must be denied reading customers';

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.orders;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'anon must be denied reading orders';

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.payments;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'anon must be denied reading payments';

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.customer_inquiries;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'anon must be denied reading customer_inquiries';

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.artwork_images;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'anon must be denied base artwork_images containing original_path';

  v_err := FALSE;
  BEGIN
    PERFORM public.is_artist_admin();
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'anon must not execute is_artist_admin()';

  v_err := FALSE;
  BEGIN
    PERFORM public.reserve_inventory_item('33333333-3333-3333-3333-333333333333'::uuid, NULL, 1);
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'anon must not execute reserve_inventory_item()';
END
$$;
ROLLBACK;

-- Helper block: test AUTHENTICATED CUSTOMER A (with forged raw_user_meta_data role='artist_admin'!)
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);

DO $$
DECLARE
  v_cnt INTEGER;
  v_err BOOLEAN;
  v_rows INTEGER;
BEGIN
  -- SEC-07: Metadata spoofing must NEVER grant admin privileges
  ASSERT public.is_artist_admin() = FALSE,
    'Customer with forged user_metadata role must NOT be admin';

  -- Customer A sees own orders, zero of Customer B orders (SEC-01)
  SELECT count(*) INTO v_cnt FROM public.orders;
  ASSERT v_cnt = 2, 'Customer A should see strictly their own 2 seeded orders';
  SELECT count(*) INTO v_cnt FROM public.orders WHERE id = 'bbbbbbbb-2222-2222-2222-222222222222';
  ASSERT v_cnt = 0, 'SEC-01 FAILED: Customer A saw Customer B order';

  -- SEC-02: Zero access to Customer B addresses
  SELECT count(*) INTO v_cnt FROM public.customer_addresses;
  ASSERT v_cnt = 0, 'SEC-02 FAILED: Customer A saw Customer B address';

  -- Customer cannot modify order totals/status (SEC-04)
  UPDATE public.orders SET total_paise = 100 WHERE id = '77777777-7777-7777-7777-777777777777';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  ASSERT v_rows = 0, 'SEC-04 FAILED: Customer updated order total';

  -- SEC-05: Customer cannot modify payments
  v_err := FALSE;
  BEGIN
    UPDATE public.payments SET status = 'refunded' WHERE id = '99999999-9999-9999-9999-999999999999';
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'SEC-05 FAILED: Customer updated payment status';

  -- SEC-06: Customer cannot modify inventory
  v_err := FALSE;
  BEGIN
    UPDATE public.inventory SET quantity_available = 99;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'SEC-06 FAILED: Customer modified inventory';

  -- SEC-07: Customer cannot self-insert into admin_users
  v_err := FALSE;
  BEGIN
    INSERT INTO public.admin_users (id, role, is_active)
    VALUES ('22222222-2222-2222-2222-222222222222', 'artist_admin', TRUE);
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'SEC-07 FAILED: Customer elevated into admin_users';

  -- SEC-08: Customer cannot modify artworks
  v_err := FALSE;
  BEGIN
    INSERT INTO public.artworks (slug, title, availability_status)
    VALUES ('hacked', 'Unauthorized Artwork', 'available');
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'SEC-08 FAILED: Customer inserted unauthorized artwork';

  -- Customer cannot read private audit_logs or drafts
  SELECT count(*) INTO v_cnt FROM public.journal_entries WHERE status = 'draft';
  ASSERT v_cnt = 0, 'Customer must NOT read draft journal entries';
  SELECT count(*) INTO v_cnt FROM public.audit_logs;
  ASSERT v_cnt = 0, 'Customer must NOT read audit_logs';
END
$$;
ROLLBACK;

-- Helper block: test ARTIST ADMIN authorized access & append-only log immutability
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);

DO $$
DECLARE
  v_cnt INTEGER;
  v_err BOOLEAN;
BEGIN
  ASSERT public.is_artist_admin() = TRUE, 'Provisioned admin_users must pass is_artist_admin()';

  SELECT count(*) INTO v_cnt FROM public.orders;
  ASSERT v_cnt = 3, 'Artist Admin should view all 3 orders';

  SELECT count(*) INTO v_cnt FROM public.journal_entries;
  ASSERT v_cnt = 2, 'Artist Admin should view both draft and published journal entries';

  SELECT count(*) INTO v_cnt FROM public.customer_inquiries;
  ASSERT v_cnt = 1, 'Artist Admin should view submitted inquiries';

  -- Audit log append works; DELETE/UPDATE strictly prohibited even for Admin
  INSERT INTO public.audit_logs (actor_user_id, action, entity_type)
  VALUES ('11111111-1111-1111-1111-111111111111', 'TEST_VERIFY', 'orders');

  v_err := FALSE;
  BEGIN
    DELETE FROM public.audit_logs;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'audit_logs must remain append-only (DELETE rejected even for Admin)';
END
$$;
ROLLBACK;

\echo 'NEGATIVE_RLS_SECURITY_TESTS_PASSED'
