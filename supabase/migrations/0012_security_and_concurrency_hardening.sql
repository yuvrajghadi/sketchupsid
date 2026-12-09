-- ============================================================================
-- Sid's Artverse — Phase 4.1B Migration 0012
-- Security, Inventory Idempotency, Payment Integrity & Audit Immutability Fixes
-- ============================================================================

-- 1. Order-Item Inventory State Ledger (prevents repeated release / double sale count)
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS inventory_state TEXT NOT NULL DEFAULT 'unreserved'
  CHECK (inventory_state IN ('unreserved', 'reserved', 'released', 'sold'));

-- 2. Enforce relational consistency between order_items.artwork_id and order_items.print_size_id
CREATE OR REPLACE FUNCTION public.validate_order_item_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_parent_artwork_id UUID;
BEGIN
  IF NEW.item_type = 'print_edition' AND NEW.print_size_id IS NULL THEN
    RAISE EXCEPTION 'print_edition order item must specify print_size_id'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.print_size_id IS NOT NULL THEN
    SELECT artwork_id INTO v_parent_artwork_id
    FROM public.artwork_print_sizes
    WHERE id = NEW.print_size_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Referenced print_size_id % not found', NEW.print_size_id
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF NEW.artwork_id IS NOT NULL AND NEW.artwork_id <> v_parent_artwork_id THEN
      RAISE EXCEPTION 'Mismatched artwork_id % and print_size_id % (belongs to %)',
        NEW.artwork_id, NEW.print_size_id, v_parent_artwork_id
        USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.artwork_id IS NULL THEN
      NEW.artwork_id := v_parent_artwork_id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_order_items_consistency
  BEFORE INSERT OR UPDATE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.validate_order_item_consistency();

-- 3. Inventory Function Hardening (independent print availability + order-scoped idempotency)

-- Replace reserve_inventory_item so print editions remain independently reservable even when an
-- original artwork is 'sold' or 'reserved' (blocks prints only if parent is archived or 'unavailable').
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
    IF v_art.is_archived OR v_art.availability_status = 'unavailable' THEN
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

CREATE OR REPLACE FUNCTION public.reserve_order_inventory(p_order_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order public.orders;
  v_item RECORD;
  v_print public.artwork_print_sizes;
  v_inv public.inventory;
  v_reserved_count INTEGER := 0;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id USING ERRCODE = 'P0002';
  END IF;

  IF v_order.status IN ('cancelled', 'rejected') THEN
    RAISE EXCEPTION 'Cannot reserve inventory for % order %', v_order.status, p_order_id
      USING ERRCODE = 'check_violation';
  END IF;

  FOR v_item IN
    SELECT * FROM public.order_items
    WHERE order_id = p_order_id AND inventory_state = 'unreserved'
    ORDER BY id ASC
    FOR UPDATE
  LOOP
    IF v_item.print_size_id IS NOT NULL THEN
      SELECT * INTO v_print
      FROM public.artwork_print_sizes
      WHERE id = v_item.print_size_id
      FOR UPDATE;

      IF NOT FOUND OR NOT v_print.is_active THEN
        RAISE EXCEPTION 'Print edition % is inactive or missing', v_item.print_size_id
          USING ERRCODE = 'P0002';
      END IF;

      IF v_item.artwork_id IS NOT NULL AND v_item.artwork_id <> v_print.artwork_id THEN
        RAISE EXCEPTION 'Order item artwork_id mismatch with print_size_id'
          USING ERRCODE = 'check_violation';
      END IF;

      PERFORM public.reserve_inventory_item(NULL, v_item.print_size_id, v_item.quantity);

      IF v_print.edition_limit IS NOT NULL THEN
        SELECT * INTO v_inv FROM public.inventory WHERE print_size_id = v_item.print_size_id;
        IF (v_inv.quantity_reserved + v_inv.quantity_sold) > v_print.edition_limit THEN
          RAISE EXCEPTION 'Edition limit (%) exceeded for print %', v_print.edition_limit, v_item.print_size_id
            USING ERRCODE = 'P0001';
        END IF;
      END IF;
    ELSIF v_item.artwork_id IS NOT NULL THEN
      PERFORM public.reserve_inventory_item(v_item.artwork_id, NULL, v_item.quantity);
    ELSE
      RAISE EXCEPTION 'Order item % missing target artwork or print reference', v_item.id
        USING ERRCODE = 'check_violation';
    END IF;

    UPDATE public.order_items
      SET inventory_state = 'reserved'
      WHERE id = v_item.id;

    v_reserved_count := v_reserved_count + 1;
  END LOOP;

  RETURN v_reserved_count;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_order_inventory(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reserve_order_inventory(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.release_order_inventory(
  p_order_id UUID,
  p_new_order_status TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order public.orders;
  v_item RECORD;
  v_released_count INTEGER := 0;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id USING ERRCODE = 'P0002';
  END IF;

  -- Strictly release ONLY items currently in 'reserved' state (repeated calls are safe no-ops)
  FOR v_item IN
    SELECT * FROM public.order_items
    WHERE order_id = p_order_id AND inventory_state = 'reserved'
    ORDER BY id ASC
    FOR UPDATE
  LOOP
    IF v_item.print_size_id IS NOT NULL THEN
      PERFORM public.release_inventory_reservation(NULL, v_item.print_size_id, v_item.quantity);
    ELSIF v_item.artwork_id IS NOT NULL THEN
      PERFORM public.release_inventory_reservation(v_item.artwork_id, NULL, v_item.quantity);
    END IF;

    UPDATE public.order_items
      SET inventory_state = 'released'
      WHERE id = v_item.id;

    v_released_count := v_released_count + 1;
  END LOOP;

  IF p_new_order_status IS NOT NULL AND v_order.status <> p_new_order_status THEN
    UPDATE public.orders
      SET status = p_new_order_status,
          cancelled_at = CASE WHEN p_new_order_status = 'cancelled' THEN COALESCE(cancelled_at, NOW()) ELSE cancelled_at END
      WHERE id = p_order_id;

    INSERT INTO public.order_status_history (order_id, previous_status, new_status, note)
    VALUES (p_order_id, v_order.status, p_new_order_status, 'Transactional inventory release');
  END IF;

  RETURN v_released_count;
END;
$$;

REVOKE ALL ON FUNCTION public.release_order_inventory(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.release_order_inventory(UUID, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.confirm_order_inventory_sale(p_order_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order public.orders;
  v_item RECORD;
  v_confirmed_count INTEGER := 0;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id USING ERRCODE = 'P0002';
  END IF;

  -- Strictly confirm ONLY items currently in 'reserved' state (repeated calls cannot double-count)
  FOR v_item IN
    SELECT * FROM public.order_items
    WHERE order_id = p_order_id AND inventory_state = 'reserved'
    ORDER BY id ASC
    FOR UPDATE
  LOOP
    IF v_item.print_size_id IS NOT NULL THEN
      PERFORM public.confirm_inventory_sale(NULL, v_item.print_size_id, v_item.quantity);
    ELSIF v_item.artwork_id IS NOT NULL THEN
      PERFORM public.confirm_inventory_sale(v_item.artwork_id, NULL, v_item.quantity);
    END IF;

    UPDATE public.order_items
      SET inventory_state = 'sold'
      WHERE id = v_item.id;

    v_confirmed_count := v_confirmed_count + 1;
  END LOOP;

  RETURN v_confirmed_count;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_order_inventory_sale(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.confirm_order_inventory_sale(UUID) TO service_role;

-- Replace batch expiry cleanup to use idempotent release_order_inventory()
CREATE OR REPLACE FUNCTION public.expire_unpaid_order_reservations(p_batch_limit INTEGER DEFAULT 100)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order RECORD;
  v_expired_count INTEGER := 0;
BEGIN
  FOR v_order IN
    SELECT id
    FROM public.orders
    WHERE status = 'pending_payment'
      AND expires_at IS NOT NULL
      AND expires_at < NOW()
    ORDER BY expires_at ASC
    LIMIT GREATEST(1, p_batch_limit)
    FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM public.release_order_inventory(v_order.id, 'cancelled');
    v_expired_count := v_expired_count + 1;
  END LOOP;

  RETURN v_expired_count;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_unpaid_order_reservations(INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.expire_unpaid_order_reservations(INTEGER) TO service_role;

-- 4. Payment & Refund Integrity Hardening
-- Enforce at most ONE captured/refunded payment per order
CREATE UNIQUE INDEX IF NOT EXISTS payments_single_captured_per_order_uidx
  ON public.payments (order_id)
  WHERE status IN ('captured', 'partially_refunded', 'refunded', 'refund_pending');

-- Tighten refund guard: disallow new refunds on an already fully-'refunded' payment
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

  IF v_payment.status NOT IN ('captured', 'partially_refunded', 'refund_pending') THEN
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

-- 5. Shipments & Historical Record Anti-Delete Hardening
DROP POLICY IF EXISTS shipments_admin_all ON public.shipments;
REVOKE DELETE ON public.shipments FROM authenticated;

CREATE POLICY shipments_admin_select ON public.shipments
  FOR SELECT TO authenticated
  USING (public.is_artist_admin());

CREATE POLICY shipments_admin_insert ON public.shipments
  FOR INSERT TO authenticated
  WITH CHECK (public.is_artist_admin());

CREATE POLICY shipments_admin_update ON public.shipments
  FOR UPDATE TO authenticated
  USING (public.is_artist_admin())
  WITH CHECK (public.is_artist_admin());

-- Enforce append-only immutability on audit_logs & order_status_history and preserve financial records
CREATE OR REPLACE FUNCTION public.prevent_immutable_history_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% on table % is prohibited to preserve historical integrity', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_history_mutation();

CREATE TRIGGER trg_order_status_history_immutable
  BEFORE UPDATE OR DELETE ON public.order_status_history
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_history_mutation();

CREATE TRIGGER trg_orders_prevent_delete
  BEFORE DELETE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_history_mutation();

CREATE TRIGGER trg_payments_prevent_delete
  BEFORE DELETE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_history_mutation();

CREATE TRIGGER trg_payment_refunds_prevent_delete
  BEFORE DELETE ON public.payment_refunds
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_history_mutation();

CREATE TRIGGER trg_shipments_prevent_delete
  BEFORE DELETE ON public.shipments
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_history_mutation();
