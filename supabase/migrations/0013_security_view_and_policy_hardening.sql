-- ============================================================================
-- Sid's Artverse — Phase 4.3C.1 Migration 0013
-- Security Remediation: SECURITY INVOKER Views, Private Schema Helper Relocation,
-- RLS InitPlan Optimization, and Non-Lockout Admin MFA (AAL2) Support
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Eliminate SECURITY DEFINER Views via Strict Public-Only Projection Tables
-- ----------------------------------------------------------------------------
-- Rationale:
--   Base tables public.artwork_images (contains private original_path) and
--   public.studio_settings (contains internal tax/shipping/cod_configuration)
--   must remain strictly inaccessible to anon and non-admin authenticated roles.
--   Instead of SECURITY DEFINER views bypassing base-table RLS, maintain two
--   read-only public projection tables containing ZERO sensitive columns,
--   synchronized via SECURITY DEFINER triggers from the admin-gated base tables,
--   and convert public_artwork_images & public_studio_settings to SECURITY INVOKER.

CREATE TABLE IF NOT EXISTS public.public_artwork_image_catalogue (
  id UUID PRIMARY KEY REFERENCES public.artwork_images(id) ON DELETE CASCADE,
  artwork_id UUID NOT NULL REFERENCES public.artworks(id) ON DELETE CASCADE,
  display_path TEXT NULL,
  thumbnail_path TEXT NULL,
  alt_text TEXT NULL,
  natural_width INTEGER NULL CHECK (natural_width IS NULL OR natural_width > 0),
  natural_height INTEGER NULL CHECK (natural_height IS NULL OR natural_height > 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS public_artwork_image_catalogue_artwork_sort_idx
  ON public.public_artwork_image_catalogue (artwork_id, sort_order ASC);

ALTER TABLE public.public_artwork_image_catalogue ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.public_artwork_image_catalogue FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.public_artwork_image_catalogue TO anon, authenticated;
GRANT ALL ON public.public_artwork_image_catalogue TO service_role;

DROP POLICY IF EXISTS public_artwork_image_catalogue_public_select
  ON public.public_artwork_image_catalogue;
CREATE POLICY public_artwork_image_catalogue_public_select
  ON public.public_artwork_image_catalogue
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.artworks a
      WHERE a.id = artwork_id
        AND a.is_archived = FALSE
    )
  );

CREATE OR REPLACE FUNCTION public.sync_public_artwork_image_catalogue()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.public_artwork_image_catalogue WHERE id = OLD.id;
    RETURN OLD;
  END IF;

  INSERT INTO public.public_artwork_image_catalogue (
    id, artwork_id, display_path, thumbnail_path, alt_text,
    natural_width, natural_height, sort_order, created_at
  ) VALUES (
    NEW.id, NEW.artwork_id, NEW.display_path, NEW.thumbnail_path, NEW.alt_text,
    NEW.natural_width, NEW.natural_height, NEW.sort_order, NEW.created_at
  )
  ON CONFLICT (id) DO UPDATE SET
    artwork_id = EXCLUDED.artwork_id,
    display_path = EXCLUDED.display_path,
    thumbnail_path = EXCLUDED.thumbnail_path,
    alt_text = EXCLUDED.alt_text,
    natural_width = EXCLUDED.natural_width,
    natural_height = EXCLUDED.natural_height,
    sort_order = EXCLUDED.sort_order;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_public_artwork_image_catalogue() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_public_artwork_image_catalogue() TO service_role;

DROP TRIGGER IF EXISTS trg_sync_public_artwork_image_catalogue ON public.artwork_images;
CREATE TRIGGER trg_sync_public_artwork_image_catalogue
  AFTER INSERT OR UPDATE OR DELETE ON public.artwork_images
  FOR EACH ROW EXECUTE FUNCTION public.sync_public_artwork_image_catalogue();

-- Idempotent backfill of existing non-sensitive artwork image metadata
INSERT INTO public.public_artwork_image_catalogue (
  id, artwork_id, display_path, thumbnail_path, alt_text,
  natural_width, natural_height, sort_order, created_at
)
SELECT
  ai.id, ai.artwork_id, ai.display_path, ai.thumbnail_path, ai.alt_text,
  ai.natural_width, ai.natural_height, ai.sort_order, ai.created_at
FROM public.artwork_images ai
ON CONFLICT (id) DO UPDATE SET
  artwork_id = EXCLUDED.artwork_id,
  display_path = EXCLUDED.display_path,
  thumbnail_path = EXCLUDED.thumbnail_path,
  alt_text = EXCLUDED.alt_text,
  natural_width = EXCLUDED.natural_width,
  natural_height = EXCLUDED.natural_height,
  sort_order = EXCLUDED.sort_order;

-- Public-only projection table for studio_settings (excludes tax/shipping/cod_configuration)
CREATE TABLE IF NOT EXISTS public.public_studio_profile (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1) REFERENCES public.studio_settings(id) ON DELETE CASCADE,
  studio_name TEXT NOT NULL,
  artist_name TEXT NOT NULL,
  display_artist_name TEXT NOT NULL,
  studio_title TEXT NOT NULL,
  tagline TEXT NOT NULL,
  hero_headline TEXT NOT NULL,
  artist_biography TEXT NOT NULL,
  artist_philosophy TEXT NOT NULL,
  painting_techniques TEXT NOT NULL,
  exhibition_info TEXT NOT NULL,
  artist_portrait_path TEXT NOT NULL,
  whatsapp_number TEXT NULL,
  email TEXT NOT NULL,
  instagram_url TEXT NOT NULL,
  location TEXT NOT NULL,
  currency_code TEXT NOT NULL CHECK (currency_code = 'INR'),
  mat_price_per_sqft_paise BIGINT NOT NULL CHECK (mat_price_per_sqft_paise >= 0),
  glazing_rates JSONB NOT NULL,
  checkout_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.public_studio_profile ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.public_studio_profile FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.public_studio_profile TO anon, authenticated;
GRANT ALL ON public.public_studio_profile TO service_role;

DROP POLICY IF EXISTS public_studio_profile_public_select ON public.public_studio_profile;
CREATE POLICY public_studio_profile_public_select
  ON public.public_studio_profile
  FOR SELECT TO anon, authenticated
  USING (id = 1);

CREATE OR REPLACE FUNCTION public.sync_public_studio_profile()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.public_studio_profile WHERE id = OLD.id;
    RETURN OLD;
  END IF;

  INSERT INTO public.public_studio_profile (
    id, studio_name, artist_name, display_artist_name, studio_title,
    tagline, hero_headline, artist_biography, artist_philosophy,
    painting_techniques, exhibition_info, artist_portrait_path,
    whatsapp_number, email, instagram_url, location,
    currency_code, mat_price_per_sqft_paise, glazing_rates,
    checkout_enabled, updated_at
  ) VALUES (
    NEW.id, NEW.studio_name, NEW.artist_name, NEW.display_artist_name, NEW.studio_title,
    NEW.tagline, NEW.hero_headline, NEW.artist_biography, NEW.artist_philosophy,
    NEW.painting_techniques, NEW.exhibition_info, NEW.artist_portrait_path,
    NEW.whatsapp_number, NEW.email, NEW.instagram_url, NEW.location,
    NEW.currency_code, NEW.mat_price_per_sqft_paise, NEW.glazing_rates,
    NEW.checkout_enabled, NEW.updated_at
  )
  ON CONFLICT (id) DO UPDATE SET
    studio_name = EXCLUDED.studio_name,
    artist_name = EXCLUDED.artist_name,
    display_artist_name = EXCLUDED.display_artist_name,
    studio_title = EXCLUDED.studio_title,
    tagline = EXCLUDED.tagline,
    hero_headline = EXCLUDED.hero_headline,
    artist_biography = EXCLUDED.artist_biography,
    artist_philosophy = EXCLUDED.artist_philosophy,
    painting_techniques = EXCLUDED.painting_techniques,
    exhibition_info = EXCLUDED.exhibition_info,
    artist_portrait_path = EXCLUDED.artist_portrait_path,
    whatsapp_number = EXCLUDED.whatsapp_number,
    email = EXCLUDED.email,
    instagram_url = EXCLUDED.instagram_url,
    location = EXCLUDED.location,
    currency_code = EXCLUDED.currency_code,
    mat_price_per_sqft_paise = EXCLUDED.mat_price_per_sqft_paise,
    glazing_rates = EXCLUDED.glazing_rates,
    checkout_enabled = EXCLUDED.checkout_enabled,
    updated_at = EXCLUDED.updated_at;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_public_studio_profile() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_public_studio_profile() TO service_role;

DROP TRIGGER IF EXISTS trg_sync_public_studio_profile ON public.studio_settings;
CREATE TRIGGER trg_sync_public_studio_profile
  AFTER INSERT OR UPDATE OR DELETE ON public.studio_settings
  FOR EACH ROW EXECUTE FUNCTION public.sync_public_studio_profile();

-- Idempotent backfill of existing singleton studio_settings row
INSERT INTO public.public_studio_profile (
  id, studio_name, artist_name, display_artist_name, studio_title,
  tagline, hero_headline, artist_biography, artist_philosophy,
  painting_techniques, exhibition_info, artist_portrait_path,
  whatsapp_number, email, instagram_url, location,
  currency_code, mat_price_per_sqft_paise, glazing_rates,
  checkout_enabled, updated_at
)
SELECT
  s.id, s.studio_name, s.artist_name, s.display_artist_name, s.studio_title,
  s.tagline, s.hero_headline, s.artist_biography, s.artist_philosophy,
  s.painting_techniques, s.exhibition_info, s.artist_portrait_path,
  s.whatsapp_number, s.email, s.instagram_url, s.location,
  s.currency_code, s.mat_price_per_sqft_paise, s.glazing_rates,
  s.checkout_enabled, s.updated_at
FROM public.studio_settings s
WHERE s.id = 1
ON CONFLICT (id) DO UPDATE SET
  studio_name = EXCLUDED.studio_name,
  artist_name = EXCLUDED.artist_name,
  display_artist_name = EXCLUDED.display_artist_name,
  studio_title = EXCLUDED.studio_title,
  tagline = EXCLUDED.tagline,
  hero_headline = EXCLUDED.hero_headline,
  artist_biography = EXCLUDED.artist_biography,
  artist_philosophy = EXCLUDED.artist_philosophy,
  painting_techniques = EXCLUDED.painting_techniques,
  exhibition_info = EXCLUDED.exhibition_info,
  artist_portrait_path = EXCLUDED.artist_portrait_path,
  whatsapp_number = EXCLUDED.whatsapp_number,
  email = EXCLUDED.email,
  instagram_url = EXCLUDED.instagram_url,
  location = EXCLUDED.location,
  currency_code = EXCLUDED.currency_code,
  mat_price_per_sqft_paise = EXCLUDED.mat_price_per_sqft_paise,
  glazing_rates = EXCLUDED.glazing_rates,
  checkout_enabled = EXCLUDED.checkout_enabled,
  updated_at = EXCLUDED.updated_at;

-- Recreate both public views with explicit security_invoker = true
CREATE OR REPLACE VIEW public.public_artwork_images
WITH (security_invoker = true) AS
SELECT
  pai.id,
  pai.artwork_id,
  pai.display_path,
  pai.thumbnail_path,
  pai.alt_text,
  pai.natural_width,
  pai.natural_height,
  pai.sort_order,
  pai.created_at
FROM public.public_artwork_image_catalogue pai
JOIN public.artworks a ON a.id = pai.artwork_id
WHERE a.is_archived = FALSE;

REVOKE ALL ON public.public_artwork_images FROM PUBLIC;
GRANT SELECT ON public.public_artwork_images TO anon, authenticated, service_role;

CREATE OR REPLACE VIEW public.public_studio_settings
WITH (security_invoker = true) AS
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
FROM public.public_studio_profile
WHERE id = 1;

REVOKE ALL ON public.public_studio_settings FROM PUBLIC;
GRANT SELECT ON public.public_studio_settings TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Relocate current_customer_id() to Non-Exposed private Schema & Optimize Helpers
-- ----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

-- Internal RLS helper removed from PostgREST-exposed public schema
CREATE OR REPLACE FUNCTION private.current_customer_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT id
  FROM public.customers
  WHERE auth_user_id = (SELECT auth.uid())
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION private.current_customer_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.current_customer_id() TO authenticated, service_role;

-- Update all 9 RLS policies referencing public.current_customer_id() before dropping it
ALTER POLICY customer_addresses_own_all ON public.customer_addresses
  USING (customer_id = (SELECT private.current_customer_id()))
  WITH CHECK (customer_id = (SELECT private.current_customer_id()));

ALTER POLICY orders_customer_select ON public.orders
  USING (customer_id = (SELECT private.current_customer_id()));

ALTER POLICY order_items_customer_select ON public.order_items
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_id AND o.customer_id = (SELECT private.current_customer_id())
    )
  );

ALTER POLICY order_framing_configs_customer_select ON public.order_framing_configs
  USING (
    EXISTS (
      SELECT 1 FROM public.order_items oi
      JOIN public.orders o ON o.id = oi.order_id
      WHERE oi.id = order_item_id AND o.customer_id = (SELECT private.current_customer_id())
    )
  );

ALTER POLICY order_status_history_customer_select ON public.order_status_history
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_id AND o.customer_id = (SELECT private.current_customer_id())
    )
  );

ALTER POLICY payments_customer_select ON public.payments
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_id AND o.customer_id = (SELECT private.current_customer_id())
    )
  );

ALTER POLICY payment_refunds_customer_select ON public.payment_refunds
  USING (
    EXISTS (
      SELECT 1 FROM public.payments p
      JOIN public.orders o ON o.id = p.order_id
      WHERE p.id = payment_id AND o.customer_id = (SELECT private.current_customer_id())
    )
  );

ALTER POLICY shipments_customer_select ON public.shipments
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_id AND o.customer_id = (SELECT private.current_customer_id())
    )
  );

ALTER POLICY shipment_events_customer_select ON public.shipment_events
  USING (
    EXISTS (
      SELECT 1 FROM public.shipments s
      JOIN public.orders o ON o.id = s.order_id
      WHERE s.id = shipment_id AND o.customer_id = (SELECT private.current_customer_id())
    )
  );

DROP FUNCTION IF EXISTS public.current_customer_id();

-- Preserve public.is_artist_admin() (called by src/services/authService.ts) with initplan optimization
CREATE OR REPLACE FUNCTION public.is_artist_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin_users
    WHERE id = (SELECT auth.uid())
      AND is_active = TRUE
      AND role = 'artist_admin'
  );
$$;

REVOKE ALL ON FUNCTION public.is_artist_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_artist_admin() TO authenticated, service_role;

-- Non-lockout AAL2 helper for sensitive admin mutations & Edge Functions once MFA is enrolled
CREATE OR REPLACE FUNCTION public.is_artist_admin_aal2()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_artist_admin()
    AND COALESCE((SELECT auth.jwt() ->> 'aal'), '') = 'aal2';
$$;

REVOKE ALL ON FUNCTION public.is_artist_admin_aal2() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_artist_admin_aal2() TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. RLS Initialization Plan Optimization (auth_rls_initplan)
-- ----------------------------------------------------------------------------
ALTER POLICY admin_users_self_select ON public.admin_users
  USING (id = (SELECT auth.uid()) AND public.is_artist_admin());

ALTER POLICY customers_own_select ON public.customers
  USING (auth_user_id = (SELECT auth.uid()));

-- Restrict trigger function execution privileges from PUBLIC/anon (defense in depth)
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.enforce_refund_within_captured_limit() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enforce_refund_within_captured_limit() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.validate_order_item_consistency() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_order_item_consistency() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.prevent_immutable_history_mutation() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prevent_immutable_history_mutation() TO authenticated, service_role;
