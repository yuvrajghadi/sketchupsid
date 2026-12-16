# Phase 4.5C — Independent Integration and Regression Audit

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Audited Baseline:** [PHASE_4_5B_AUTH_AND_REPOSITORY_INTEGRATION_REPORT.md](file:///C:/webdevelopement/theartist/docs/PHASE_4_5B_AUTH_AND_REPOSITORY_INTEGRATION_REPORT.md)  
**Hosted Staging Reference:** `medevquytqjeclzzdxzr` (PostgreSQL 17.12, Singapore — untouched during audit; hosted schema stays at migration `0013`)  
**Audit Date:** 2026-12-16  
**Executive Verdict:** **CONDITIONAL PASS**

Zero critical `/admin` authorization bypasses or browser secret leaks were discovered, and local builds (`tsc`, Vite, Vitest `114/114`) pass cleanly. However, independent code-level inspection identified **3 High**, **3 Medium**, and **3 Low** functional, integration-consistency, and defense-in-depth findings—most notably broken Supabase artwork creation on auto-generated slugs, partial failure leaving orphan metadata on failed image uploads, editorial cover/portrait uploads sending inline JPEG Base64 strings rather than WebP objects, and lost HTTP error codes (`501`/`403`/`413`) in `SupabaseStorageRepository`—plus unverified live Deno/Docker/GoTrue runtime execution. Production cutover (`VITE_DATA_PROVIDER=supabase`) must wait until these items are remediated.

---

## 1. Findings Ranked by Severity

### Critical Findings
None observed in the inspected codebase.

---

### High Findings

#### F45C-01 — Artwork Creation Fails in Supabase Mode When URL Slug Is Left Blank, Print Sizes Are Dropped, and Failed Uploads Leave Orphan Rows (**VERIFIED**)
- **Affected Files & Lines:**
  - [ArtworkManager.tsx](file:///C:/webdevelopement/theartist/src/components/admin/ArtworkManager.tsx#L39-L53) (`EMPTY_FORM.slug = ''`) & [ArtworkManager.tsx:259-318](file:///C:/webdevelopement/theartist/src/components/admin/ArtworkManager.tsx#L259-L318) (`handleSubmit`) & [ArtworkManager.tsx:441-451](file:///C:/webdevelopement/theartist/src/components/admin/ArtworkManager.tsx#L441-L451) (`placeholder="auto-generated-from-title"`, not `required`)
  - [supabaseCoreRepositories.ts:218-272](file:///C:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts#L218-L272) (`SupabaseArtworkRepository.create` / `update`)
- **Reproduction Steps:**
  1. Select `VITE_DATA_PROVIDER=supabase` and open `/admin` → **Artworks** → **Add Artwork**.
  2. Fill **Title** (e.g. `"Coastal Monsoon No 4"`), leave **URL Slug** blank (`""`) as invited by its placeholder, and click **Create Artwork**.
  3. `SupabaseArtworkRepository.create()` rejects with `VALIDATION_ERROR: "Artwork title and slug are required."` (verified in [phase45cAuditRegression.test.ts](file:///C:/webdevelopement/theartist/src/utils/__tests__/phase45cAuditRegression.test.ts)).
  4. Additionally, if a valid slug is entered alongside a file upload whose `uploadArtworkMedia()` subsequently fails (e.g., `501 IMAGE_ENCODER_UNAVAILABLE`, `403`, or offline canvas failure), `provider.artworks.create(payload)` has already persisted the `artworks` row while `editingId` remains `null`; retrying submit creates a duplicate/conflict error rather than resuming media upload for the created ID.
  5. Independently, neither `SupabaseArtworkRepository.create()` nor `update()` persists `input.printSizes` into `artwork_print_sizes`, and `update()` does not update manual `imageUrl` entries in `artwork_images`.

#### F45C-02 — Journal Cover and Studio Portrait Uploads Persist Inline JPEG Base64 Strings Instead of Editorial WebP Storage Objects, and Custom Journal Slugs Are Overwritten (**VERIFIED**)
- **Affected Files & Lines:**
  - [JournalManager.tsx:121-139](file:///C:/webdevelopement/theartist/src/components/admin/JournalManager.tsx#L121-L139) (`handleCoverUpload` calls `processUploadedArtworkImage()` unconditionally)
  - [SettingsManager.tsx:55-68](file:///C:/webdevelopement/theartist/src/components/admin/SettingsManager.tsx#L55-L68) (`handlePortraitUpload` calls `processUploadedArtworkImage()` unconditionally)
  - [supabaseCoreRepositories.ts:542-559](file:///C:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts#L542-L559) (`const slug = slugifyTitle(input.title)` ignores `input.slug`)
  - [supabaseMappers.ts:456,487,500](file:///C:/webdevelopement/theartist/src/repositories/supabase/supabaseMappers.ts#L456)
- **Reproduction Steps:**
  1. In `supabase` mode, open **Journal** or **Studio Settings** and upload a cover photo or studio portrait.
  2. `processUploadedArtworkImage()` encodes an inline `data:image/jpeg;base64,...` string (up to ~1.1M chars) and sends it directly into PostgreSQL (`journal_entries.cover_image_path` / `studio_settings.artist_portrait_path` → `public_studio_profile`), never invoking `admin-artwork-media` (`action: 'upload-editorial'`, `scope: 'journal' | 'studio'`).
  3. Separately, creating a journal entry with a custom `URL Slug` silently ignores `input.slug` and forces `slugifyTitle(input.title)`.

#### F45C-03 — `SupabaseStorageRepository` Collapses Edge HTTP Error Codes (`501`, `403`, `413`, `415`) Into Generic `UNEXPECTED_ERROR` (**VERIFIED**)
- **Affected Files & Lines:**
  - [supabaseStorageRepository.ts:100-102,140-142,180-182,213-215](file:///C:/webdevelopement/theartist/src/repositories/supabase/supabaseStorageRepository.ts#L100-L102)
  - [supabaseErrorHelper.ts:40-87](file:///C:/webdevelopement/theartist/src/repositories/supabase/supabaseErrorHelper.ts#L40-L87)
- **Reproduction Steps:**
  1. Invoke `uploadArtworkMedia()`, `replaceArtworkMedia()`, `deleteArtworkMedia()`, or `getOriginalSignedUrl()` against an Edge Function returning HTTP `501 IMAGE_ENCODER_UNAVAILABLE`, `403 MFA_AAL2_REQUIRED`, or `413 PAYLOAD_TOO_LARGE`.
  2. Unlike `SupabaseInquiryRepository.create()`, `SupabaseStorageRepository` never awaits `error.context.json()`, passing the raw `FunctionsHttpError` (`{ name: 'FunctionsHttpError', message: 'Edge Function returned a non-2xx status code' }`) straight to `mapSupabaseError()`.
  3. As verified in [phase45cAuditRegression.test.ts](file:///C:/webdevelopement/theartist/src/utils/__tests__/phase45cAuditRegression.test.ts), the typed error code (`IMAGE_ENCODER_UNAVAILABLE` / `MFA_AAL2_REQUIRED`) and actionable message are lost and surfaced as `UNEXPECTED_ERROR`.

---

### Medium Findings

#### F45C-04 — Non-Admin Login Triggers Brief `SIGNED_IN` / `onAuthStateChange` Race in `AdminAuthGate` & No Active Expiry Timer When Idle (**VERIFIED CODE PATH / POTENTIAL UI RACE**)
- **Affected Files & Lines:**
  - [authService.ts:242-255](file:///C:/webdevelopement/theartist/src/services/authService.ts#L242-L255) (`signInArtistAdmin`)
  - [AdminAuthGate.tsx:107-143](file:///C:/webdevelopement/theartist/src/components/admin/AdminAuthGate.tsx#L107-L143)
- **Inspection Detail:**
  - `signInArtistAdmin()` awaits `signInWithPassword()`, which in `supabase-js` broadcasts `SIGNED_IN` synchronously to subscribers before `checkIsArtistAdmin()` completes and before `signOut()` executes on failure. `AdminAuthGate`'s `onAdminAuthStateChange` listener asynchronously calls `refreshAuthStatus({ silent: true })`, racing against `handleSignIn`'s `setLoginError` and `signOut()`. Server authorization (`is_artist_admin()`, RLS, Edge checks) remains intact, so this cannot escalate privileges, only cause transient UI state flicker (`403 Unauthorized` vs sign-in error).
  - Additionally, while an authenticated idle tab sits past `session.expires_at` without an auth event firing, UI state remains rendered until the next token refresh failure, `SIGNED_OUT` event, page reload, or backend query (which fails closed server-side).

#### F45C-05 — Raw Supabase/PostgreSQL Error Strings Forwarded in `500`/`502` `StorageSecurityError` Messages in `artworkStorageWorkflow.ts` (**VERIFIED**)
- **Affected Files & Lines:**
  - [artworkStorageWorkflow.ts:157-160,284-288,390-394,448-452,520-524](file:///C:/webdevelopement/theartist/supabase/functions/_shared/artworkStorageWorkflow.ts#L284-L288)
- **Inspection Detail:**
  - `submit-inquiry` sanitizes internal DB errors before HTTP return, whereas `uploadArtworkMediaWorkflow`, `replaceArtworkMediaWorkflow`, `deleteArtworkMediaWorkflow`, and `createOriginalSignedUrlWorkflow` embed raw `insertErr?.message`, `delErr.message`, `signErr?.message`, and bucket object paths inside `StorageSecurityError`, which `errorToResponse()` returns directly in JSON on HTTP `500`/`502`. Because these endpoints require a verified `artist_admin` JWT first (`verifyArtistAdminRequest()`), risk is bounded to authenticated admins, not public visitors, but error sanitization should match `_shared/edgeRuntime.ts`.

#### F45C-06 — `buildCorsHeaders()` Echoes `origins[0]` on Disallowed Origins & `admin-artwork-media` Multipart Stream Lacks Byte-Counting Limit Without `Content-Length` (**VERIFIED**)
- **Affected Files & Lines:**
  - [edgeRuntime.ts:159-165](file:///C:/webdevelopement/theartist/supabase/functions/_shared/edgeRuntime.ts#L159-L165) (`buildCorsHeaders`)
  - [admin-artwork-media/index.ts:154-160](file:///C:/webdevelopement/theartist/supabase/functions/admin-artwork-media/index.ts#L154-L160) (`assertContentLengthWithinLimit` + `await req.formData()`)
- **Inspection Detail:**
  - When `ALLOWED_ORIGIN` is configured (e.g. `https://sidsartverse.vercel.app`) and a request sends an untrusted `Origin: https://evil.example`, `buildCorsHeaders()` falls back to `Access-Control-Allow-Origin: origins[0]` instead of omitting the header (`Vary: Origin` still prevents cache poisoning and SOP blocks `evil.example`).
  - For `multipart/form-data` uploads, `assertContentLengthWithinLimit(req, 26 MiB)` checks only the `Content-Length` header. Unlike `readBoundedJsonObject()`, chunked requests omitting `Content-Length` call `req.formData()` directly before individual binary fields are bounded. `verifyArtistAdminRequest()` executes beforehand, limiting exposure strictly to authenticated admins.

---

### Low Findings

#### F45C-07 — `AdminAuthGate` Only Targets `verifiedFactors[0]` During MFA Verification & Leaves Unverified Factors on Modal Dismissal (**VERIFIED**)
- **Affected Files & Lines:** [AdminAuthGate.tsx:326,374-380](file:///C:/webdevelopement/theartist/src/components/admin/AdminAuthGate.tsx#L326)
- **Inspection Detail:** If multiple verified TOTP factors are enrolled on the artist account, the challenge screen automatically selects `verifiedFactors[0]` without a factor-picker dropdown. Opening the optional **Enable 2FA** modal calls `enrollTotpMfa()` immediately on open; closing without verifying leaves an unverified factor in GoTrue until `verified` or cleaned up (subject to `max_enrolled_factors = 10`).

#### F45C-08 — Legacy `ArtworkManager` / `JournalManager` / `SettingsManager` `VITE_ADMIN_REQUIRE_AAL2` Alignment Note (**POTENTIAL RISK**)
- **Affected Files & Lines:** [authService.ts:67-70,224](file:///C:/webdevelopement/theartist/src/services/authService.ts#L67-L70), [edgeRuntime.ts:297](file:///C:/webdevelopement/theartist/supabase/functions/_shared/edgeRuntime.ts#L297)
- **Inspection Detail:** Frontend (`VITE_ADMIN_REQUIRE_AAL2`) and Edge Functions (`ADMIN_REQUIRE_AAL2`) use separate env flags. If `ADMIN_REQUIRE_AAL2=true` is enabled on Edge Functions while `VITE_ADMIN_REQUIRE_AAL2` is false and the admin has not enrolled TOTP yet, `/admin` renders at AAL1 while Storage Edge calls reject with `403 MFA_AAL2_REQUIRED` (recoverable cleanly once user clicks **Enable 2FA**). Also notice `dist/` client bundle security is clean: `Select-String` confirms zero `SUPABASE_SERVICE_ROLE_KEY` or real `sb_secret_` secrets in client bundles (only the validation error literal in `supabaseClient.ts`).

#### F45C-09 — Missing `retry` UI Control Inside Optional `CommissionPage` Catalog Mediums Fetch & `AboutPage`/`ContactPage` Settings Loading State (**LOW / UX**)
- **Affected Files & Lines:** [CommissionPage.tsx:34-49](file:///C:/webdevelopement/theartist/src/pages/CommissionPage.tsx#L34-L49), [AboutPage.tsx:16](file:///C:/webdevelopement/theartist/src/pages/AboutPage.tsx#L16), [ContactPage.tsx:7](file:///C:/webdevelopement/theartist/src/pages/ContactPage.tsx#L7)
- **Inspection Detail:** When Supabase studio settings are still loading (`loading === true`), `AboutPage` and `ContactPage` display structural fallbacks with empty bio/contact blocks until `useArtistSettings()` resolves; if `provider.settings.getSettings()` errors, `AboutPage` and `ContactPage` do not render a settings error banner/retry button (unlike `SettingsManager`), showing `EMPTY_ARTIST_SETTINGS` defaults (`artistName: "Sid's Artverse"`, empty phone/email). Note: this never falls back to `localStorage` or invents contact info.

---

## 2. Domain-by-Domain Verification Matrix

| Domain | Verified Safe & Working | Gaps / Caveats Identified |
| --- | --- | --- |
| **`/admin` Authentication & MFA** | Unauthenticated, non-admin (`is_artist_admin()`), `signOut()`, expired `expires_at`, direct refresh, AAL1→AAL2 TOTP challenge, inline QR enrollment, and `local` demo isolation verified. No public signup exists. | Brief `SIGNED_IN` race on non-admin password login (**F45C-04**); `verifiedFactors[0]` assumption (**F45C-07**); live GoTrue JWT minting not tested locally. |
| **Public Pages (`Home`, `ArtworkDetail`, `Journal`, `JournalDetail`, `Commission`, `useArtistSettings`)** | All migrated away from synchronous `storageService`; load/error/retry, not-found, non-archived works, `status === 'published'` enforcement (`JournalDetailPage` / `JournalPage`), stale response cancellation, and zero `localStorage` fallback verified. | Empty settings fallback while loading/errored on `About`/`Contact` (**F45C-09**). |
| **Admin Managers (`Artwork`, `Frame`, `Journal`, `Settings`, `Leads`)** | Async CRUD, submit locks (`isSaving`), post-mutation reloads, lead status + internal notes preservation verified. | `ArtworkManager` blank slug + print sizes + partial create orphan (**F45C-01**); `Journal`/`Settings` Base64 JPEG uploads + ignored custom journal slug (**F45C-02**). |
| **Storage & WebP Guard** | Unavailable WebP fails closed without copying raw JPEG/PNG into `artwork-public` or Postgres; `getOriginalSignedUrl` (30–300s bounds, `no-store`) and `deleteArtworkMedia` work with rollback/cleanup. | `SupabaseStorageRepository` drops `FunctionsHttpError` JSON code/status (**F45C-03**); `501 IMAGE_ENCODER_UNAVAILABLE` server encoder remains unverified without Deno/WASM. |
| **Edge Functions (`submit-inquiry`, `admin-artwork-media`, `admin-original-signed-url`)** | Explicit `verify_jwt` config in `config.toml` (`false`/`true`/`true`), fail-closed `hasValidCorsConfig()`, pre-body `verifyArtistAdminRequest()`, 32 KiB JSON streaming limits, and sanitized `500`s verified via HTTP unit harness. | Raw DB/storage error text in `artworkStorageWorkflow` `500`/`502` (**F45C-05**); `origins[0]` ACAO & chunked multipart `req.formData()` buffering (**F45C-06**). |

---

## 3. Checks Executed & Exact Results (2026-12-16)

| Command / Environment | Verdict | Exact Details & Evidence Classification |
| --- | --- | --- |
| `npx tsc --noEmit` | **PASS** | Exit `0` after adding `phase45cAuditRegression.test.ts` (`src/` & `supabase/functions/` clean). |
| `npm test` (Vitest v4.1.12) | **PASS (11 files, 114/114 tests)** | Mocked/jsdom verification: all 109 prior tests + 5 new tests in [phase45cAuditRegression.test.ts](file:///C:/webdevelopement/theartist/src/utils/__tests__/phase45cAuditRegression.test.ts) passed (`0` failed, `0` skipped). |
| `npm run build` (`tsc -b && vite build`) | **PASS** | Exit `0`, built `dist/` cleanly (`dist/index.html`, `dist/assets/*.css`, `dist/assets/*.js`). Bundle scan confirmed zero server secrets leaked. |
| Isolated PostgreSQL `16.11` (`verify_pg16_44e.ps1`) | **PASS** | Genuine PG 16.11 run across migrations `0001`–`0017`, SQL suites `01, 02, 04, 05, 06, 07, 08`, guest-phone race (`CUSTOMERS=1|INQUIRIES=4`), and idempotency/conflict concurrency tests returned `ALL_44E_PG16_VERIFICATION_PASSED`. |
| Live Edge Runtime / GoTrue / Storage HTTP | **UNVERIFIED** | Docker Desktop and Deno CLI are absent on workstation; live runtime, WASM WebP encoder, and hosted gateway JWT validation were NOT executed. |

---

## 4. Remaining Blockers & Recommended Next Phase

1. **Docker Desktop & Deno Absence (Environment Blocker):** Live `supabase functions serve`, `deno check`, GoTrue TOTP issuance, and server-side WASM WebP encoding remain unverified locally.
2. **Hosted Deployment Not Authorized Yet:** Migrations `0014`–`0017`, Storage buckets (`artwork-public`, `artwork-originals`), Edge Functions, and admin account provisioning remain pending staging cutover authorization.

### Recommended Next Phase — **Phase 4.5D (Supabase Admin/Repository Gap Remediation)**
1. Fix **F45C-01**: Auto-slugify blank `slug` on artwork creation in `ArtworkManager` / `SupabaseArtworkRepository.create()`, update `editingId` if metadata creation succeeds before a failed media upload (or handle `printSizes` persistence cleanly), and support updating `artwork_images` cleanly.
2. Fix **F45C-02**: Route `JournalManager` cover uploads and `SettingsManager` portrait uploads through `admin-artwork-media` (`action: 'upload-editorial'`) when `provider.kind !== 'local'`, and honor optional custom `slug` in `SupabaseJournalRepository.create()`.
3. Fix **F45C-03**: Parse `FunctionsHttpError.context.json()` in `SupabaseStorageRepository` (matching `SupabaseInquiryRepository`) so `501 IMAGE_ENCODER_UNAVAILABLE`, `403 MFA_AAL2_REQUIRED`, and `413` surface accurately in `ArtworkManager`.
4. Address **F45C-04 / F45C-05 / F45C-06**: Guard `AdminAuthGate` against `signInArtistAdmin`'s transient `SIGNED_IN` event before `is_artist_admin()` rejects, sanitize DB error details in `artworkStorageWorkflow`, and tighten `buildCorsHeaders` disallowed-origin response + multipart size bounding.
