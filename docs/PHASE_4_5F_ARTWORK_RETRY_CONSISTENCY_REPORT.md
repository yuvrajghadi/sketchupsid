# Phase 4.5F — Artwork Creation Rollback and Retry Consistency Report

**Project:** Sid's Artverse  
**Workspace:** `C:\webdevelopement\theartist\`  
**Finding Remediated:** `NEW-45E-01` (Medium) from `docs/PHASE_4_5E_INDEPENDENT_REMEDIATION_VERIFICATION.md`  
**Final Verdict:** **PASS** *(Local Implementation & Verification — `NEW-45E-01` resolved; live Supabase Edge Runtime and hosted Storage remain unverified until deployment)*

---

## 1. Root Cause (`NEW-45E-01`)

During new artwork creation (`!editingId`) with an attached image file in Supabase mode:

1. `ArtworkManager.handleSubmit()` pre-encoded client WebP derivatives via `encodeImageFileToWebpDerivatives()`, then called `provider.artworks.create(payload)` to obtain the server-assigned UUID and normalized URL `slug`.
2. Next, it called `provider.storage.uploadArtworkMedia(...)`.
3. If `uploadArtworkMedia()` threw a transient error (network timeout, `501 IMAGE_ENCODER_UNAVAILABLE`, `502`, Storage blip, or `artwork_images` DB error), the catch block invoked `await provider.artworks.delete(saved.id)` to "roll back" the newly created row.
4. In `SupabaseArtworkRepository.delete(id)`, `delete()` intentionally performs a **soft-archive** (`UPDATE artworks SET is_archived = true`), not a physical `DELETE`, so order and inquiry foreign keys are preserved.
5. Because `0003_artwork_and_catalogue.sql` defines `slug TEXT UNIQUE NOT NULL` globally across both active and archived rows, the archived row continued to reserve `saved.slug`. Any immediate user retry in `ArtworkManager` with the same title/slug remained in create mode (`editingId === null`) and collided with PostgreSQL `23505` unique violation (`CONFLICT`).

Additionally, `SupabaseArtworkRepository.update(id, patch)` passed `normalizedPatch.slug` through `normalizeManualOrTitleSlug(normalizedPatch.slug, normalizedPatch.title ?? '', 'artwork')`, causing an explicit blank slug (`slug: '   '`) on update to silently fall back to re-deriving a slug from `title` instead of raising a validation error (`createValidationError('Artwork URL slug cannot be blank.')`).

---

## 2. Chosen Recovery Strategy

Rather than weakening `UNIQUE (slug)` or hard-deleting persisted rows from the admin UI, Phase 4.5F implements an **ID-retaining recoverable workflow**:

1. **Immediate transition into recoverable edit mode (`ArtworkManager.tsx`):**
   - Right after `provider.artworks.create(payload)` returns `saved`, when `wasCreating` is true, `ArtworkManager` immediately binds `setEditingId(saved.id)`, `setEditingInitialSlug(saved.slug || payload.slug)`, `setEditingPrimaryImageId(saved.primaryImageId)` (if present), and synchronizes `form.slug` to `saved.slug`.
   - When uploading media fails (`uploadArtworkMedia` or `replaceArtworkMedia`), `provider.artworks.delete(saved.id)` is **no longer called** for either new or existing artworks. The active artwork record (`is_archived = false`) and its `printSizes` stay intact with its original ID and slug.
   - `pendingUploadFile` and its preview stay loaded, the editor form stays open (`formOpen === true`), the submit button transitions cleanly to **Retry Upload & Save**, and `actionError` explains clearly that metadata (and `saved.slug`) succeeded while media upload failed and retrying will resume without creating duplicates.
   - Retrying submits `provider.artworks.update(saved.id, ...)` with the exact original `slug` and uploads to `saved.id` without slug conflict, duplicate `artworks` rows, or duplicate `artwork_images` rows.
2. **Primary image reuse guard & final refresh safety:**
   - Before calling Storage upload, `ArtworkManager` checks `const existingPrimaryImageId = editingPrimaryImageId || saved.primaryImageId || null;` and routes to `replaceArtworkMedia` if a primary image slot already exists, preventing accidental second `sort_order: 0` image rows.
   - Immediately upon `mediaResult` returning (before final `reload()`), `ArtworkManager` updates `editingPrimaryImageId`, `editingInitialImageUrl`, and `form.imageUrl`, revokes the pending blob URL, and clears `pendingUploadFile`.
   - `reload()` now returns `Promise<boolean>`. If final `reload()` fails after metadata and image upload both succeeded, `formOpen` closes cleanly (`setPendingUploadFile(null)` already committed) and displays an inline notice directing the admin to use the top `Retry` reload button rather than re-submitting upload/creation.
3. **Strict explicit slug validation on update (`supabaseCoreRepositories.ts`):**
   - In `SupabaseArtworkRepository.update(id, patch)`, when `patch.slug !== undefined`, empty/whitespace strings throw `createValidationError('Artwork URL slug cannot be blank.')` immediately rather than silently re-deriving a slug from `title`.

---

## 3. Files Changed

| File | Summary of Change |
| --- | --- |
| `src/components/admin/ArtworkManager.tsx` | Replaced soft-archive create rollback with ID-retaining recovery (`setEditingId`, `setEditingInitialSlug`, `form.slug` sync), primary-image slot reuse check, pre-refresh `pendingUploadFile` clear, boolean `reload()` handling on Stage 6 failure, and clear `Retry Upload & Save` CTA. |
| `src/repositories/supabase/supabaseCoreRepositories.ts` | Fixed `SupabaseArtworkRepository.update()` so explicit blank `patch.slug` throws `VALIDATION_ERROR` cleanly instead of falling back to title slugification. |
| `src/utils/__tests__/phase45dRemediation.test.tsx` | Updated `F45C-01` UI retry test to assert ID retention (no `delete()` soft-archive, `create` called once, `update` called once with preserved slug) instead of the previous compensating `delete()`. |
| `src/utils/__tests__/phase45fRetryConsistency.test.tsx` | Added 8 comprehensive test suites covering all 9 required scenarios and all 6 failure stages using a strict PostgreSQL-semantics mock (global non-partial `UNIQUE(slug)` across active and archived rows) plus real `uploadArtworkMediaWorkflow`. |
| `supabase/tests/09_phase45f_artwork_retry_tests.sql` | Added isolated PostgreSQL 16.11 SQL tests verifying global archived slug uniqueness (`unique_violation`), update retry on retained `artworks.id` with same slug, `artwork_print_sizes` preservation, single `artwork_images` row, and `public_artwork_image_catalogue` projection sync. |

Migrations `0001`–`0017` were not altered.

---

## 4. Failure Stages & Scenarios Tested

### Failure Stages Verified (Section 3)

| Stage | Behavior Verified | Verification Source |
| --- | --- | --- |
| 1. Artwork DB insertion failure | `create()` rejection leaves zero rows (`rows.length === 0`); retry creates cleanly. | `phase45fRetryConsistency.test.tsx` |
| 2. Image encoding failure | Canvas `toBlob` / WebP pre-encode failure aborts BEFORE `create()` / `update()`; zero DB rows created or mutated. | `phase45fRetryConsistency.test.tsx` |
| 3. Storage upload failure | Retained `saved.id` (`is_archived = false`) and `slug`; `delete()` not called; retry resumes via `update(saved.id)` with zero duplicates. | `phase45fRetryConsistency.test.tsx`, `phase45dRemediation.test.tsx` |
| 4. `artwork_images` DB insert failure | `uploadArtworkMediaWorkflow` catches DB insert error and deletes both `artwork-originals` and `artwork-public` objects from Storage. | `phase45fRetryConsistency.test.tsx`, `supabaseStorageSecurity.test.ts` |
| 5. Primary image assignment | Pre-existing `primaryImageId` routes to `replaceArtworkMedia` instead of inserting a duplicate `artwork_images` row. | `phase45fRetryConsistency.test.tsx` |
| 6. Final repository refresh failure | `pendingUploadFile` and `editingPrimaryImageId` are finalized before `reload()`; failed `reload()` shows explicit Retry banner without re-uploading. | `phase45fRetryConsistency.test.tsx` |

### Domain & DB Scenarios Verified (Section 4)

| Scenario | Scope | Outcome |
| --- | --- | --- |
| New artwork creation succeeds (metadata + `printSizes` + WebP upload) | Mocked provider + React UI | **PASS** |
| New artwork upload failure leaves recoverable non-archived record | Mocked strict DB + React UI | **PASS** |
| Retry with original slug succeeds without `23505` conflict | Mocked strict DB + Real PG 16.11 | **PASS** |
| Retry produces single active artwork and single media relationship | Mocked strict DB + Real PG 16.11 | **PASS** |
| Existing artwork replacement failure preserves old artwork and old primary image | Mocked strict DB + React UI | **PASS** |
| Archived artwork slug uniqueness remains enforced | `SupabaseArtworkRepository` + Real PG 16.11 | **PASS** |
| Local provider create/edit workflow remains unchanged | Real local provider + React UI | **PASS** |

---

## 5. Verification Results (Latest Runs)

| Check | Scope | Result | Exit Code |
| --- | --- | --- | --- |
| `npx tsc --noEmit` | Full TypeScript typecheck | **PASS** | `0` |
| `npm test` | Vitest (`13` files, `128/128` tests passed; mocked repositories/browser canvas in React UI tests) | **PASS** | `0` |
| `npm run build` | `tsc -b && vite build` production bundle | **PASS** | `0` |
| Isolated PostgreSQL `16.11` | Migrations `0001`–`0017` applied cleanly; SQL suites `01`, `02`, `04`, `05`, `06`, `07`, `08`, `09` passed; 4-process guest-phone concurrency, 4-process identical idempotency concurrency, and 2-process conflicting idempotency concurrency races passed (`PG_EXIT=0`) | **PASS** | `0` |

Note on legacy suite `03`: Per prior Phase 4.3D.2B baseline policy, `03_phase41b_security_regression_tests.sql` predates Phase 4.3C.1 / 4.4A schema changes (`public.current_customer_id()` moved to `private` schema) and was intentionally excluded while suites `01`, `02`, `04`, `05`, `06`, `07`, `08`, and `09` cover all active constraints, RLS policies, Storage rules, inquiry CRM protections, and Phase 4.5F retry consistency.

---

## 6. Remaining Limitations & Boundaries Respected

- **Mocked vs. Live Runtime:** Frontend Vitest specs mock Supabase Storage / Canvas WebP encoding and PostgREST clients; PostgreSQL constraints, RLS, and triggers were executed on an isolated local PostgreSQL `16.11` cluster with `00_supabase_local_shim.sql`. Live Supabase Auth, PostgREST, hosted Storage buckets, and Deno Edge Function HTTP execution remain unverified locally and deferred to staging deployment verification.
- **Boundaries Preserved:** Hosted Supabase (`medevquytqjeclzzdxzr`) remains untouched at migration `0013`; no Storage buckets, Edge Functions, Vercel settings, default `VITE_DATA_PROVIDER=local` setting, or Git commits/pushes were executed.
