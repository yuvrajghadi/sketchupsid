-- ============================================================================
-- Phase 4.1A Schema Constraints, Integrity, Refund Guard & Inventory Tests
-- Runs inside an isolated local PostgreSQL 16 verification instance.
-- ============================================================================

\set ON_ERROR_STOP on

DO $$
DECLARE
  v_admin_uid UUID := '11111111-1111-1111-1111-111111111111';
  v_cust_a_uid UUID := '22222222-2222-2222-2222-222222222222';
  v_cust_a_id UUID := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  v_art_orig_id UUID := '33333333-3333-3333-3333-333333333333';
  v_art_comm_id UUID := '44444444-4444-4444-4444-444444444444';
  v_print_id UUID := '55555555-5555-5555-5555-555555555555';
  v_frame_id UUID := '66666666-6666-6666-6666-666666666666';
  v_order_id UUID := '77777777-7777-7777-7777-777777777777';
  v_order_item_id UUID := '88888888-8888-8888-8888-888888888888';
  v_pay_id UUID := '99999999-9999-9999-9999-999999999999';
  v_expired_order_id UUID := 'abababab-abab-abab-abab-abababababab';
  v_expired_item_id UUID := 'cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd';
  v_inv public.inventory;
  v_expired_cnt INTEGER;
  v_err_caught BOOLEAN;
BEGIN
  -- 1. Seed Auth Users & Studio Defaults (checkout_enabled = false)
  INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    (v_admin_uid, 'artist@sidsartverse.local', '{}'::jsonb),
    (v_cust_a_uid, 'collector.a@example.com', '{"role":"artist_admin"}'::jsonb);

  INSERT INTO public.admin_users (id, role, is_active) VALUES (v_admin_uid, 'artist_admin', TRUE);
  INSERT INTO public.studio_settings (id) VALUES (1);

  ASSERT (SELECT checkout_enabled FROM public.studio_settings WHERE id = 1) = FALSE,
    'checkout_enabled must remain FALSE by default';

  INSERT INTO public.customers (id, auth_user_id, full_name, email, phone)
  VALUES (v_cust_a_id, v_cust_a_uid, 'Ananya Kulkarni', 'collector.a@example.com', '+919876543210');

  -- 2. Test NULL handling for unknown artwork price & dimensions
  INSERT INTO public.artworks (
    id, legacy_id, slug, title, artist_name, width_inches, height_inches, base_price_paise, availability_status
  ) VALUES (
    v_art_comm_id, 'art-unknown-meta', 'unknown-commission-study', 'Commission Reference Study',
    'Siddhesh Gaonkar', NULL, NULL, NULL, 'commission_only'
  );
  ASSERT (SELECT base_price_paise FROM public.artworks WHERE id = v_art_comm_id) IS NULL,
    'Unknown base_price_paise must stay NULL, never 0';

  -- Seed purchasable unique original & print edition
  INSERT INTO public.artworks (
    id, legacy_id, slug, title, artist_name, width_inches, height_inches, depth_inches,
    base_price_paise, availability_status, is_stretched_canvas
  ) VALUES (
    v_art_orig_id, 'art-sketchupsid-shivaji', 'chhatrapati-shivaji-maharaj',
    'Chhatrapati Shivaji Maharaj (Royal Portrait)', 'Siddhesh Gaonkar', 16, 20, 0.75,
    2500000, 'available', TRUE
  );

  INSERT INTO public.artwork_print_sizes (
    id, artwork_id, code, label, width_inches, height_inches, price_paise, edition_limit
  ) VALUES (
    v_print_id, v_art_orig_id, 'print-lg', 'Collector Edition (18" × 18")', 18, 18, 1400000, 10
  );

  INSERT INTO public.frame_profiles (
    id, legacy_id, sku, name, style, border_width_inches, depth_inches,
    primary_color_hex, secondary_color_hex, grain_pattern, is_floater,
    compatible_with_canvas, price_per_running_foot_paise
  ) VALUES (
    v_frame_id, 'frame-natural-oak', 'OAK-NAT-03', 'Nordic Natural Oak', 'Natural Oak',
    1.5, 1.25, '#C9AA80', '#9C7B52', 'wood-oak', FALSE, TRUE, 36000
  );

  INSERT INTO public.inventory (artwork_id, sku, quantity_available, tracking_mode)
  VALUES (v_art_orig_id, 'ORIG-SHIVAJI-01', 1, 'unique_original');

  INSERT INTO public.inventory (print_size_id, sku, quantity_available, tracking_mode)
  VALUES (v_print_id, 'PRT-SHIVAJI-LG', 5, 'limited_edition');

  -- 3. Negative Constraint Check: Inventory XOR target rule
  v_err_caught := FALSE;
  BEGIN
    INSERT INTO public.inventory (artwork_id, print_size_id, quantity_available, tracking_mode)
    VALUES (v_art_comm_id, v_print_id, 1, 'limited_edition');
  EXCEPTION WHEN check_violation THEN
    v_err_caught := TRUE;
  END;
  ASSERT v_err_caught, 'Inventory must reject both artwork_id and print_size_id set simultaneously';

  -- 4. Negative Constraint Check: Unique original quantity cap <= 1
  v_err_caught := FALSE;
  BEGIN
    INSERT INTO public.inventory (artwork_id, quantity_available, tracking_mode)
    VALUES (v_art_comm_id, 2, 'unique_original');
  EXCEPTION WHEN check_violation THEN
    v_err_caught := TRUE;
  END;
  ASSERT v_err_caught, 'Unique original must never allow quantity_available > 1';

  -- 5. Inventory Concurrency Foundation: Reserve unique original once, block second buyer!
  SELECT * INTO v_inv FROM public.reserve_inventory_item(v_art_orig_id, NULL, 1);
  ASSERT v_inv.quantity_available = 0 AND v_inv.quantity_reserved = 1,
    'First reservation should move available=1 to reserved=1';
  ASSERT (SELECT availability_status FROM public.artworks WHERE id = v_art_orig_id) = 'reserved',
    'Artwork availability_status must become reserved';

  v_err_caught := FALSE;
  BEGIN
    PERFORM public.reserve_inventory_item(v_art_orig_id, NULL, 1);
  EXCEPTION WHEN raise_exception THEN
    v_err_caught := TRUE;
  END;
  ASSERT v_err_caught, 'Concurrent second reservation for unique original must be rejected';

  -- 6. Release reservation cleanly -> artwork available again
  SELECT * INTO v_inv FROM public.release_inventory_reservation(v_art_orig_id, NULL, 1);
  ASSERT v_inv.quantity_available = 1 AND v_inv.quantity_reserved = 0,
    'Release should restore quantity_available=1';
  ASSERT (SELECT availability_status FROM public.artworks WHERE id = v_art_orig_id) = 'available',
    'Artwork availability_status must return to available on release';

  -- 7. Automatic Expiration Cleanup Test (expired pending_payment order releases print edition stock)
  INSERT INTO public.orders (
    id, order_number, customer_id, status, payment_status, fulfillment_status,
    payment_method, subtotal_paise, total_paise, address_snapshot, expires_at
  ) VALUES (
    v_expired_order_id, 'ORD-EXP-001', v_cust_a_id, 'pending_payment', 'pending_online', 'unfulfilled',
    'online', 2800000, 2800000, '{"city":"Mumbai"}'::jsonb, NOW() - INTERVAL '5 minutes'
  );
  INSERT INTO public.order_items (
    id, order_id, artwork_id, print_size_id, item_type, title_snapshot,
    quantity, unit_price_paise, framing_price_paise, item_total_paise
  ) VALUES (
    v_expired_item_id, v_expired_order_id, v_art_orig_id, v_print_id, 'print_edition',
    'Chhatrapati Shivaji Maharaj Print', 2, 1400000, 0, 2800000
  );
  PERFORM public.reserve_order_inventory(v_expired_order_id);

  SELECT public.expire_unpaid_order_reservations(50) INTO v_expired_cnt;
  ASSERT v_expired_cnt = 1, 'Expected 1 expired unpaid order to be cleaned up';
  ASSERT (SELECT status FROM public.orders WHERE id = v_expired_order_id) = 'cancelled',
    'Expired order should transition to cancelled';
  ASSERT (SELECT quantity_available FROM public.inventory WHERE print_size_id = v_print_id) = 5,
    'Print edition inventory must return to 5 after expiry';

  -- Calling expiration cleanup a second time must be a 0-row idempotent no-op
  SELECT public.expire_unpaid_order_reservations(50) INTO v_expired_cnt;
  ASSERT v_expired_cnt = 0, 'Repeated expiry cleanup must release stock strictly once';
  ASSERT (SELECT quantity_available FROM public.inventory WHERE print_size_id = v_print_id) = 5,
    'Inventory must remain 5 after repeated expiry run';

  -- 8. Sale confirmation moves original reserved -> sold
  INSERT INTO public.orders (
    id, order_number, customer_id, status, payment_status, fulfillment_status,
    payment_method, subtotal_paise, total_paise, address_snapshot
  ) VALUES (
    v_order_id, 'ORD-2026-0001', v_cust_a_id, 'placed', 'captured', 'unfulfilled',
    'online', 2500000, 2500000, '{"city":"Pune"}'::jsonb
  );
  INSERT INTO public.order_items (
    id, order_id, artwork_id, item_type, title_snapshot,
    quantity, unit_price_paise, framing_price_paise, item_total_paise
  ) VALUES (
    v_order_item_id, v_order_id, v_art_orig_id, 'original', 'Chhatrapati Shivaji Maharaj (Royal Portrait)',
    1, 2500000, 0, 2500000
  );
  PERFORM public.reserve_order_inventory(v_order_id);
  PERFORM public.confirm_order_inventory_sale(v_order_id);
  SELECT * INTO v_inv FROM public.inventory WHERE artwork_id = v_art_orig_id;
  ASSERT v_inv.quantity_sold = 1 AND v_inv.quantity_reserved = 0,
    'Sale confirmation must increment quantity_sold';
  ASSERT (SELECT availability_status FROM public.artworks WHERE id = v_art_orig_id) = 'sold',
    'Artwork must be marked sold permanently after confirmation';

  -- 9. Idempotent Payment Webhook Event Uniqueness + Refund Cap Guard
  INSERT INTO public.payments (
    id, order_id, provider, provider_order_id, provider_payment_id,
    payment_method, amount_paise, status, paid_at
  ) VALUES (
    v_pay_id, v_order_id, 'razorpay', 'order_rzp_123', 'pay_rzp_456',
    'upi', 2500000, 'captured', NOW()
  );

  INSERT INTO public.payment_events (provider, provider_event_id, event_type, payment_id, payload, processing_status)
  VALUES ('razorpay', 'evt_abc_1', 'payment.captured', v_pay_id, '{"ok":true}'::jsonb, 'processed');

  v_err_caught := FALSE;
  BEGIN
    INSERT INTO public.payment_events (provider, provider_event_id, event_type, payment_id, payload)
    VALUES ('razorpay', 'evt_abc_1', 'payment.captured', v_pay_id, '{"ok":true}'::jsonb);
  EXCEPTION WHEN unique_violation THEN
    v_err_caught := TRUE;
  END;
  ASSERT v_err_caught, 'Duplicate webhook (provider, provider_event_id) must be blocked';

  -- Valid partial refund (10,00,000 paise) succeeds; second exceeding remainder (> 15,00,000 paise) fails!
  INSERT INTO public.payment_refunds (payment_id, provider_refund_id, amount_paise, reason, status, initiated_by)
  VALUES (v_pay_id, 'rfnd_1', 1000000, 'Frame adjustment', 'processed', v_admin_uid);

  v_err_caught := FALSE;
  BEGIN
    INSERT INTO public.payment_refunds (payment_id, provider_refund_id, amount_paise, reason, status, initiated_by)
    VALUES (v_pay_id, 'rfnd_2', 1600000, 'Excess refund attempt', 'pending', v_admin_uid);
  EXCEPTION WHEN check_violation THEN
    v_err_caught := TRUE;
  END;
  ASSERT v_err_caught, 'Refund exceeding remaining captured balance must be rejected by DB trigger';

  -- 10. Verify historical customer/order cannot be cascade-deleted
  v_err_caught := FALSE;
  BEGIN
    DELETE FROM public.customers WHERE id = v_cust_a_id;
  EXCEPTION WHEN foreign_key_violation THEN
    v_err_caught := TRUE;
  END;
  ASSERT v_err_caught, 'Customer with historical orders must not be cascade-deleted';

  RAISE NOTICE 'CONSTRAINT_AND_INVENTORY_TESTS_PASSED';
END
$$;
