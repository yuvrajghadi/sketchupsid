-- ============================================================================
-- Sid's Artverse — Phase 4.1A Migration 0005
-- Inventory & Customer Inquiries
-- ============================================================================

-- 1. Inventory Tracking (independent tracking for originals vs print editions)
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
  CONSTRAINT inventory_single_target_chk CHECK (num_nonnulls(artwork_id, print_size_id) = 1),
  CONSTRAINT inventory_unique_original_cap_chk CHECK (
    tracking_mode <> 'unique_original'
    OR (quantity_available + quantity_reserved + quantity_sold) <= 1
  )
);

-- 2. Customer Inquiries & CRM Tracking
-- converted_order_id FK is attached in 0006 after orders table creation.
CREATE TABLE public.customer_inquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_number TEXT UNIQUE NOT NULL CHECK (char_length(trim(inquiry_number)) > 0),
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
  requested_width NUMERIC(8,2) NULL CHECK (requested_width IS NULL OR requested_width > 0),
  requested_height NUMERIC(8,2) NULL CHECK (requested_height IS NULL OR requested_height > 0),
  source TEXT NOT NULL DEFAULT 'website' CHECK (source IN ('website', 'whatsapp', 'other')),
  converted_order_id UUID NULL,
  assigned_to UUID NULL REFERENCES public.admin_users(id) ON DELETE SET NULL,
  internal_notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Immutable Inquiry Framing Configuration Snapshots
CREATE TABLE public.inquiry_framing_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_id UUID NOT NULL REFERENCES public.customer_inquiries(id) ON DELETE CASCADE,
  artwork_id UUID NULL REFERENCES public.artworks(id) ON DELETE SET NULL,
  configuration_snapshot JSONB NOT NULL,
  estimated_total_paise BIGINT NULL CHECK (estimated_total_paise IS NULL OR estimated_total_paise >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
