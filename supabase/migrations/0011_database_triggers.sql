-- ============================================================================
-- Sid's Artverse — Phase 4.1A Migration 0011
-- Updated-At Triggers, Refund Guards & Transactional Inventory Concurrency RPCs
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Automatic updated_at Triggers
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_admin_users_updated_at BEFORE UPDATE ON public.admin_users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_customers_updated_at BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_customer_addresses_updated_at BEFORE UPDATE ON public.customer_addresses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_artworks_updated_at BEFORE UPDATE ON public.artworks
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_artwork_print_sizes_updated_at BEFORE UPDATE ON public.artwork_print_sizes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_journal_entries_updated_at BEFORE UPDATE ON public.journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_frame_profiles_updated_at BEFORE UPDATE ON public.frame_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_studio_settings_updated_at BEFORE UPDATE ON public.studio_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_inventory_updated_at BEFORE UPDATE ON public.inventory
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_customer_inquiries_updated_at BEFORE UPDATE ON public.customer_inquiries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_orders_updated_at BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_payments_updated_at BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_payment_refunds_updated_at BEFORE UPDATE ON public.payment_refunds
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_shipments_updated_at BEFORE UPDATE ON public.shipments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. Refund Validation Trigger (guarantees cumulative refunds <= captured amount)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_refund_within_captured_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_payment RECORD;
  v_existing_refunds BIGINT;
BEGIN
  IF NEW.status = 'failed' THEN
    RETURN NEW;
  END IF;

  SELECT id, amount_paise, status
  INTO v_payment
  FROM public.payments
  WHERE id = NEW.payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Parent payment % not found', NEW.payment_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF v_payment.status NOT IN ('captured', 'partially_refunded', 'refund_pending', 'refunded') THEN
    RAISE EXCEPTION 'Cannot refund payment % in status %', v_payment.id, v_payment.status
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT COALESCE(SUM(amount_paise), 0)
  INTO v_existing_refunds
  FROM public.payment_refunds
  WHERE payment_id = NEW.payment_id
    AND status IN ('pending', 'processed')
    AND id IS DISTINCT FROM NEW.id;

  IF (v_existing_refunds + NEW.amount_paise) > v_payment.amount_paise THEN
    RAISE EXCEPTION 'Refund total (% paise) exceeds captured payment amount (% paise)',
      (v_existing_refunds + NEW.amount_paise), v_payment.amount_paise
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_payment_refunds_cap_guard
  BEFORE INSERT OR UPDATE ON public.payment_refunds
  FOR EACH ROW EXECUTE FUNCTION public.enforce_refund_within_captured_limit();

-- ----------------------------------------------------------------------------
-- 3. Transactional Inventory Reservation & Lifecycle RPCs (service_role only)
-- Contract: All checkout, cancellation, expiry, and fulfillment inventory moves
-- serialize on row locks (SELECT ... FOR UPDATE) inside a single transaction.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.reserve_inventory_item(
  p_artwork_id UUID,
  p_print_size_id UUID,
  p_quantity INTEGER
)
RETURNS public.inventory
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inv public.inventory;
  v_art public.artworks;
  v_print public.artwork_print_sizes;
BEGIN
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Quantity must be positive' USING ERRCODE = 'check_violation';
  END IF;

  IF num_nonnulls(p_artwork_id, p_print_size_id) <> 1 THEN
    RAISE EXCEPTION 'Specify exactly one of p_artwork_id or p_print_size_id'
      USING ERRCODE = 'check_violation';
  END IF;

  IF p_artwork_id IS NOT NULL THEN
    SELECT * INTO v_art FROM public.artworks WHERE id = p_artwork_id FOR UPDATE;
    IF NOT FOUND OR v_art.is_archived THEN
      RAISE EXCEPTION 'Artwork % is not available', p_artwork_id USING ERRCODE = 'P0002';
    END IF;

    SELECT * INTO v_inv FROM public.inventory WHERE artwork_id = p_artwork_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Inventory record missing for artwork %', p_artwork_id USING ERRCODE = 'P0002';
    END IF;

    IF v_inv.tracking_mode = 'unique_original' THEN
      IF p_quantity <> 1 OR v_art.availability_status <> 'available' OR v_inv.quantity_available < 1 THEN
        RAISE EXCEPTION 'Unique original artwork % is unavailable for reservation', p_artwork_id
          USING ERRCODE = 'P0001';
      END IF;
      UPDATE public.inventory
        SET quantity_available = quantity_available - 1,
            quantity_reserved = quantity_reserved + 1
        WHERE id = v_inv.id
        RETURNING * INTO v_inv;
      UPDATE public.artworks
        SET availability_status = 'reserved'
        WHERE id = p_artwork_id;
      RETURN v_inv;
    ELSIF v_inv.tracking_mode = 'unlimited_commission' THEN
      UPDATE public.inventory
        SET quantity_reserved = quantity_reserved + p_quantity
        WHERE id = v_inv.id
        RETURNING * INTO v_inv;
      RETURN v_inv;
    ELSE
      IF v_inv.quantity_available < p_quantity THEN
        RAISE EXCEPTION 'Insufficient inventory for artwork %', p_artwork_id USING ERRCODE = 'P0001';
      END IF;
      UPDATE public.inventory
        SET quantity_available = quantity_available - p_quantity,
            quantity_reserved = quantity_reserved + p_quantity
        WHERE id = v_inv.id
        RETURNING * INTO v_inv;
      RETURN v_inv;
    END IF;
  ELSE
    SELECT * INTO v_print FROM public.artwork_print_sizes WHERE id = p_print_size_id FOR UPDATE;
    IF NOT FOUND OR NOT v_print.is_active THEN
      RAISE EXCEPTION 'Print size % is inactive or missing', p_print_size_id USING ERRCODE = 'P0002';
    END IF;

    SELECT * INTO v_art FROM public.artworks WHERE id = v_print.artwork_id;
    IF v_art.is_archived OR v_art.availability_status IN ('unavailable', 'sold') THEN
      RAISE EXCEPTION 'Parent artwork for print size % is unavailable', p_print_size_id
        USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_inv FROM public.inventory WHERE print_size_id = p_print_size_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Inventory record missing for print size %', p_print_size_id
        USING ERRCODE = 'P0002';
    END IF;

    IF v_inv.tracking_mode = 'unlimited_commission' THEN
      UPDATE public.inventory
        SET quantity_reserved = quantity_reserved + p_quantity
        WHERE id = v_inv.id
        RETURNING * INTO v_inv;
      RETURN v_inv;
    END IF;

    IF v_inv.quantity_available < p_quantity THEN
      RAISE EXCEPTION 'Insufficient edition inventory for print size %', p_print_size_id
        USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.inventory
      SET quantity_available = quantity_available - p_quantity,
          quantity_reserved = quantity_reserved + p_quantity
      WHERE id = v_inv.id
      RETURNING * INTO v_inv;
    RETURN v_inv;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_inventory_item(UUID, UUID, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reserve_inventory_item(UUID, UUID, INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.release_inventory_reservation(
  p_artwork_id UUID,
  p_print_size_id UUID,
  p_quantity INTEGER
)
RETURNS public.inventory
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inv public.inventory;
BEGIN
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Quantity must be positive' USING ERRCODE = 'check_violation';
  END IF;
  IF num_nonnulls(p_artwork_id, p_print_size_id) <> 1 THEN
    RAISE EXCEPTION 'Specify exactly one target' USING ERRCODE = 'check_violation';
  END IF;

  IF p_artwork_id IS NOT NULL THEN
    SELECT * INTO v_inv FROM public.inventory WHERE artwork_id = p_artwork_id FOR UPDATE;
  ELSE
    SELECT * INTO v_inv FROM public.inventory WHERE print_size_id = p_print_size_id FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory record not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_inv.quantity_reserved < p_quantity THEN
    RAISE EXCEPTION 'Cannot release % units when only % reserved', p_quantity, v_inv.quantity_reserved
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_inv.tracking_mode = 'unlimited_commission' THEN
    UPDATE public.inventory
      SET quantity_reserved = quantity_reserved - p_quantity
      WHERE id = v_inv.id
      RETURNING * INTO v_inv;
  ELSE
    UPDATE public.inventory
      SET quantity_reserved = quantity_reserved - p_quantity,
          quantity_available = quantity_available + p_quantity
      WHERE id = v_inv.id
      RETURNING * INTO v_inv;

    IF v_inv.tracking_mode = 'unique_original' AND p_artwork_id IS NOT NULL THEN
      UPDATE public.artworks
        SET availability_status = 'available'
        WHERE id = p_artwork_id AND availability_status = 'reserved';
    END IF;
  END IF;

  RETURN v_inv;
END;
$$;

REVOKE ALL ON FUNCTION public.release_inventory_reservation(UUID, UUID, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.release_inventory_reservation(UUID, UUID, INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.confirm_inventory_sale(
  p_artwork_id UUID,
  p_print_size_id UUID,
  p_quantity INTEGER
)
RETURNS public.inventory
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inv public.inventory;
BEGIN
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Quantity must be positive' USING ERRCODE = 'check_violation';
  END IF;
  IF num_nonnulls(p_artwork_id, p_print_size_id) <> 1 THEN
    RAISE EXCEPTION 'Specify exactly one target' USING ERRCODE = 'check_violation';
  END IF;

  IF p_artwork_id IS NOT NULL THEN
    SELECT * INTO v_inv FROM public.inventory WHERE artwork_id = p_artwork_id FOR UPDATE;
  ELSE
    SELECT * INTO v_inv FROM public.inventory WHERE print_size_id = p_print_size_id FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory record not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_inv.quantity_reserved < p_quantity THEN
    RAISE EXCEPTION 'Reserved inventory (%) less than quantity (%)', v_inv.quantity_reserved, p_quantity
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.inventory
    SET quantity_reserved = quantity_reserved - p_quantity,
        quantity_sold = quantity_sold + p_quantity
    WHERE id = v_inv.id
    RETURNING * INTO v_inv;

  IF v_inv.tracking_mode = 'unique_original' AND p_artwork_id IS NOT NULL THEN
    UPDATE public.artworks
      SET availability_status = 'sold'
      WHERE id = p_artwork_id;
  END IF;

  RETURN v_inv;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_inventory_sale(UUID, UUID, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.confirm_inventory_sale(UUID, UUID, INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.expire_unpaid_order_reservations(p_batch_limit INTEGER DEFAULT 100)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order RECORD;
  v_item RECORD;
  v_expired_count INTEGER := 0;
BEGIN
  FOR v_order IN
    SELECT id, status
    FROM public.orders
    WHERE status = 'pending_payment'
      AND expires_at IS NOT NULL
      AND expires_at < NOW()
    ORDER BY expires_at ASC
    LIMIT GREATEST(1, p_batch_limit)
    FOR UPDATE SKIP LOCKED
  LOOP
    FOR v_item IN
      SELECT artwork_id, print_size_id, quantity
      FROM public.order_items
      WHERE order_id = v_order.id
    LOOP
      IF v_item.print_size_id IS NOT NULL THEN
        PERFORM public.release_inventory_reservation(NULL, v_item.print_size_id, v_item.quantity);
      ELSIF v_item.artwork_id IS NOT NULL THEN
        PERFORM public.release_inventory_reservation(v_item.artwork_id, NULL, v_item.quantity);
      END IF;
    END LOOP;

    UPDATE public.orders
      SET status = 'cancelled',
          cancelled_at = NOW()
      WHERE id = v_order.id;

    INSERT INTO public.order_status_history (order_id, previous_status, new_status, note)
    VALUES (v_order.id, v_order.status, 'cancelled', 'Payment reservation expired automatically');

    v_expired_count := v_expired_count + 1;
  END LOOP;

  RETURN v_expired_count;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_unpaid_order_reservations(INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.expire_unpaid_order_reservations(INTEGER) TO service_role;
