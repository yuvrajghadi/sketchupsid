# Phase 4.4A — Inquiry CRM Integration & Security Remediation Report

**Project:** Sid's Artverse  
**Workspace:** `C:\webdevelopement\theartist\`  
**Date:** December 15, 2026  
**Scope:** Local implementation & verification only (hosted Supabase `medevquytqjeclzzdxzr`, migrations `0014`–`0015`, Edge Functions, Vercel, checkout, and Git commits untouched)  

---

## Executive Summary

Phase 4.4A implemented the P0 and P1 security and integration findings from [PHASE_4_INQUIRY_CRM_READINESS_AUDIT.md](file:///c:/webdevelopement/theartist/docs/PHASE_4_INQUIRY_CRM_READINESS_AUDIT.md):
- Migrated [InquiryModal.tsx](file:///c:/webdevelopement/theartist/src/components/quotation/InquiryModal.tsx), [CommissionPage.tsx](file:///c:/webdevelopement/theartist/src/pages/CommissionPage.tsx), and [LeadsManager.tsx](file:///c:/webdevelopement/theartist/src/components/admin/LeadsManager.tsx) to the asynchronous `Promise`-based `RepositoryProvider.inquiries` contract while keeping `local` provider behavior intact.
- Created migration [0015_inquiry_crm_security_and_submission.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0015_inquiry_crm_security_and_submission.sql) with `REVOKE DELETE` historical preservation, command-specific admin RLS policies, persistent rate limiting, idempotency deduplication, and atomic `public.submit_public_inquiry(...)` (`service_role` only).
- Built the public `submit-inquiry` Edge Function ([submit-inquiry/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/submit-inquiry/index.ts) + [inquirySubmission.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/inquirySubmission.ts)).
- Fixed `SupabaseInquiryRepository` and `supabaseMappers.ts` to support all 7 CRM statuses, separate collector `message` vs admin `internal_notes`, persist guest customers & framing snapshots via `submit-inquiry`, and map `'commission-custom'` to `NULL` `artwork_id` without weakening UUID constraints.

**Verification Status:** TypeScript (`exit 0`), Vitest (`8` files, `96/96` passed), production build (`2868` modules, `exit 0`), and isolated PostgreSQL `16.11` (`0001`–`0015` + SQL tests `01`, `02`, `04`, `05`, `06`) all passed. Live Deno / Docker local stack execution remains pending until Docker Desktop & Deno are installed.

**Final Recommendation:** **CONDITIONAL PASS**

---

## 1. Files Created & Modified

### Created
- [0015_inquiry_crm_security_and_submission.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0015_inquiry_crm_security_and_submission.sql) — Delete preservation, command-specific policies, rate-limit table/sequence in `private` schema, `idempotency_key`, and transactional `submit_public_inquiry()` RPC.
- [06_phase44a_inquiry_crm_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/06_phase44a_inquiry_crm_tests.sql) — SQL security, customer isolation, archival preservation, idempotency, rate-limit, and privilege regression tests (`CRM-01`..`CRM-20`).
- [inquirySubmission.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/inquirySubmission.ts) — Shared Web-Standard validation, SHA-256 IP rate-limit keying, forbidden-field blocking, UUID validation, framing snapshot sanitization, and RPC orchestration.
- [submit-inquiry/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/submit-inquiry/index.ts) — HTTP handler (`handleSubmitInquiryRequest`) + `Deno.serve` entrypoint.
- [inquiryCrm.test.tsx](file:///c:/webdevelopement/theartist/src/utils/__tests__/inquiryCrm.test.tsx) — Unit and UI integration tests for `submit-inquiry`, mappers, all 7 statuses, `SupabaseInquiryRepository`, `InquiryModal`, `CommissionPage`, and `LeadsManager` (`7/7` passed).
- [PHASE_4_4A_INQUIRY_CRM_IMPLEMENTATION_REPORT.md](file:///c:/webdevelopement/theartist/docs/PHASE_4_4A_INQUIRY_CRM_IMPLEMENTATION_REPORT.md) — This implementation report.

### Modified
- [edgeRuntime.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/edgeRuntime.ts) — Added `createEdgeServiceClient()` for public Edge Functions backed strictly by server `SUPABASE_SERVICE_ROLE_KEY`.
- [lead.ts](file:///c:/webdevelopement/theartist/src/types/lead.ts) — Expanded `LeadStatus` to all 7 DB statuses (`ALL_LEAD_STATUSES`, `LEAD_STATUS_LABELS`), added `'general'` `InquiryType`, `updatedAt`, `inquiryNumber`, `internalNotes`, `customerId`, `mediumRequest`, `requestedWidth`, `requestedHeight`, and `idempotencyKey`.
- [errors.ts](file:///c:/webdevelopement/theartist/src/repositories/errors.ts) & [supabaseErrorHelper.ts](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseErrorHelper.ts) — Added typed `RATE_LIMITED` (`429`) error and PostgREST/Edge translation.
- [interfaces.ts](file:///c:/webdevelopement/theartist/src/repositories/interfaces.ts) — Scoped `InquiryUpdateInput` cleanly to `Partial<Pick<CustomerLead, 'status' | 'internalNotes'>>`.
- [storageService.ts](file:///c:/webdevelopement/theartist/src/services/storageService.ts), [leadService.ts](file:///c:/webdevelopement/theartist/src/services/leadService.ts), & [localCoreRepositories.ts](file:///c:/webdevelopement/theartist/src/repositories/local/localCoreRepositories.ts) — Added `idempotencyKey` deduplication in `saveLead`, `updateLead()` preserving `internalNotes` & `updatedAt`, `7..15` digit phone bounds, and CSV formula-prefix protection while keeping sync tests intact.
- [supabaseMappers.ts](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseMappers.ts) & [supabaseCoreRepositories.ts](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts) — Fixed commission `NULL` `artwork_id` mapping (`normalizeInquiryArtworkUuid`), wired `create()` to `submit-inquiry` Edge Function, mapped all 7 statuses verbatim, separated `notes` (`message`) from `internalNotes` (`internal_notes`), and updated `exportLeads` CSV headers.
- [InquiryModal.tsx](file:///c:/webdevelopement/theartist/src/components/quotation/InquiryModal.tsx) — Async `RepositoryProvider.inquiries.create()`, in-flight disable lock (`isSubmitting`), form-preserving retry with reused `idempotencyKey`, `7..15` digit phone bounds, and no silent localStorage fallback.
- [CommissionPage.tsx](file:///c:/webdevelopement/theartist/src/pages/CommissionPage.tsx) — Async `RepositoryProvider.inquiries.create()`, dimension parsing (`requestedWidth`/`requestedHeight`), in-flight lock, form-preserving retry with reused `idempotencyKey`, and `7..15` digit phone bounds.
- [LeadsManager.tsx](file:///c:/webdevelopement/theartist/src/components/admin/LeadsManager.tsx) — Async loading/error/retry banner, 7-status CRM dropdown selector, Detail Modal editor for `status` & private `internalNotes`, and async CSV/JSON export.
- [supabaseRepositories.test.ts](file:///c:/webdevelopement/theartist/src/utils/__tests__/supabaseRepositories.test.ts) — Added `functionsInvokeHandler` to `createMockSupabaseClient` and verified `42501 UNAUTHORIZED` mapping on `inquiries.updateStatus`.

---

## 2. Database & Security Decisions ([0015](file:///c:/webdevelopement/theartist/supabase/migrations/0015_inquiry_crm_security_and_submission.sql))

1. **Historical Preservation (`REVOKE DELETE` + Command-Specific Policies):** Revoked `DELETE` on `public.customer_inquiries` and `public.inquiry_framing_configs` from `PUBLIC`, `anon`, and `authenticated`. Replaced `customer_inquiries_admin_all` (`FOR ALL`) with explicit `customer_inquiries_admin_select`, `customer_inquiries_admin_insert`, and `customer_inquiries_admin_update` policies gated by `public.is_artist_admin()`. `inquiry_framing_configs` grants `SELECT` only (`FOR SELECT`).
2. **Fail-Closed Anonymous Access:** Anonymous callers retain **zero** grants on `customers`, `customer_inquiries`, `inquiry_framing_configs`, and `private.inquiry_rate_limits`, and zero execute privilege on `public.submit_public_inquiry()`.
3. **Guest Customer Linking Isolation:** Inside `submit_public_inquiry()`, repeat guest submissions match **only** existing rows where `auth_user_id IS NULL` and normalized numeric phone digits match (`regexp_replace`). Registered collector accounts (`auth_user_id IS NOT NULL`) are **never** linked or modified from unauthenticated guest submissions (verified by SQL test `CRM-02`).
4. **Atomic Persistence, Idempotency & Rate Limiting:**
   - Idempotency check runs first (`customer_inquiries_idempotency_uidx`); retries return existing metadata (`deduplicated = TRUE`) without charging rate limits or inserting duplicates.
   - `private.inquiry_rate_limits` enforces server-side sliding-window limits (`5` unique requests / `900s` default) per hashed IP key using row locking (`FOR UPDATE`).
   - Verified `artworks.is_archived = FALSE` check (`P0002` `ARTWORK_NOT_FOUND`), `private.inquiry_number_seq` (`INQ-YYYYMMDD-01001`), customer upsert, `customer_inquiries` insert (`status = 'new'`), and optional `inquiry_framing_configs` snapshot insert all commit atomically inside one PostgreSQL transaction.
5. **Private `internal_notes` Protection:** `internal_notes` is readable/writable only by `artist_admin` (`customer_inquiries` admin policies); never included in `public_artwork_images` or `public_studio_settings` or `submit-inquiry` public responses.

---

## 3. Edge Function Architecture ([submit-inquiry/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/submit-inquiry/index.ts))

- **Method & Type Guards:** Handles `OPTIONS` CORS preflight, rejects non-`POST` (`405`), non-`application/json` (`415`), and invalid JSON (`400`).
- **Allowlist & Validation:** Rejects client-supplied protected fields (`status`, `internalNotes`, `assignedTo`, `convertedOrderId`, `customerId`, `inquiryNumber`) with `400 FORBIDDEN_FIELDS`; enforces `customerName` (`1..120`), `phone` (`7..15` digits), `email`, `message` (`<= 4000`, required for `commission`/`general`), and strict UUID validation on non-empty/non-commission `artworkId`. Maps `commission` / `'commission-custom'` cleanly to `NULL`.
- **Rate Limit & Status Codes:** Hashes caller IP (`SHA-256`) and invokes `serviceClient.rpc('submit_public_inquiry', ...)` via `createEdgeServiceClient()` (server `SUPABASE_SERVICE_ROLE_KEY` only). Returns `201` (new), `200` (`deduplicated: true`), `400`, `404`, `429` (`Retry-After`), or sanitized `500` with `Cache-Control: no-store`.

---

## 4. Verification & Test Results

### Mocked / Node / Vitest Suite (`npx tsc --noEmit`, `npm test`, `npm run build`)
Executed after final code edit (`task-811`):
- `npx tsc --noEmit`: **PASS** (`exit 0`)
- `npm test` (`vitest run`): **PASS** (`8` files, **`96/96` tests passed**):
  - `audit.test.ts` (`5/5`)
  - `foundation.test.ts` (`13/13`)
  - `supabaseEdgeRuntime.test.ts` (`10/10`)
  - `supabaseRepositories.test.ts` (`14/14`)
  - `supabaseStorageSecurity.test.ts` (`12/12`)
  - `inquiryCrm.test.tsx` (`7/7` — *mocked RPC / mocked `RepositoryProvider`*)
  - `repositories.test.ts` (`19/19`)
  - `uiIntegration.test.tsx` (`16/16`)
- `npm run build` (`tsc -b && vite build`): **PASS** (`2868` modules transformed, built in `1.41s`, `exit 0`).

### Isolated Local PostgreSQL `16.11` Verification (`task-825`)
Executed on a clean disposable PostgreSQL `16.11` cluster with [00_supabase_local_shim.sql](file:///c:/webdevelopement/theartist/supabase/tests/00_supabase_local_shim.sql):
- Migrations `0001` through `0015` applied cleanly (`exit 0`).
- [01_constraints_and_inventory_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/01_constraints_and_inventory_tests.sql): **PASS** (`CONSTRAINT_AND_INVENTORY_TESTS_PASSED`)
- [02_negative_rls_security_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/02_negative_rls_security_tests.sql): **PASS** (`NEGATIVE_RLS_SECURITY_TESTS_PASSED`)
- [04_phase43c1_security_remediation_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/04_phase43c1_security_remediation_tests.sql): **PASS** (`PHASE_43C1_SECURITY_REMEDIATION_TESTS_PASSED`)
- [05_phase43d2_storage_setup_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/05_phase43d2_storage_setup_tests.sql): **PASS** (`PHASE_43D2_STORAGE_SETUP_TESTS_PASSED`)
- [06_phase44a_inquiry_crm_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/06_phase44a_inquiry_crm_tests.sql): **PASS** (`PHASE_44A_INQUIRY_CRM_TESTS_PASSED`)

*Note: All Vitest `submit-inquiry` and `SupabaseInquiryRepository` tests use deterministic in-memory RPC / mock Supabase clients; they validate request parsing, mappers, UI flows, and error translation rather than live Deno/GoTrue/PostgREST transport.*

---

## 5. Remaining Limitations & Deployment Prerequisites

### Remaining Runtime Limitations
1. **Deno & Docker Absent Locally:** Live `deno check`, `supabase start`, `supabase functions serve`, and browser-to-Edge-Function HTTP requests against local PostgREST + PostgreSQL remain unverified until Docker Desktop + Deno CLI are installed on the workstation.
2. **Production `/admin` Route Auth Gate:** Still in local demo mode until the global provider switch & `/admin` auth guard phase is executed; staging deployment should NOT enable `VITE_DATA_PROVIDER=supabase` before admin login enforcement on `/admin`.
3. **Contact Page General Inquiry Form:** Deferred intentionally until artist confirms whether `/contact` should add a persisted `general` inquiry form alongside WhatsApp/email links.

### Hosted Deployment Prerequisites (Future Authorized Phase Only)
1. Install Docker Desktop + Deno CLI locally to run `deno check` and live local `submit-inquiry` E2E verification.
2. Deploy migrations `0014` and `0015` to staging via `supabase db push` (after authorization).
3. Deploy `submit-inquiry` Edge Function with `ALLOWED_ORIGIN` configured in Supabase Edge Function secrets.
4. Confirm artist workflow preferences (retention, whether logged-in customers may view their own inquiry history, and `/contact` general inquiry form).

---

## 6. Final Status

**CONDITIONAL PASS** — Local database schema, RLS security hardening, transactional RPC, Edge Function validation logic, mappers, async frontend UI components, and all `96/96` Vitest + `5` PostgreSQL SQL test suites pass locally; live Deno/PostgREST Edge Function runtime verification awaits Docker + Deno availability.
