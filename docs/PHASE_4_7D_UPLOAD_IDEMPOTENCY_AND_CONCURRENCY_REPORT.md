# Phase 4.7D — Artwork Upload Idempotency, CAS Concurrency & Cleanup Observability Report

**Project:** Sid's Artverse  
**Workspace:** `C:\webdevelopement\theartist\`  
**Input Audit:** [`docs/PHASE_4_7C_UPLOAD_WORKFLOW_CONSISTENCY_AUDIT.md`](file:///c:/webdevelopement/theartist/docs/PHASE_4_7C_UPLOAD_WORKFLOW_CONSISTENCY_AUDIT.md)  
**Date:** 2026-12-17  

---

## Executive Summary

All three Phase 4.7C findings (**C-01**, **C-02**, **C-03**) have been remediated locally with PostgreSQL database enforcement, Supabase Edge Function atomic workflows, typed repository contracts, and `ArtworkManager` UI integration:

| Finding | Remediation Summary | Verification Level |
| --- | --- | --- |
| **C-01 — Upload Idempotency & Deduplication** | Added `private.artwork_upload_idempotency`, partial unique primary index `artwork_images_primary_sort0_uidx`, `service_role`-only `begin_artwork_upload_idempotency` / `finalize_artwork_upload_idempotency` / `fail_artwork_upload_idempotency` RPCs, canonical SHA-256 payload digest verification, HTTP `200 deduplicated: true` replay / `409 IDEMPOTENCY_CONFLICT` / `409 UPLOAD_IN_PROGRESS` / `409 IDEMPOTENCY_KEY_EXPIRED` / `409 UPLOAD_STATE_INCOMPLETE`, and persistent `idempotencyKey` + cached derivative reuse across retries in [`ArtworkManager.tsx`](file:///c:/webdevelopement/theartist/src/components/admin/ArtworkManager.tsx). | Verified in isolated PG 16.11 (multi-process advisory lock race) + Vitest HTTP/UI tests (mocked Supabase Storage & Auth). |
| **C-02 — Optimistic Replacement Concurrency (CAS)** | Added `version` column to `public.artwork_images`, `public.public_artwork_image_catalogue`, and `public.public_artwork_images` (`security_invoker = true`), implemented `service_role`-only `commit_artwork_image_replacement` (`SELECT ... FOR UPDATE` + `expected_version` / `expected_display_path` CAS check), added pre-upload + commit-time HTTP `409 CONCURRENT_MODIFICATION` enforcement rolling back only losing caller uploads, and wired `ArtworkManager` to refresh stale state on conflict. | Verified in isolated PG 16.11 (4-process simultaneous CAS race: 1 winner `v=2`, 3 rejected `40001`/`exit 3`) + Vitest race/UI tests. |
| **C-03 — Cleanup Observability & Reference-Checked Retry** | Propagated `cleanupWarnings`, `failedCleanupPaths`, and `version` through `replaceArtworkMediaWorkflow`, [`SupabaseStorageRepository`](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseStorageRepository.ts), and [`ArtworkManager.tsx`](file:///c:/webdevelopement/theartist/src/components/admin/ArtworkManager.tsx); added scoped `retry-artwork-cleanup` Edge action backed by `find_referenced_artwork_paths` RPC to clean only unreferenced canonical artwork paths while preserving active files. | Verified in isolated PG 16.11 + Vitest Edge/UI tests (mocked Storage `.remove()`). |

**Important Runtime Scope Boundaries (Local-Only):**
- Hosted Supabase (`medevquytqjeclzzdxzr`) remains unchanged (migrations stop at `0013`; `0018` is local-only).
- Live Deno Edge Runtime, real hosted Storage `.remove()` / object locks, and browser integration against live Supabase Storage remain **NOT VERIFIED** without Docker/Deno or staging deployment.
- `VITE_DATA_PROVIDER` remains `'local'` by default, checkout remains disabled (`checkout_enabled = false`), and `501 IMAGE_ENCODER_UNAVAILABLE` server fail-closed guard remains untouched.

---

## 1. Database Changes — Migration `0018`

Implemented in [`0018_artwork_media_idempotency_and_cas.sql`](file:///c:/webdevelopement/theartist/supabase/migrations/0018_artwork_media_idempotency_and_cas.sql):

1. **Optimistic Version & Primary Image Uniqueness:**
   - Added `version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)` to `public.artwork_images` and `public.public_artwork_image_catalogue`.
   - Updated `public.sync_public_artwork_image_catalogue()` (`SECURITY DEFINER`, `SET search_path = public, pg_temp`, `service_role`-only) and `public.public_artwork_images` view (`WITH (security_invoker = true)`) while preserving `anon`/`authenticated` `SELECT`-only grants.
   - Added `artwork_images_primary_sort0_uidx ON public.artwork_images (artwork_id) WHERE sort_order = 0` to block duplicate primary image rows at PostgreSQL constraint level.
2. **Idempotency Ledger (`private.artwork_upload_idempotency`):**
   - Scoped uniquely by `(admin_user_id, artwork_id, idempotency_key)` with SHA-256 format check (`^[0-9a-f]{64}$`), status check (`in_progress`, `completed`, `failed`), bounded expired-row cleanup (`LIMIT 100 FOR UPDATE SKIP LOCKED`), and `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT ALL TO service_role`.
3. **Service-Role-Only Security RPCs (`SET search_path = pg_catalog, public, private, pg_temp`):**
   - `public.begin_artwork_upload_idempotency(...)`: Acquires `pg_advisory_xact_lock`, enforces payload digest binding, rejects active concurrent attempts (`in_progress`), rejects expired keys (`expired`), detects missing/partial `artwork_images` rows (`incomplete`, resetting status to `failed` rather than returning cached success), reclaims `failed` or stale interrupted `in_progress` attempts, and replays verified complete `artwork_images` rows (`replay`).
   - `public.finalize_artwork_upload_idempotency(...)`: Atomically inserts `public.artwork_images` (`version = 1`) and transitions the locked `private.artwork_upload_idempotency` row to `completed`.
   - `public.fail_artwork_upload_idempotency(...)`: Marks `in_progress` rows matching `(admin_user_id, artwork_id, idempotency_key, payload_hash)` as `failed` upon Storage/DB failure so subsequent retries can reclaim cleanly.
   - `public.commit_artwork_image_replacement(...)`: Locks target `public.artwork_images` row `FOR UPDATE`, validates non-empty `expected_version` and/or `expected_display_path` preconditions, raises `CONCURRENT_MODIFICATION` (`SQLSTATE 40001`) on mismatch, increments `version`, and returns both updated metadata and prior `(old_original_path, old_display_path, old_thumbnail_path)`.
   - `public.find_referenced_artwork_paths(p_paths TEXT[])`: Verifies which candidate paths remain referenced by `public.artwork_images` or `public.public_artwork_image_catalogue` prior to any retry cleanup.

---

## 2. Edge Workflow, HTTP Endpoint & Repository Integration

- [`artworkStorageWorkflow.ts`](file:///c:/webdevelopement/theartist/supabase/functions/_shared/artworkStorageWorkflow.ts):
  - Implemented `computeArtworkUploadPayloadHash` (canonical JSON SHA-256 of `artworkId`, `sortOrder`, normalized `altText`, normalized `declaredMime`, and original/display/thumbnail SHA-256 digests).
  - Updated `uploadArtworkMediaWorkflow` to call `begin_artwork_upload_idempotency` before processing/uploading, return `{ ..., deduplicated: true }` on verified complete replay, and call `fail_artwork_upload_idempotency` plus `cleanupUploadedObjects` on failure.
  - Updated `replaceArtworkMediaWorkflow` to reject stale `expectedVersion`/`expectedDisplayPath` pre-upload (`409 CONCURRENT_MODIFICATION`), commit atomically via `commit_artwork_image_replacement`, roll back only loser Storage objects on `409`, preserve winner files intact, and surface `{ cleanupWarnings, failedCleanupPaths }` from `cleanupUploadedObjectsDetailed`.
  - Added `retryArtworkCleanupWorkflow` validating canonical `artworks/<uuid>/<uuid>/(display|thumb).webp` and `originals/<uuid>/<uuid>.(jpg|png|webp)` paths only, checking `find_referenced_artwork_paths`, skipping still-referenced paths (`skippedReferencedPaths`), and removing only unreferenced objects.
- [`admin-artwork-media/index.ts`](file:///c:/webdevelopement/theartist/supabase/functions/admin-artwork-media/index.ts):
  - Wired `idempotencyKey` (returning `200` on deduplicated replay, `201` on fresh upload), `expectedVersion`/`expectedDisplayPath` on `replace`, and JSON `action: 'retry-artwork-cleanup'` (all gated behind `verifyArtistAdminRequest` + AAL2 when enabled).
- Repository & UI layers:
  - Updated [`artwork.ts`](file:///c:/webdevelopement/theartist/src/types/artwork.ts), [`interfaces.ts`](file:///c:/webdevelopement/theartist/src/repositories/interfaces.ts), [`supabaseMappers.ts`](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseMappers.ts), [`supabaseCoreRepositories.ts`](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts), [`supabaseErrorHelper.ts`](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseErrorHelper.ts), [`supabaseStorageRepository.ts`](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseStorageRepository.ts), and [`ArtworkManager.tsx`](file:///c:/webdevelopement/theartist/src/components/admin/ArtworkManager.tsx).

---

## 3. Verification Results

Executed after all source edits:

| Check | Scope / Kind | Result |
| --- | --- | --- |
| `npx tsc --noEmit` | Full TypeScript type check (`src/` + `supabase/functions/`) | **PASS** (exit `0`) |
| `npm test` (`vitest run`) | All `19` test files including [`phase47dUploadIdempotencyCas.test.tsx`](file:///c:/webdevelopement/theartist/src/utils/__tests__/phase47dUploadIdempotencyCas.test.tsx) | **PASS** (`19` files, `159/159` tests passed; mocked browser Canvas, Storage, and Auth clients) |
| `npm run build` | `tsc -b && vite build` | **PASS** (exit `0`) |
| Isolated PostgreSQL `16.11` | Migrations `0001`–`0018`, SQL suites `01, 02, 04–10`, plus 4-process `psql` concurrency races | **PASS** (`PHASE_4_7D_SQL_TESTS_PASSED`, `UPLOAD_BEGIN_RACE_OUTCOMES=acquired,in_progress,in_progress,in_progress`, `CAS_RACE_EXIT_CODES=0,3,3,3`, `CAS_FINAL_DB_STATE=2\|...`) |

---

## 4. Modified & Created Files

- [`supabase/migrations/0018_artwork_media_idempotency_and_cas.sql`](file:///c:/webdevelopement/theartist/supabase/migrations/0018_artwork_media_idempotency_and_cas.sql)
- [`supabase/tests/10_phase47d_upload_concurrency_tests.sql`](file:///c:/webdevelopement/theartist/supabase/tests/10_phase47d_upload_concurrency_tests.sql)
- [`supabase/functions/_shared/artworkStorageWorkflow.ts`](file:///c:/webdevelopement/theartist/supabase/functions/_shared/artworkStorageWorkflow.ts)
- [`supabase/functions/admin-artwork-media/index.ts`](file:///c:/webdevelopement/theartist/supabase/functions/admin-artwork-media/index.ts)
- [`src/types/artwork.ts`](file:///c:/webdevelopement/theartist/src/types/artwork.ts)
- [`src/repositories/interfaces.ts`](file:///c:/webdevelopement/theartist/src/repositories/interfaces.ts)
- [`src/repositories/supabase/supabaseMappers.ts`](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseMappers.ts)
- [`src/repositories/supabase/supabaseCoreRepositories.ts`](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts)
- [`src/repositories/supabase/supabaseErrorHelper.ts`](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseErrorHelper.ts)
- [`src/repositories/supabase/supabaseStorageRepository.ts`](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseStorageRepository.ts)
- [`src/components/admin/ArtworkManager.tsx`](file:///c:/webdevelopement/theartist/src/components/admin/ArtworkManager.tsx)
- [`src/utils/__tests__/phase47dUploadIdempotencyCas.test.tsx`](file:///c:/webdevelopement/theartist/src/utils/__tests__/phase47dUploadIdempotencyCas.test.tsx)
- [`docs/PHASE_4_7D_UPLOAD_IDEMPOTENCY_AND_CONCURRENCY_REPORT.md`](file:///c:/webdevelopement/theartist/docs/PHASE_4_7D_UPLOAD_IDEMPOTENCY_AND_CONCURRENCY_REPORT.md)
