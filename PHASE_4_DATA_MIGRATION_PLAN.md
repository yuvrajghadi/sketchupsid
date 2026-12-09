# Sid's Artverse — Phase 4 Data Migration & Rollback Plan

**Objective:** Migrate all existing studio data (`localStorage` + `src/data/seedData.ts` + `public/artworks/*`) into the reconciled PostgreSQL Commerce Schema (`paise`, separated artist/studio identity, inventory rows, normalized customer inquiries, and storage derivatives) with **zero data loss, zero silent overwrites, zero duplicate rows, and full reversibility**.

---

## 1. Local Provider Preservation (`VITE_DATA_PROVIDER=local|supabase`)

- Keep [storageService.ts](file:///c:/webdevelopement/theartist/src/services/storageService.ts) intact behind an asynchronous repository provider boundary (`VITE_DATA_PROVIDER`).
- `local` remains the active provider during offline development, Vitest unit tests, and pre-cutover verification.
- `supabase` is enabled for production only after dry-run parity checks, negative RLS tests, and explicit client approval pass.

---

## 2. Exact Field Mapping & Conversion Rules

### 2.1 Monetary Conversion (`INR` -> `paise BIGINT`)
- Conversion factor: **`1 INR = 100 paise`** (`BigInt(Math.round(inr)) * 100n`).
- If `basePriceINR`, `widthInches`, `heightInches`, or `depthInches` on any custom/imported record is missing or undefined, store SQL **`NULL`** — never silently coerce an unknown dimension or price to `0`.
- For framing quotation parity, preserve exact integer calculations (`Math.ceil(perimeterFeet)` and per-line `Math.round()` semantics) before scaling INR totals to integer paise.

### 2.2 Artist & Studio Identity Normalization (`studio_settings`)
| Source (`ArtistSettings` / `seedData.ts`) | Target (`studio_settings` column) | Canonical Value |
|---|---|---|
| `settings.displayArtistName` | `artist_name` & `display_artist_name` | `"Siddhesh Gaonkar"` |
| `settings.artistName` | `studio_name` | `"Sid's Artverse"` |
| `settings.studioTitle` | `studio_title` | `"Siddhesh Gaonkar · Virar, Maharashtra, India"` |
| `settings.tagline` / `settings.heroHeadline` | `tagline` / `hero_headline` | `"Where imagination becomes art."` |
| Editorial narrative fields | `artist_biography`, `artist_philosophy`, `painting_techniques`, `exhibition_info`, `email`, `instagram_url`, `location`, `whatsapp_number` | Preserved verbatim (Data URL portrait uploaded to storage -> `artist_portrait_path`) |
| `MATBOARD_RATE_PER_SQFT_INR` (`120`) | `mat_price_per_sqft_paise` | `12000` (`₹120.00/sq.ft`) |
| `GLAZING_OPTIONS` ([pricing.ts](file:///c:/webdevelopement/theartist/src/utils/pricing.ts)) | `glazing_rates` (`JSONB`) | Preserved IDs (`none`: `0`, `clear-acrylic`: `15000`, `museum-glass`: `32000` paise/sq.ft) |
| Tax, Shipping, COD, Checkout gate | `tax_configuration`, `shipping_configuration`, `cod_configuration`, `checkout_enabled` | Unapproved -> `{"approved":false}` & **`checkout_enabled = false`** |

### 2.3 Artwork & Print Edition Mapping (`artworks`, `artwork_print_sizes`, `inventory`)
- Preserve `id` -> `artworks.legacy_id` (`art-sketchupsid-shivaji`, etc.), `slug`, `title`, `description`, `provenance`, `medium`, `category`, `year`, `width_inches`, `height_inches`, `depth_inches`, `is_stretched_canvas`, `is_provisional`, `featured -> is_featured`, and original catalogue order -> `sort_order`.
- Normalize `artworks.artist_name` to **`"Siddhesh Gaonkar"`**.
- Convert `basePriceINR` (`25000`) -> `base_price_paise` (`2500000`).
- Map `status`:
  - `'available'` -> `availability_status = 'available'` + `inventory` (`tracking_mode = 'unique_original'`, provisional `quantity_available = 1` pending artist confirmation).
  - `'sold'` -> `availability_status = 'sold'` + `inventory` (`tracking_mode = 'unique_original'`, `quantity_available = 0`, `quantity_sold = 1`).
  - `'print_edition'` -> `availability_status = 'available'` + child rows in `artwork_print_sizes` preserving `code` (`'print-sm'`, `'print-md'`, `'print-lg'`), dimensions, `price_paise = priceINR * 100`, `edition_limit = NULL` (until artist confirms edition caps), and corresponding `inventory` row per `print_size_id` (`tracking_mode = 'limited_edition'` or `'unlimited_commission'` per artist confirmation).

### 2.4 Frame Profile Mapping (`frame_profiles`)
- Preserve `id` -> `legacy_id` (`frame-natural-oak`, etc.) and unique `sku` (`OAK-NAT-03`, etc.) so shared framing URLs (`?customize=frame&frame=frame-natural-oak`) remain valid.
- Map all visual attributes required by Canvas/Three.js renderers: `style`, `border_width_inches`, `depth_inches`, `primary_color_hex`, `secondary_color_hex`, `grain_pattern`, `is_floater`, `compatible_with_canvas`, `description`, plus new `material` and `finish` fields populated non-destructively from existing style/grain metadata.
- Convert `pricePerRunningFootINR` -> `price_per_running_foot_paise` (`* 100`).

### 2.5 Journal & Inquiry Mapping
- **Journal (`art_gallery_journal_v1` -> `journal_entries`):** Preserve `legacy_id`, `slug`, `title`, `excerpt`, `content`, `tags`, `status` (`draft` | `published`), `published_at`, `created_at`, `updated_at`. Any Base64 Data URL in `coverImageUrl` is decoded & uploaded into `journal-media` bucket -> `cover_image_path`.
- **Inquiries (`art_gallery_leads_v1` -> `customers`, `customer_inquiries`, `inquiry_framing_configs`):**
  - Create/match `customers` row per legacy lead (`auth_user_id = NULL`, normalized E.164/digit `phone`, optional `email`).
  - Map `inquiryType`: `'acquisition'` -> `'custom_framing'` (if `selectedFrameSKU !== 'UNFRAMED'`) or `'artwork'`; `'commission_or_print'` -> `'commission'`.
  - Generate `inquiry_number` (e.g. `MIG-INQ-<legacy_id>`) and set `legacy_id` for idempotency.
  - Snapshot full `PriceBreakdown` + selected frame/mat/glazing/print configuration into `inquiry_framing_configs.configuration_snapshot` (`JSONB`) and `estimated_total_paise = totalPriceINR * 100` (NULL if bespoke commission `0` where pricing is discussed with artist).

---

## 3. Artwork Image Migration & Derivative Pipeline

1. **Master Preservation (`artwork-originals` bucket):** Upload all 13 active raster files from `public/artworks/` (including untouched `5.24 MB` `20261206_111834.jpg`) plus any Admin Data URL uploads as original files without cropping or overwriting. (`image4.jpeg` unreferenced in seed data awaits artist instruction.)
2. **Public Derivatives (`artwork-display` & `artwork-thumbnails`):** Generate aspect-ratio-locked WebP + JPEG fallback derivatives (`display`: max `1800px` longest edge `< 350 KB`; `thumb`: max `720px` longest edge `< 90 KB`) preserving exact `natural_width` and `natural_height`.
3. Link paths in `artwork_images` (`original_path`, `display_path`, `thumbnail_path`, `alt_text`, `sort_order`).

---

## 4. Migration Execution Sequence & Conflict Resolution

1. **Pre-Migration Backup Export:** Export full browser `localStorage` snapshot (`art_gallery_*_v1`) as timestamped JSON (`sids-artverse-local-backup-YYYYMMDD-HHMM.json`) and tag current Git HEAD.
2. **Dry-Run Seed Script (`migrate-seed-to-supabase --dry-run`):** Report planned inserts, paise conversions, and derivative sizes without mutating database state.
3. **Database Migration Apply & Seed Commit:** Apply Phase 4.1A SQL schema migrations + run idempotent seed upsert keyed by `legacy_id` (`ON CONFLICT (legacy_id) DO NOTHING`).
4. **Admin Browser-Local Import Wizard (Dry-Run + Diff UI):**
   - When Siddhesh logs into `/admin`, compare local browser entries against PostgreSQL by `legacy_id`, `slug`, and `sku`.
   - Never silently overwrite existing DB rows or browser-local edits: display conflicts side-by-side (`Keep DB`, `Import New as Copy`, or `Apply Explicit Update`).
   - Record migration actions in `audit_logs`.
5. **Verification Gate:** Verify row counts, non-null paise invariants (`SELECT count(*) WHERE ...`), framing quote parity, image HTTP `200` loads, and public/admin E2E flows before flipping `VITE_DATA_PROVIDER=supabase`.

---

## 5. Rollback Procedure

| Failure Scenario | Immediate Action | Data Integrity Guarantee |
|---|---|---|
| **Provider cutover regression discovered in UI** | Switch `VITE_DATA_PROVIDER=local` or rollback Vercel deployment to prior release | Pre-migration `localStorage` keys & JSON backup remain untouched |
| **Migration script partial failure / corrupt batch** | Run transaction rollback or restore Supabase Pro daily DB snapshot + re-verify dry-run diff | Zero duplicate rows due to `legacy_id` & `slug` unique constraints |
| **Broken/distorted image derivative** | Originals preserved verbatim in private `artwork-originals`; regenerate derivatives and update `display_path`/`thumbnail_path` | Original client artwork pixels never altered |
