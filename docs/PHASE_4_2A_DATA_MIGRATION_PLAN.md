# Sid's Artverse — Phase 4.2A: Data Migration Preparation Plan

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Status:** Preparation Document Only (No data migrated during Phase 4.2A)

---

## 1. Source Storage Keys & Ownership

All browser state eligible for migration resides under two storage modules:

### Active Legacy Keys (`src/services/storageService.ts`)

| Storage Key | Entity / Domain | Seed Source / Notes |
|---|---|---|
| `art_gallery_catalog_v1` | `Artwork[]` (13 seeded artworks + any admin-created artworks) | `SEED_ARTWORKS` (`src/data/seedData.ts`). All 13 seeded items currently carry `isProvisional: true`. |
| `art_gallery_frames_v1` | `FrameMolding[]` (7 seeded frames + custom admin frames) | `SEED_FRAMES` (`src/data/seedData.ts`). Identified by `id` and unique uppercase `sku`. |
| `art_gallery_settings_v1` | `ArtistSettings` singleton | `DEFAULT_ARTIST_SETTINGS` (`artistName: "Sid's Artverse"`, `displayArtistName: "Siddhesh Gaonkar"`). |
| `art_gallery_journal_v1` | `JournalEntry[]` | Initially `[]`; may contain local `draft` and `published` entries authored in Admin. |
| `art_gallery_leads_v1` | `CustomerLead[]` | Customer inquiry captures (`status: 'new' \| 'contacted'`, `inquiryType: 'acquisition' \| 'commission_or_print'`). |

### Client Migration Marker Keys (`src/services/storageService.ts`)
Read-only bookkeeping flags that should **not** be imported into PostgreSQL tables:
- `art_gallery_sketchupsid_v2_public_artworks`
- `art_gallery_sids_artverse_v5_catalog`
- `art_gallery_sketchupsid_v4_artist_profile`
- `art_gallery_sids_artverse_v5_settings`

### Ephemeral UI Session Key (`src/components/quotation/InquiryModal.tsx`)
- `sessionStorage` key `sketchupsid_inquiry_draft_v1` (`name`, `phone`, `email`) — strictly browser-session scoped; **excluded from database migration**.

---

## 2. Dependency Graph & Migration Order

PostgreSQL foreign-key constraints require importing collections in topological dependency order:

1. **Stage 1 — `studio_settings`** (`art_gallery_settings_v1`): Zero external FK dependencies. Maps artist/studio identity, contact metadata, and conservative default commerce flags (`checkout_enabled = false`).
2. **Stage 2 — `frame_profiles`** (`art_gallery_frames_v1`): Required before frame references in leads/orders. Preserves `id` as `legacy_id` or deterministic UUID mapping and `sku` as unique business key.
3. **Stage 3 — `artworks`, `artwork_images`, `artwork_print_sizes`, and `inventory`** (`art_gallery_catalog_v1`):
   - Preserves existing `Artwork.id` in `legacy_id` and `slug` as unique slug.
   - Extracts any `data:image/...` URIs uploaded locally into object storage first; never store large base64 Data URLs in PostgreSQL text columns.
   - Converts `basePriceINR` and `PrintSizeOption.priceINR` through `inrToPaise()` (`* 100` integer `BIGINT`), keeping `NULL` where dimensions or prices are unknown/unpriced (`nullableInrToPaise`).
   - Seeds 1-to-1 `inventory` rows: `unique_original` with capacity `1` (`quantity_available = 1` when `status = 'available'`, `quantity_sold = 1` when `status = 'sold'`).
4. **Stage 4 — `journal_entries`** (`art_gallery_journal_v1`): Preserves `slug`, `status` (`draft` / `published`), `excerpt`, `tags`, and `publishedAt`, uploading any `coverImageUrl` Data URL to cloud storage prior to insert.
5. **Stage 5 — `customers`, `customer_inquiries`, and `inquiry_framing_configs`** (`art_gallery_leads_v1`):
   - Resolves or creates guest `customers` records (`auth_user_id = NULL`) keyed carefully with normalized phone digits + audit flag.
   - Maps `CustomerLead.priceBreakdown` whole-INR values via `inrToPaise()` so historical quoted snapshots remain exact integers (`BIGINT`).
   - Preserves legacy lead `id` for idempotency.

---

## 3. ID Preservation & Duplicate Detection Rules

To allow safe re-runs (idempotent import scripts):

1. **Artworks**: Match by `legacy_id` first, then `slug`. If `artworks.legacy_id` already exists in target PostgreSQL, skip or merge only explicitly flagged changes without overwriting newer server timestamps.
2. **Frames**: Match by normalized uppercase `sku` (`OAK-NAT-03`, etc.). Never create duplicate active frames for the same SKU.
3. **Journal**: Match by `slug` (or `legacy_id`). Drafts stay `status = 'draft'` until explicitly published by Admin.
4. **Studio Settings**: Singleton update anchored on row key / `id`; verify `display_artist_name = 'Siddhesh Gaonkar'` and `studio_title = "Sid's Artverse"` remain distinct.
5. **Inquiries / Leads**: Generate deterministic deduplication fingerprint `(legacy_id)` or `(created_at, normalized_phone, artwork_legacy_id)` so repeated migration exports never duplicate customer leads.

---

## 4. Pre-Import Validation Checklist

Before inserting any exported browser payload into PostgreSQL:

- Reject non-object/corrupted JSON entries (`VALIDATION_ERROR`).
- Validate every artwork price and print size price with `inrToPaise` (`Number.isFinite` and `>= 0` or `NULL`).
- Verify `PrintSizeOption.id` preserves `'print-sm' | 'print-md' | 'print-lg'` codes where present.
- Normalize customer phone numbers to digits and verify length `>= 7` before creating lead/customer rows.
- Verify any `isProvisional === true` record retains `is_provisional = true` on import so unapproved prices are never promoted as confirmed commercial prices automatically.
- Inspect image payloads: upload any `data:image/` strings to object storage (checking MIME magic bytes and size limits) and rewrite to clean CDN/storage URLs before inserting DB rows.

---

## 5. Backup, Dry-Run, and Rollback Strategy

1. **Pre-Migration Backup:**
   - Export all 5 `STORAGE_KEYS` from the artist's browser via a JSON snapshot file (`sketchupsid-local-backup-YYYY-MM-DD.json`) stored securely outside Git.
   - Take a point-in-time PostgreSQL snapshot/branch (e.g., Neon branch or `pg_dump --format=custom`) before running import scripts.
2. **Dry-Run Verification:**
   - Execute migration script with `--dry-run` (rollback transaction at end) to validate counts, foreign keys, paise conversions, image URLs, and duplicate-skip counters.
3. **Post-Import Verification Queries:**
   - Assert artwork count `>= 13` (all seed + custom items accounted for).
   - Assert frame count `>= 7` and every frame SKU exists uniquely.
   - Assert `SUM(base_price_paise)` matches `SUM(basePriceINR) * 100` for imported records.
   - Verify draft journal count matches local draft count and zero drafts appear on public queries.
4. **Rollback Procedure:**
   - Keep `localStorage` fallback adapter operational in read/backup mode until staging/production sign-off.
   - If verification fails during cutover, revert client provider toggle back to `'local'`, restore pre-migration PostgreSQL branch/dump, and inspect discrepancy logs before retrying.
