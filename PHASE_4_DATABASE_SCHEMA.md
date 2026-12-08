# SKETCHUPSID — Phase 4.0 Proposed Database Schema

**Engine:** PostgreSQL 15+ (via Supabase)  
**Design Principles:**
- Preserve all existing TypeScript field contracts in `src/types/` while normalizing relational links (`print_sizes`, `artwork_images`, `inquiry_framing_configs`).
- Store only minimal required customer PII (`customer_name`, `phone`, optional `email`) on inquiries — no unnecessary personal profiling or tracking tables.
- Represent currency strictly in integer **INR (`INTEGER`)** matching `Math.round()` semantics in [pricing.ts](file:///c:/webdevelopement/theartist/src/utils/pricing.ts).

---

## 1. Entity Relationship Diagram

```mermaid
erDiagram
    ADMIN_USERS ||--o{ AUDIT_LOGS : triggers
    ARTWORKS ||--o{ ARTWORK_IMAGES : owns
    ARTWORKS ||--o{ ARTWORK_PRINT_SIZES : offers
    ARTWORKS ||--o{ CUSTOMER_INQUIRIES : referenced_by
    FRAME_PROFILES ||--o{ INQUIRY_FRAMING_CONFIGS : selected_in
    CUSTOMER_INQUIRIES ||--|| INQUIRY_FRAMING_CONFIGS : includes
    ADMIN_USERS ||--o{ JOURNAL_ENTRIES : authors
    ADMIN_USERS ||--o{ STUDIO_SETTINGS : updates

    ADMIN_USERS {
        uuid id PK "Maps to auth.users.id"
        text email UK
        text display_name
        text role "artist_admin"
        boolean is_active
        timestamptz last_login_at
        timestamptz created_at
    }

    ARTWORKS {
        uuid id PK
        text legacy_id UK "e.g. art-sketchupsid-shivaji"
        text slug UK
        text title
        text artist_name
        text medium
        integer year
        numeric width_inches
        numeric height_inches
        numeric depth_inches
        integer base_price_inr
        text status "available | sold | print_edition"
        boolean is_stretched_canvas
        boolean featured
        text category
        boolean is_provisional
        boolean is_demo
        text description
        text provenance
        integer sort_order
        boolean is_archived
        timestamptz created_at
        timestamptz updated_at
    }

    ARTWORK_IMAGES {
        uuid id PK
        uuid artwork_id FK
        text storage_bucket
        text original_path "Private original file"
        text display_path "Optimized public web JPEG/WebP"
        text thumb_path "Grid/thumbnail WebP/AVIF"
        integer natural_width
        integer natural_height
        text mime_type
        bigint byte_size
        boolean is_primary
        integer sort_order
        timestamptz created_at
    }

    ARTWORK_PRINT_SIZES {
        uuid id PK
        uuid artwork_id FK
        text code "e.g. print-sm, print-md"
        text label
        numeric width_inches
        numeric height_inches
        integer price_inr
        integer sort_order
    }

    FRAME_PROFILES {
        uuid id PK
        text legacy_id UK "e.g. frame-natural-oak"
        text sku UK "e.g. OAK-NAT-03"
        text name
        text style
        numeric border_width_inches
        numeric depth_inches
        integer price_per_running_foot_inr
        text primary_color_hex
        text secondary_color_hex
        text grain_pattern
        boolean is_floater
        boolean compatible_with_canvas
        text description
        boolean is_active
        integer sort_order
        timestamptz created_at
        timestamptz updated_at
    }

    JOURNAL_ENTRIES {
        uuid id PK
        text legacy_id UK
        text slug UK
        text title
        text excerpt
        text content
        text cover_image_path
        text status "draft | published"
        text[] tags
        uuid author_id FK
        timestamptz published_at
        timestamptz created_at
        timestamptz updated_at
    }

    STUDIO_SETTINGS {
        smallint id PK "Singleton row id = 1"
        text artist_name
        text display_artist_name
        text studio_title
        text tagline
        text hero_headline
        text artist_biography
        text artist_philosophy
        text painting_techniques
        text exhibition_info
        text artist_portrait_path
        text whatsapp_number
        text email
        text instagram_url
        text location
        uuid updated_by FK
        timestamptz updated_at
    }

    CUSTOMER_INQUIRIES {
        uuid id PK
        text reference_code UK "e.g. SKP-2026-0001"
        text legacy_id UK
        text inquiry_type "acquisition | commission_or_print"
        uuid artwork_id FK "Nullable for bespoke commissions"
        text artwork_title_snapshot
        text artwork_dimensions_snapshot
        text customer_name
        text phone
        text email "Optional"
        text notes
        integer total_price_inr
        text status "new | contacted | archived"
        timestamptz created_at
        timestamptz updated_at
    }

    INQUIRY_FRAMING_CONFIGS {
        uuid id PK
        uuid inquiry_id FK UK
        uuid frame_profile_id FK "Nullable for unframed"
        text frame_sku_snapshot
        text frame_name_snapshot
        text print_size_label_snapshot
        numeric matboard_width_inches "0 | 1.5 | 2.5"
        text matboard_color_id
        text matboard_color_label
        text glazing_id
        text glazing_label
        integer artwork_base_price_inr
        numeric perimeter_feet
        integer billed_perimeter_feet
        integer frame_cost_inr
        numeric mat_area_sqft
        integer mat_cost_inr
        numeric glazing_area_sqft
        integer glazing_cost_inr
        numeric outer_width_inches
        numeric outer_height_inches
        integer framing_subtotal_inr
        integer total_price_inr
    }

    AUDIT_LOGS {
        uuid id PK
        uuid actor_id FK "Nullable for public inquiry creation"
        text actor_type "artist_admin | public_api | system_migration"
        text action "CREATE | UPDATE | DELETE | PUBLISH | EXPORT_LEADS | LOGIN"
        text entity_table
        text entity_id
        jsonb metadata_summary "Redacted/non-sensitive summary"
        timestamptz created_at
    }
```

---

## 2. Detailed PostgreSQL DDL Specification

### 2.1 `admin_users`
Mapped strictly to `auth.users(id)`. Public registration is disabled; no anonymous or self-service user inserts allowed.
```sql
CREATE TABLE public.admin_users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'artist_admin' CHECK (role IN ('artist_admin')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### 2.2 `artworks` & `artwork_print_sizes`
Preserves every field from `Artwork` ([artwork.ts](file:///c:/webdevelopement/theartist/src/types/artwork.ts)) plus `legacy_id` (ensuring idempotent migration of `art-sketchupsid-*`), `sort_order` (to retain curated exhibition plate order), and `is_archived` soft-delete safety so historical inquiry foreign keys remain intact.
```sql
CREATE TABLE public.artworks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id TEXT UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  artist_name TEXT NOT NULL DEFAULT 'SKETCH_UP_SID',
  medium TEXT NOT NULL,
  year INTEGER NOT NULL CHECK (year BETWEEN 1900 AND 2100),
  width_inches NUMERIC(6,2) NOT NULL CHECK (width_inches >= 1),
  height_inches NUMERIC(6,2) NOT NULL CHECK (height_inches >= 1),
  depth_inches NUMERIC(5,2) NOT NULL DEFAULT 0.75 CHECK (depth_inches >= 0.05),
  base_price_inr INTEGER NOT NULL CHECK (base_price_inr >= 0),
  status TEXT NOT NULL CHECK (status IN ('available', 'sold', 'print_edition')),
  is_stretched_canvas BOOLEAN NOT NULL DEFAULT TRUE,
  featured BOOLEAN NOT NULL DEFAULT FALSE,
  category TEXT,
  is_provisional BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT NOT NULL DEFAULT '',
  provenance TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.artwork_print_sizes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  artwork_id UUID NOT NULL REFERENCES public.artworks(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  label TEXT NOT NULL,
  width_inches NUMERIC(6,2) NOT NULL CHECK (width_inches >= 1),
  height_inches NUMERIC(6,2) NOT NULL CHECK (height_inches >= 1),
  price_inr INTEGER NOT NULL CHECK (price_inr >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (artwork_id, code)
);
```

### 2.3 `artwork_images`
Separates master archival uploads (never overwritten or destructively cropped) from public optimized delivery derivatives (`display_path` for 2D/3D/Lightbox, `thumb_path` for fast gallery grid loading).
```sql
CREATE TABLE public.artwork_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  artwork_id UUID NOT NULL REFERENCES public.artworks(id) ON DELETE CASCADE,
  storage_bucket TEXT NOT NULL DEFAULT 'artwork-media',
  original_path TEXT NOT NULL,
  display_path TEXT NOT NULL,
  thumb_path TEXT NOT NULL,
  natural_width INTEGER NOT NULL CHECK (natural_width > 0),
  natural_height INTEGER NOT NULL CHECK (natural_height > 0),
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  byte_size BIGINT NOT NULL CHECK (byte_size > 0),
  is_primary BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX artwork_images_single_primary_idx
  ON public.artwork_images (artwork_id)
  WHERE is_primary = TRUE;
```

### 2.4 `frame_profiles`
Preserves `FrameMolding` ([framing.ts](file:///c:/webdevelopement/theartist/src/types/framing.ts)). `is_active` supports soft deactivation without breaking past inquiry snapshots.
```sql
CREATE TABLE public.frame_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id TEXT UNIQUE,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
  style TEXT NOT NULL CHECK (style IN (
    'Canvas Floater', 'Classic Gold', 'Natural Oak',
    'Matte Black', 'Walnut Gallery', 'Ornate Heritage'
  )),
  border_width_inches NUMERIC(4,2) NOT NULL CHECK (border_width_inches >= 0.25),
  depth_inches NUMERIC(4,2) NOT NULL CHECK (depth_inches >= 0.25),
  price_per_running_foot_inr INTEGER NOT NULL CHECK (price_per_running_foot_inr >= 0),
  primary_color_hex TEXT NOT NULL CHECK (primary_color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  secondary_color_hex TEXT NOT NULL CHECK (secondary_color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  grain_pattern TEXT NOT NULL CHECK (grain_pattern IN (
    'wood-oak', 'wood-walnut', 'metallic-gold',
    'matte-solid', 'ornate-carved', 'floater-timber'
  )),
  is_floater BOOLEAN NOT NULL DEFAULT FALSE,
  compatible_with_canvas BOOLEAN NOT NULL DEFAULT TRUE,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### 2.5 `journal_entries`
Draft isolation enforced at database RLS level (`status = 'published'` for anonymous reads; full access strictly for `artist_admin`).
```sql
CREATE TABLE public.journal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id TEXT UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  excerpt TEXT NOT NULL CHECK (char_length(trim(excerpt)) > 0),
  content TEXT NOT NULL CHECK (char_length(trim(content)) > 0),
  cover_image_path TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  tags TEXT[] NOT NULL DEFAULT '{}',
  author_id UUID REFERENCES public.admin_users(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX journal_published_idx
  ON public.journal_entries (published_at DESC)
  WHERE status = 'published';
```

### 2.6 `studio_settings`
Singleton configuration row (`id = 1`) preserving all `ArtistSettings` fields ([settings.ts](file:///c:/webdevelopement/theartist/src/types/settings.ts)).
```sql
CREATE TABLE public.studio_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  artist_name TEXT NOT NULL DEFAULT 'SKETCH_UP_SID',
  display_artist_name TEXT NOT NULL DEFAULT 'Siddhesh Gaonkar',
  studio_title TEXT NOT NULL,
  tagline TEXT NOT NULL,
  hero_headline TEXT NOT NULL,
  artist_biography TEXT NOT NULL,
  artist_philosophy TEXT NOT NULL,
  painting_techniques TEXT NOT NULL,
  exhibition_info TEXT NOT NULL,
  artist_portrait_path TEXT NOT NULL DEFAULT '',
  whatsapp_number TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  instagram_url TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL,
  updated_by UUID REFERENCES public.admin_users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### 2.7 `customer_inquiries` & `inquiry_framing_configs`
Splits collector identity/inquiry workflow from immutable quotation/framing snapshots (`PriceBreakdown`), preventing price drift if catalog/frame rates change later.
```sql
CREATE TABLE public.customer_inquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_code TEXT NOT NULL UNIQUE,
  legacy_id TEXT UNIQUE,
  inquiry_type TEXT NOT NULL CHECK (inquiry_type IN ('acquisition', 'commission_or_print')),
  artwork_id UUID REFERENCES public.artworks(id) ON DELETE SET NULL,
  artwork_title_snapshot TEXT NOT NULL,
  artwork_dimensions_snapshot TEXT NOT NULL,
  customer_name TEXT NOT NULL CHECK (char_length(trim(customer_name)) BETWEEN 1 AND 120),
  phone TEXT NOT NULL CHECK (char_length(regexp_replace(phone, '[^0-9]', '', 'g')) >= 7),
  email TEXT NOT NULL DEFAULT '' CHECK (char_length(email) <= 180),
  notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  total_price_inr INTEGER NOT NULL CHECK (total_price_inr >= 0),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.inquiry_framing_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_id UUID NOT NULL UNIQUE REFERENCES public.customer_inquiries(id) ON DELETE CASCADE,
  frame_profile_id UUID REFERENCES public.frame_profiles(id) ON DELETE SET NULL,
  frame_sku_snapshot TEXT NOT NULL DEFAULT 'UNFRAMED',
  frame_name_snapshot TEXT NOT NULL DEFAULT 'No Frame (Unframed)',
  print_size_label_snapshot TEXT,
  matboard_width_inches NUMERIC(3,1) NOT NULL DEFAULT 0 CHECK (matboard_width_inches IN (0, 1.5, 2.5)),
  matboard_color_id TEXT NOT NULL DEFAULT 'museum-white',
  matboard_color_label TEXT NOT NULL DEFAULT 'None',
  glazing_id TEXT NOT NULL DEFAULT 'none' CHECK (glazing_id IN ('none', 'clear-acrylic', 'museum-glass')),
  glazing_label TEXT NOT NULL DEFAULT 'None',
  artwork_base_price_inr INTEGER NOT NULL CHECK (artwork_base_price_inr >= 0),
  perimeter_feet NUMERIC(7,2) NOT NULL CHECK (perimeter_feet >= 0),
  billed_perimeter_feet INTEGER NOT NULL CHECK (billed_perimeter_feet >= 0),
  frame_cost_inr INTEGER NOT NULL CHECK (frame_cost_inr >= 0),
  mat_area_sqft NUMERIC(7,2) NOT NULL CHECK (mat_area_sqft >= 0),
  mat_cost_inr INTEGER NOT NULL CHECK (mat_cost_inr >= 0),
  glazing_area_sqft NUMERIC(7,2) NOT NULL CHECK (glazing_area_sqft >= 0),
  glazing_cost_inr INTEGER NOT NULL CHECK (glazing_cost_inr >= 0),
  outer_width_inches NUMERIC(6,2) NOT NULL CHECK (outer_width_inches >= 0),
  outer_height_inches NUMERIC(6,2) NOT NULL CHECK (outer_height_inches >= 0),
  framing_subtotal_inr INTEGER NOT NULL CHECK (framing_subtotal_inr >= 0),
  total_price_inr INTEGER NOT NULL CHECK (total_price_inr >= 0)
);
```

### 2.8 `audit_logs`
Immutable operational log (never stores raw customer phone/email in log payloads — stores entity IDs & change summaries only).
```sql
CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES public.admin_users(id) ON DELETE SET NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('artist_admin', 'public_api', 'system_migration')),
  action TEXT NOT NULL,
  entity_table TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  metadata_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX audit_logs_created_at_idx ON public.audit_logs (created_at DESC);
```

---

## 3. Row-Level Security (RLS) Matrix

Helper function:
```sql
CREATE OR REPLACE FUNCTION public.is_artist_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_users
    WHERE id = auth.uid() AND is_active = TRUE AND role = 'artist_admin'
  );
$$;
```

| Table | `anon` (Public Visitor) | `authenticated` (`is_artist_admin() = true`) | Service Role (`submit-inquiry` Edge Fn) |
|---|---|---|---|
| `admin_users` | None | `SELECT` own row | Full |
| `artworks` | `SELECT` (`is_archived = false`) | Full CRUD | Full |
| `artwork_print_sizes` | `SELECT` (parent not archived) | Full CRUD | Full |
| `artwork_images` | `SELECT` (parent not archived; reads `display_path`/`thumb_path` only via public view/CDN) | Full CRUD | Full |
| `frame_profiles` | `SELECT` (`is_active = true`) | Full CRUD | Full |
| `journal_entries` | `SELECT` (`status = 'published'`) | Full CRUD (incl. drafts) | Full |
| `studio_settings` | `SELECT` | `SELECT`, `UPDATE` | Full |
| `customer_inquiries` | **NONE (Zero direct read/write)** | `SELECT`, `UPDATE` (`status`) | `INSERT` via server-verified endpoint |
| `inquiry_framing_configs` | **NONE** | `SELECT` | `INSERT` |
| `audit_logs` | **NONE** | `SELECT` (append-only; no delete/update) | `INSERT` |
