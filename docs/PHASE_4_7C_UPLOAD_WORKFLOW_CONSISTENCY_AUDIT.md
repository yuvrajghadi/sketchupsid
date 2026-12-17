# Phase 4.7C — Artwork Upload Workflow Consistency Audit

**Project:** Sid's Artverse  
**Workspace:** `C:\webdevelopement\theartist\`  
**Input Audits:**
- `docs/PHASE_4_7A_IMAGE_PROCESSING_RUNTIME_REPORT.md`
- `docs/PHASE_4_7B_BROWSER_IMAGE_PIPELINE_AUDIT.md`
- `docs/PHASE_4_6F_INDEPENDENT_EDITORIAL_STORAGE_VERIFICATION.md`  
**Audit Date:** 2026-12-17  

## Independent Verdict

**CONDITIONAL PASS**

> [!IMPORTANT]
> Core upload security, pre-DB client derivative encoding, canonical UUID object separation, non-destructive replacement ordering (old files retained until DB commits), and retry recovery without duplicate `artworks` rows work cleanly locally (`npx tsc --noEmit` exit `0`, Vitest **`18` files / `154/154` passed**, `npm run build` exit `0`, isolated PostgreSQL `16.11` `PG_EXIT=0`). **CONDITIONAL PASS** reflects two **MEDIUM** cross-network/concurrency consistency gaps (`C-01` lost HTTP response on brand-new creation causing duplicate `artwork_images` rows on retry; `C-02` unguarded concurrent replacement overwriting a sibling admin's upload), one **LOW/MEDIUM** observability gap (`C-03` no automated orphan/drift reconciliation scanner), and **NOT VERIFIED** live Deno Edge Runtime / hosted Storage execution.

---

## 1. Complete Upload & Replacement Lifecycle

```mermaid
flowchart TD
  S1["1. Select File in ArtworkManager"] --> S2["2. Client Validate Magic Bytes, MIME, Extension, <=15 MiB, <=12000px, <=100 MP"]
  S2 --> S3["3. Sequential Canvas Decode & WebP Display (<=1800px, <=2 MiB)"]
  S3 --> S4["4. Sequential Canvas WebP Thumbnail (<=720px, <=300 KB)"]
  S4 --> DBM["Create artworks Row OR Update Existing Artwork Metadata"]
  DBM --> EF["Edge admin-artwork-media: Pre-Body Auth + Admin/AAL2 + Image Verification"]
  EF --> S5["5. Upload Original to artwork-originals (Sequential Batch)"]
  S5 --> S6["6. Upload Display WebP to artwork-public"]
  S6 --> S7["7. Upload Thumbnail WebP to artwork-public"]
  S7 --> S8["8. Insert or Update public.artwork_images Row (+ Sync Public Projection Trigger)"]
  S8 -->|"Replace Only (Post-Commit)"| S9["9. Delete Superseded 3 Objects from Storage"]
  S9 --> S10["10. Refresh Artwork Catalogue in ArtworkManager"]
  S8 -->|"Upload Only"| S10
```

### Step-by-Step Execution Characteristics

| Step | Actor & Location | Concurrency / Order | Retryable? | Irreversible Point |
| --- | --- | --- | --- | --- |
| 1. Select file | `ArtworkManager.handleImageUpload` | Sequential; revokes prior `blob:` preview | Yes | No |
| 2. Validate source | `validateSourceImageFile` + `storagePolicy` | Sequential; runs before DB insert & Storage | Yes | No |
| 3. Display WebP | `imageUtils.ts` `canvasToWebpBlob` | Sequential (`display` first, zeroes canvas) | Yes | No |
| 4. Thumbnail WebP | `imageUtils.ts` `canvasToWebpBlob` | Sequential (`thumb` second, zeroes canvas) | Yes | No |
| 5. Upload original | `uploadBatchWithRollback` (`artwork-originals`) | **Sequential** inside Edge Function | Yes (`upserts=false`, fresh UUID) | **No** (rolled back if step 6/7/8 fails) |
| 6. Upload display | `uploadBatchWithRollback` (`artwork-public`) | **Sequential** | Yes | **No** (rolled back if step 7/8 fails) |
| 7. Upload thumb | `uploadBatchWithRollback` (`artwork-public`) | **Sequential** | Yes | **No** (rolled back if step 8 fails) |
| 8. DB `artwork_images` commit | `artwork_images` `INSERT` or `UPDATE` + `trg_sync_public_artwork_image_catalogue` | Sequential after steps 5–7 | Yes | **Yes** (`COMMIT` makes new paths live publicly via projection trigger) |
| 9. Cleanup old objects | `cleanupUploadedObjects` (replace only) | Runs per bucket after step 8 commits | Safe idempotent `.remove()` | **Yes** (if `.remove()` succeeds, old binary deleted permanently) |
| 10. Reload list | `ArtworkManager.reload()` | `requestIdRef` cancels stale reads | Yes (`Load Retry`) | No |

---

## 2. Failure Scenario Matrix

| Scenario | Database State | Storage State | User-Visible State | Retry Behavior | Orphaned Files? | Existing Artwork Accessible? |
| --- | --- | --- | --- | --- | --- | --- |
| **1. Original upload fails** (`artwork-originals`) | `artworks` row preserved (or updated); zero `artwork_images` change | 0 new files uploaded (`uploadBatchWithRollback` aborts on item 1) | Form stays open in edit mode; `502 Storage upload failed` banner | Safe retry reuses `editingId` + `slug` cleanly; no duplicate `artworks` | None | **Yes** |
| **2. Display upload fails** | Unchanged `artwork_images` | Original rolled back via `cleanupUploadedObjects`; 0 new files (unless rollback `.remove()` also fails -> logged warning) | Form stays open with actionable retry prompt | Safe retry reuses `editingId` + `slug` | None (barring dual Storage outage) | **Yes** |
| **3. Thumbnail upload fails** | Unchanged `artwork_images` | Original + Display rolled back via `cleanupUploadedObjects` | Form stays open with retry prompt | Safe retry reuses `editingId` + `slug` | None (barring dual Storage outage) | **Yes** |
| **4. DB insert/update fails** (`artwork_images`) | Unchanged (`INSERT` or `UPDATE` failed cleanly) | Edge rolls back all 3 newly uploaded files (`cleanupUploadedObjects(newlyUploaded)`) | `500 DB_PERSISTENCE_FAILED` / `DB_UPDATE_FAILED`; form preserved | Safe retry; prior artwork & media intact | None (barring simultaneous Storage `.remove()` failure) | **Yes** |
| **5. Network disconnects after Storage succeeds (before DB)** | Depends on Edge reachability: Edge finishes/fails server-side (`DB` untouched if failed; rolled back if `artwork_images` failed) | If Edge isolate stays alive: either committed cleanly or rolled back cleanly. If Edge isolate dies mid-flight before DB: **up to 3 orphaned files remain** | Client sees `NETWORK_ERROR` in form | Safe if Edge rolled back; **duplicate `artwork_images` row on create retry if DB actually committed** (`C-01`) | Possible if isolate dies mid-flight | **Yes** |
| **6. Browser request times out (`60s` `timeoutMs`)** | Server may still finish DB commit after browser aborts waiting (`post`-abort) | Server commits all 3 files & `artwork_images` if client already sent full body | Browser shows `Upload timed out...` (`NETWORK_ERROR`), keeps form open | On replace: targets same `imageId` cleanly. **On brand-new create: `editingPrimaryImageId` stays `null`, creating a second `artwork_images` row on retry (`C-01`)** | None on replace (replaced); extra image row + 3 files on create (`C-01`) | **Yes** |
| **7. User cancels upload** | None explicit in UI (`P2` UX item); browser closing tab/route triggers unmount abort | Server may finish if payload already uploaded | Navigates away cleanly (`isMountedRef` blocks stale setState) | Next open edits saved artwork | Possible extra primary image if DB committed during unmount | **Yes** |
| **8. Component unmounts mid-upload** | `artworks` row preserved | `uploadAbortControllerRef.current.abort()` fires; no unhandled state warnings | Clean unmount | Edit form can resume later (`Artworks` list reloads from DB) | Same as #6 if unmount happened after Edge received full body | **Yes** |
| **9. User retries interrupted upload** | Single `artworks` row (`wasCreating` already transitioned to `editingId`) | Fresh UUID `imageId` / `nextObjectUuid` uploaded (`upsert: false`) | Completes & closes form cleanly | No duplicate `artworks` row | Only if initial interrupted attempt had already committed `artwork_images` on create (`C-01`) | **Yes** |
| **10. Cleanup fails (during rollback)** | DB failed/rolled back cleanly | Unremoved failed-upload files remain in Storage; logged via `console.error('[artwork-storage] rollback cleanup partial failure', ...)` | User receives `502` / `500`; no secret exposure | Manual / future reconciliation needed for leftover failed-batch objects | **Yes (untracked Storage orphans)** | **Yes** |
| **11. Replacement succeeds, old cleanup fails** | DB `artwork_images` updated cleanly to `nextPaths`; `ARTWORK_IMAGE_REPLACED` audit row records `cleanupWarnings` | New 3 files live; **old 3 files remain in Storage** | Currently **user is NOT shown `cleanupWarnings` for artworks** (`SupabaseStorageRepository.replaceArtworkMedia` drops `cleanupWarnings` and form closes normally) | **No manual Retry Cleanup UI for artworks** (unlike Journal/Settings) (`C-03`) | **Yes (3 orphaned superseded objects recorded in `audit_logs`)** | **Yes (uses new image)** |
| **12. Two admins replace simultaneously** | Admin B's unconditional `.eq('id', imageId)` overwrites Admin A's paths (**last-writer-wins without optimistic lock**) | Admin A deleted initial 3 files; Admin B tries deleting initial 3 files (no-op); **Admin A's 3 uploaded files become orphaned** | Both receive `200`; Admin A sees stale preview until refresh | Neither blocked (`C-02`) | **Yes (3 orphaned files from Admin A)** | **Yes (shows Admin B's image)** |
| **13. DB response lost after successful update** | `artwork_images` committed cleanly | New 3 files live, old 3 deleted cleanly | Client sees `NETWORK_ERROR` (`FunctionsFetchError`) after 200 lost in transit | On replace: safe idempotent re-replace. **On create: client lacks `editingPrimaryImageId` and inserts duplicate `artwork_images` row on retry (`C-01`)** | Create retry duplicates `artwork_images` row (`C-01`) | **Yes** |

---

## 3. Consistency, Idempotency & Concurrency Findings

### `C-01` — MEDIUM — Brand-New Creation Retry Can Duplicate `artwork_images` After Lost HTTP `200` / Client Timeout
- **Locations:**
  - `src/components/admin/ArtworkManager.tsx` (lines 327–376)
  - `supabase/functions/_shared/artworkStorageWorkflow.ts` (lines 275–316)
  - `supabase/migrations/0003_artwork_and_catalogue.sql` (lines 37–48)
- **Root Cause:**
  1. `ArtworkManager` sets `editingId = saved.id` immediately after `provider.artworks.create()`, preventing duplicate `artworks` rows cleanly on retry.
  2. However, `editingPrimaryImageId` is set **only** after `provider.storage.uploadArtworkMedia()` resolves (`line 358`).
  3. On `catch (uploadErr)` (`line 368`), `ArtworkManager` calls `await reload()`, which refreshes `artworks` state asynchronously **without updating `editingPrimaryImageId` or `editingInitialImageUrl`** in the open form.
  4. If the server actually committed `artwork_images` while the HTTP response was lost or client `60s` timeout elapsed, a retry calls `uploadArtworkMedia` a second time instead of `replaceArtworkMedia`, inserting a second `artwork_images` row (`sort_order: 0`) for the same `artwork_id` (`artwork_images` has no unique index on `(artwork_id, sort_order)`).

### `C-02` — MEDIUM — Unchecked Concurrent Replacement Overwrites Sibling Upload & Orphans 3 Storage Objects
- **Locations:**
  - `supabase/functions/_shared/artworkStorageWorkflow.ts` (lines 368–453)
- **Root Cause:** `replaceArtworkMediaWorkflow` reads `existing` and executes `.update({...}).eq('id', imageId)` **without** checking a concurrency predicate such as `.eq('display_path', existing.display_path)` (CAS / optimistic lock) or acquiring a DB row lock (`FOR UPDATE`). Two simultaneous replacements both read `(orig_0, disp_0, thumb_0)`; the second write overwrites the first admin's `artwork_images` paths and attempts deleting `(orig_0, disp_0, thumb_0)`, permanently orphaning the first admin's 3 uploaded Storage objects.
  - **Recommended Remediation:** Add optimistic compare-and-set on `artwork_images` update (`eq('id', imageId).eq('display_path', existing.display_path)` or `SELECT ... FOR UPDATE` inside an atomic DB helper) and fail with `409 CONCURRENT_MODIFICATION` (rolling back the loser's `newlyUploaded` objects cleanly) if the row changed mid-flight.

### `C-03` — LOW / MEDIUM — Missing Reconciliation & Artwork `cleanupWarnings` Observability
- **Locations:**
  - `src/repositories/supabase/supabaseStorageRepository.ts` (lines 191–205)
  - `supabase/functions/_shared/artworkStorageWorkflow.ts` (lines 183–189, 446–458)
- **Findings:**
  1. Unlike `JournalManager` / `SettingsManager` (which display `cleanupWarning` on `409`/failure), `SupabaseStorageRepository.replaceArtworkMedia()` discards `cleanupWarnings` returned by `admin-artwork-media`, and `ArtworkManager` does not surface cleanup warnings or expose a `Retry Cleanup` notice.
  2. **No automated reconciliation exists today** to scan and surface: orphaned `artwork-originals` / `artwork-public` objects missing from `artwork_images` / `journal_entries` / `studio_settings`, broken `artwork_images` rows whose Storage objects are missing (`404`), or failed rollback objects from crashed isolates.
  - **Recommended Safe Reconciliation Strategy:** Do **not** implement blind TTL/prefix deletion. Instead, build an admin-only read-only reconciliation audit report/RPC comparing `storage.objects` (bucket `artwork-public` and `artwork-originals`) against active `artwork_images`, `journal_entries.cover_image_path`, and `studio_settings.artist_portrait_path` (with a generous age grace window e.g. `> 24h` so in-flight uploads are never flagged), requiring explicit admin review before deleting confirmed orphans.

---

## 4. Security Verification

- **Pre-body admin authentication verified:** `admin-artwork-media/index.ts` (lines 98–141) validates `ALLOWED_ORIGIN` CORS, enforces `POST`, and runs `verifyArtistAdminRequest` (`Authorization` Bearer JWT + `is_artist_admin()` + active `public.admin_users` + optional `is_artist_admin_aal2()`) **before** reading/parsing request bodies or calling `storage` APIs.
- **Public projections never expose `original_path`:** `0013_security_view_and_policy_hardening.sql` copies only `id, artwork_id, display_path, thumbnail_path, alt_text, natural_width, natural_height, sort_order, created_at` into `public.public_artwork_image_catalogue` via trigger, queried through `SECURITY INVOKER` `public_artwork_images`. `SupabaseStorageRepository.resolvePublicUrl()` rejects `originals/` and `artwork-originals/`.
- **Strict bucket isolation & canonical paths:** `storagePolicy.ts` (`buildArtworkObjectPaths`) builds UUID-validated paths only (`originals/<artworkId>/<imageId>.<ext>`, `artworks/<artworkId>/<imageId>/display.webp`, `artworks/<artworkId>/<imageId>/thumb.webp`), matching `0014_artwork_storage_setup.sql`.
- **Safe error responses:** Unexpected Storage/DB errors are logged sanitized server-side (`sanitizeErrorForLog`) and returned as generic client messages (`STORAGE_UPLOAD_FAILED`, `DB_PERSISTENCE_FAILED`, `DB_UPDATE_FAILED`, `UNEXPECTED_ERROR`).

---

## 5. Automated Verification Results (Read-Only Execution)

| Check | Command | Exit Code | Exact Result |
| --- | --- | --- | --- |
| TypeScript check | `npx tsc --noEmit` | `0` | Passed (`0` errors) |
| Full Vitest suite | `npm test` (`vitest run`) | `0` | **18 test files passed, 154/154 tests passed** (`0` failed, `0` skipped; Canvas, Storage, and PostgREST clients mocked) |
| Production build | `npm run build` (`tsc -b && vite build`) | `0` | Passed (`2872` modules transformed, `3.51s`) |
| Isolated PostgreSQL `16.11` | `verify_pg16_45f.ps1` | `0` (`PG_EXIT=0`) | `PG_VERSION=PostgreSQL 16.11, compiled by Visual C++ build 1944, 64-bit`; `MIGRATIONS_0001_TO_0017_APPLIED`; SQL suites `01`, `02`, `04`, `05`, `06`, `07`, `08`, `09` plus 4-process guest & idempotency concurrency tests passed; `ALL_45F_PG16_VERIFICATION_PASSED` (legacy suite `03` excluded per baseline policy) |

### Proven vs. Unverified Behavior
- **Proven locally:** Client pre-DB validation, Canvas failure/null/empty/non-WebP rejection, `ArtworkManager` `editingId` retry retention, timeout/abort cancellation, Edge pre-body auth, partial batch rollback, DB insert/update rollback keeping prior artwork intact, and PostgreSQL trigger/RLS enforcement.
- **Unverified (`NOT VERIFIED`):** Live Supabase Edge Runtime isolate behavior (`150s` wall-clock timeout / `256 MB` RAM), live PostgREST + Supabase Storage latency under multi-MB uploads, and real Chromium/Firefox/Safari network drops.

---

## 6. Prioritized Issue Summary

1. **P1 (`C-01` — Medium):** After `uploadArtworkMedia` fails/times out on brand-new creation, hydrate `editingPrimaryImageId` from reloaded `artworks` (or check existing `artwork_images` for `(artwork_id, sort_order=0)` / enforce unique primary constraint or upsert semantics) so retry after a lost `200` does not insert a duplicate `artwork_images` row.
2. **P1 (`C-02` — Medium):** Add optimistic CAS check (`eq('display_path', existing.display_path)` or row lock) to `replaceArtworkMediaWorkflow` and roll back the losing admin's `newlyUploaded` files with `409 CONCURRENT_MODIFICATION`.
3. **P2 (`C-03` — Low/Medium):** Surface `cleanupWarnings` on `replaceArtworkMedia` in `ArtworkManager` cleanly, and design a read-only admin Storage reconciliation audit script/RPC (`>24h` grace window) before production cutover.
