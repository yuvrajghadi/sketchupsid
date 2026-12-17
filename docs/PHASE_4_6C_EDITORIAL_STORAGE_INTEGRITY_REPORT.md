# Phase 4.6C — Editorial Storage Integrity Remediation Report

**Project:** Sid's Artverse  
**Workspace:** `C:\webdevelopement\theartist\`  
**Input Verification:** `docs/PHASE_4_6B_INDEPENDENT_REMEDIATION_VERIFICATION.md` (`NEW-46B-01` through `NEW-46B-04`)  

## Final Verdict

**CONDITIONAL PASS — SPECIFIC LIMITATIONS REMAIN**

> [!IMPORTANT]
> All four Phase 4.6B findings (`NEW-46B-01` through `NEW-46B-04`) are remediated locally with `npx tsc --noEmit` (`exit 0`), Vitest (`15` files / `136/136`, `exit 0`), Vite production build (`exit 0`), and isolated PostgreSQL `16.11` (`PG_EXIT=0`) passing cleanly. `CONDITIONAL PASS` reflects two explicit architectural and verification boundaries: (1) cross-service `SELECT` reference verification and `storage.objects` deletion cannot be executed inside a single database transaction without custom cross-schema locking (conservative fail-closed + post-delete race detection is implemented), and (2) live Deno Edge Runtime, hosted Supabase Storage `.remove()`, and real browser `<canvas>.toBlob` execution remain unverified locally.

---

## 1. Original Phase 4.6B Findings Addressed

1. **`NEW-46B-01` (MEDIUM):** `deleteEditorialMediaWorkflow` downgraded `storage.from('artwork-public').remove()` errors into `cleanupWarnings` while returning `{ deleted: true }` (HTTP `200`) and logging `EDITORIAL_MEDIA_DELETED`; `SupabaseStorageRepository.deleteEditorialMedia()` ignored response payloads and always returned `true`.
2. **`NEW-46B-02` (LOW):** `deleteEditorialMediaWorkflow` deleted any syntactically valid `journal/` or `studio/` path without checking whether active `journal_entries.cover_image_path` or `studio_settings.artist_portrait_path` rows still referenced it.
3. **`NEW-46B-03` (LOW):** `detectMagicImageMime` accepted 4–11 byte truncated `'RIFF'` inputs as WebP; `canvasToWebpBlob` did not explicitly reject zero-byte empty Blobs; `SupabaseStorageRepository.deleteEditorialMedia()` used case-insensitive `/i` UUID matching while server `assertSafeStoragePath()` enforced lowercase hex.
4. **`NEW-46B-04` (LOW):** Successful journal cover and studio portrait replacements retained obsolete `journal/.../display.webp` and `studio/.../display.webp` objects indefinitely in `artwork-public`.

---

## 2. Root Cause & Remediation Summary

| Finding | Root Cause | Local Remediation Applied |
| --- | --- | --- |
| `NEW-46B-01` | Reused best-effort `cleanupUploadedObjects()` helper for primary deletion and ignored `data` payload on client. | `deleteEditorialMediaWorkflow` inspects `{ data, error }`, throws `502 EDITORIAL_DELETE_FAILED` + audits `EDITORIAL_MEDIA_DELETE_FAILED` on Storage error (never logging `EDITORIAL_MEDIA_DELETED`), and distinguishes `outcome: 'deleted'` vs `'already_absent'`. Client returns strict `EditorialDeleteResult` and throws on invalid responses. |
| `NEW-46B-02` | Endpoint checked path syntax and admin privilege only, not DB references. | Added fail-closed server-side `findActiveEditorialReferences()` querying actual schema columns (`journal_entries.cover_image_path` and `studio_settings.artist_portrait_path`) with URL/query/token/percent-decoding normalization, rejecting active references with `409 MEDIA_IN_USE` and lookup failures with `503 REFERENCE_CHECK_FAILED`. |
| `NEW-46B-03` | Permissive 4-byte WebP prefix fallback, missing `blob.size <= 0` guard, and `/i` flag on client editorial regex. | `detectMagicImageMime` now requires full 12-byte `'RIFF....WEBP'` headers; `canvasToWebpBlob` rejects empty 0-byte Blobs; shared `src/utils/editorialPathUtils.ts` enforces identical strict lowercase UUID regex and `%` rejection matching server `assertCanonicalEditorialPath()`. |
| `NEW-46B-04` | No post-commit cleanup hook when editorial managers replaced or cleared existing covers/portraits. | `JournalManager` and `SettingsManager` capture previous canonical editorial paths pre-save and execute non-destructive, idempotent post-commit cleanup strictly after DB updates succeed, surfacing observable `Retry Cleanup` warnings on failure without rolling back saved content. |

---

## 3. Files Changed

| File | Summary of Change |
| --- | --- |
| `src/utils/editorialPathUtils.ts` | New shared client path policy (`CANONICAL_EDITORIAL_PATH_REGEX`, `isCanonicalEditorialPath`, `extractCanonicalEditorialPathFromUrlOrPath`) aligned strictly with server rules. |
| `supabase/functions/_shared/storagePolicy.ts` | Upgraded `assertSafeStoragePath` to reject all `%` characters (blocking `%2e`, `%2f`, `%5c`) and whitespace mismatches; added strict lowercase `assertCanonicalEditorialPath()` and `normalizeEditorialReferenceValue()`. |
| `supabase/functions/_shared/artworkStorageWorkflow.ts` | Added fail-closed `journal_entries.cover_image_path` & `studio_settings.artist_portrait_path` reference lookup + post-delete race detection; reworked `deleteEditorialMediaWorkflow` to return truthful `EditorialDeleteWorkflowResult` (`'deleted'` vs `'already_absent'`) or `502 EDITORIAL_DELETE_FAILED`. |
| `supabase/functions/admin-artwork-media/index.ts` | Updated `delete-editorial` response formatting cleanly for strict `Record<string, unknown>` typing. |
| `src/repositories/interfaces.ts` | Added `EditorialDeleteResult` and updated `ArtworkStorageAdapter.deleteEditorialMedia` return contract. |
| `src/repositories/supabase/supabaseStorageRepository.ts` | Enforced strict client canonical path validation (`isCanonicalEditorialPath`) and response-validated `EditorialDeleteResult` mapping without swallowing incomplete payloads. |
| `src/utils/imageUtils.ts` | Required full 12-byte `RIFF....WEBP` signature in `detectMagicImageMime()` and explicit zero-byte Blob rejection (`blob.size <= 0`) in `canvasToWebpBlob()`. |
| `src/components/admin/JournalManager.tsx` | Added `cleanupObsoleteCover` post-commit cleanup cleanly with observable `Retry Cleanup` / `409` preservation notices (non-blocking on content saves). |
| `src/components/admin/SettingsManager.tsx` | Added `cleanupObsoletePortrait` post-commit cleanup cleanly with observable `Retry Cleanup` / `409` preservation notices (non-blocking on settings saves). |
| `src/utils/__tests__/phase46aEditorialMedia.test.tsx` | Updated mock return shapes to `EditorialDeleteResult`, added empty `journal_entries`/`studio_settings` table mocks, and updated Settings replacement cleanup assertion (`[uploadedPaths[0], initialPortrait]`). |
| `src/utils/__tests__/phase46cStorageIntegrity.test.tsx` | Added dedicated regression suite covering all Phase 4.6C requirements (mocked browser `<canvas>` & Storage/DB adapters). |

No SQL schema migrations were added or modified (`0001`–`0017` unchanged).

---

## 4. Deletion-Result Semantics

- **Successful removal (`outcome: 'deleted'`, `deleted: true`, `alreadyAbsent: false`):** Storage `.remove([safePath])` succeeds (`error === null`) and returns `>= 1` removed object metadata entry. Audited as `EDITORIAL_MEDIA_DELETED`.
- **Already-absent (`outcome: 'already_absent'`, `deleted: false`, `alreadyAbsent: true`):** Storage `.remove([safePath])` succeeds (`error === null`) with empty `data: []` (idempotent repeat cleanup does not error).
- **Storage error (`502 EDITORIAL_DELETE_FAILED`):** Storage `.remove()` returns `{ error }`. Does **not** return `deleted: true`, does **not** log `EDITORIAL_MEDIA_DELETED`, logs sanitized error + `EDITORIAL_MEDIA_DELETE_FAILED`, and surfaces a safe typed `RepositoryError` (`UNEXPECTED_ERROR`) without exposing raw provider internals so retry can proceed cleanly.
- **Storage API Guarantee vs Live Runtime Scope:** `@supabase/storage-js` documents `{ data: FileObject[], error }` from `DELETE /storage/v1/object/{bucket}`. Actual hosted `.remove()` array shape for absent keys vs removed keys remains unverified without live Supabase Storage runtime.

---

## 5. Reference-Protection Behavior

- Verified schema columns: **`public.journal_entries.cover_image_path`** (`0003`) and **`public.studio_settings.artist_portrait_path`** (`0004`).
- Server checks both tables prior to calling `.remove()`:
  - Normalizes full public URLs (`.../storage/v1/object/public/artwork-public/...`), signed URLs (`.../sign/artwork-public/...?token=...`), query strings, hashes, bucket prefixes, URL-encoded segments (`display%2Ewebp`), and lowercase comparisons cleanly, plus includes a conservative raw-substring check on `safePath`.
  - Rejects deletion with **`409 MEDIA_IN_USE`** if any single or multiple journal entries or `studio_settings` row references the path.
  - Fails closed with **`503 REFERENCE_CHECK_FAILED`** if either reference query errors or returns unexpected non-array data.
- **Conservative concurrency handling:** Because PostgreSQL queries and HTTP Storage deletion run across separate subsystems without a single cross-service transaction lock, `deleteEditorialMediaWorkflow` runs a conservative post-delete check on both tables and attaches an observable warning (`cleanupWarnings`) + `EDITORIAL_MEDIA_RACE_WARNING` audit event if a reference appeared concurrently during deletion.

---

## 6. Path and Image Validation Changes

- Both `src/utils/editorialPathUtils.ts` (client) and `supabase/functions/_shared/storagePolicy.ts` (`assertCanonicalEditorialPath`, server) enforce identical canonical lowercase rules:
  - Must match lowercase `journal/<uuid>/<uuid>/display.webp` or `studio/<uuid>/display.webp`.
  - Rejects uppercase UUID hex, invalid UUIDs, `artworks/*`, `originals/*`, non-`display.webp` filenames, leading `/`, whitespace, `..`, `\`, `\0`, `?`, `#`, full HTTP URLs, and **any** `%` percent-encoded sequence (`%2e`, `%2f`, `%5c`).
- `detectMagicImageMime()` in `src/utils/imageUtils.ts` rejects truncated 4–11 byte `'RIFF'` inputs and `'RIFF'` non-`'WEBP'` headers before decoding; `canvasToWebpBlob()` rejects `null`, `blob.size <= 0`, wrong MIME types, and blobs exceeding `2 MiB` / `300 KB` ceilings.

---

## 7. Superseded-Media Cleanup Behavior

- In `JournalManager.tsx` and `SettingsManager.tsx`:
  1. Previous canonical editorial path (`editingInitialCoverUrl` / `settings.artistPortraitUrl`) is preserved untouched throughout upload and DB update.
  2. If upload or DB update fails, previously saved media remains untouched and only freshly uploaded orphaned objects from that failed operation are cleaned up.
  3. Only **after** DB update returns success cleanly does UI invoke `deleteEditorialMedia(previousPath)` (excluding cases where `previousPath === newPath`).
  4. If cleanup fails with `409 CONFLICT` (another record still uses the asset) or transient `5xx` error, the saved content/settings remain intact and an explicit dismissible notice (`Retry Cleanup` for transient errors) informs the admin cleanly.

---

## 8. Failure and Concurrency Tests Added

Added in `src/utils/__tests__/phase46cStorageIntegrity.test.tsx` (using mocked browser `<canvas>` / `Image`, mocked Supabase Storage / PostgREST clients, and in-memory HTTP Edge handlers — explicitly labeled as mocked):
- Deletion: removed object (`outcome: 'deleted'`), already-absent object (`outcome: 'already_absent'`), `.remove()` error (`502` / zero false audit logs / retry recovery), and malformed response fail-closed check.
- References: single journal row, multiple journal rows (`public` + signed `%2E` token URLs), studio settings row (`artwork-public/...#cache`), query failure (`503 REFERENCE_CHECK_FAILED`), rejected promise (`503`), and concurrent mid-delete reference warning (`EDITORIAL_MEDIA_RACE_WARNING`).
- Image & path validation: valid 12+ byte WebP, truncated RIFF, AVI RIFF, `null` blob, `0`-byte blob, wrong MIME blob, oversized thumb & editorial blobs, uppercase hex UUID, malformed UUID, `%2e%2e`, `%2f`, `artworks/`, `originals/`, and non-`display.webp` across both client and server validators.
- Replacement lifecycle: upload fail preserves old cover/portrait, DB fail deletes only new upload and preserves old media, DB success deletes superseded media cleanly, `502` cleanup failure keeps saved journal entry + shows `Retry Cleanup` -> idempotent retry succeeds (`already_absent` safe), `409` reference failure preserves settings cleanly without destructive retry, and `LocalJournalRepository` remains unchanged.

---

## 9. Automated Verification Results (Latest Post-Edit Runs)

| Check | Command | Exit Code | Exact Result |
| --- | --- | --- | --- |
| TypeScript | `npx tsc --noEmit` | `0` | Passed (`0` type errors) |
| Vitest | `npm test` (`vitest run`) | `0` | **15 files passed, 136/136 tests passed** (`0` failed, `0` skipped; frontend/edge tests use mocked Canvas/Storage/Supabase adapters) |
| Production build | `npm run build` (`tsc -b && vite build`) | `0` | Passed cleanly (`2872` modules) |
| Isolated PG `16.11` | `verify_pg16_45f.ps1` | `0` (`PG_EXIT=0`) | Migrations `0001`–`0017` applied cleanly; SQL suites `01`, `02`, `04`, `05`, `06`, `07`, `08`, `09` passed alongside multi-process guest-phone and idempotency concurrency tests (legacy suite `03` excluded per Phase 4.3D.2B baseline policy) |

---

## 10. Known Limitations

- Cross-service Postgres reference checks and Storage `.remove()` execute across separate APIs without distributed locks; conservative pre-delete checking + post-delete race audit logging prevents silent data loss on error while acknowledging theoretical cross-request TOCTOU windows if two concurrent admins reference the exact same path simultaneously.
- Frontend tests mock browser `<canvas>`, `Image`, and Storage/PostgREST network calls.

---

## 11. Live Runtime Checks Still Unverified

- Real Deno Edge Runtime (`supabase/functions/admin-artwork-media/index.ts`, `delete-editorial`, `501 IMAGE_ENCODER_UNAVAILABLE`).
- Hosted Supabase Storage `.remove()` response shape on existing vs absent objects (`medevquytqjeclzzdxzr` still has `0` buckets and `0` Edge Functions).
- Real browser `<canvas>.toBlob('image/webp')` output and EXIF stripping on live desktop/mobile browsers.
- Live GoTrue TOTP MFA enforcement, `submit-inquiry` Cloudflare `cf-connecting-ip` headers, and Vercel production preview (`VITE_DATA_PROVIDER=local` remains default).

---

## 12. Remaining Production Blockers

1. Deploy pending migrations **`0014`–`0017`** to hosted `medevquytqjeclzzdxzr`.
2. Provision `artwork-public` & `artwork-originals` Storage buckets and `artwork_public_read` policy.
3. Deploy all 3 Edge Functions (`submit-inquiry`, `admin-artwork-media`, `admin-original-signed-url`) with `ALLOWED_ORIGIN` and `ADMIN_REQUIRE_AAL2` secrets.
4. Provision `admin_users` account, seed initial `studio_settings` (`id = 1`) and approved catalog works, and verify live WebP / Storage / Edge behavior prior to switching `VITE_DATA_PROVIDER=supabase`.

---

## 13. Recommended Next Phase

**Phase 4.7 — Controlled Staging Infrastructure Provisioning & Live Runtime Verification** (with explicit user authorization to apply migrations `0014`–`0017`, create buckets, deploy Edge Functions + secrets, seed staging data, and execute end-to-end live verification tests).
