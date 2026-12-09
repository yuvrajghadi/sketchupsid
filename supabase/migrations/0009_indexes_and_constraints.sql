-- ============================================================================
-- Sid's Artverse — Phase 4.1A Migration 0009
-- Performance Indexes & Partial Unique Constraints
-- ============================================================================

-- Customers & Addresses
CREATE INDEX customers_phone_idx ON public.customers (phone);
CREATE INDEX customers_email_idx ON public.customers (lower(email)) WHERE email IS NOT NULL;
CREATE INDEX customer_addresses_customer_idx ON public.customer_addresses (customer_id);
CREATE UNIQUE INDEX customer_addresses_single_default_uidx
  ON public.customer_addresses (customer_id)
  WHERE is_default = TRUE;

-- Artworks, Images, Prints & Journal
CREATE INDEX artworks_public_list_idx
  ON public.artworks (sort_order ASC, created_at DESC)
  WHERE is_archived = FALSE;
CREATE INDEX artworks_availability_idx ON public.artworks (availability_status) WHERE is_archived = FALSE;

CREATE INDEX artwork_images_artwork_sort_idx
  ON public.artwork_images (artwork_id, sort_order ASC);

CREATE UNIQUE INDEX artwork_print_sizes_code_uidx
  ON public.artwork_print_sizes (artwork_id, code);
CREATE INDEX artwork_print_sizes_active_idx
  ON public.artwork_print_sizes (artwork_id, sort_order ASC)
  WHERE is_active = TRUE;

CREATE INDEX journal_published_idx
  ON public.journal_entries (published_at DESC)
  WHERE status = 'published';

-- Frames
CREATE INDEX frame_profiles_active_sort_idx
  ON public.frame_profiles (sort_order ASC)
  WHERE is_active = TRUE;

-- Inventory (strictly one row per artwork OR per print edition)
CREATE UNIQUE INDEX inventory_unique_artwork_uidx
  ON public.inventory (artwork_id)
  WHERE artwork_id IS NOT NULL;
CREATE UNIQUE INDEX inventory_unique_print_uidx
  ON public.inventory (print_size_id)
  WHERE print_size_id IS NOT NULL;

-- Inquiries
CREATE INDEX customer_inquiries_status_created_idx
  ON public.customer_inquiries (status, created_at DESC);
CREATE INDEX customer_inquiries_customer_idx
  ON public.customer_inquiries (customer_id)
  WHERE customer_id IS NOT NULL;
CREATE INDEX customer_inquiries_artwork_idx
  ON public.customer_inquiries (artwork_id)
  WHERE artwork_id IS NOT NULL;
CREATE INDEX inquiry_framing_configs_inquiry_idx
  ON public.inquiry_framing_configs (inquiry_id);

-- Orders & Order Items
CREATE INDEX orders_customer_created_idx ON public.orders (customer_id, created_at DESC);
CREATE INDEX orders_status_payment_idx ON public.orders (status, payment_status);
CREATE INDEX orders_unpaid_expiry_idx
  ON public.orders (expires_at ASC)
  WHERE status = 'pending_payment' AND expires_at IS NOT NULL;

CREATE INDEX order_items_order_idx ON public.order_items (order_id);
CREATE INDEX order_items_artwork_idx ON public.order_items (artwork_id) WHERE artwork_id IS NOT NULL;
CREATE INDEX order_status_history_order_idx ON public.order_status_history (order_id, created_at ASC);

-- Payments & Events
CREATE INDEX payments_order_idx ON public.payments (order_id, created_at DESC);
CREATE UNIQUE INDEX payments_provider_order_uidx
  ON public.payments (provider, provider_order_id)
  WHERE provider_order_id IS NOT NULL;
CREATE UNIQUE INDEX payments_provider_payment_uidx
  ON public.payments (provider, provider_payment_id)
  WHERE provider_payment_id IS NOT NULL;

CREATE UNIQUE INDEX payment_events_provider_event_uidx
  ON public.payment_events (provider, provider_event_id);
CREATE INDEX payment_refunds_payment_idx ON public.payment_refunds (payment_id);

-- Shipments & Audit
CREATE INDEX shipments_order_idx ON public.shipments (order_id);
CREATE INDEX shipments_status_idx ON public.shipments (status);
CREATE UNIQUE INDEX shipment_events_dedup_uidx
  ON public.shipment_events (shipment_id, provider_event_id)
  WHERE provider_event_id IS NOT NULL;
CREATE INDEX shipment_events_shipment_idx ON public.shipment_events (shipment_id, event_time ASC);
CREATE INDEX audit_logs_created_idx ON public.audit_logs (created_at DESC);
CREATE INDEX audit_logs_entity_idx ON public.audit_logs (entity_type, entity_id);
