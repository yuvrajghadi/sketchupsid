-- ============================================================================
-- Sid's Artverse — Phase 4.1A Migration 0008
-- Shipments, Shipment Events & Append-Only Operational Audit Logs
-- ============================================================================

-- 1. Shipments (provider-neutral structure for manual dispatch and future courier adapters)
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

-- 2. Shipment Tracking Events
CREATE TABLE public.shipment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID NOT NULL REFERENCES public.shipments(id) ON DELETE RESTRICT,
  provider_event_id TEXT NULL,
  status TEXT NOT NULL,
  description TEXT NULL,
  event_time TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Operational Audit Logs (never store credentials, raw tokens, or unnecessary PII)
CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID NULL,
  action TEXT NOT NULL CHECK (char_length(trim(action)) > 0),
  entity_type TEXT NOT NULL CHECK (char_length(trim(entity_type)) > 0),
  entity_id UUID NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
