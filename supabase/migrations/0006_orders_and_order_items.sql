-- ============================================================================
-- Sid's Artverse — Phase 4.1A Migration 0006
-- Orders, Order Items, Framing Snapshots & Order Status History
-- ============================================================================

-- 1. Orders (order status, payment status, fulfillment status strictly separated)
-- customer_id uses ON DELETE RESTRICT to protect financial history.
CREATE TABLE public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number TEXT UNIQUE NOT NULL CHECK (char_length(trim(order_number)) > 0),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN (
    'pending_payment', 'placed', 'confirmed', 'preparing',
    'ready_to_ship', 'shipped', 'delivered',
    'cancelled', 'rejected', 'on_hold'
  )),
  payment_status TEXT NOT NULL CHECK (payment_status IN (
    'unpaid', 'pending_online', 'authorized', 'captured', 'failed',
    'pending_cod', 'collected', 'cod_failed',
    'refund_pending', 'partially_refunded', 'refunded'
  )),
  fulfillment_status TEXT NOT NULL DEFAULT 'unfulfilled' CHECK (
    fulfillment_status IN ('unfulfilled', 'preparing', 'ready_to_ship', 'shipped', 'delivered', 'returned')
  ),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('online', 'cod')),
  currency_code TEXT NOT NULL DEFAULT 'INR' CHECK (currency_code = 'INR'),
  subtotal_paise BIGINT NOT NULL CHECK (subtotal_paise >= 0),
  discount_paise BIGINT NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  tax_paise BIGINT NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  shipping_paise BIGINT NOT NULL DEFAULT 0 CHECK (shipping_paise >= 0),
  cod_fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (cod_fee_paise >= 0),
  total_paise BIGINT NOT NULL CHECK (total_paise >= 0),
  customer_note TEXT NULL,
  admin_note TEXT NULL,
  address_snapshot JSONB NOT NULL,
  guest_access_token_hash TEXT NULL,
  expires_at TIMESTAMPTZ NULL,
  confirmed_at TIMESTAMPTZ NULL,
  cancelled_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT orders_total_math_chk CHECK (
    total_paise = subtotal_paise - discount_paise + tax_paise + shipping_paise + cod_fee_paise
  )
);

-- Link inquiries converted into formal orders without cascade-deleting inquiries
ALTER TABLE public.customer_inquiries
  ADD CONSTRAINT customer_inquiries_converted_order_fk
  FOREIGN KEY (converted_order_id) REFERENCES public.orders(id) ON DELETE SET NULL;

-- 2. Immutable Order Items
CREATE TABLE public.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  artwork_id UUID NULL REFERENCES public.artworks(id) ON DELETE SET NULL,
  print_size_id UUID NULL REFERENCES public.artwork_print_sizes(id) ON DELETE SET NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('original', 'print_edition', 'commission')),
  title_snapshot TEXT NOT NULL CHECK (char_length(trim(title_snapshot)) > 0),
  description_snapshot TEXT NULL,
  sku_snapshot TEXT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_paise BIGINT NOT NULL CHECK (unit_price_paise >= 0),
  framing_price_paise BIGINT NOT NULL DEFAULT 0 CHECK (framing_price_paise >= 0),
  item_total_paise BIGINT NOT NULL CHECK (item_total_paise >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT order_items_total_chk CHECK (
    item_total_paise = (unit_price_paise + framing_price_paise) * quantity
  )
);

-- 3. Immutable Order Framing Configuration Snapshots
CREATE TABLE public.order_framing_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id UUID NOT NULL UNIQUE REFERENCES public.order_items(id) ON DELETE RESTRICT,
  frame_profile_id UUID NULL REFERENCES public.frame_profiles(id) ON DELETE SET NULL,
  configuration_snapshot JSONB NOT NULL,
  artwork_width_inches NUMERIC(8,2) NULL CHECK (artwork_width_inches IS NULL OR artwork_width_inches > 0),
  artwork_height_inches NUMERIC(8,2) NULL CHECK (artwork_height_inches IS NULL OR artwork_height_inches > 0),
  mat_width_inches NUMERIC(8,2) NULL CHECK (mat_width_inches IS NULL OR mat_width_inches >= 0),
  mat_color TEXT NULL,
  glazing_type TEXT NULL,
  frame_cost_paise BIGINT NOT NULL DEFAULT 0 CHECK (frame_cost_paise >= 0),
  mat_cost_paise BIGINT NOT NULL DEFAULT 0 CHECK (mat_cost_paise >= 0),
  glazing_cost_paise BIGINT NOT NULL DEFAULT 0 CHECK (glazing_cost_paise >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Append-Only Order Status Audit Trail
CREATE TABLE public.order_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  previous_status TEXT NULL,
  new_status TEXT NOT NULL,
  changed_by UUID NULL,
  note TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
