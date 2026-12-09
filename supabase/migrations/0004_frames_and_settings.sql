-- ============================================================================
-- Sid's Artverse — Phase 4.1A Migration 0004
-- Frame Profiles & Singleton Studio Settings
-- ============================================================================

-- 1. Custom Frame Moulding Profiles
-- Retains all geometry, color, and grain attributes needed by 2D Canvas and 3D WebGL visualizers.
CREATE TABLE public.frame_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id TEXT UNIQUE NULL,
  sku TEXT UNIQUE NOT NULL CHECK (char_length(trim(sku)) > 0),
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

-- 2. Singleton Studio & Commerce Configuration
-- Identity separation: studio_name = "Sid's Artverse", artist_name = "Siddhesh Gaonkar".
-- checkout_enabled remains FALSE and policy JSON objects mark approved=false until client sign-off.
CREATE TABLE public.studio_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  studio_name TEXT NOT NULL DEFAULT 'Sid''s Artverse',
  artist_name TEXT NOT NULL DEFAULT 'Siddhesh Gaonkar',
  display_artist_name TEXT NOT NULL DEFAULT 'Siddhesh Gaonkar',
  studio_title TEXT NOT NULL DEFAULT 'Siddhesh Gaonkar · Virar, Maharashtra, India',
  tagline TEXT NOT NULL DEFAULT 'Where imagination becomes art.',
  hero_headline TEXT NOT NULL DEFAULT 'Where imagination becomes art.',
  artist_biography TEXT NOT NULL DEFAULT '',
  artist_philosophy TEXT NOT NULL DEFAULT '',
  painting_techniques TEXT NOT NULL DEFAULT '',
  exhibition_info TEXT NOT NULL DEFAULT '',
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
