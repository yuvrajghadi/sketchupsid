-- ============================================================================
-- Sid's Artverse — Phase 4.1A Migration 0010
-- Row-Level Security (RLS) Policies & Public Projections
-- ============================================================================

-- Enable RLS on ALL 22 tables (fail-closed by default)
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.artworks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.artwork_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.artwork_print_sizes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.journal_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.frame_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_inquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inquiry_framing_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_framing_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Least-privilege table grants (fail-closed + RLS)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

-- Anonymous visitors: SELECT only on public catalogue/frame/journal tables (no PII/orders/payments)
GRANT SELECT ON
  public.artworks,
  public.artwork_print_sizes,
  public.frame_profiles,
  public.journal_entries
TO anon, authenticated;

-- Authenticated customers + admin: table privileges filtered strictly by RLS policies
GRANT SELECT ON
  public.admin_users,
  public.inventory,
  public.inquiry_framing_configs,
  public.order_items,
  public.order_framing_configs,
  public.payments,
  public.payment_events,
  public.payment_refunds
TO authenticated;

GRANT SELECT, INSERT ON
  public.order_status_history,
  public.shipment_events,
  public.audit_logs
TO authenticated;

GRANT SELECT, UPDATE ON public.orders TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.customers,
  public.customer_addresses,
  public.artworks,
  public.artwork_images,
  public.artwork_print_sizes,
  public.frame_profiles,
  public.journal_entries,
  public.studio_settings,
  public.customer_inquiries,
  public.shipments
TO authenticated;

-- ----------------------------------------------------------------------------
-- Explicit Public Read Projections (protecting private admin fields & paths)
-- ----------------------------------------------------------------------------

-- Exposes only non-sensitive public studio settings (keeps tax/cod internal rules gated if desired)
CREATE OR REPLACE VIEW public.public_studio_settings AS
SELECT
  id,
  studio_name,
  artist_name,
  display_artist_name,
  studio_title,
  tagline,
  hero_headline,
  artist_biography,
  artist_philosophy,
  painting_techniques,
  exhibition_info,
  artist_portrait_path,
  whatsapp_number,
  email,
  instagram_url,
  location,
  currency_code,
  mat_price_per_sqft_paise,
  glazing_rates,
  checkout_enabled,
  updated_at
FROM public.studio_settings
WHERE id = 1;

REVOKE ALL ON public.public_studio_settings FROM PUBLIC;
GRANT SELECT ON public.public_studio_settings TO anon, authenticated, service_role;

-- Public artwork image view omits private original_path completely
CREATE OR REPLACE VIEW public.public_artwork_images AS
SELECT
  ai.id,
  ai.artwork_id,
  ai.display_path,
  ai.thumbnail_path,
  ai.alt_text,
  ai.natural_width,
  ai.natural_height,
  ai.sort_order,
  ai.created_at
FROM public.artwork_images ai
JOIN public.artworks a ON a.id = ai.artwork_id
WHERE a.is_archived = FALSE;

REVOKE ALL ON public.public_artwork_images FROM PUBLIC;
GRANT SELECT ON public.public_artwork_images TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 1. admin_users (strictly readable own row by active admin; managed out-of-band)
-- ----------------------------------------------------------------------------
CREATE POLICY admin_users_self_select ON public.admin_users
  FOR SELECT TO authenticated
  USING (id = auth.uid() AND public.is_artist_admin());

-- ----------------------------------------------------------------------------
-- 2. customers & customer_addresses
-- ----------------------------------------------------------------------------
CREATE POLICY customers_own_select ON public.customers
  FOR SELECT TO authenticated
  USING (auth_user_id = auth.uid());

CREATE POLICY customers_admin_all ON public.customers
  FOR ALL TO authenticated
  USING (public.is_artist_admin())
  WITH CHECK (public.is_artist_admin());

CREATE POLICY customer_addresses_own_all ON public.customer_addresses
  FOR ALL TO authenticated
  USING (customer_id = public.current_customer_id())
  WITH CHECK (customer_id = public.current_customer_id());

CREATE POLICY customer_addresses_admin_select ON public.customer_addresses
  FOR SELECT TO authenticated
  USING (public.is_artist_admin());

-- ----------------------------------------------------------------------------
-- 3. Public Catalogue, Frames, Print Sizes & Journal
-- ----------------------------------------------------------------------------
CREATE POLICY artworks_public_select ON public.artworks
  FOR SELECT TO anon, authenticated
  USING (is_archived = FALSE);

CREATE POLICY artworks_admin_all ON public.artworks
  FOR ALL TO authenticated
  USING (public.is_artist_admin())
  WITH CHECK (public.is_artist_admin());

-- Note: public clients should query public.public_artwork_images to exclude original_path;
-- base table requires admin for writes and allows non-archived visibility only for authenticated admin.
CREATE POLICY artwork_images_admin_all ON public.artwork_images
  FOR ALL TO authenticated
  USING (public.is_artist_admin())
  WITH CHECK (public.is_artist_admin());

CREATE POLICY artwork_print_sizes_public_select ON public.artwork_print_sizes
  FOR SELECT TO anon, authenticated
  USING (
    is_active = TRUE
    AND EXISTS (
      SELECT 1 FROM public.artworks a
      WHERE a.id = artwork_id AND a.is_archived = FALSE
    )
  );

CREATE POLICY artwork_print_sizes_admin_all ON public.artwork_print_sizes
  FOR ALL TO authenticated
  USING (public.is_artist_admin())
  WITH CHECK (public.is_artist_admin());

CREATE POLICY frame_profiles_public_select ON public.frame_profiles
  FOR SELECT TO anon, authenticated
  USING (is_active = TRUE);

CREATE POLICY frame_profiles_admin_all ON public.frame_profiles
  FOR ALL TO authenticated
  USING (public.is_artist_admin())
  WITH CHECK (public.is_artist_admin());

CREATE POLICY journal_entries_public_select ON public.journal_entries
  FOR SELECT TO anon, authenticated
  USING (status = 'published');

CREATE POLICY journal_entries_admin_all ON public.journal_entries
  FOR ALL TO authenticated
  USING (public.is_artist_admin())
  WITH CHECK (public.is_artist_admin());

CREATE POLICY studio_settings_admin_all ON public.studio_settings
  FOR ALL TO authenticated
  USING (public.is_artist_admin())
  WITH CHECK (public.is_artist_admin());

-- ----------------------------------------------------------------------------
-- 4. Inventory (mutations strictly via service_role RPCs / admin read)
-- ----------------------------------------------------------------------------
CREATE POLICY inventory_admin_select ON public.inventory
  FOR SELECT TO authenticated
  USING (public.is_artist_admin());

-- ----------------------------------------------------------------------------
-- 5. Inquiries (visitors submit ONLY through rate-limited Edge Function)
-- ----------------------------------------------------------------------------
CREATE POLICY customer_inquiries_admin_all ON public.customer_inquiries
  FOR ALL TO authenticated
  USING (public.is_artist_admin())
  WITH CHECK (public.is_artist_admin());

CREATE POLICY inquiry_framing_configs_admin_select ON public.inquiry_framing_configs
  FOR SELECT TO authenticated
  USING (public.is_artist_admin());

-- ----------------------------------------------------------------------------
-- 6. Orders, Order Items, Framing Snapshots & Order Status History
-- Customers can strictly SELECT their own rows; NEVER INSERT/UPDATE totals/statuses.
-- Guests retrieve authorized summaries strictly via get-guest-order Edge Function.
-- ----------------------------------------------------------------------------
CREATE POLICY orders_customer_select ON public.orders
  FOR SELECT TO authenticated
  USING (customer_id = public.current_customer_id());

CREATE POLICY orders_admin_select_update ON public.orders
  FOR SELECT TO authenticated
  USING (public.is_artist_admin());

CREATE POLICY orders_admin_update ON public.orders
  FOR UPDATE TO authenticated
  USING (public.is_artist_admin())
  WITH CHECK (public.is_artist_admin());

CREATE POLICY order_items_customer_select ON public.order_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_id AND o.customer_id = public.current_customer_id()
    )
  );

CREATE POLICY order_items_admin_select ON public.order_items
  FOR SELECT TO authenticated
  USING (public.is_artist_admin());

CREATE POLICY order_framing_configs_customer_select ON public.order_framing_configs
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.order_items oi
      JOIN public.orders o ON o.id = oi.order_id
      WHERE oi.id = order_item_id AND o.customer_id = public.current_customer_id()
    )
  );

CREATE POLICY order_framing_configs_admin_select ON public.order_framing_configs
  FOR SELECT TO authenticated
  USING (public.is_artist_admin());

-- Append-only history: admin & owning customer SELECT only; inserts performed by Edge Functions / triggers
CREATE POLICY order_status_history_customer_select ON public.order_status_history
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_id AND o.customer_id = public.current_customer_id()
    )
  );

CREATE POLICY order_status_history_admin_select ON public.order_status_history
  FOR SELECT TO authenticated
  USING (public.is_artist_admin());

CREATE POLICY order_status_history_admin_insert ON public.order_status_history
  FOR INSERT TO authenticated
  WITH CHECK (public.is_artist_admin());

-- ----------------------------------------------------------------------------
-- 7. Payments, Events & Refunds
-- ----------------------------------------------------------------------------
CREATE POLICY payments_customer_select ON public.payments
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_id AND o.customer_id = public.current_customer_id()
    )
  );

CREATE POLICY payments_admin_select ON public.payments
  FOR SELECT TO authenticated
  USING (public.is_artist_admin());

-- Webhook events contain gateway payloads and are strictly admin-read / service_role-write
CREATE POLICY payment_events_admin_select ON public.payment_events
  FOR SELECT TO authenticated
  USING (public.is_artist_admin());

CREATE POLICY payment_refunds_customer_select ON public.payment_refunds
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.payments p
      JOIN public.orders o ON o.id = p.order_id
      WHERE p.id = payment_id AND o.customer_id = public.current_customer_id()
    )
  );

CREATE POLICY payment_refunds_admin_select ON public.payment_refunds
  FOR SELECT TO authenticated
  USING (public.is_artist_admin());

-- ----------------------------------------------------------------------------
-- 8. Shipments, Shipment Events & Audit Logs
-- ----------------------------------------------------------------------------
CREATE POLICY shipments_customer_select ON public.shipments
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_id AND o.customer_id = public.current_customer_id()
    )
  );

CREATE POLICY shipments_admin_all ON public.shipments
  FOR ALL TO authenticated
  USING (public.is_artist_admin())
  WITH CHECK (public.is_artist_admin());

CREATE POLICY shipment_events_customer_select ON public.shipment_events
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.shipments s
      JOIN public.orders o ON o.id = s.order_id
      WHERE s.id = shipment_id AND o.customer_id = public.current_customer_id()
    )
  );

CREATE POLICY shipment_events_admin_select_insert ON public.shipment_events
  FOR SELECT TO authenticated
  USING (public.is_artist_admin());

CREATE POLICY shipment_events_admin_insert ON public.shipment_events
  FOR INSERT TO authenticated
  WITH CHECK (public.is_artist_admin());

-- audit_logs is strictly append-only (NO UPDATE/DELETE policy exists)
CREATE POLICY audit_logs_admin_select ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.is_artist_admin());

CREATE POLICY audit_logs_admin_insert ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_artist_admin());

-- ----------------------------------------------------------------------------
-- 9. Supabase Storage Buckets & Object Policies (executed when storage schema exists)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO storage.buckets (id, name, public)
    VALUES
      ('artwork-originals', 'artwork-originals', FALSE),
      ('artwork-display', 'artwork-display', TRUE),
      ('artwork-thumbnails', 'artwork-thumbnails', TRUE),
      ('journal-media', 'journal-media', TRUE),
      ('private-documents', 'private-documents', FALSE)
    ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public;

    -- Public CDN reads strictly for public derivative buckets
    EXECUTE 'DROP POLICY IF EXISTS public_media_read ON storage.objects';
    EXECUTE $p$
      CREATE POLICY public_media_read ON storage.objects
        FOR SELECT TO anon, authenticated
        USING (bucket_id IN ('artwork-display', 'artwork-thumbnails', 'journal-media'))
    $p$;

    -- Artist administrator manages all buckets (including private originals & documents)
    EXECUTE 'DROP POLICY IF EXISTS admin_storage_all ON storage.objects';
    EXECUTE $p$
      CREATE POLICY admin_storage_all ON storage.objects
        FOR ALL TO authenticated
        USING (public.is_artist_admin())
        WITH CHECK (public.is_artist_admin())
    $p$;
  END IF;
END
$$;
