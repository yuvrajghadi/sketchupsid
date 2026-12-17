# Phase 4.7E — Independent Upload Transaction and Security Verification

**Project:** Sid's Artverse  
**Workspace:** `C:\webdevelopement\theartist\`  
**Audited Scope:** Phase 4.7D (`0018_artwork_media_idempotency_and_cas.sql`, Edge Function workflows, repository layer, `ArtworkManager.tsx`, and test suites `10` + `phase47dUploadIdempotencyCas.test.tsx`)  
**Audit Date:** 2026-12-17  

---

## Independent Verdict

**CONDITIONAL PASS**

> [!IMPORTANT]
> **Verified Core Guarantees:** PostgreSQL transactional atomicity in `finalize_artwork_upload_idempotency` and `commit_artwork_image_replacement`, `pg_advisory_xact_lock` idempotency serialization, partial unique primary-image constraint (`artwork_images_primary_sort0_uidx`), `service_role`-only RPC/table isolation, and canonical reference-checked cleanup all pass independent local inspection, Vitest (`19` files, `159/159`), TypeScript (`tsc --noEmit`), production build (`vite build`), and isolated PostgreSQL `16.11` adversarial role + 4-process concurrency tests.  
> **Reason for CONDITIONAL PASS:** Three **LOW** defense-in-depth / retry-UX edge cases (`NEW-47E-01`–`NEW-47E-03`) remain locally, and **live Deno Edge Runtime, real Supabase Storage `.remove()` / bucket RLS, and hosted Supabase Auth sessions** are **NOT VERIFIED** without Docker/Deno or staging deployment.

---

## 1. Confirmed Fixes vs. New Findings

| Item | Severity | Independent Status | Evidence & Notes |
| --- | --- | --- | --- |
| **C-01 (Upload Idempotency & Deduplication)** | Resolved | **VERIFIED Locally** | `private.artwork_upload_idempotency` scoped by `(admin_user_id, artwork_id, idempotency_key)` with SHA-256 `payload_hash` check, `pg_advisory_xact_lock`, `artwork_images_primary_sort0_uidx` unique index, `begin`/`finalize`/`fail` RPCs, HTTP `200 deduplicated: true` replay, and `ArtworkManager` operation-UUID + cached-derivative reuse. |
| **C-02 (Optimistic CAS Replacement)** | Resolved | **VERIFIED Locally** | `artwork_images.version`, `public_artwork_image_catalogue.version`, `public_artwork_images` (`security_invoker = true`), `SELECT ... FOR UPDATE` + conditional `commit_artwork_image_replacement` raising `CONCURRENT_MODIFICATION` (`40001` / HTTP `409`), loser-only rollback, and UI state refresh on `409`. |
| **C-03 (Cleanup Observability & Safe Retry)** | Resolved | **VERIFIED Locally** | Replacement preserves `200` success when old-object `.remove()` fails, surfaces `cleanupWarnings` and `failedCleanupPaths` through UI banner + `Retry Cleanup`, and enforces canonical path regex + `find_referenced_artwork_paths` server check before removing objects. |
| **`NEW-47E-01`** | **LOW** | New Defect (UI Retry UX) | [`ArtworkManager.tsx`](file:///c:/webdevelopement/theartist/src/components/admin/ArtworkManager.tsx) lines 449 & 522–527: Because `altText: saved.title` contributes to `payloadHash`, editing the artwork title after a failed upload attempt causes retry with the same `idempotencyKey` to hit `409 IDEMPOTENCY_CONFLICT` (`0018` checks `payload_hash` before `failed` status). Unlike `IDEMPOTENCY_KEY_EXPIRED` / `UPLOAD_STATE_INCOMPLETE`, `ArtworkManager` does not rotate the key or prompt re-selection after `IDEMPOTENCY_CONFLICT`. |
| **`NEW-47E-02`** | **LOW** | New Defect (Defense-in-Depth) | [`artworkStorageWorkflow.ts`](file:///c:/webdevelopement/theartist/supabase/functions/_shared/artworkStorageWorkflow.ts) lines 799–800: When HTTP callers omit both `expectedVersion` and `expectedDisplayPath`, `replaceArtworkMediaWorkflow` falls back to server-snapshotted `existing.version` instead of rejecting unversioned replace requests. Also, on retry after lost HTTP `201`/`200` from initial `create()` + `uploadArtworkMedia()`, [`ArtworkManager.tsx`](file:///c:/webdevelopement/theartist/src/components/admin/ArtworkManager.tsx) `update()` hydrates `saved.primaryImageId`, routing retry through unversioned `replaceArtworkMedia` rather than idempotent replay (safe against duplicates, but re-uploads objects cleanly). |
| **`NEW-47E-03`** | **LOW** | New Defect (Version Consistency) | [`supabaseCoreRepositories.ts`](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts) lines 385–394: Direct URL updates in `SupabaseArtworkRepository.update()` mutate `artwork_images.display_path`/`thumbnail_path` without incrementing `version` (caught by `expectedDisplayPath` when provided, not `expectedVersion` alone). |

---

## 2. Database Transaction & Failure-State Analysis

### Transaction Boundaries Verified in [`0018_artwork_media_idempotency_and_cas.sql`](file:///c:/webdevelopement/theartist/supabase/migrations/0018_artwork_media_idempotency_and_cas.sql)

1. **`begin_artwork_upload_idempotency` (lines 118–322):**
   - Bounded expired-row purge uses `LIMIT 100 FOR UPDATE SKIP LOCKED` (`expires_at < NOW() - INTERVAL '1 hour'`).
   - Acquires transaction-scoped `pg_advisory_xact_lock(hashtextextended(p_admin_user_id || ':' || p_artwork_id || ':' || p_idempotency_key, 0))` followed by row lock `FOR UPDATE`.
   - Crucially runs in the Edge Function **outside** the `try { ... } catch { markIdempotencyFailedSafe(); }` block ([`artworkStorageWorkflow.ts`](file:///c:/webdevelopement/theartist/supabase/functions/_shared/artworkStorageWorkflow.ts) lines 400–495 vs. 596–730), so returning `'in_progress'` or `'conflict'` on a concurrent caller **never** mutates the active owner's `'in_progress'` record.
2. **`finalize_artwork_upload_idempotency` (lines 332–425):**
   - Executes **both** `INSERT INTO public.artwork_images` (triggering `trg_sync_public_artwork_image_catalogue`) and `UPDATE private.artwork_upload_idempotency SET status = 'completed'` inside a **single PL/pgSQL transaction**.
   - **Can `artwork_images` commit while idempotency finalization fails?** **No.** Any failure inside `finalize_artwork_upload_idempotency` (including `artwork_images_primary_sort0_uidx` unique violation or `IDEMPOTENCY_STATE_INVALID`) rolls back the entire function call cleanly; the Edge Function then rolls back Storage uploads via `cleanupUploadedObjects` and best-effort marks idempotency `'failed'` via `fail_artwork_upload_idempotency`.
3. **`commit_artwork_image_replacement` (lines 469–578):**
   - Enforces at least one CAS precondition (`check_violation` if both `p_expected_version` and `p_expected_display_path` are NULL/blank).
   - Locks `artwork_images` row `FOR UPDATE`, compares both `version` and `display_path` when supplied, raises `SQLSTATE 40001` (`serialization_failure`) on mismatch, and atomically increments `version = version + 1`.
4. **`find_referenced_artwork_paths` (lines 588–618):**
   - Checks both `public.artwork_images` (`original_path`, `display_path`, `thumbnail_path`) and `public.public_artwork_image_catalogue` (`display_path`, `thumbnail_path`). Called prior to `.remove()` in `retryArtworkCleanupWorkflow`, failing closed with `500 CLEANUP_REF_CHECK_FAILED` on RPC error.

### Complete Failure-State & Recovery Matrix

| Failure Scenario | DB State | Storage State | Caller Outcome / Recovery |
| --- | --- | --- | --- |
| **Upload fails before DB insert** (`imageProcessor` or `uploadBatchWithRollback`) | Idempotency transitioned to `'failed'`; zero `artwork_images` row; `artworks` preserved | Partial uploaded files rolled back | Safe retry reclaims `'failed'` -> `'acquired'` reusing same `idempotencyKey`. |
| **Duplicate primary image (`sort_order = 0`) race** | `artwork_images_primary_sort0_uidx` raises `23505`; idempotency marked `'failed'` | Newly uploaded files rolled back | HTTP `409 ARTWORK_PRIMARY_IMAGE_EXISTS`; existing primary image untouched. |
| **Client timeout / lost HTTP `201` after server commit** | `artwork_images` committed (`v=1`); idempotency `'completed'` | All 3 objects live | Same-key retry via Edge returns `200 deduplicated: true`; UI `update()` sees `saved.primaryImageId` cleanly without duplicate rows. |
| **Retry with changed bytes/title under same key** | `payload_hash` mismatch caught in `begin_artwork_upload_idempotency` | Zero files uploaded or altered | HTTP `409 IDEMPOTENCY_CONFLICT` (`NEW-47E-01` notes title change requires re-selecting file in UI). |
| **Missing/partial `artwork_images` row under `'completed'` key** | `begin_artwork_upload_idempotency` resets status to `'failed'` | No cached success returned | Returns `409 UPLOAD_STATE_INCOMPLETE`; subsequent retry reclaims `'acquired'` cleanly. |
| **Abandoned `'in_progress'` isolate crash** | Stale row reclaimed once `updated_at <= NOW() - 300s` | Orphan files from crashed isolate not referenced by DB | Retry reclaims `'acquired'`, allocates new image UUID, commits clean state. |
| **Expired key (`expires_at <= NOW()`)** | Bounded cleanup (`LIMIT 100 SKIP LOCKED`); active check returns `'expired'` | Zero cached replay | HTTP `409 IDEMPOTENCY_KEY_EXPIRED`; UI generates fresh key for next attempt. |
| **Concurrent CAS replacements (2–4 admins on `v=1`)** | Exactly 1 winner (`v=2`, public view synced); losers raise `40001` | Losers roll back only their own new UUID objects; winner files + DB intact | Winner `200`; losers `409 CONCURRENT_MODIFICATION`; UI calls `reload()` + updates preview cleanly. |
| **Replacement commits, old-object `.remove()` fails** | Updated `artwork_images` (`v=2`) committed & synced | New objects live; old unreferenced objects remain | Edge returns `200` + `cleanupWarnings` + `failedCleanupPaths`; UI shows amber notice + `Retry Cleanup`. |
| **Cleanup retry receives currently active path or non-artwork path** | `find_referenced_artwork_paths` identifies active reference | Non-artwork paths rejected (`400`); active paths skipped (`skippedReferencedPaths`) | Active artwork media cannot be deleted via `retry-artwork-cleanup`. |

---

## 3. Security & Privilege Audit

- **SECURITY DEFINER & Fixed `search_path`:** All five new functions in `0018` (`begin_artwork_upload_idempotency`, `finalize_artwork_upload_idempotency`, `fail_artwork_upload_idempotency`, `commit_artwork_image_replacement`, `find_referenced_artwork_paths`) explicitly set `SECURITY DEFINER SET search_path = pg_catalog, public, private, pg_temp` (or `pg_catalog, public, pg_temp`), and `sync_public_artwork_image_catalogue()` preserves `SECURITY DEFINER SET search_path = public, pg_temp`.
- **Privilege Isolation:**
  - `REVOKE ALL ... FROM PUBLIC, anon, authenticated; GRANT ... TO service_role;` verified cleanly on `private.artwork_upload_idempotency` and all five `0018` RPCs plus `sync_public_artwork_image_catalogue()`.
  - `public.public_artwork_images` retains `WITH (security_invoker = true)` and `GRANT SELECT` to `anon, authenticated, service_role`, exposing zero `original_path` values while exposing `version`.
- **Edge Authorization & Sanitization:**
  - [`admin-artwork-media/index.ts`](file:///c:/webdevelopement/theartist/supabase/functions/admin-artwork-media/index.ts) runs `verifyArtistAdminRequest` (including AAL2 check when enabled) before parsing JSON/multipart bodies for `upload`, `replace`, `delete`, `delete-editorial`, and `retry-artwork-cleanup`.
  - Error responses map `409` conflict codes generically without raw SQLSTATE or internal stack details, and `retry-artwork-cleanup` enforces strict UUID + `artworks/` / `originals/` regex checks (`INVALID_CLEANUP_PATH` on `journal/`, `studio/`, traversal, or encoded separators).

---

## 4. Independent Verification Runbook & Results

All commands executed against the unmodified workspace after Phase 4.7D:

| Check | Outcome | Observed Evidence |
| --- | --- | --- |
| `npx tsc --noEmit` | **PASS** | Exit `0` |
| `npm test` (`vitest run`) | **PASS** | `19` test files passed, `159/159` tests passed (mocked browser Canvas, Storage, and Auth clients) |
| `npm run build` (`tsc -b && vite build`) | **PASS** | Exit `0` (`dist/` built in `2.13s`) |
| Isolated PG `16.11` migrations & suites `01, 02, 04–10` | **PASS** | `18` migrations (`0001`–`0018`) applied cleanly; all 9 SQL suites passed (`PHASE_4_7D_SQL_TESTS_PASSED`) |
| Independent PG `16.11` adversarial role/boundary tests | **PASS** | `ADVERSARIAL_47E_RUNTIME_CHECKS_PASSED`: `anon` and non-admin `authenticated` denied on `private.artwork_upload_idempotency` and all 5 RPCs (`insufficient_privilege`); non-admin `authenticated` saw `0` rows on `public.artwork_images` (RLS) and failed `INSERT` (`42501`); missing CAS preconditions raised `check_violation`; empty `display_path` yielded `'incomplete'`; `finalize` against `'failed'` raised `serialization_failure` |
| Independent PG `16.11` 4-session concurrency races | **PASS** | `RACE_BEGIN_47E=acquired,in_progress,in_progress,in_progress`; `RACE_CAS_EXITS_47E=0,3,3,3`; `RACE_CAS_PUBLIC_VIEW=2\|artworks/b/w-1/display.webp` |

### Unverified Live-Runtime Limitations
- Deno Edge Runtime bundling/execution of `admin-artwork-media` (`crypto.subtle`, `FormData`, real network aborts).
- Hosted Supabase Storage `.remove()` HTTP semantics, object locks, and bucket RLS (`storage.objects`).
- Live browser upload/CAS flow against hosted `medevquytqjeclzzdxzr`.

---

## 5. Prioritized Recommendations (Future Remediation / Staging Pre-Flight)

1. **`P2` (`NEW-47E-01`):** Rotate or clear `pendingUploadOperationRef` (or display explicit "Re-select file after metadata change" feedback) if `IDEMPOTENCY_CONFLICT` occurs after changing artwork `title` mid-retry.
2. **`P3` (`NEW-47E-02`):** Consider requiring `expectedVersion` or `expectedDisplayPath` on Edge `action=replace` once legacy Edge test fixtures include them, and hydrate `editingPrimaryImageId`/`editingPrimaryImageVersion` cleanly on `ArtworkManager` retry paths.
3. **`P3` (`NEW-47E-03`):** Increment `version` alongside direct `display_path`/`thumbnail_path` updates in `SupabaseArtworkRepository.update()`, or unify with `commit_artwork_image_replacement`.
4. **Live Staging Gate:** Verify `0018` migration and Deno Edge Function HTTP upload/CAS/cleanup behavior inside an isolated Docker/Deno stack or authorized staging deploy before flipping `VITE_DATA_PROVIDER=supabase`.
