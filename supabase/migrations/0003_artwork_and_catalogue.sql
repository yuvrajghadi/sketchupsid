-- ============================================================================
-- Sid's Artverse — Phase 4.1A Migration 0003
-- Artworks, Artwork Images, Print Editions & Studio Journal
-- ============================================================================

-- 1. Master Artwork Catalogue
-- Unknown dimensions and base_price_paise remain NULL (never coerced to 0).
-- artist_name preserves individual artist attribution ('Siddhesh Gaonkar').
CREATE TABLE public.artworks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id TEXT UNIQUE NULL,
  slug TEXT UNIQUE NOT NULL CHECK (char_length(trim(slug)) > 0),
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
  availability_status TEXT NOT NULL DEFAULT 'available' CHECK (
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

-- 2. Artwork Images (private archival originals + public web derivatives)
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

-- 3. Print Editions tracked independently from original paintings
-- code preserves URL identifiers such as 'print-sm', 'print-md', 'print-lg'.
CREATE TABLE public.artwork_print_sizes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  artwork_id UUID NOT NULL REFERENCES public.artworks(id) ON DELETE CASCADE,
  code TEXT NOT NULL CHECK (char_length(trim(code)) > 0),
  label TEXT NOT NULL CHECK (char_length(trim(label)) > 0),
  width_inches NUMERIC(8,2) NOT NULL CHECK (width_inches > 0),
  height_inches NUMERIC(8,2) NOT NULL CHECK (height_inches > 0),
  price_paise BIGINT NOT NULL CHECK (price_paise >= 0),
  edition_limit INTEGER NULL CHECK (edition_limit IS NULL OR edition_limit >= 1),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Studio Journal Entries (draft isolation enforced via RLS)
CREATE TABLE public.journal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id TEXT UNIQUE NULL,
  slug TEXT UNIQUE NOT NULL CHECK (char_length(trim(slug)) > 0),
  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  excerpt TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL CHECK (char_length(trim(content)) > 0),
  tags TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  cover_image_path TEXT NULL,
  published_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
