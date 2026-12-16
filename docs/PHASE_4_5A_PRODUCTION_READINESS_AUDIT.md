# Phase 4.5A — Production Readiness and Authentication Audit

**Project:** Sid's Artverse  
**Workspace:** `C:\webdevelopement\theartist\`  
**Date:** December 16, 2026  
**Hosted Staging Project:** `medevquytqjeclzzdxzr` (`ACTIVE_HEALTHY`, PostgreSQL `17.12`, hosted migrations verified at `0001`–`0013`, `0` Auth users, `0` buckets, `0` artworks)  
**Audit Scope:** Read-only end-to-end production readiness review across Admin Authentication, Edge Functions, Provider Wiring, Storage & Image Processing, Vercel Config, and Deployment Prerequisites. No code, SQL migrations, hosted Supabase objects, Vercel env vars, or Git history were modified.

---

## Executive Verdict

**Verdict: NOT READY FOR PRODUCTION ACTIVATION (Architecture Verified Locally; Multiple Launch Blockers Remain)**

While the **database security architecture** (`0001`–`0017`), **`submit-inquiry` hardening**, **fail-closed `SupabaseClient` guard**, and **repository interface separation** are locally strong and verified under isolated PostgreSQL `16.11` and mocked unit/UI tests, **live production cutover is blocked** by five concrete gaps:
1. **`/admin` has zero authentication route guard or login UI** ([App.tsx](file:///c:/webdevelopement/theartist/src/App.tsx#L27), [AdminPage.tsx](file:///c:/webdevelopement/theartist/src/pages/AdminPage.tsx#L21-L87)).
2. **Public pages and 4 of 5 admin managers are still hardcoded to synchronous `localStorage`** (`storageService.ts`), not async `RepositoryProvider`, and no `VITE_DATA_PROVIDER` switch exists ([provider.ts](file:///c:/webdevelopement/theartist/src/repositories/provider.ts#L99-L117)).
3. **Migrations `0014`–`0017`, two Storage buckets, and all three Edge Functions are local-only** (not yet deployed to `medevquytqjeclzzdxzr`).
4. **Live Deno / Docker Edge Runtime & WASM WebP encoding are unverified locally** (`501 IMAGE_ENCODER_UNAVAILABLE` remains active for raw uploads without pre-encoded WebP derivatives; [imageProcessor.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/imageProcessor.ts#L403-L407)).
5. **Inconsistent `ALLOWED_ORIGIN` enforcement & unconfigured `ADMIN_REQUIRE_AAL2` across Edge Functions** ([edgeRuntime.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/edgeRuntime.ts#L116-L156), [admin-artwork-media/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/admin-artwork-media/index.ts#L94)).

---

## 1. Findings by Severity

### Critical Blockers

#### F-45A-01 [CRITICAL] — `/admin` Route Has No Authentication Guard or Sign-In Flow
- **Evidence:** [App.tsx](file:///c:/webdevelopement/theartist/src/App.tsx#L27) renders `<Route path="/admin" element={<AdminPage />} />` publicly without any session or `is_artist_admin()` check. [authService.ts](file:///c:/webdevelopement/theartist/src/services/authService.ts) (`signInArtistAdmin`, `checkIsArtistAdmin`, `getCurrentAuthSession`, `signOutAuthSession`) is **never imported anywhere in `src/pages/` or `src/components/`**.
- **Risk:** Switching `VITE_DATA_PROVIDER=supabase` without first gating `/admin` exposes the admin dashboard chrome to anonymous browsers (though RLS still blocks database writes without an authenticated `admin_users` JWT, admin UX/operations are unusable and unprotected).
- **Remediation:** Add an `AdminAuthGuard` / login gate around `/admin` calling `signInArtistAdmin()`, verifying `checkIsArtistAdmin()` on session restore, listening to `onAuthStateChange` for session expiry/sign-out, and displaying generic sign-in errors.

#### F-45A-02 [CRITICAL] — Frontend Pages & Admin Managers Still Read/Write `localStorage` Synchronously
- **Evidence:** Inspected `src/pages/*.tsx`, `src/hooks/useArtistSettings.ts`, and `src/components/admin/*.tsx`:
  - `HomePage.tsx`, `ArtworkDetailPage.tsx`, `JournalPage.tsx`, `JournalDetailPage.tsx`, `CommissionPage.tsx` (medium dropdown), `ArtworkManager.tsx`, `FrameManager.tsx`, `JournalManager.tsx`, and `SettingsManager.tsx` (`useArtistSettings`) still call synchronous `artworkService` / `frameService` / `journalService` / `settingsService` (`storageService.ts` / `localStorage`).
  - Only [InquiryModal.tsx](file:///c:/webdevelopement/theartist/src/components/quotation/InquiryModal.tsx), [CommissionPage.tsx](file:///c:/webdevelopement/theartist/src/pages/CommissionPage.tsx) (submit), and [LeadsManager.tsx](file:///c:/webdevelopement/theartist/src/components/admin/LeadsManager.tsx) use `getRepositoryProvider()`, and all three call `getRepositoryProvider()` with default `'local'`. No `VITE_DATA_PROVIDER` env selector exists yet in [provider.ts](file:///c:/webdevelopement/theartist/src/repositories/provider.ts#L99-L117).
- **Remediation:** Add explicit `VITE_DATA_PROVIDER` resolution (never silently falling back from `'supabase'` to `'local'`) and migrate public pages + remaining admin managers to async `RepositoryProvider` hooks cleanly.

### High Severity

#### F-45A-03 [HIGH] — Server WebP Encoder Unavailable (`501`) & Admin Upload UI Unwired
- **Evidence:** [admin-artwork-media/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/admin-artwork-media/index.ts#L115) invokes `createImageProcessor()` with no WASM encoder; raw JPEG/PNG uploads without pre-encoded `display` + `thumbnail` WebP blobs fail intentionally with `501 IMAGE_ENCODER_UNAVAILABLE` ([imageProcessor.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/imageProcessor.ts#L403-L407)). [ArtworkManager.tsx](file:///c:/webdevelopement/theartist/src/components/admin/ArtworkManager.tsx) still produces Base64 Data URLs instead of calling `SupabaseStorageRepository.uploadArtworkMedia()`, and no UI triggers `getOriginalSignedUrl()`.
- **Impact:** Admin artwork image uploads to Supabase Storage cannot optimize raw uploads server-side until `@imagemagick/magick-wasm` (under Deno/Docker) or validated client WebP derivative generation is completed and wired.

#### F-45A-04 [HIGH] — Live Edge Function Runtime & Storage Owner DDL Unverified on Hosted Staging
- **Evidence:** Live Supabase MCP confirms `medevquytqjeclzzdxzr` still sits at migration `0013` (`auth_users = 0`, `buckets = 0`, `artworks = 0`). Local Docker Desktop & Deno CLI are absent, so `deno check`, `supabase start`, live Cloudflare `cf-connecting-ip`, live Storage `storage.objects` ownership during [0014](file:///c:/webdevelopement/theartist/supabase/migrations/0014_artwork_storage_setup.sql#L74-L105), and live `ALLOWED_ORIGIN` CORS remain unverified.

### Medium Severity

#### F-45A-05 [MEDIUM] — Inconsistent `ALLOWED_ORIGIN` Config Enforcement Across Edge Functions
- **Evidence:** [submit-inquiry/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/submit-inquiry/index.ts#L137-L143) calls `hasValidCorsConfig()` and returns `500 SERVER_CONFIG_MISSING` on `OPTIONS` and `POST` when `ALLOWED_ORIGIN` is missing or malformed outside dev. In contrast, [admin-artwork-media/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/admin-artwork-media/index.ts#L94) and [admin-original-signed-url/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/admin-original-signed-url/index.ts#L39) call only `buildCorsHeaders()` (omitting `Access-Control-Allow-Origin` in prod, which blocks browser CORS, yet returning `200 'ok'` on `OPTIONS` and letting non-CORS `POST` proceed to auth checks). Neither admin function passes `{ isDevelopment }` explicitly.
- **Recommendation:** Align `admin-artwork-media` and `admin-original-signed-url` with `submit-inquiry`'s `hasValidCorsConfig()` fail-closed preflight/POST check.

#### F-45A-06 [MEDIUM] — Body Parsed Before Admin Verification in Admin Edge Functions & Opt-In AAL2
- **Evidence:** [admin-original-signed-url/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/admin-original-signed-url/index.ts#L63-L88) parses `await req.json()` and [admin-artwork-media/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/admin-artwork-media/index.ts#L120-L156) parses `await req.json()` / `await req.formData()` **before** `verifyArtistAdminRequest()` runs inside the workflows (`adminAuth.ts` verifies `getUser()` + `is_artist_admin()` + `admin_users`), without a `32 KiB` streaming ceiling on JSON routes. Additionally, `ADMIN_REQUIRE_AAL2` ([edgeRuntime.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/edgeRuntime.ts#L253)) defaults to `false` unless explicitly set to `'true'`, leaving admin Storage mutations at `AAL1` until MFA is enrolled and enabled.

#### F-45A-07 [MEDIUM] — `authService.ts` Missing `onAuthStateChange` Session Lifecycle & MFA (`AAL2`) Helpers
- **Evidence:** [authService.ts](file:///c:/webdevelopement/theartist/src/services/authService.ts#L14-L73) verifies `is_artist_admin()` on sign-in and rejects non-admin accounts cleanly via `signOut()`, but lacks `onAuthStateChange` subscription for token refresh failures / expiry, lacks an `is_artist_admin_aal2()` / `mfa.getAuthenticatorAssuranceLevel()` helper for sensitive admin ops, and forwards raw `auth.signInWithPassword` `error.message`.

### Low Severity & Verified Controls

#### F-45A-08 [LOW] — Gateway `verify_jwt` Explicit Config & UI Bot Protection (Turnstile)
- [supabase/config.toml](file:///c:/webdevelopement/theartist/supabase/config.toml) contains no `[functions.*]` blocks (relying on default `verify_jwt = true`, which passes `supabase.functions.invoke` with the project publishable/anon Bearer token, while rejecting unauthenticated raw `curl` without the `apikey`/Bearer token).
- Public `submit-inquiry` relies on IP (`cf-connecting-ip`) + IP-bound phone buckets; Cloudflare Turnstile UI verification remains deferred for multi-IP bot resistance prior to high-traffic promotion.

---

## 2. Authentication Flow & Gaps

```
Current State (Local Demo):
  Visitor -> Browser GET /admin -> App.tsx:27 -> AdminPage (NO Auth Guard; localStorage only)

Target Production State (Designed in authService.ts & SQL 0002/0013, NOT YET WIRED):
  Admin User -> /admin Route Guard -> signInArtistAdmin(email, pw) [auth.signInWithPassword]
     -> RPC public.is_artist_admin() [SECURITY DEFINER -> admin_users WHERE id = auth.uid() AND is_active]
     -> If false: immediate client.auth.signOut() + 401 UNAUTHORIZED
     -> (Recommended MFA): check authenticatorAssuranceLevels / public.is_artist_admin_aal2()
     -> Subscribe to auth.onAuthStateChange -> clear admin state on SIGNED_OUT / expired session
     -> Admin Edge Functions (admin-artwork-media, admin-original-signed-url):
          Edge Gateway (verify_jwt=true) -> verifyArtistAdminRequest():
            1. extractBearerToken
            2. userClient.auth.getUser()
            3. userClient.rpc('is_artist_admin')
            4. serviceClient.from('admin_users') check
            5. Optional ADMIN_REQUIRE_AAL2='true': rpc('is_artist_admin_aal2') + user.aal === 'aal2'
```

- **Server-Side Isolation Confirmed:** Non-admin `authenticated` users and `anon` users cannot access `admin_users` (only `admin_users_self_select`), `customer_inquiries`, `studio_settings`, `artwork_images` (private `original_path`), or any `service_role` RPCs (`submit_public_inquiry`, `consume_inquiry_rate_limit`, `reserve_inventory_item`).
- **Browser Key Safety Confirmed:** [supabaseClient.ts](file:///c:/webdevelopement/theartist/src/services/supabaseClient.ts#L44-L90) explicitly rejects `sb_secret_` and `service_role` values in `VITE_SUPABASE_PUBLISHABLE_KEY` and validates `https://` URLs.

---

## 3. Edge Function Security Matrix

| Property | `submit-inquiry` | `admin-artwork-media` | `admin-original-signed-url` |
| --- | --- | --- | --- |
| **Access Model** | Public visitor (`POST`) via gateway `verify_jwt` default (`anon` JWT) | Admin only (`verifyArtistAdminRequest`) | Admin only (`verifyArtistAdminRequest`) |
| **Admin Auth Check** | N/A (public) | `getUser` + `is_artist_admin()` + `admin_users` | `getUser` + `is_artist_admin()` + `admin_users` |
| **AAL2 MFA Guard** | N/A | When `ADMIN_REQUIRE_AAL2='true'` | When `ADMIN_REQUIRE_AAL2='true'` |
| **`ALLOWED_ORIGIN` Strictness** | **`hasValidCorsConfig()` fail-closed (`500` on `OPTIONS` & `POST`)** | `buildCorsHeaders()` only (omits ACAO if invalid, `OPTIONS` returns `200`) | `buildCorsHeaders()` only (omits ACAO if invalid, `OPTIONS` returns `200`) |
| **Body Size / Stream Cap** | **`32 KiB` streaming + `Content-Length` check (`413`)** | Multipart binary caps (`5 MiB` / `15 MiB` after `formData()`) | Unbounded `req.json()` before admin check |
| **Rate Limiting** | Persistent dual IP (`cf-connecting-ip`) + `ip-phone` (`consume_inquiry_rate_limit`) | JWT + admin gated | JWT + admin gated |
| **Error Redaction** | `InquirySubmissionError` + sanitized `errorToResponse` (`500` masked) | `StorageSecurityError` + sanitized `errorToResponse` (`500` masked) | `StorageSecurityError` + sanitized `errorToResponse` (`500` masked) |
| **Service-Role Isolation** | Server Deno env only (`createEdgeServiceClient`) | Server Deno env only (`createEdgeSupabaseClients`) | Server Deno env only (`createEdgeSupabaseClients`) |

---

## 4. Storage & Provider Readiness Summary

- **Storage Buckets (`0014` + `storagePolicy.ts`):**
  - `artwork-public`: public `TRUE`, `5 MiB` limit (`300 KB` thumb `<= 720px`, `2 MiB` display `<= 1800px` WebP only), strict canonical UUID regex RLS policy `artwork_public_read`, zero direct client writes (`anon`/`authenticated` `SELECT` only).
  - `artwork-originals`: public `FALSE`, `15 MiB` limit (`jpeg`/`png`/`webp`), zero public/client policies, delivered strictly via `180s` admin signed URLs (`Cache-Control: no-store`).
  - Compatibility confirmed: [SupabaseStorageRepository](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseStorageRepository.ts#L48-L86) maps `public_artwork_images` (`display_path`, `thumbnail_path`) to `imageUrl` / `thumbnailUrl` and blocks `originals/*` paths.
- **Provider Readiness (`provider.ts`):**
  - Default remains `'local'`; `createSupabaseRepositoryProvider()` never falls back to `localStorage`. `Vercel` ([vercel.json](file:///c:/webdevelopement/theartist/vercel.json)) rewrites all routes to `/index.html` cleanly and deploys today with zero Supabase secrets because runtime stays `'local'`.

---

## 5. Deployment Dependency Order & Prerequisite Checklist (Not Yet Executed)

1. **Pre-Cutover Code & Security Remediation (Next Phase 4.5B/C):**
   - Enforce `hasValidCorsConfig()` consistently on `admin-artwork-media` & `admin-original-signed-url`, run `verifyArtistAdminRequest()` before body parsing, and bound `admin-original-signed-url` JSON body size.
   - Implement `/admin` route auth guard + login view + `onAuthStateChange` + MFA/AAL2 UX using [authService.ts](file:///c:/webdevelopement/theartist/src/services/authService.ts).
   - Add `VITE_DATA_PROVIDER` env selector and migrate public pages + remaining 4 admin managers (`ArtworkManager`, `FrameManager`, `JournalManager`, `SettingsManager`) to async `RepositoryProvider` + `SupabaseStorageRepository` (with real WebP derivative encoding via Deno WASM or validated client WebP pre-encoding).
2. **Hosted Supabase Provisioning (Requires Explicit Authorization):**
   - Push migrations `0014`–`0017` via `npx supabase db push --remote` (currently hosted DB sits safely at `0013`).
   - Provision `artwork-public` (`public=true`, `5 MiB`, `jpeg/png/webp`) and `artwork-originals` (`public=false`, `15 MiB`, `jpeg/png/webp`) + `artwork_public_read` policy via Dashboard/Storage Owner if `postgres` hits `insufficient_privilege` in `0014`.
   - Set Edge Function secrets (`ALLOWED_ORIGIN=https://<production-domain>`, `ADMIN_REQUIRE_AAL2` after MFA enrollment).
   - Deploy `submit-inquiry`, `admin-artwork-media`, and `admin-original-signed-url`.
3. **Auth & Initial Data Seeding:**
   - Provision the artist's Supabase Auth user out-of-band, insert `public.admin_users`, enroll artist TOTP MFA (`AAL2`), and seed `studio_settings` (`id = 1`, `checkout_enabled = false`) + artist-approved public artwork catalogue & images.
4. **Vercel Configuration & Staging Smoke Tests:**
   - Configure Vercel env vars (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_DATA_PROVIDER=supabase` — never `service_role`/`sb_secret_`).
   - Execute live smoke tests: `OPTIONS`/`POST` `submit-inquiry` (`cf-connecting-ip`, `403`/`409`/`413`/`429`), `/admin` unauthorized denial, admin login + signed URL (`180s`), WebGL `Frame3DViewer` CORS texture load, and public inquiry persistence.

---

## 6. Local vs. Hosted Evidence Separation

- **Verified Locally (PostgreSQL `16.11`, Vitest `103/103`, `tsc`, `vite build`):** Migrations `0001`–`0017`, SQL suites `01`–`08`, multi-session concurrency, Edge TypeScript handlers (mocked RPC/Storage), `supabaseClient` secret guard, `provider.ts` no-fallback guarantee, and static audit of `App.tsx`/`AdminPage.tsx`/`authService.ts`/admin components.
- **Verified on Hosted Staging (`medevquytqjeclzzdxzr` via Read-Only MCP):** Migrations end at `0013` (`0` Auth users, `0` Storage buckets, `0` objects, `0` artworks).
- **Unverified at Live Runtime:** Live Deno Edge Runtime, WASM WebP pixel encoding, `storage.objects` owner policy application in `0014`, live Cloudflare `cf-connecting-ip`, live GoTrue `aal2` JWT tokens, and live Vercel environment cutover.

---

## 7. Recommended Next Phase

Execute **Phase 4.5B — Frontend Provider Migration & `/admin` Auth Guard Implementation**:
1. Add the `/admin` authentication guard, `onAuthStateChange` expiry handling, and optional TOTP (`AAL2`) UX backed by `authService.ts`.
2. Standardize `hasValidCorsConfig()` and pre-body auth checks across `admin-artwork-media` and `admin-original-signed-url`.
3. Migrate public pages and the remaining 4 admin managers from synchronous `storageService` to async `RepositoryProvider` behind explicit `VITE_DATA_PROVIDER` (`'local'` default preserved until staging cutover).
