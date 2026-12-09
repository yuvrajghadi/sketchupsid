-- ============================================================================
-- Phase 4.1B Security Regression, Storage Policy & Idempotent Concurrency Tests
-- Executed against local PostgreSQL 16 verification cluster with 0001..0012.
-- ============================================================================

\set ON_ERROR_STOP on

DO $$
DECLARE
  v_cust_a_id UUID := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  v_other_art_id UUID := '44444444-4444-4444-4444-444444444444';
  v_print_id UUID := '55555555-5555-5555-5555-555555555555';
  v_ord_a UUID := '12121212-1212-1212-1212-121212121212';
  v_ord_b UUID := '13131313-1313-1313-1313-131313131313';
  v_ord_c UUID := '14141414-1414-1414-1414-141414141414';
  v_item_a UUID := '15151515-1515-1515-1515-151515151515';
  v_item_b UUID := '16161616-1616-1616-1616-161616161616';
  v_item_c UUID := '17171717-1717-1717-1717-171717171717';
  v_ship_id UUID := '18181818-1818-1818-1818-181818181818';
  v_pay_cap_id UUID := '99999999-9999-9999-9999-999999999999';
  v_order_id UUID := '77777777-7777-7777-7777-777777777777';
  v_err BOOLEAN;
  v_rel_cnt INTEGER;
  v_conf_cnt INTEGER;
  v_inv public.inventory;
BEGIN
  -- 1. Validate artwork_id + print_size_id mismatch is rejected
  v_err := FALSE;
  BEGIN
    INSERT INTO public.order_items (
      order_id, artwork_id, print_size_id, item_type, title_snapshot,
      quantity, unit_price_paise, framing_price_paise, item_total_paise
    ) VALUES (
      v_order_id, v_other_art_id, v_print_id, 'print_edition', 'Mismatched Print',
      1, 1400000, 0, 1400000
    );
  EXCEPTION WHEN check_violation THEN v_err := TRUE;
  END;
  ASSERT v_err, 'REG-01 FAILED: Mismatched artwork_id & print_size_id must be rejected';

  -- 2. Concurrent Order A + Order B print reservations; repeated release & repeated confirm cannot corrupt stock
  -- Initial print inventory for v_print_id is 5 available, 0 reserved, 0 sold.
  INSERT INTO public.orders (
    id, order_number, customer_id, status, payment_status, fulfillment_status,
    payment_method, subtotal_paise, total_paise, address_snapshot, expires_at
  ) VALUES
    (v_ord_a, 'ORD-CONC-A', v_cust_a_id, 'pending_payment', 'pending_online', 'unfulfilled', 'online', 1400000, 1400000, '{}'::jsonb, NOW() - INTERVAL '2 minutes'),
    (v_ord_b, 'ORD-CONC-B', v_cust_a_id, 'pending_payment', 'pending_online', 'unfulfilled', 'online', 1400000, 1400000, '{}'::jsonb, NOW() + INTERVAL '10 minutes'),
    (v_ord_c, 'ORD-CONC-C', v_cust_a_id, 'placed', 'captured', 'unfulfilled', 'online', 1400000, 1400000, '{}'::jsonb, NULL);

  INSERT INTO public.order_items (
    id, order_id, print_size_id, item_type, title_snapshot, quantity, unit_price_paise, framing_price_paise, item_total_paise
  ) VALUES
    (v_item_a, v_ord_a, v_print_id, 'print_edition', 'Print A', 1, 1400000, 0, 1400000),
    (v_item_b, v_ord_b, v_print_id, 'print_edition', 'Print B', 1, 1400000, 0, 1400000),
    (v_item_c, v_ord_c, v_print_id, 'print_edition', 'Print C', 1, 1400000, 0, 1400000);

  PERFORM public.reserve_order_inventory(v_ord_a);
  PERFORM public.reserve_order_inventory(v_ord_b);
  PERFORM public.reserve_order_inventory(v_ord_c);
  -- Repeated reserve_order_inventory must be idempotent (returns 0 new items reserved)
  ASSERT public.reserve_order_inventory(v_ord_b) = 0, 'REG-02 FAILED: Repeated reserve must no-op';

  SELECT * INTO v_inv FROM public.inventory WHERE print_size_id = v_print_id;
  ASSERT v_inv.quantity_available = 2 AND v_inv.quantity_reserved = 3,
    'Expected 2 available, 3 reserved across Orders A, B, C';

  -- Release Order A twice; second release must NOT steal Order B/C reservations!
  SELECT public.release_order_inventory(v_ord_a, 'cancelled') INTO v_rel_cnt;
  ASSERT v_rel_cnt = 1, 'First release should affect 1 item';
  SELECT public.release_order_inventory(v_ord_a, 'cancelled') INTO v_rel_cnt;
  ASSERT v_rel_cnt = 0, 'REG-03 FAILED: Second release should be a 0-item no-op';

  SELECT * INTO v_inv FROM public.inventory WHERE print_size_id = v_print_id;
  ASSERT v_inv.quantity_available = 3 AND v_inv.quantity_reserved = 2,
    'REG-03 FAILED: Stock inflated or stole Order B/C reservation';

  -- Confirm Order C sale twice; second confirm must NOT double-count quantity_sold!
  SELECT public.confirm_order_inventory_sale(v_ord_c) INTO v_conf_cnt;
  ASSERT v_conf_cnt = 1, 'First confirm should sell 1 item';
  SELECT public.confirm_order_inventory_sale(v_ord_c) INTO v_conf_cnt;
  ASSERT v_conf_cnt = 0, 'REG-04 FAILED: Second confirm should be a 0-item no-op';

  SELECT * INTO v_inv FROM public.inventory WHERE print_size_id = v_print_id;
  ASSERT v_inv.quantity_available = 3 AND v_inv.quantity_reserved = 1 AND v_inv.quantity_sold = 1,
    'REG-04 FAILED: Double-confirm corrupted counters';

  -- Clean up Order B via release before proceeding
  PERFORM public.release_order_inventory(v_ord_b, 'cancelled');

  -- 3. Payment single-captured uniqueness & full-refund guard
  v_err := FALSE;
  BEGIN
    INSERT INTO public.payments (
      order_id, provider, provider_order_id, provider_payment_id, payment_method, amount_paise, status
    ) VALUES (
      v_order_id, 'razorpay', 'order_rzp_dup', 'pay_rzp_dup', 'card', 2500000, 'captured'
    );
  EXCEPTION WHEN unique_violation THEN v_err := TRUE;
  END;
  ASSERT v_err, 'REG-05 FAILED: Multiple captured payments on same order must be blocked';

  UPDATE public.payments SET status = 'refunded' WHERE id = v_pay_cap_id;
  v_err := FALSE;
  BEGIN
    INSERT INTO public.payment_refunds (payment_id, provider_refund_id, amount_paise, reason, status)
    VALUES (v_pay_cap_id, 'rfnd_after_full', 100, 'Should fail', 'pending');
  EXCEPTION WHEN check_violation THEN v_err := TRUE;
  END;
  ASSERT v_err, 'REG-06 FAILED: Refund on already fully-refunded payment must be rejected';

  -- 4. Seed storage objects & shipment to test RLS & immutability
  INSERT INTO storage.objects (bucket_id, name) VALUES
    ('artwork-originals', 'master/shivaji-raw.tiff'),
    ('private-documents', 'invoices/inv-001.pdf'),
    ('artwork-display', 'web/shivaji-display.webp'),
    ('artwork-thumbnails', 'thumb/shivaji-thumb.webp'),
    ('journal-media', 'posts/note-01.webp');

  INSERT INTO public.shipments (id, order_id, shipping_method, status)
  VALUES (v_ship_id, v_order_id, 'manual', 'ready');
END
$$;

-- Test Storage & Base-Table Restrictions as ANON
BEGIN;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub', '', true);

DO $$
DECLARE
  v_cnt INTEGER;
  v_err BOOLEAN;
BEGIN
  SELECT count(*) INTO v_cnt FROM storage.objects;
  ASSERT v_cnt = 3, 'STG-01 FAILED: anon must read ONLY 3 public buckets (display, thumbnails, journal)';
  SELECT count(*) INTO v_cnt FROM storage.objects WHERE bucket_id IN ('artwork-originals', 'private-documents');
  ASSERT v_cnt = 0, 'STG-02 FAILED: anon must see 0 rows from private buckets';

  v_err := FALSE;
  BEGIN
    INSERT INTO storage.objects (bucket_id, name) VALUES ('artwork-display', 'anon-upload.webp');
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'STG-03 FAILED: anon upload must be rejected';

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.studio_settings;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'anon must be denied direct SELECT on base studio_settings';
END
$$;
ROLLBACK;

-- Test Storage & History Immutability as CUSTOMER A
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);

DO $$
DECLARE
  v_cnt INTEGER;
  v_err BOOLEAN;
BEGIN
  -- Customer A sees 0 rows from base studio_settings & artwork_images
  SELECT count(*) INTO v_cnt FROM public.studio_settings;
  ASSERT v_cnt = 0, 'Customer must read 0 rows from base studio_settings';
  SELECT count(*) INTO v_cnt FROM public.artwork_images;
  ASSERT v_cnt = 0, 'Customer must read 0 rows from base artwork_images';

  -- Customer sees ONLY public storage objects (0 private objects)
  SELECT count(*) INTO v_cnt FROM storage.objects;
  ASSERT v_cnt = 3, 'STG-04 FAILED: Customer saw private storage objects';

  -- Customer upload to any bucket denied by RLS
  v_err := FALSE;
  BEGIN
    INSERT INTO storage.objects (bucket_id, name) VALUES ('artwork-originals', 'cust-hack.jpg');
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'STG-05 FAILED: Customer upload to storage must be rejected';
END
$$;
ROLLBACK;

-- Test Admin Storage Upload & Anti-Delete History Guards as ARTIST ADMIN
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);

DO $$
DECLARE
  v_cnt INTEGER;
  v_err BOOLEAN;
BEGIN
  SELECT count(*) INTO v_cnt FROM storage.objects;
  ASSERT v_cnt = 5, 'STG-06 FAILED: Admin should read all 5 storage objects';

  INSERT INTO storage.objects (bucket_id, name) VALUES ('artwork-originals', 'master/vitthal-raw.jpg');

  -- Admin cannot UPDATE audit_logs or DELETE shipments/orders
  v_err := FALSE;
  BEGIN
    DELETE FROM public.shipments WHERE id = '18181818-1818-1818-1818-181818181818';
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'REG-07 FAILED: Shipments must not be deletable even by Admin';

  v_err := FALSE;
  BEGIN
    UPDATE public.order_status_history SET note = 'tampered';
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'REG-08 FAILED: order_status_history must block UPDATE';
END
$$;
ROLLBACK;

\echo 'PHASE_41B_SECURITY_REGRESSION_TESTS_PASSED'
