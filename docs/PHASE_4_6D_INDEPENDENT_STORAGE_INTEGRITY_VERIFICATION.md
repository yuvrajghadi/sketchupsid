# Phase 4.6D — Independent Editorial Storage Integrity Verification

**Project:** Sid's Artverse  
**Workspace:** `C:\webdevelopement\theartist\`  
**Audited Phase:** Phase 4.6C (`docs/PHASE_4_6C_EDITORIAL_STORAGE_INTEGRITY_REPORT.md`)  
**Prior Audit:** `docs/PHASE_4_6B_INDEPENDENT_REMEDIATION_VERIFICATION.md`  
**Audit Date:** 2026-12-17  

## Independent Verdict

**CONDITIONAL PASS**

> [!IMPORTANT]
> Phase 4.6C genuinely resolves `NEW-46B-01` through `NEW-46B-04` at the local source-code and unit/SQL test level (`npx tsc --noEmit` exit `0`, Vitest `15` files / `136/136` exit `0`, `npm run build` exit `0`, isolated PostgreSQL `16.11` `PG_EXIT=0`). **CONDITIONAL PASS** reflects explicit non-atomic cross-service concurrency limits (`SELECT` + Storage `.remove()` cannot serialize atomically without a DB/Storage lock), three newly identified **LOW** edge/scaling observations (`NEW-46D-01`–`NEW-46D-03`), and **NOT VERIFIED** live Deno Edge, hosted Storage `.remove()`, and real browser `<canvas>` runtime behavior.

---

## 1. Executive Summary & Audit Boundaries

- **Strictly read-only compliance:** Zero source, test, migration, `.env`, or configuration files were modified; `git status --short` confirms only this report (`docs/PHASE_4_6D_INDEPENDENT_STORAGE_INTEGRITY_VERIFICATION.md`) was created.
- **Verification approach:** Every claim in `docs/PHASE_4_6C_EDITORIAL_STORAGE_INTEGRITY_REPORT.md` was checked directly against the current source files and freshly executed automated verification commands.

---

## 2. Finding-by-Finding Verification Evidence

| Original Finding | Verification Evidence (Inspected Directly) | Verdict |
| --- | --- | --- |
| **`NEW-46B-01` — Truthful deletion results** | `supabase/functions/_shared/artworkStorageWorkflow.ts` (lines 730–779): checks `removeErr`, logs sanitized error, records `EDITORIAL_MEDIA_DELETE_FAILED` audit row, throws `502 EDITORIAL_DELETE_FAILED` (never returning `deleted: true` or logging `EDITORIAL_MEDIA_DELETED`), and inspects `Array.isArray(removedData) && removedData.length > 0` to distinguish `outcome: 'deleted'` vs `'already_absent'`. `src/repositories/supabase/supabaseStorageRepository.ts` (lines 256–295): validates response shape cleanly and maps 502 via `mapEdgeFunctionInvokeError` without exposing raw provider internals (`UNEXPECTED_ERROR` status `500` via `createUnexpectedError`). Safe idempotent retries confirmed. | **RESOLVED (Locally Verified; live `.remove()` array shape UNVERIFIED)** |
| **`NEW-46B-02` — Reference protection & fail-closed lookup** | `supabase/functions/_shared/artworkStorageWorkflow.ts` (lines 635–728, 748–762): queries actual schema columns `journal_entries.cover_image_path` and `studio_settings.artist_portrait_path` prior to deletion, fails closed (`503 REFERENCE_CHECK_FAILED`) on query errors, rejections, or non-array data, normalizes public/signed/token/percent-encoded paths via `normalizeEditorialReferenceValue`, rejects referenced assets with `409 MEDIA_IN_USE`, and runs conservative post-delete check surfacing `EDITORIAL_MEDIA_RACE_WARNING` if a reference appears mid-delete. Minor `LOW` decode-order & `max_rows = 1000` gaps remain (`NEW-46D-01`, `NEW-46D-02`). | **RESOLVED WITH LIMITATIONS** |
| **`NEW-46B-03` — Canonical path & WebP validation** | Client `src/utils/editorialPathUtils.ts` (lines 6–23) and server `supabase/functions/_shared/storagePolicy.ts` (lines 54–108) enforce the exact same lowercase UUID `journal/` / `studio/` pattern (`CANONICAL_EDITORIAL_PATH_REGEX`), rejecting uppercase hex UUIDs, `%` encodings (`%2e`, `%2f`, `%5c`), `..`, `\`, `?`, `#`, whitespace, `artworks/`, `originals/`, and non-`display.webp` paths. `src/utils/imageUtils.ts` (lines 305–420) requires full 12-byte `'RIFF....WEBP'` signature in `detectMagicImageMime()`, rejects `null`, zero-byte (`blob.size <= 0`), wrong-MIME, and oversized Blobs in `canvasToWebpBlob()`, and preserves server `501 IMAGE_ENCODER_UNAVAILABLE`. | **RESOLVED (Canvas mocked in JSDOM)** |
| **`NEW-46B-04` — Superseded editorial cleanup** | `src/components/admin/JournalManager.tsx` (lines 86–111, 307–385) and `src/components/admin/SettingsManager.tsx` (lines 31–53, 117–145): retain old assets untouched during upload & DB save, delete only freshly uploaded paths on DB failure, execute cleanup strictly **after** DB commit succeeds, never roll back successful saves if cleanup fails, surface `Retry Cleanup` / `409` reference notices cleanly, and target exact canonical paths only (no prefix/time-based cleanup). | **RESOLVED (Locally Verified)** |

---

## 3. Newly Discovered Findings (Low / Test Coverage Gaps)

### `NEW-46D-01` — LOW — `normalizeEditorialReferenceValue` Decodes Percent-Encoding After Bucket Prefix Matching & Client Ignores Contradictory `outcome`/Boolean Combinations
- **Locations:**
  - `supabase/functions/_shared/storagePolicy.ts` (lines 114–137)
  - `src/repositories/supabase/supabaseStorageRepository.ts` (lines 272–284)
- **Technical detail:**
  1. In `normalizeEditorialReferenceValue()`, `candidate.toLowerCase().indexOf('/artwork-public/')` executes **before** `decodeURIComponent(candidate)`. If an external caller or future URL generator persisted `/artwork-public%2Fstudio%2F<uuid>%2Fdisplay.webp` (encoded slash immediately after bucket name), `bucketMarker` misses, so `candidate` keeps its `https://.../artwork-public/` prefix after decoding and neither `normalized === canonicalTargetPath` nor `.includes(canonicalTargetPath)` matches cleanly.
  2. In `SupabaseStorageRepository.deleteEditorialMedia()`, validation checks `(res.outcome !== 'deleted' && res.outcome !== 'already_absent')` and rejects only `deleted === false && alreadyAbsent === false`, without checking cross-field consistency (`outcome === 'deleted' ? res.deleted === true && res.alreadyAbsent === false : res.deleted === false && res.alreadyAbsent === true`).
- **Impact:** Minimal under current Supabase public URL generation (`getPublicUrl` never encodes bucket `/` separators) and controlled Edge handler output; easy defense-in-depth cleanup.

### `NEW-46D-02` — LOW — `findActiveEditorialReferences()` Queries Full Table Without Server Filter (Subject to `max_rows = 1000` Ceiling)
- **Locations:**
  - `supabase/functions/_shared/artworkStorageWorkflow.ts` (lines 660–663)
  - `supabase/config.toml` (line 11: `max_rows = 1000`)
- **Technical detail:** `serviceClient.from('journal_entries').select('id, cover_image_path')` fetches unpaginated rows for in-memory filtering. PostgREST defaults to returning at most `1000` rows unless filtered or paginated.
- **Impact:** Negligible while `journal_entries` remains under `1,000` rows; above `1,000` journal entries, row `1001+` could be truncated from reference verification. Filtering at DB level (e.g. matching non-null rows containing the canonical path/UUID) avoids the ceiling completely.

### `NEW-46D-03` — LOW — Minor UX & Untested Coverage Gaps Identified During Code/Test Audit
- **Locations & gaps observed:**
  1. **`JournalManager.tsx` (lines 432–450):** Deleting a journal entry (`handleDelete`) removes the DB row without cleaning up `entry.coverImageUrl` (`journal/.../display.webp`). Intentional/safe against shared cover deletion, leaving an unreferenced object if not cleaned post-delete.
  2. **`JournalManager.tsx` (lines 86–111) & `SettingsManager.tsx` (lines 31–53):** `Retry Cleanup` buttons do not maintain an independent in-flight disabled lock (`isSaving` only covers form submission). Harmless functionally because cleanup is idempotent, though debouncing rapid clicks is cleaner.
  3. **Untested paths in `phase46cStorageIntegrity.test.tsx`:** Clearing an existing cover/portrait to `''` triggering post-commit `deleteEditorialMedia(previousPath)` is verified in `JournalManager.tsx` / `SettingsManager.tsx` by inspection (`lines 312–314, 382–384` and `131–144`), but not executed in a dedicated test assertion; direct HTTP `admin-artwork-media` `action: 'delete-editorial'` with unauthorized user / untrusted CORS `Origin` / `503 REFERENCE_CHECK_FAILED` rely on unit workflow + shared pre-body `verifyArtistAdminRequest` tests rather than a standalone `delete-editorial` HTTP negative matrix.

---

## 4. Remaining Race Conditions & Architectural Limitations

- **Non-Atomic Cross-Service TOCTOU Window (`SELECT` vs Storage `.remove()`):** Because PostgreSQL (`journal_entries`, `studio_settings`) and Supabase Storage (`artwork-public`) are called across separate HTTP operations without a distributed lock or foreign-key storage trigger, an independent concurrent admin request associating `safePath` in PostgreSQL in the narrow window *between* `findActiveEditorialReferences()` and `.remove([safePath])` cannot be atomically prevented.
  - **Implemented Mitigation (Conservative, Not Claimed Atomic):** Fail-closed pre-check (`503`), strict per-upload UUID generation (normal workflows never reuse paths concurrently), `409 MEDIA_IN_USE` refusal when referenced, and post-delete verification generating `cleanupWarnings` + `EDITORIAL_MEDIA_RACE_WARNING` audit log cleanly.
- **Browser Canvas Tests Are Mocked:** JSDOM cannot natively decode binary images into 2D pixels or run libwebp; Vitest tests mock `FileReader`, `Image`, and `HTMLCanvasElement.toBlob`. Binary signature (`validateSourceImageFile`, `image10.jpeg`), policy logic, and React state transitions are real; pixel rendering and `<canvas>.toBlob('image/webp')` output encoding/EXIF stripping are mocked.

---

## 5. Automated Verification Results (Run Cleanly Against Untouched Phase 4.6C State)

| Check | Command | Exit Code | Exact Result |
| --- | --- | --- | --- |
| TypeScript check | `npx tsc --noEmit` | `0` | Passed (`0` errors) |
| Vitest suite | `npm test` (`vitest run`) | `0` | **15 files passed, 136/136 tests passed** (`0` failed, `0` skipped; frontend/edge tests use mocked Canvas, Storage, and PostgREST clients) |
| Production build | `npm run build` (`tsc -b && vite build`) | `0` | Passed cleanly (`2872` modules) |
| Isolated PostgreSQL `16.11` | `verify_pg16_45f.ps1` | `0` (`PG_EXIT=0`) | Migrations `0001`–`0017` applied cleanly; SQL suites `01`, `02`, `04`, `05`, `06`, `07`, `08`, `09` passed alongside 4-process guest-phone (`CUSTOMERS=1`, `INQUIRIES=4`), 4-process identical idempotency (`IDEM_RACE_ROWS=1`), and 2-process conflicting idempotency (`CONFLICT_RACE_ROWS=1`) concurrency tests (legacy suite `03` excluded per Phase 4.3D.2B baseline policy) |

---

## 6. Explicitly Unverified Runtime Behavior (`NOT VERIFIED`)

1. **Real Supabase Storage `.remove([safePath])` response array shape** on existing vs. already-absent objects in hosted Supabase Storage (`medevquytqjeclzzdxzr` still has `0` buckets).
2. **Deno Edge Runtime execution** of `admin-artwork-media` (`upload`, `replace`, `upload-editorial`, `delete-editorial`, `501 IMAGE_ENCODER_UNAVAILABLE`) and `submit-inquiry` (`cf-connecting-ip` gateway behavior) — Docker Desktop and Deno are not installed locally and `0` Edge Functions are deployed.
3. **Real browser `<canvas>.toBlob('image/webp', q)` encoding, quality-stepping compression, and metadata stripping** on live Chrome/Firefox/Safari browsers across large real paintings.
4. **Live GoTrue admin login, TOTP AAL2 enforcement, and Vercel staging preview** (`auth.users = 0`, `studio_settings = 0`, `VITE_DATA_PROVIDER=local` remains default).

---

## 7. Recommended Next Phase

**Phase 4.7 — Authorized Staging Infrastructure Deployment & Live Runtime Verification**:
1. Obtain explicit user authorization to deploy pending migrations `0014`–`0017`, provision `artwork-public` and `artwork-originals` Storage buckets + `artwork_public_read` policy, deploy the 3 Edge Functions with `ALLOWED_ORIGIN` and `ADMIN_REQUIRE_AAL2` secrets, create the staging admin user + `admin_users` row, and seed approved `studio_settings` (`id = 1`).
2. During live staging verification (or beforehand in a small cleanup commit alongside `NEW-46D-01`–`03`), verify real `storage.remove()` behavior for removed vs. already-absent keys, test real browser `<canvas>.toBlob('image/webp')` uploads end-to-end, test live `cf-connecting-ip` rate limiting on `submit-inquiry`, and run read-only Chrome DevTools inspection on the staging preview.
