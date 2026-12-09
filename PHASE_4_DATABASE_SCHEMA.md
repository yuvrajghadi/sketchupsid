# Sid's Artverse — Phase 4 Database Schema, Monetary Boundary & Lifecycle Specification

**Database Engine:** PostgreSQL 15+ (Supabase)  
**Standards:** `UUID` primary keys (`gen_random_uuid()`), UTC `TIMESTAMPTZ`, integer **`BIGINT` paise** (`1 INR = 100 paise`; ₹100.00 = `10000`, ₹1,250.50 = `125050` — zero floating-point money), explicit foreign keys, and immutable historical snapshots.

---

## 1. Entity Relationship Diagram

```mermaid
erDiagram
    ADMIN_USERS ||--o{ AUDIT_LOGS : triggers
    ADMIN_USERS ||--o{ CUSTOMER_INQUIRIES : assigned_to
    ADMIN_USERS ||--o{ PAYMENT_REFUNDS : initiates

    CUSTOMERS ||--o{ CUSTOMER_ADDRESSES : owns
    CUSTOMERS ||--o{ CUSTOMER_INQUIRIES : submits
    CUSTOMERS ||--o{ ORDERS : places

    ARTWORKS ||--o{ ARTWORK_IMAGES : has
    ARTWORKS ||--o{ ARTWORK_PRINT_SIZES : offers
    ARTWORKS ||--o| INVENTORY : tracked_in
    ARTWORK_PRINT_SIZES ||--o| INVENTORY : tracked_in

    ARTWORKS ||--o{ CUSTOMER_INQUIRIES : subject_of
    CUSTOMER_INQUIRIES ||--o{ INQUIRY_FRAMING_CONFIGS : snapshots
    CUSTOMER_INQUIRIES o|--o| ORDERS : converts_to

    ORDERS ||--|{ ORDER_ITEMS : contains
    ORDERS ||--o{ ORDER_STATUS_HISTORY : logs
    ORDERS ||--o{ PAYMENTS : attempts
    ORDERS ||--o{ SHIPMENTS : fulfills

    ORDER_ITEMS ||--o| ORDER_FRAMING_CONFIGS : framed_with
    FRAME_PROFILES ||--o{ ORDER_FRAMING_CONFIGS : referenced_in

    PAYMENTS ||--o{ PAYMENT_EVENTS : receives
    PAYMENTS ||--o{ PAYMENT_REFUNDS : refunds
    SHIPMENTS ||--o{ SHIPMENT_EVENTS : logs
```

---

## 2. Money Conversion & Server Pricing Contract

1. **Integer Paise Representation (`BIGINT`)**:
   - Frontend seed/UI integer INR (`25000` = ₹25,000) maps strictly as `BigInt(inr) * 100` (`2500000` paise).
   - Server/DB paise maps back via `inr = Math.round(Number(paise) / 100)` for whole-rupee portfolio displays, or exact `(Number(paise) / 100)` formatted with 2 decimals only when tax/paise components are present.
2. **Authoritative Pricing Rules (No Formula Change)**:
   - Perimeter (inches / 12): `2 * (ArtWidth + ArtHeight + 4 * effectiveMatWidth + 4 * frameBorderWidth) / 12`.
   - `billed_perimeter_feet = Math.ceil(perimeter_feet)` (0 when unframed).
   - `frame_cost_inr = Math.round(billed_perimeter_feet * frameRateINR)` → `frame_cost_paise = frame_cost_inr * 100`.
   - `mat_cost_inr = effectiveMatWidth > 0 ? Math.round(mat_area_sqft * matRateINR) : 0` → `mat_cost_paise = mat_cost_inr * 100`.
   - `glazing_cost_inr = isFramed && glazingRateINR > 0 ? Math.round(glazing_area_sqft * glazingRateINR) : 0` → `glazing_cost_paise = glazing_cost_inr * 100`.
   - Floater frame override (`is_floater = true`): forces `effectiveMatWidth = 0` (`mat_cost_paise = 0`) and rejects paper works (`!is_stretched_canvas`).
   - Subtotal/Order total: `artwork_or_print_paise + framing_subtotal_paise + tax_paise + shipping_paise + cod_fee_paise - discount_paise` (where unapproved GST, shipping, and COD fields default to `0` or disabled until explicitly configured by the artist).

---

## 3. Complete PostgreSQL DDL Specification

### 3.1 Identity & Customer Tables

```sql
CREATE TABLE public.admin_users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'artist_admin' CHECK (role IN ('artist_admin')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 1 AND 120),
  email TEXT NULL CHECK (email IS NULL OR char_length(email) <= 180),
  phone TEXT NOT NULL CHECK (char_length(regexp_replace(phone, '[^0-9]', '', 'g')) BETWEEN 7 AND 15),
  email_verified_at TIMESTAMPTZ NULL,
  phone_verified_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX customers_phone_idx ON public.customers (phone);
CREATE INDEX customers_email_idx ON public.customers (lower(email)) WHERE email IS NOT NULL;

CREATE TABLE public.customer_addresses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  recipient_name TEXT NOT NULL CHECK (char_length(trim(recipient_name)) BETWEEN 1 AND 120),
  phone TEXT NOT NULL CHECK (char_length(regexp_replace(phone, '[^0-9]', '', 'g')) BETWEEN 7 AND 15),
  address_line_1 TEXT NOT NULL CHECK (char_length(trim(address_line_1)) > 0),
  address_line_2 TEXT NULL,
  landmark TEXT NULL,
  city TEXT NOT NULL CHECK (char_length(trim(city)) > 0),
  state TEXT NOT NULL CHECK (char_length(trim(state)) > 0),
  postal_code TEXT NOT NULL CHECK (char_length(trim(postal_code)) BETWEEN 4 AND 12),
  country_code TEXT NOT NULL DEFAULT 'IN' CHECK (char_length(country_code) = 2),
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX customer_addresses_single_default_idx
  ON public.customer_addresses (customer_id)
  WHERE is_default = TRUE;
```

*Guest Linking Rule:* Guest checkout creates a `customers` row with `auth_user_id = NULL`. Existing guest customers are linked to an authenticated user **only** after verified token/OTP ownership proof — never automatically by raw email or phone match. Order addresses are copied verbatim into `orders.address_snapshot` so later edits to `customer_addresses` never alter historical orders.

---

### 3.2 Artwork, Frames & Studio Settings Tables

Note identity separation: `artworks.artist_name` = `'Siddhesh Gaonkar'` (the person), while `studio_settings.studio_name` = `"Sid's Artverse"`. Unknown dimensions/prices remain `NULL` (never coerced to `0`). `frame_profiles` preserves all visual properties required by 2D Canvas and Three.js renderers alongside `material` and `finish`.

```sql
CREATE TABLE public.artworks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id TEXT UNIQUE NULL,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  description TEXT NULL,
  artist_name TEXT NOT NULL DEFAULT 'Siddhesh Gaonkar',
  provenance TEXT NOT NULL DEFAULT '',
  medium TEXT NULL,
  category TEXT NULL,
  width_inches NUMERIC(8,2) NULL CHECK (width_inches IS NULL OR width_inches > 0),
  height_inches NUMERIC(8,2) NULL CHECK (height_inches IS NULL OR height_inches > 0),
  depth_inches NUMERIC(8,2) NULL CHECK (depth_inches IS NULL OR depth_inches > 0),
  year INTEGER NULL CHECK (year IS NULL OR (year BETWEEN 1900 AND 2100)),
  base_price_paise BIGINT NULL CHECK (base_price_paise IS NULL OR base_price_paise >= 0),
  availability_status TEXT NOT NULL CHECK (
    availability_status IN ('available', 'reserved', 'sold', 'commission_only', 'unavailable')
  ),
  is_stretched_canvas BOOLEAN NOT NULL DEFAULT FALSE,
  is_provisional BOOLEAN NOT NULL DEFAULT TRUE,
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX artworks_public_list_idx
  ON public.artworks (sort_order ASC, created_at DESC)
  WHERE is_archived = FALSE;

CREATE TABLE public.artwork_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  artwork_id UUID NOT NULL REFERENCES public.artworks(id) ON DELETE CASCADE,
  original_path TEXT NULL,
  display_path TEXT NULL,
  thumbnail_path TEXT NULL,
  alt_text TEXT NULL,
  natural_width INTEGER NULL CHECK (natural_width IS NULL OR natural_width > 0),
  natural_height INTEGER NULL CHECK (natural_height IS NULL OR natural_height > 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX artwork_images_artwork_sort_idx
  ON public.artwork_images (artwork_id, sort_order ASC);

CREATE TABLE public.artwork_print_sizes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  artwork_id UUID NOT NULL REFERENCES public.artworks(id) ON DELETE CASCADE,
  code TEXT NOT NULL, -- Preserves legacy codes: 'print-sm', 'print-md', 'print-lg'
  label TEXT NOT NULL,
  width_inches NUMERIC(8,2) NOT NULL CHECK (width_inches > 0),
  height_inches NUMERIC(8,2) NOT NULL CHECK (height_inches > 0),
  price_paise BIGINT NOT NULL CHECK (price_paise >= 0),
  edition_limit INTEGER NULL CHECK (edition_limit IS NULL OR edition_limit >= 1),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (artwork_id, code)
);

CREATE TABLE public.frame_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id TEXT UNIQUE NULL,
  sku TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
  description TEXT NULL,
  style TEXT NOT NULL CHECK (style IN (
    'Canvas Floater', 'Classic Gold', 'Natural Oak',
    'Matte Black', 'Walnut Gallery', 'Ornate Heritage'
  )),
  material TEXT NULL,
  finish TEXT NULL,
  border_width_inches NUMERIC(5,2) NOT NULL CHECK (border_width_inches >= 0.25),
  depth_inches NUMERIC(5,2) NOT NULL CHECK (depth_inches >= 0.25),
  primary_color_hex TEXT NOT NULL CHECK (primary_color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  secondary_color_hex TEXT NOT NULL CHECK (secondary_color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  grain_pattern TEXT NOT NULL CHECK (grain_pattern IN (
    'wood-oak', 'wood-walnut', 'metallic-gold',
    'matte-solid', 'ornate-carved', 'floater-timber'
  )),
  is_floater BOOLEAN NOT NULL DEFAULT FALSE,
  compatible_with_canvas BOOLEAN NOT NULL DEFAULT TRUE,
  price_per_running_foot_paise BIGINT NOT NULL CHECK (price_per_running_foot_paise >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.studio_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  studio_name TEXT NOT NULL DEFAULT 'Sid''s Artverse',
  artist_name TEXT NOT NULL DEFAULT 'Siddhesh Gaonkar',
  display_artist_name TEXT NOT NULL DEFAULT 'Siddhesh Gaonkar',
  studio_title TEXT NOT NULL DEFAULT 'Siddhesh Gaonkar · Virar, Maharashtra, India',
  tagline TEXT NOT NULL DEFAULT 'Where imagination becomes art.',
  hero_headline TEXT NOT NULL DEFAULT 'Where imagination becomes art.',
  artist_biography TEXT NOT NULL,
  artist_philosophy TEXT NOT NULL,
  painting_techniques TEXT NOT NULL,
  exhibition_info TEXT NOT NULL,
  artist_portrait_path TEXT NOT NULL DEFAULT '',
  whatsapp_number TEXT NULL,
  email TEXT NOT NULL DEFAULT '',
  instagram_url TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT 'Virar, Maharashtra, India',
  currency_code TEXT NOT NULL DEFAULT 'INR' CHECK (currency_code = 'INR'),
  mat_price_per_sqft_paise BIGINT NOT NULL DEFAULT 12000 CHECK (mat_price_per_sqft_paise >= 0),
  glazing_rates JSONB NOT NULL DEFAULT '[]'::jsonb,
  tax_configuration JSONB NOT NULL DEFAULT '{"approved":false}'::jsonb,
  shipping_configuration JSONB NOT NULL DEFAULT '{"approved":false}'::jsonb,
  cod_configuration JSONB NOT NULL DEFAULT '{"approved":false,"enabled":false}'::jsonb,
  checkout_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

### 3.3 Inventory Table

Exactly one of `artwork_id` (for unique originals / commission slots) or `print_size_id` (for tracked print editions) must be non-null. Partial unique indexes enforce one inventory row per artwork or per print size, preventing double-selling via `SELECT ... FOR UPDATE` row locking inside checkout/cancel transactions.

```sql
CREATE TABLE public.inventory (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  artwork_id UUID NULL REFERENCES public.artworks(id) ON DELETE CASCADE,
  print_size_id UUID NULL REFERENCES public.artwork_print_sizes(id) ON DELETE CASCADE,
  sku TEXT UNIQUE NULL,
  quantity_available INTEGER NOT NULL DEFAULT 0 CHECK (quantity_available >= 0),
  quantity_reserved INTEGER NOT NULL DEFAULT 0 CHECK (quantity_reserved >= 0),
  quantity_sold INTEGER NOT NULL DEFAULT 0 CHECK (quantity_sold >= 0),
  tracking_mode TEXT NOT NULL CHECK (
    tracking_mode IN ('unique_original', 'limited_edition', 'unlimited_commission')
  ),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT inventory_exactly_one_target CHECK (num_nonnulls(artwork_id, print_size_id) = 1),
  CONSTRAINT inventory_unique_original_cap CHECK (
    tracking_mode <> 'unique_original'
    OR (quantity_available + quantity_reserved + quantity_sold) <= 1
  )
);

CREATE UNIQUE INDEX inventory_unique_artwork_idx ON public.inventory (artwork_id) WHERE artwork_id IS NOT NULL;
CREATE UNIQUE INDEX inventory_unique_print_idx ON public.inventory (print_size_id) WHERE print_size_id IS NOT NULL;
```

---

### 3.4 Inquiry Tables

```sql
CREATE TABLE public.customer_inquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_number TEXT UNIQUE NOT NULL,
  legacy_id TEXT UNIQUE NULL,
  customer_id UUID NULL REFERENCES public.customers(id) ON DELETE SET NULL,
  inquiry_type TEXT NOT NULL CHECK (inquiry_type IN ('artwork', 'custom_framing', 'commission', 'general')),
  artwork_id UUID NULL REFERENCES public.artworks(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (
    status IN ('new', 'contacted', 'awaiting_customer', 'quoted', 'converted', 'closed', 'spam')
  ),
  subject TEXT NULL,
  message TEXT NOT NULL CHECK (char_length(trim(message)) > 0),
  medium_request TEXT NULL,
  requested_width NUMERIC(8,2) NULL,
  requested_height NUMERIC(8,2) NULL,
  source TEXT NOT NULL DEFAULT 'website' CHECK (source IN ('website', 'whatsapp', 'other')),
  converted_order_id UUID NULL, -- FK added after orders table creation
  assigned_to UUID NULL REFERENCES public.admin_users(id) ON DELETE SET NULL,
  internal_notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX inquiries_status_created_idx ON public.customer_inquiries (status, created_at DESC);

CREATE TABLE public.inquiry_framing_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_id UUID NOT NULL REFERENCES public.customer_inquiries(id) ON DELETE CASCADE,
  artwork_id UUID NULL REFERENCES public.artworks(id) ON DELETE SET NULL,
  configuration_snapshot JSONB NOT NULL,
  estimated_total_paise BIGINT NULL CHECK (estimated_total_paise IS NULL OR estimated_total_paise >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

### 3.5 Commerce, Order Items & Framing Snapshots Tables

All historical order items (`order_items`), framing breakdowns (`order_framing_configs`), and customer shipping addresses (`orders.address_snapshot`) are stored as immutable point-in-time snapshots (`ON DELETE RESTRICT` or `SET NULL` on optional catalogue FKs, never deleting order lines when catalogue/frames change).

```sql
CREATE TABLE public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number TEXT UNIQUE NOT NULL,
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
  expires_at TIMESTAMPTZ NULL, -- For pending_payment reservation expiry
  confirmed_at TIMESTAMPTZ NULL,
  cancelled_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.customer_inquiries
  ADD CONSTRAINT inquiries_converted_order_fk
  FOREIGN KEY (converted_order_id) REFERENCES public.orders(id) ON DELETE SET NULL;

CREATE INDEX orders_customer_created_idx ON public.orders (customer_id, created_at DESC);
CREATE INDEX orders_status_idx ON public.orders (status, payment_status);
CREATE INDEX orders_unpaid_expiry_idx ON public.orders (expires_at)
  WHERE status = 'pending_payment' AND expires_at IS NOT NULL;

CREATE TABLE public.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  artwork_id UUID NULL REFERENCES public.artworks(id) ON DELETE SET NULL,
  print_size_id UUID NULL REFERENCES public.artwork_print_sizes(id) ON DELETE SET NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('original', 'print_edition', 'commission')),
  title_snapshot TEXT NOT NULL,
  description_snapshot TEXT NULL,
  sku_snapshot TEXT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_paise BIGINT NOT NULL CHECK (unit_price_paise >= 0),
  framing_price_paise BIGINT NOT NULL DEFAULT 0 CHECK (framing_price_paise >= 0),
  item_total_paise BIGINT NOT NULL CHECK (item_total_paise >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX order_items_order_idx ON public.order_items (order_id);

CREATE TABLE public.order_framing_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id UUID NOT NULL UNIQUE REFERENCES public.order_items(id) ON DELETE CASCADE,
  frame_profile_id UUID NULL REFERENCES public.frame_profiles(id) ON DELETE SET NULL,
  configuration_snapshot JSONB NOT NULL,
  artwork_width_inches NUMERIC(8,2) NULL,
  artwork_height_inches NUMERIC(8,2) NULL,
  mat_width_inches NUMERIC(8,2) NULL,
  mat_color TEXT NULL,
  glazing_type TEXT NULL,
  frame_cost_paise BIGINT NOT NULL DEFAULT 0 CHECK (frame_cost_paise >= 0),
  mat_cost_paise BIGINT NOT NULL DEFAULT 0 CHECK (mat_cost_paise >= 0),
  glazing_cost_paise BIGINT NOT NULL DEFAULT 0 CHECK (glazing_cost_paise >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.order_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  previous_status TEXT NULL,
  new_status TEXT NOT NULL,
  changed_by UUID NULL,
  note TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX order_status_history_order_idx ON public.order_status_history (order_id, created_at ASC);
```

---

### 3.6 Payment, Webhook Events & Refund Tables

```sql
CREATE TABLE public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  provider TEXT NOT NULL CHECK (provider IN ('razorpay', 'cod')),
  provider_order_id TEXT NULL,
  provider_payment_id TEXT NULL,
  payment_method TEXT NOT NULL,
  amount_paise BIGINT NOT NULL CHECK (amount_paise >= 0),
  currency_code TEXT NOT NULL DEFAULT 'INR' CHECK (currency_code = 'INR'),
  status TEXT NOT NULL CHECK (status IN (
    'created', 'pending', 'authorized', 'captured', 'failed',
    'cancelled', 'refund_pending', 'partially_refunded', 'refunded'
  )),
  failure_code TEXT NULL,
  failure_message TEXT NULL,
  paid_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX payments_order_idx ON public.payments (order_id, created_at DESC);
CREATE UNIQUE INDEX payments_provider_order_uidx
  ON public.payments (provider, provider_order_id)
  WHERE provider_order_id IS NOT NULL;

CREATE TABLE public.payment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payment_id UUID NULL REFERENCES public.payments(id) ON DELETE SET NULL,
  payload JSONB NOT NULL,
  processed_at TIMESTAMPTZ NULL,
  processing_status TEXT NOT NULL DEFAULT 'received' CHECK (
    processing_status IN ('received', 'processed', 'ignored_duplicate', 'failed')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, provider_event_id)
);

CREATE TABLE public.payment_refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
  provider_refund_id TEXT NULL UNIQUE,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  reason TEXT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'processed', 'failed')),
  initiated_by UUID NULL REFERENCES public.admin_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

### 3.7 Shipping, Journal & Audit Tables

```sql
CREATE TABLE public.shipments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  provider TEXT NULL,
  provider_shipment_id TEXT NULL,
  tracking_number TEXT NULL,
  tracking_url TEXT NULL,
  shipping_method TEXT NOT NULL DEFAULT 'manual' CHECK (shipping_method IN ('manual', 'integrated')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'ready', 'shipped', 'in_transit',
    'out_for_delivery', 'delivered', 'delivery_failed', 'returned'
  )),
  shipping_cost_paise BIGINT NOT NULL DEFAULT 0 CHECK (shipping_cost_paise >= 0),
  shipped_at TIMESTAMPTZ NULL,
  delivered_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX shipments_order_idx ON public.shipments (order_id);

CREATE TABLE public.shipment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID NOT NULL REFERENCES public.shipments(id) ON DELETE CASCADE,
  provider_event_id TEXT NULL,
  status TEXT NOT NULL,
  description TEXT NULL,
  event_time TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX shipment_events_dedup_idx
  ON public.shipment_events (shipment_id, provider_event_id)
  WHERE provider_event_id IS NOT NULL;

CREATE TABLE public.journal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id TEXT UNIQUE NULL,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  excerpt TEXT NOT NULL CHECK (char_length(trim(excerpt)) > 0),
  content TEXT NOT NULL CHECK (char_length(trim(content)) > 0),
  tags TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  cover_image_path TEXT NULL,
  published_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX journal_published_idx
  ON public.journal_entries (published_at DESC)
  WHERE status = 'published';

CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX audit_logs_created_idx ON public.audit_logs (created_at DESC);
```

---

## 4. Transactional State Machines & Concurrency Guarantees

### 4.1 Order Status State Machine (`orders.status`)
```mermaid
stateDiagram-v2
    [*] --> pending_payment : Online Checkout (reserves stock 10-15m)
    [*] --> placed : COD Eligible Checkout (reserves stock immediately)
    pending_payment --> placed : Verified Payment Webhook (captured)
    pending_payment --> cancelled : Payment Failed / Reservation Expired (releases stock)
    placed --> confirmed : Artist Accepts Order
    placed --> rejected : Artist Rejects Order (triggers refund/release)
    placed --> cancelled : Pre-shipment Cancellation (releases stock)
    confirmed --> preparing : Studio / Framing Prep
    confirmed --> on_hold : Clarification Needed
    on_hold --> confirmed
    preparing --> ready_to_ship : Packed & Insured
    ready_to_ship --> shipped : Courier / Manual Dispatch
    shipped --> delivered : Customer Receipt Confirmed
```

### 4.2 Payment Status Rules (`orders.payment_status` & `payments.status`)
- **Online Payment:** `created` -> `pending` -> `authorized` -> `captured` (webhook-verified ONLY; browser redirect calls `verify-payment-status` which polls/checks authoritative payment state, never trusts redirect query string alone). Revenue metrics include **only** `captured` minus processed `refunded` amounts.
- **COD Payment:** Separate `orders.payment_status` tracks `pending_cod` -> `collected` (verified on courier remittance / artist confirmation) or `cod_failed`. Uncollected COD is excluded from received revenue.
- **Refund Reconciliation Guard:** Server triggers reject refund amounts where `new_refund + SUM(existing_processed_and_pending_refunds) > payment.amount_paise`.

### 4.3 Transactional Inventory Reservation & Overselling Prevention
Checkout runs inside a single PostgreSQL transaction (PL/pgSQL RPC executed by `create-checkout` Edge Function):
1. Lock inventory rows in deterministic order (`ORDER BY inventory.id FOR UPDATE`) to prevent deadlocks and race conditions across concurrent buyers trying to purchase the same `unique_original`.
2. Verify `quantity_available >= requested_qty` (for `unique_original`: `requested_qty = 1` and `artworks.availability_status = 'available'`). If insufficient, abort immediately with `409 Conflict`.
3. Atomically decrement `quantity_available` and increment `quantity_reserved` (and for `unique_original`, optionally mark `artworks.availability_status = 'reserved'`).
4. Set `orders.expires_at = NOW() + INTERVAL '<configurable 10-15 minutes>'` for `pending_payment`.
5. **Scheduled Expiration Job (`pg_cron` / scheduled Edge Function):** Finds `status = 'pending_payment' AND expires_at < NOW()`, marks order `cancelled`, appends `order_status_history`, and atomically releases `quantity_reserved` back to `quantity_available` (restoring `unique_original` back to `'available'`).
6. **Cancellation / Delivery:** Pre-shipment cancellation moves `quantity_reserved -> quantity_available`; `delivered` decrements `quantity_reserved` and increments `quantity_sold` (and marks `artworks.availability_status = 'sold'` for `unique_original`).
