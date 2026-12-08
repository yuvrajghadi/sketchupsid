# SKETCHUPSID — Phase 4.0 Data Migration & Rollback Plan

**Objective:** Migrate all existing studio data (catalog works, frames, artist profile, journal drafts/posts, and any local inquiries) cleanly from `localStorage` and `src/data/seedData.ts` into PostgreSQL + Object Storage with **zero data loss, zero duplicate records, and full rollback safety**.

---

## 1. Data Inventory to Migrate

| Source | Record Count / Keys | Target Table(s) / Bucket | Special Migration Notes |
|---|---|---|---|
| **Seed / Local Artworks** (`SEED_ARTWORKS` + `art_gallery_catalog_v1`) | `13` works + any admin-created customs | `artworks`, `artwork_print_sizes`, `artwork_images` | Ignore Phase 1 `LEGACY_PLACEHOLDER_IDS`; preserve `isProvisional`, `category`, `sort_order` |
| **Artwork Media Assets** (`public/artworks/*` + uploaded `data:image/*` Base64 URLs) | `13` referenced studio files (`20261206_111834.jpg` = 5.24 MB) + inline uploads | Supabase Storage (`artwork-originals`, `artwork-public`) + `artwork_images` | Store original uncropped file intact; generate web derivatives (`display`, `thumb`) preserving aspect ratio |
| **Frame Profiles** (`SEED_FRAMES` + `art_gallery_frames_v1`) | `7` profiles + custom moldings | `frame_profiles` | Preserve `id` -> `legacy_id` and unique `sku` (`FLT-WAL-01`, etc.) so existing URLs (`?frame=frame-natural-oak`) keep working |
| **Artist Settings** (`DEFAULT_ARTIST_SETTINGS` + `art_gallery_settings_v1`) | `1` profile record | `studio_settings` (`id = 1`) | If `artistPortraitUrl` is a Base64 Data URL, extract & upload to storage rather than storing Base64 text in DB |
| **Studio Journal** (`art_gallery_journal_v1`) | Drafts + published entries | `journal_entries` | Preserve `status` (`draft` vs `published`), `created_at`, `published_at`, `tags`, and extract Base64 `coverImageUrl` to storage |
| **Customer Inquiries** (`art_gallery_leads_v1`) | Any leads saved on Admin device | `customer_inquiries`, `inquiry_framing_configs` | Reconcile `selectedFrameSKU` -> `frame_profile_id` and `artworkTitle`/`artworkId` -> `artwork_id` (`NULL` if custom commission) |

---

## 2. Step-by-Step Migration Procedure

### Phase A: Pre-Migration Snapshot Backup (Mandatory)
1. **Export Local Browser State**: Before switching the production toggle off `localStorage`, add an Admin **"Export Full Studio Backup (JSON)"** action (Phase 4.1) capturing all 5 `art_gallery_*_v1` keys with timestamped filename (`sketchupsid-local-backup-YYYYMMDD-HHMM.json`).
2. **Verify Static Assets**: Archive `public/artworks/*` untouched in Git/backup storage prior to derivative generation.

### Phase B: Idempotent Seed & Asset Bootstrap (CLI Script)
1. Provision schema DDL & RLS via versioned SQL migrations (`supabase/migrations/`).
2. Run seed bootstrap script (`scripts/migrate-seed-to-supabase.ts`, **dry-run first**, then commit):
   - Uploads each studio artwork asset to `artwork-originals` (original uncropped file) and generates aspect-locked `display` (max `1800px` WebP/JPEG) + `thumb` (max `720px` WebP/JPEG) in `artwork-public`.
   - Upserts `frame_profiles` keyed by `legacy_id` (`ON CONFLICT (legacy_id) DO NOTHING`).
   - Upserts `artworks` keyed by `legacy_id`, preserving exact URL `slug` values (`chhatrapati-shivaji-maharaj`, etc.) so Phase 3.2 shared URLs never break.
   - Upserts `artwork_print_sizes` keyed by `(artwork_id, code)`.
   - Upserts `studio_settings` singleton (`id = 1`) **only if row does not yet exist**, never overwriting later edits.

### Phase C: Browser `localStorage` → Backend Import Wizard (Admin-Only)
1. When the artist signs in to `/admin` for the first time after backend launch, a non-destructive **"Import Existing Browser Data"** panel scans `art_gallery_*_v1` in that browser (if non-empty and unmigrated).
2. **Dry-Run Preview First**: Displays counts and detects collisions before writing:
   - Matches artworks by `legacy_id` or `slug`. If `art_gallery_catalog_v1` matches untouched seed values, marks as "Already Seeded — Skip"; if custom artworks or modified prices exist, flags them for explicit Admin confirmation ("Import New" vs "Skip Existing").
   - Matches frames by `legacy_id` or `sku` (skip duplicates cleanly).
   - Matches journal entries by `legacy_id` or `slug` (preserves both `draft` and `published` entries + `publishedAt`).
   - Matches leads by `legacy_id` (generating deterministic `reference_code` like `MIG-<legacy_id>` so re-running imports is strictly idempotent).
   - Converts any inline `data:image/*` Base64 Data URLs into real object storage uploads during import.
3. Marks browser migration state only **after** HTTP `200/201` confirmation, and writes a `system_migration` entry to `audit_logs`.

### Phase D: Dual-Mode Transition Flag
- Introduce `VITE_DATA_PROVIDER=local | supabase` (`local` kept intact for automated unit tests and offline local development until Phase 4.4 cutover is verified).
- **Never delete `storageService.ts` prematurely**: retain `localStorage` implementation cleanly behind the repository interface until production verification passes and artist signs off.

---

## 3. Rollback Strategy

| Failure Scenario | Immediate Rollback Action | Data Loss Risk |
|---|---|---|
| **Schema / RLS bug discovered post-migration** | 1. Revert frontend deployment on Vercel to previous Phase 3.5 build (1-click instant rollback) OR flip `VITE_DATA_PROVIDER=local`.<br/>2. Run SQL down-migration on staging/dev or restore Supabase automated daily backup snapshot. | None to existing pre-cutover `localStorage` data (which stays untouched unless manually cleared). |
| **Post-launch inquiry failure on `submit-inquiry`** | Keep collector's WhatsApp URL generation functional as fallback if DB insert fails (surface warning banner + still enable manual WhatsApp contact link so no collector is stranded). | Collector can still reach WhatsApp while Edge Function logs alert. |
| **Corrupted image derivative upload** | Originals reside untouched in private `artwork-originals` bucket — re-run non-destructive derivative generator from original files. | Zero loss of original artwork files. |

---

## 4. Duplicate Prevention Guarantees
1. Unique DB constraints on `artworks(legacy_id)`, `artworks(slug)`, `frame_profiles(legacy_id)`, `frame_profiles(sku)`, `journal_entries(legacy_id)`, `journal_entries(slug)`, and `customer_inquiries(legacy_id)`.
2. All import steps use `ON CONFLICT DO NOTHING` / explicit diff confirmation rather than blind `UPSERT` overwrites.
3. Frame IDs (`frame-natural-oak`, etc.) and artwork slugs are preserved verbatim or mapped via `legacy_id` lookup so bookmarked URL framing configurations (`?customize=frame&frame=frame-natural-oak&mat=1.5`) remain 100% compatible.
