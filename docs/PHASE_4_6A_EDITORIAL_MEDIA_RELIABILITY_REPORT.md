# Phase 4.6A — Editorial Workflow and Media Reliability Remediation Report

**Project:** Sid's Artverse  
**Workspace:** `C:\webdevelopement\theartist\`  
**Input Audit:** `docs/PHASE_4_6_INDEPENDENT_END_TO_END_AUDIT.md` (`AUDIT-46-02`, `AUDIT-46-03`)  
**Final Verdict:** **PASS** *(Local Implementation & Verification — Ready for Staging Provisioning & Live Runtime Verification; live hosted Edge, Storage, and browser runtime remain unverified until deployment)*

---

## 1. Original Audit Findings Addressed

From `docs/PHASE_4_6_INDEPENDENT_END_TO_END_AUDIT.md`:

- **`AUDIT-46-03` (MEDIUM) — Editorial Upload Cleanup Asymmetry & Explicit Blank-Slug Fallback:**
  1. `SupabaseJournalRepository.update()` passed explicit blank/whitespace slugs through `normalizeManualOrTitleSlug(slug, title, 'entry')`, causing `slug: '   '` with a non-empty `title` to silently regenerate from `title` instead of raising a validation error (`VALIDATION_ERROR`). `LocalJournalRepository` / `storageService.ts` also silently ignored or re-derived blank slugs.
  2. `JournalManager.persistEntry()` deleted newly created journal entries (`journal.delete(saved.id)`) on upload failure, risked orphan objects in `artwork-public` if `uploadEditorialMedia` succeeded before `journal.update(coverImageUrl)` failed, left `reload()` errors unpropagated, and closed the modal without revoking pending blob preview URLs on `Cancel`.
  3. `SettingsManager.handleSubmit()` uploaded a new `studio/<uuid>/display.webp` before calling `updateSettings()`, leaving an orphaned public Storage object if `updateSettings()` failed.
- **`AUDIT-46-02` (HIGH — Browser Pre-Validation & Fail-Closed Guard Audit):**
  - Strengthened client-side source validation (`validateSourceImageFile` magic-byte vs MIME verification, 15 MiB cap, dimension/pixel ceilings) and WebP derivative output size ceilings (`2 MiB` display, `300 KB` thumbnail, `2 MiB` editorial) inside `src/utils/imageUtils.ts` while preserving the server-side `501 IMAGE_ENCODER_UNAVAILABLE` guard in `supabase/functions/_shared/imageProcessor.ts`.

---

## 2. Root Cause of Each Issue

1. **Blank vs Omitted Slug Ambiguity:** `JournalManager` normalized `slug: form.slug.trim()` unconditionally, making it impossible for repositories to tell whether an empty string meant "admin left the optional slug field untouched on create" versus "admin explicitly supplied/cleared a blank slug." Furthermore, `SupabaseJournalRepository.update()` passed `normalizedPatch.title ?? ''` as fallback to `normalizeManualOrTitleSlug()`.
2. **Orphan Editorial Media on Post-Upload DB Error:** `admin-artwork-media` supported `action: 'delete'` (for `artwork_images` UUIDs) and `action: 'upload-editorial'` (for `journal/` and `studio/` public WebP assets), but lacked an editorial cleanup action for reverting an unreferenced file when the follow-up metadata DB write (`journal_entries.cover_image_path` or `studio_settings.artist_portrait_path`) failed.
3. **Browser Pre-Encode Coverage Gaps:** File magic-byte inspection, max dimension/100 MP limits, and encoded output byte ceilings were enforced server-side in `storagePolicy.ts` / `imageProcessor.ts`, but `src/utils/imageUtils.ts` previously relied only on extension/declared `file.type` before `<canvas>` decoding and did not bound WebP blob output byte sizes.

---

## 3. Files Changed

| File | Summary of Change |
| --- | --- |
| `supabase/functions/_shared/artworkStorageWorkflow.ts` | Added `deleteEditorialMediaWorkflow` requiring `verifyArtistAdminRequest`, validating canonical `journal/<uuid>/<uuid>/display.webp` or `studio/<uuid>/display.webp` paths in `artwork-public`, removing only the specified orphaned object, and writing `EDITORIAL_MEDIA_DELETED` audit logs. |
| `supabase/functions/admin-artwork-media/index.ts` | Wired JSON `action: 'delete-editorial'` handler after pre-body JWT/admin authorization. |
| `src/repositories/interfaces.ts` | Added optional `deleteEditorialMedia?(publicPath: string): Promise<boolean>` to `ArtworkStorageAdapter`. |
| `src/repositories/supabase/supabaseStorageRepository.ts` | Implemented `SupabaseStorageRepository.deleteEditorialMedia()` enforcing strict canonical editorial path regex and traversal/private-path rejection before calling `admin-artwork-media`. |
| `src/repositories/supabase/supabaseCoreRepositories.ts` | Updated `SupabaseJournalRepository.create()` and `.update()` to permit omitted (`undefined`) slugs cleanly on create/update while throwing `VALIDATION_ERROR` on explicit blank or non-alphanumeric empty slugs. |
| `src/repositories/local/localCoreRepositories.ts` | Updated `LocalJournalRepository.create()` and `.update()` to reject explicit blank slugs with `VALIDATION_ERROR`. |
| `src/services/storageService.ts` | Updated `saveJournalEntry()` and `updateJournalEntry()` so explicit blank slugs throw instead of falling back to title slugification. |
| `src/components/admin/JournalManager.tsx` | Added `slugTouched` + `editingInitialSlug` tracking, retained `saved.id` and `saved.status` on cover upload failure (never deleting user drafts or flipping draft status), cleaned up newly uploaded `uploadedPath` via `deleteEditorialMedia` if `journal.update(coverImageUrl)` fails, finalized state before boolean `reload()`, and added `closeForm()` cleanup on Cancel / X. |
| `src/components/admin/SettingsManager.tsx` | Added `uploadedPortraitPath` cleanup via `deleteEditorialMedia` if `updateSettings()` fails after upload, preserved saved portrait on upload/update failure, added `Discard Unsaved Changes`, and cleared pending file state when editing portrait URL directly. |
| `src/utils/imageUtils.ts` | Exported explicit policy constants, implemented `validateSourceImageFile()` (15 MiB ceiling + JPEG/PNG/WebP magic-byte vs declared MIME check), enforced 12,000px / 100 MP limits pre-encode, and bounded encoded WebP output via quality stepping (2 MiB display / 300 KB thumb / 2 MiB editorial). |
| `src/utils/__tests__/phase46aEditorialMedia.test.tsx` | Added comprehensive test suite covering Journal slug rules & recovery, Settings portrait cleanup & retry, and real local JPEG/PNG WebP validation + Edge security checks. |

Migrations `0001`–`0017` were **not** modified and no schema change was required.

---

## 4. Journal Editorial Workflow Changes

- **Custom vs Omitted vs Blank Slug:** On create, leaving the slug input untouched (`!slugTouched && !form.slug.trim()`) omits `slug` so the repository generates a normalized URL slug from `title`. Supplying a custom slug preserves and normalizes it; duplicating an existing slug throws `CONFLICT`. Explicitly typing whitespace on create or clearing the slug input on edit submits `slug: ''` and is rejected with `VALIDATION_ERROR ('Journal URL slug cannot be blank.')`.
- **Upload Failure & Retry:** On new entry creation with a cover file, `JournalManager` saves `saved` (`draft` or `published` per clicked button), immediately transitions into recoverable edit mode (`editingId = saved.id`, `form.slug = saved.slug`, `form.status = saved.status`), and never deletes `saved.id` on failure. If cover upload fails, retrying updates `saved.id` without duplicating entries or accidentally publishing drafts.
- **Cover Replacement & Cancel Safety:** Failing to upload or persist a replacement cover preserves the existing `coverImageUrl` intact. Canceling clears/revokes pending blob previews without altering saved records.

---

## 5. Studio Settings Editorial Workflow Changes

- **Portrait Upload & Replacement:** On save in Supabase mode with a new portrait file, `SettingsManager` validates and encodes WebP (`<= 900px`, `<= 2 MiB`), uploads to `studio/<uuid>/display.webp`, and calls `updateSettings()`.
- **Non-Destructive Failure & Cleanup:** If `uploadEditorialMedia` fails, `updateSettings()` is not called and the previously saved `settings.artistPortraitUrl` remains intact with `pendingPortraitFile` preserved for retry. If `uploadEditorialMedia` succeeds and `updateSettings()` fails, `deleteEditorialMedia(uploadedPortraitPath)` removes only the newly uploaded file while keeping existing DB/UI settings intact. A **Discard Unsaved Changes** button safely resets pending uploads and dirty edits.

---

## 6. Browser-Side WebP Workflow Assessment

Verified across `src/utils/imageUtils.ts` and Edge Function `supabase/functions/_shared/*`:
1. **Browser WebP encoding:** Implemented cleanly for artwork dual derivatives (`<=1800px` display, `<=720px` thumbnail) and single editorial WebP (`<=1400px` journal, `<=900px` studio).
2. **Pre-decode source validation:** Rejects empty files, `>15 MiB` files, disallowed MIME types, and spoofed/mismatched headers via `validateSourceImageFile` before reading into `Image`.
3. **Dimensions & pixels:** Enforces `<=12,000px` per side and `<=100,000,000` total pixels before encoding.
4. **Output byte caps & metadata:** Steps WebP quality downward cleanly (`<= 2 MiB` display, `<= 300 KB` thumbnail, `<= 2 MiB` editorial) and rejects explicitly rather than shipping oversized files. `<canvas>` re-encoding strips EXIF/XMP/comment metadata, and the server Edge Function runs `stripImageMetadata()` + `inspectAndValidateImageBinary()` + aspect-lock validation again before Storage upload.
5. **Private originals & fail-closed guard:** Originals stay in private `artwork-originals`; requests missing pre-encoded derivatives fail closed with HTTP `501 IMAGE_ENCODER_UNAVAILABLE` (server-side WASM WebP encoder remains unimplemented locally).

---

## 7. Media Cleanup & Retry Behavior

- **Cleanup scope restriction:** `deleteEditorialMediaWorkflow` accepts only canonical `journal/<uuid>/<uuid>/display.webp` or `studio/<uuid>/display.webp` paths in `artwork-public`, rejecting `artworks/*` and `originals/*` with `400 INVALID_EDITORIAL_PATH`.
- **Stage 6 reload resilience:** Both `JournalManager` and `ArtworkManager` finalize local pending upload state immediately after storage/DB commit succeeds before calling boolean `reload()`, preventing retry-click double uploads.

---

## 8. Security Safeguards Preserved

- No weak fallback from Supabase to `localStorage`.
- No base64 `data:` or `blob:` image URLs accepted by `SupabaseJournalRepository`, `SupabaseSettingsRepository`, or `SupabaseArtworkRepository`.
- Pre-body JWT + `admin_users` + `is_artist_admin()` (+ `ADMIN_REQUIRE_AAL2`) checks execute before reading multipart or JSON payloads in `admin-artwork-media` (`delete-editorial` included).
- Direct client Storage writes remain blocked by `0014` RLS and explicit `501 IMAGE_ENCODER_UNAVAILABLE` guard remains intact.

---

## 9. Verification Results & Exact Test Counts

| Check | Command | Exit Code | Exact Result |
| --- | --- | --- | --- |
| TypeScript check | `npx tsc --noEmit` | `0` | Passed (`0` errors) |
| Vitest suite | `npm test` (`vitest run`) | `0` | **14 files passed, 132/132 tests passed** (`0` failed, `0` skipped; includes `4` new Phase 4.6A suites using real `public/artworks/image10.jpeg` bytes + synthetic valid PNG alongside mocked browser `<canvas>` / Storage adapters and JSDOM) |
| Production build | `npm run build` (`tsc -b && vite build`) | `0` | Passed cleanly |
| Isolated PostgreSQL `16.11` | Disposable cluster (`00_supabase_local_shim.sql` + `0001`–`0017` + suites + concurrency) | `0` (`PG_EXIT=0`) | Migrations `0001`–`0017` applied cleanly; SQL suites `01`, `02`, `04`, `05`, `06`, `07`, `08`, `09` passed alongside guest-phone, identical idempotency, and conflicting idempotency concurrency races (legacy suite `03` excluded under documented Phase 4.3D.2B policy) |

---

## 10. Known Limitations & Checks Remaining Unverified

- **Mocked Browser Canvas & Storage:** Vitest JSDOM mocks `HTMLCanvasElement.toBlob`, `Image`, and Supabase Edge HTTP transport (`handleAdminArtworkMediaRequest` exercised in-memory).
- **Unverified Live Runtime:** Deno Edge runtime, Docker containers, live `admin-artwork-media` / `submit-inquiry` HTTP invocations through Supabase gateway (`cf-connecting-ip`), real `@imagemagick/magick-wasm` server encoding, live Storage buckets, hosted GoTrue TOTP MFA, and live Vercel browser preview (`Chrome DevTools` unavailable locally) remain **NOT VERIFIED**.

---

## 11. Remaining Production Blockers & Recommended Next Phase

- **Remaining Blockers (unchanged from Phase 4.6 hosted audit):** Hosted `medevquytqjeclzzdxzr` still requires deploying migrations `0014`–`0017`, provisioning `artwork-public` and `artwork-originals` buckets + policies, deploying all 3 Edge Functions with `ALLOWED_ORIGIN` and `ADMIN_REQUIRE_AAL2` secrets, provisioning the admin account (`admin_users`), seeding initial `studio_settings` (`id = 1`), and confirming live WebP encoding strategy.
- **Recommended Next Phase:** **Phase 4.7 — Controlled Staging Deployment & Live Runtime Verification** (authorizing staging migration `0014`–`0017` deployment, Edge Function + secret setup, admin/studio seeding, and end-to-end live verification before enabling `VITE_DATA_PROVIDER=supabase`).
