# Phase 4 — Inquiry CRM Readiness Audit

**Project:** Sid's Artverse  
**Workspace:** `C:\webdevelopement\theartist\`  
**Audit Date:** December 15, 2026  
**Audit Mode:** Strictly READ-ONLY (no code, migration, Supabase, Vercel, or Git modifications)  

---

## Executive Summary

Sid's Artverse already has a strong **PostgreSQL relational schema and fail-closed RLS foundation** (`customer_inquiries`, `inquiry_framing_configs`, `customers`, archival-safe foreign keys, `updated_at` triggers, and `admin_users` gating) alongside a functional **local-demo frontend inquiry and WhatsApp handoff UI** ([InquiryModal.tsx](file:///c:/webdevelopement/theartist/src/components/quotation/InquiryModal.tsx), [CommissionPage.tsx](file:///c:/webdevelopement/theartist/src/pages/CommissionPage.tsx), [LeadsManager.tsx](file:///c:/webdevelopement/theartist/src/components/admin/LeadsManager.tsx)).

However, the inquiry system is **NOT ready to enable `VITE_DATA_PROVIDER=supabase`** for production CRM use because:
1. Frontend components call synchronous `leadService` / `localStorage` directly instead of the async `RepositoryProvider.inquiries` abstraction.
2. No server-side **`submit-inquiry` Edge Function** exists yet to accept rate-limited anonymous visitor submissions.
3. [SupabaseInquiryRepository](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts#L595-L736) and [supabaseMappers.ts](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseMappers.ts#L507-L569) omit `customers` persistence, omit `inquiry_framing_configs` persistence, crash on sentinel `'commission-custom'` non-UUID `artwork_id` values, conflate `message` vs `internal_notes`, and collapse 7 PostgreSQL CRM statuses down to 2.

**Final Recommendation:** **CONDITIONAL PASS (Database security & local demo verified; frontend async wiring, public Edge Function, mapper completion, and CRM tests required before enabling Supabase inquiries).**

---

## 1. Current Architecture Inventory

### Frontend Entry Points & Services
- **Artwork Acquisition & Framing Inquiry:** [InquiryModal.tsx](file:///c:/webdevelopement/theartist/src/components/quotation/InquiryModal.tsx), launched from [ArtworkDetailPage.tsx](file:///c:/webdevelopement/theartist/src/pages/ArtworkDetailPage.tsx#L1020-L1103) and [QuotationPanel.tsx](file:///c:/webdevelopement/theartist/src/components/quotation/QuotationPanel.tsx). Persists contact draft (`customerName`, `phone`, `email`) in `sessionStorage` key `sketchupsid_inquiry_draft_v1`.
- **Custom Commission Inquiry (`/commission`):** [CommissionPage.tsx](file:///c:/webdevelopement/theartist/src/pages/CommissionPage.tsx) collects collector info, `preferredMedium` (sourced from `artworkService`), `dimensions`, and notes; constructs a zero-price `PriceBreakdown` with `artworkId: 'commission-custom'`, `selectedFrameSKU: 'UNFRAMED'`, and `inquiryType: 'commission_or_print'`.
- **Contact Concierge (`/contact`):** [ContactPage.tsx](file:///c:/webdevelopement/theartist/src/pages/ContactPage.tsx) is a read-only studio directory (`wa.me/<digits>`, `mailto:`, studio location, Instagram). There is currently **no contact/general inquiry form** on `/contact`.
- **Admin CRM UI (`/admin` → Customer Leads):** [LeadsManager.tsx](file:///c:/webdevelopement/theartist/src/components/admin/LeadsManager.tsx), rendered inside [AdminPage.tsx](file:///c:/webdevelopement/theartist/src/pages/AdminPage.tsx), lists inquiries, displays a detail modal, toggles `'new'` ↔ `'contacted'`, and exports CSV/JSON.
- **Synchronous Lead & LocalStorage Layer:** [leadService.ts](file:///c:/webdevelopement/theartist/src/services/leadService.ts) wraps `storageRepository` ([storageService.ts](file:///c:/webdevelopement/theartist/src/services/storageService.ts#L446-L520)) and generates WhatsApp `wa.me` URLs (`buildWhatsAppInquiryMessage`, `normalizeWhatsAppDigits`, `buildWhatsAppUrl`).
- **Repository Interfaces & Implementations:**
  - [InquiryRepository](file:///c:/webdevelopement/theartist/src/repositories/interfaces.ts#L72-L78): async CRUD + `updateStatus` + `exportLeads`.
  - [LocalInquiryRepository](file:///c:/webdevelopement/theartist/src/repositories/local/localCoreRepositories.ts#L332-L405): async wrapper delegating to synchronous `leadService` / `storageRepository`.
  - [SupabaseInquiryRepository](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts#L595-L736): direct PostgREST queries against `customer_inquiries` + `customers` + `inquiry_framing_configs`.

### Database Schema, Constraints, Indexes & Triggers
- **Tables ([0002](file:///c:/webdevelopement/theartist/supabase/migrations/0002_identity_and_customers.sql), [0005](file:///c:/webdevelopement/theartist/supabase/migrations/0005_inventory_and_inquiries.sql), [0006](file:///c:/webdevelopement/theartist/supabase/migrations/0006_orders_and_order_items.sql)):**
  - `public.customers`: `id UUID`, `auth_user_id UUID UNIQUE NULL REFERENCES auth.users(id) ON DELETE SET NULL`, `full_name` (`1..120` trimmed chars), `email` (`<= 180` chars), `phone` (`7..15` numeric digits).
  - `public.customer_inquiries`: `id UUID`, `inquiry_number TEXT UNIQUE NOT NULL`, `legacy_id TEXT UNIQUE NULL`, `customer_id UUID NULL REFERENCES customers(id) ON DELETE SET NULL`, `inquiry_type IN ('artwork', 'custom_framing', 'commission', 'general')`, `artwork_id UUID NULL REFERENCES artworks(id) ON DELETE SET NULL`, `status IN ('new', 'contacted', 'awaiting_customer', 'quoted', 'converted', 'closed', 'spam')`, `subject`, `message` (non-empty trimmed), `medium_request`, `requested_width > 0`, `requested_height > 0`, `source IN ('website', 'whatsapp', 'other')`, `converted_order_id UUID NULL REFERENCES orders(id) ON DELETE SET NULL`, `assigned_to UUID NULL REFERENCES admin_users(id) ON DELETE SET NULL`, `internal_notes`, `created_at`, `updated_at`.
  - `public.inquiry_framing_configs`: `id UUID`, `inquiry_id UUID NOT NULL REFERENCES customer_inquiries(id) ON DELETE CASCADE`, `artwork_id UUID NULL REFERENCES artworks(id) ON DELETE SET NULL`, `configuration_snapshot JSONB NOT NULL`, `estimated_total_paise BIGINT CHECK (>= 0)`, `created_at`.
- **Indexes ([0009](file:///c:/webdevelopement/theartist/supabase/migrations/0009_indexes_and_constraints.sql#L46-L56)):** `customer_inquiries_status_created_idx (status, created_at DESC)`, `customer_inquiries_customer_idx`, `customer_inquiries_artwork_idx`, `inquiry_framing_configs_inquiry_idx`, `customers_phone_idx`, `customers_email_idx (lower(email))`.
- **Triggers ([0011](file:///c:/webdevelopement/theartist/supabase/migrations/0011_database_triggers.sql#L36-L37)):** `trg_customer_inquiries_updated_at` (`BEFORE UPDATE` sets `updated_at = NOW()`).

---

## 2. Complete Inquiry Lifecycle Trace & Gaps

### Flow A: Artwork / Framing / Print Inquiry (`InquiryModal`)
1. **Trigger:** Visitor clicks `Inquire` or `Commission` on [ArtworkDetailPage.tsx](file:///c:/webdevelopement/theartist/src/pages/ArtworkDetailPage.tsx) (`QuotationPanel` or sticky bar).
2. **Input & Validation:** Validates non-empty `customerName` and `phone.replace(/[^\d]/g, '').length >= 7`. **Gap:** Does not cap phone digits at `<= 15` (which PostgreSQL `customers.phone` enforces) and performs no email format check beyond browser `<input type="email">`.
3. **Persistence (`Local`):** Calls `leadService.submitInquiry(...)` synchronously → writes `lead-<uuid8>` + `createdAt` + `status: 'new'` to `art_gallery_leads_v1` in `localStorage`. **Gap:** No deduplication/double-submit guard; button stays enabled after click (until `savedLead` renders) and clicking `Save & Proceed` rapidly or closing/reopening allows duplicates.
4. **WhatsApp Handoff:** `buildWhatsAppUrl(whatsappNumber, lead)` opens `https://wa.me/<digits>?text=...` in a new tab via `window.open` AND renders a fallback `Open WhatsApp Chat` anchor (or `Inquiry Recorded` notice if Studio WhatsApp number has `< 8` digits).

### Flow B: Commission Inquiry (`CommissionPage`)
1. **Input:** Collects name, phone, optional email, `preferredMedium`, `dimensions`, `notes`.
2. **Persistence & Retry:** Calls `leadService.submitInquiry` with sentinel `artworkId: 'commission-custom'`, packing medium & desired size text inside `notes`. **Gap:** No `updatedAt` tracked locally; clicking `Submit another brief` resets form cleanly, but double-clicks on slow async requests have no idempotency token.

### Flow C: Contact Inquiry (`/contact`)
- **Finding:** Only offers direct outbound `wa.me` and `mailto:` links; no persisted `general` inquiry form exists despite PostgreSQL already supporting `inquiry_type = 'general'`.

### Flow D: Admin Review, Status Transitions & Follow-up (`LeadsManager`)
1. **Read:** `LeadsManager` reads `leadService.list()` **once on initial mount** (`useState(() => ...)`). **Gap:** Synchronous only; no `async` loading spinner, fetch error banner, or retry mechanism for Supabase calls.
2. **Status Transition:** Toggles strictly between `'new'` and `'contacted'`. **Gap:** PostgreSQL supports `awaiting_customer`, `quoted`, `converted`, `closed`, `spam`, plus `internal_notes`, `assigned_to`, and `converted_order_id` — none of these are editable or preserved in the UI, and [mapInquiryRowToDomain](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseMappers.ts#L527) coerces every non-`'new'` DB status into `'contacted'`.
3. **Notes Collision Hazard:** Locally, `lead.notes` holds the collector's message. In [SupabaseInquiryRepository.update](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts#L670-L674), `patch.notes` writes to **`internal_notes`**, while [mapInquiryRowToDomain](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseMappers.ts#L535) reads **`row.message`** (ignoring `row.internal_notes`). Admin note updates silently disappear in the UI.
4. **Export (`CSV` / `JSON`):** Properly escapes formula/delimiter characters in both [storageService.ts](file:///c:/webdevelopement/theartist/src/services/storageService.ts#L481-L487) (`escapeCsvCell`) and [supabaseCoreRepositories.ts](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts#L66-L72), though formula-injection prefixes (`=`, `+`, `-`, `@`) in user-supplied `notes`/`customerName` when opened in Excel are not neutralized (low-risk hardening improvement).

---

## 3. Security Audit

| Requirement | Verified DB / Edge State | Findings & Risks |
|---|---|---|
| **Anon submit only permitted fields** | **PASS at DB layer** (anon has `0` grants on `customer_inquiries`, `customers`, `inquiry_framing_configs`). **GAP in architecture:** Public submission Edge Function (`submit-inquiry`) is not built yet. | Once `submit-inquiry` is built, it must accept only strict validated visitor fields, ignore client `status`/`assigned_to`/`converted_order_id`/`internal_notes`, validate `artwork_id` (`is_archived = FALSE`), and rate-limit/captcha-protect public submissions. |
| **Anon cannot read inquiries** | **PASS** (verified in `02_negative_rls_security_tests.sql` & `04_phase43c1_security_remediation_tests.sql` on PG `16.11`). | Zero table privileges for `anon`; RLS enabled. |
| **Customers cannot read others' inquiries** | **PASS** (customers cannot read *any* `customer_inquiries` / `inquiry_framing_configs`). | Only `customer_inquiries_admin_all` and `inquiry_framing_configs_admin_select` exist (`is_artist_admin()`). Guest inquiry submission MUST NOT attach/merge unverified PII onto an authenticated customer's `auth_user_id` account automatically. |
| **Only authorized artist admin manages inquiries** | **PASS at DB RLS**; **GAP on `/admin` frontend**. | DB uses `public.is_artist_admin()`. Wait until `/admin` route guards against `authService` admin verification before switching provider to `'supabase'`. Note also `GRANT INSERT, UPDATE, DELETE` + `FOR ALL` in [0010_rls_policies.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0010_rls_policies.sql#L71-L73) allows an authenticated admin to `DELETE` inquiry rows via direct PostgREST even though the repository blocks `delete()`; should be restricted to `SELECT, INSERT, UPDATE` (`REVOKE DELETE`) unless hard-delete is desired. |
| **Service-role key server-side only** | **PASS** | Publishable-key guard verified in [supabaseRepositories.test.ts](file:///c:/webdevelopement/theartist/src/utils/__tests__/supabaseRepositories.test.ts#L156-L172); no `VITE_` secret keys exist. |
| **No PII in public views** | **PASS** | `public_artwork_images` and `public_studio_settings` (`SECURITY INVOKER` backed by projection tables) contain zero customer/inquiry PII. |

---

## 4. Database & Data Integrity Assessment

- **Archival Survival (VERIFIED):** `customer_inquiries.artwork_id` (`ON DELETE SET NULL`), `inquiry_framing_configs.artwork_id` (`ON DELETE SET NULL`), and `customer_inquiries.converted_order_id` (`ON DELETE SET NULL`) ensure archiving or removing artworks or cancelling orders preserves historical inquiries cleanly.
- **Framing Immutability:** `inquiry_framing_configs` has `GRANT SELECT` only for `authenticated` + `inquiry_framing_configs_admin_select` (`FOR SELECT` only), preventing client tampering after creation.
- **Schema / Mapper Defects Found in `supabaseCoreRepositories.ts` & `supabaseMappers.ts`:**
  1. **Critical — Customer contact fields dropped on insert:** `mapLeadCreateToDbInquiry` omits `customer_id` and creates no `customers` row; `SupabaseInquiryRepository.create()` returns the in-memory `input` fields, masking that PostgreSQL stored `customer_id = NULL`.
  2. **Critical — Framing snapshot dropped on insert:** `SupabaseInquiryRepository.create()` never inserts into `inquiry_framing_configs`, discarding frame SKU, mat width/color, glazing, print size, dimensions, and `priceBreakdown`.
  3. **High — Non-UUID `artworkId` crash:** `CommissionPage` passes `'commission-custom'`, while `mapLeadCreateToDbInquiry` only turns `'commission'` into `NULL`. Passing `'commission-custom'` or legacy IDs (`art-...`) fails with PostgreSQL `22P02` invalid UUID.
  4. **Medium — Phone constraint mismatch:** `customers.phone` rejects `> 15` digits (`23514`), whereas frontend validation only checks `>= 7` digits.
  5. **Medium — Commission fields unmapped:** `medium_request`, `requested_width`, `requested_height`, and `source` (`whatsapp` vs `website`) exist in `customer_inquiries` but are not populated by `mapLeadCreateToDbInquiry`.
  6. **Medium — `inquiry_number` concurrency collision risk:** Client-side `INQ-${Date.now().toString(36)}` can collide on millisecond ties; Edge Function should use a monotonic sequence or cryptographic suffix plus client `idempotencyKey`.
  7. **Low — Server timestamp tracking:** `customer_inquiries.updated_at` auto-updates via `trg_customer_inquiries_updated_at`, while frontend `CustomerLead` lacks an optional `updatedAt` and `internalNotes` field.

---

## 5. Frontend & Backend Integration Readiness

- **Provider Switch Compatibility (NOT READY):** Switching `VITE_DATA_PROVIDER` from `'local'` to `'supabase'` today will **not** connect the Inquiry UI to Supabase because [InquiryModal.tsx](file:///c:/webdevelopement/theartist/src/components/quotation/InquiryModal.tsx), [CommissionPage.tsx](file:///c:/webdevelopement/theartist/src/pages/CommissionPage.tsx), and [LeadsManager.tsx](file:///c:/webdevelopement/theartist/src/components/admin/LeadsManager.tsx) import synchronous `leadService` instead of async `getRepositoryProvider().inquiries`.
- **Sync vs Async Interface Mismatch:**
  - `leadService.list()`, `submitInquiry()`, `setStatus()`, `exportAs()` are **synchronous**.
  - `InquiryRepository` (`getAll`, `create`, `updateStatus`, `update`, `exportLeads`) returns **`Promise<...>`**.
  - UI forms and `LeadsManager` currently lack `isSubmitting` / `isLoading` disabled states, async error banners, and retry controls.
  - Note: Popup blockers often block `window.open(waUrl, ...)` if invoked *after* an `await fetch(...)` (loss of user-gesture activation in Safari/mobile browsers). The post-submit confirmation card with the prominent `<a href={waUrl} target="_blank">` button in `InquiryModal` and `CommissionPage` handles this gracefully, and should remain the primary reliable handoff when async persistence finishes.

---

## 6. Test Execution & Coverage Gaps

### Executed Existing Suites (During This Audit)
Ran `npx vitest run` across inquiry-related, repository, and UI suites (`task-694`):
- [foundation.test.ts](file:///c:/webdevelopement/theartist/src/utils/__tests__/foundation.test.ts): **13/13 passed** (`buildWhatsAppInquiryMessage`, `buildWhatsAppUrl`, `leadService`).
- [audit.test.ts](file:///c:/webdevelopement/theartist/src/utils/__tests__/audit.test.ts): **5/5 passed**.
- [repositories.test.ts](file:///c:/webdevelopement/theartist/src/utils/__tests__/repositories.test.ts): **19/19 passed** (`LocalInquiryRepository` validation, status update, CSV export, delete conflict).
- [supabaseRepositories.test.ts](file:///c:/webdevelopement/theartist/src/utils/__tests__/supabaseRepositories.test.ts): **14/14 passed** (verifies `42501 UNAUTHORIZED` mapping on direct `customer_inquiries` insert).
- [uiIntegration.test.tsx](file:///c:/webdevelopement/theartist/src/utils/__tests__/uiIntegration.test.tsx): **16/16 passed** (`InquiryModal` end-to-end framed WhatsApp inquiry, `AdminPage` notice).
- **Total executed in audit:** `5` test files, **`67/67` passed**. *(DB RLS negative checks on `customer_inquiries` were previously verified on isolated PostgreSQL `16.11` in `02_negative_rls_security_tests.sql` and `04_phase43c1_security_remediation_tests.sql`.)*

### Missing Tests Identified
1. **UI Tests for `CommissionPage` & `LeadsManager`:** Zero Vitest UI tests exercise `/commission` submission, WhatsApp URL generation for custom commissions, `/admin` Customer Leads status toggling, detail modal inspection, or CSV/JSON export clicks.
2. **Async UI Submission / Double-Submit & Popup-Fallback Tests:** No tests cover `isSubmitting` lock, network failure + retry preserving user input, or missing WhatsApp number fallback state.
3. **`SupabaseInquiryRepository` Mapper & Hydrated Read Tests:** No unit tests cover `mapInquiryRowToDomain` with populated `customers` + `inquiry_framing_configs`, `commission` sentinel `artworkId`, `internal_notes` updates, or full 7-status round-trips.
4. **Edge Function `submit-inquiry` Security & Rate-Limit Tests (Future):** Need tests for anonymous visitor submission, rate limiting, idempotency deduplication, invalid phone length (`> 15` digits), archived/non-existent artwork rejection, oversized payload rejection, client-status injection rejection, and atomic DB cleanup (`customer_inquiries` + `inquiry_framing_configs`).
5. **SQL Constraint Tests on Inquiries:** Missing targeted SQL tests verifying `REVOKE DELETE` (if hardened), invalid status transitions (if constrained), and artwork archival preserving `customer_inquiries` + `inquiry_framing_configs` snapshots.

---

## 7. Prioritized Implementation Plan

*(Requires explicit user approval before modifying code or database; business-policy choices such as retention, status workflows, and whether authenticated buyers see their own inquiry history must be confirmed by the artist.)*

### P0 — Critical Security & Architecture Blockers
1. **Build `submit-inquiry` Supabase Edge Function (`service_role` behind strict validation & abuse controls):**
   - Accept public visitor requests (no login required) without exposing `customer_inquiries` or `customers` RLS to `anon`.
   - Enforce field length limits, phone digit range (`7..15`), email format check, optional `artwork_id` existence check (`is_archived = FALSE`), server-generated unique `inquiry_number`, and idempotency-key deduplication (preventing double-click duplicates) + IP/window rate limiting.
   - Persist guest `customers` row (without linking/mutating existing `auth_user_id`-owned accounts blindly), `customer_inquiries` row (`status = 'new'`, `source`), and immutable `inquiry_framing_configs` row cleanly.
2. **Preserve Historical Inquiries at PostgreSQL Level (`Migration 0015` when authorized):**
   - `REVOKE DELETE ON public.customer_inquiries, public.inquiry_framing_configs FROM authenticated;` and replace `FOR ALL` on `customer_inquiries_admin_all` with explicit `SELECT`, `INSERT`, `UPDATE` policies so direct PostgREST `DELETE` fails even for admin JWTs (use `status = 'closed' | 'spam'` instead).

### P1 — Repository, Mapper & Async Frontend Migration
3. **Update Domain & Mapper Contracts:**
   - Support full DB status enum (`new`, `contacted`, `awaiting_customer`, `quoted`, `converted`, `closed`, `spam`) cleanly across [lead.ts](file:///c:/webdevelopement/theartist/src/types/lead.ts) and [supabaseMappers.ts](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseMappers.ts) (while defaulting local demo UI gracefully).
   - Separate collector `message` vs admin `internalNotes`, add `updatedAt`, populate `medium_request` / `requested_width` / `requested_height`, and guard non-UUID `artworkId` values (`'commission-custom'`) -> `NULL` cleanly.
   - Wire `SupabaseInquiryRepository.create()` to invoke `submit-inquiry` Edge Function (or server-safe path) instead of direct RLS-blocked table inserts.
4. **Migrate `InquiryModal`, `CommissionPage`, and `LeadsManager` to Async `RepositoryProvider`:**
   - Route submissions and CRM updates through `getRepositoryProvider().inquiries` while keeping `LocalInquiryRepository` working identically under `local` provider.
   - Add `isSubmitting` button locks (double-submit protection), loading/error/retry banners, and `7..15` digit phone validation alignment.
   - Add an optional `General Inquiry` form on `/contact` (if approved by artist) backed by `inquiry_type = 'general'`.

### P2 — CRM Enrichment & Test Expansion
5. **Expand Admin `LeadsManager` CRM Controls (Subject to Artist Workflow Approval):**
   - Status selector across all CRM stages, editable `internal_notes`, optional `converted_order_id` display, CSV formula-prefix neutralization (`'`), and async refresh/pagination.
6. **Add Full Automated Test Coverage:**
   - Vitest UI suites for `CommissionPage` and `LeadsManager`, `SupabaseInquiryRepository` mapper/error tests, `submit-inquiry` Edge Function HTTP security/dedup tests, and PG SQL tests for `REVOKE DELETE` & archival survival.

---

## 8. Final Audit Recommendation

**CONDITIONAL PASS** — Existing local inquiry UX and PostgreSQL/RLS security isolation provide a solid foundation, and no customer PII is exposed today; however, **P0 and P1 items must be implemented and tested before switching `VITE_DATA_PROVIDER` to `supabase` for Inquiries.**
