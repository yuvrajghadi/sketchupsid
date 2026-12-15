# Sid's Artverse — Phase 4.3C.1: Supabase Security Remediation & Local Verification Report

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Target Staging Ref:** `medevquytqjeclzzdxzr` *(NOT modified in this phase — local implementation & verification only)*  
**Artifacts Added:**
- [supabase/migrations/0013_security_view_and_policy_hardening.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0013_security_view_and_policy_hardening.sql)
- [supabase/tests/04_phase43c1_security_remediation_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/04_phase43c1_security_remediation_tests.sql)  
**Verification Timestamp:** `2026-12-15` (`22:48+05:30`)  
**Final Result:** **PASS** — Local migration (`0001`–`0013`) and security tests (`01`–`04`, `tsc`, `vitest`, `vite build`) pass cleanly.

---

## 1. Original Findings Addressed (From Phase 4.3C Audit)

| ID | Finding | Severity | Resolution in Migration `0013` |
|---|---|---|---|
| **CRIT-01** | `security_definer_view` on `public.public_artwork_images` and `public.public_studio_settings` (`security_invoker` unset) | Critical | Created zero-secret public projection tables (`public_artwork_image_catalogue`, `public_studio_profile`) synced via `SECURITY DEFINER` triggers from `artwork_images` / `studio_settings`, and recreated both views `WITH (security_invoker = true)`. |
| **MED-01** | `authenticated_security_definer_function_executable` (`public.current_customer_id()`, `public.is_artist_admin()`) | Warning | Relocated `current_customer_id()` to non-exposed schema `private.current_customer_id()`, updated all 9 RLS policies, and dropped `public.current_customer_id()`. Preserved `public.is_artist_admin()` for [authService.ts](file:///c:/webdevelopement/theartist/src/services/authService.ts#L17) (restricted strictly to `authenticated, service_role`). |
| **MED-02** | `auth_rls_initplan` on `admin_users_self_select` & `customers_own_select` | Warning | Updated both policies (plus `is_artist_admin()` and `private.current_customer_id()`) to evaluate `(SELECT auth.uid())` once per query. |
| **MED-03** | Admin MFA (`aal2`) & studio contact confirmation | Medium | Added non-lockout `public.is_artist_admin_aal2()` helper; documented MFA enrollment/recovery and public contact approval requirements below. |
| **INFO-04** | Trigger functions retained default `PUBLIC` `EXECUTE` grant | Info | Revoked `EXECUTE` from `PUBLIC` and `anon` on `set_updated_at()`, `enforce_refund_within_captured_limit()`, `validate_order_item_consistency()`, and `prevent_immutable_history_mutation()`. |

---

## 2. Chosen Remediation Architecture

### Why Public-Only Synced Projection Tables + `SECURITY INVOKER` Views Were Chosen

Inspecting [supabaseCoreRepositories.ts](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts#L84-L90), [supabaseCoreRepositories.ts](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts#L411-L420), [02_negative_rls_security_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/02_negative_rls_security_tests.sql#L110-L113), and [03_phase41b_security_regression_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/03_phase41b_security_regression_tests.sql#L149-L171) showed two strict constraints:
1. Frontend repositories query `public_artwork_images` and `public_studio_settings` directly, while admin writes target `artwork_images` and `studio_settings`.
2. Base tables `artwork_images` (contains `original_path`) and `studio_settings` (contains `tax_configuration`, `shipping_configuration`, `cod_configuration`) must remain completely inaccessible to `anon` (`insufficient_privilege`) and return `0` rows to non-admin `authenticated` users.
3. With `authenticated` holding table-level `SELECT` on `artwork_images` and `studio_settings` for admin console operations, opening base-table RLS to public `SELECT` would expose private columns to signed-in customers.

**Solution Implemented in `0013`:**
- Created `public.public_artwork_image_catalogue` (omits `original_path`) and `public.public_studio_profile` (omits `tax_configuration`, `shipping_configuration`, `cod_configuration`).
- Both projection tables have `rls_enabled = true`, `REVOKE ALL` from `PUBLIC, anon, authenticated`, `GRANT SELECT` ONLY to `anon, authenticated` (zero direct `INSERT`/`UPDATE`/`DELETE` even by admins), and read-only RLS policies (`artworks.is_archived = FALSE` and `id = 1`).
- `AFTER INSERT OR UPDATE OR DELETE` `SECURITY DEFINER` triggers (`sync_public_artwork_image_catalogue()`, `sync_public_studio_profile()`, `SET search_path = public, pg_temp`, executable by `service_role` only) keep the projection tables synchronized whenever admins or `service_role` update `artwork_images` or `studio_settings`, with idempotent backfill included in `0013`.
- Recreated `public.public_artwork_images` and `public.public_studio_settings` with `WITH (security_invoker = true)`, preserving exact view names, columns, repository compatibility, and base-table isolation.

---

## 3. Migration `0013` Changes, Grants & RLS Updates

### Schema & Object Changes ([0013_security_view_and_policy_hardening.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0013_security_view_and_policy_hardening.sql))
1. **New Projection Tables & Triggers:**
   - `public.public_artwork_image_catalogue` (+ `public_artwork_image_catalogue_artwork_sort_idx`, RLS policy `public_artwork_image_catalogue_public_select`, trigger `trg_sync_public_artwork_image_catalogue`)
   - `public.public_studio_profile` (+ RLS policy `public_studio_profile_public_select`, trigger `trg_sync_public_studio_profile`)
2. **Views Converted to `SECURITY INVOKER`:**
   - `public.public_artwork_images` (`reloptions = {security_invoker=true}`)
   - `public.public_studio_settings` (`reloptions = {security_invoker=true}`)
3. **Private Schema Relocation:**
   - Created schema `private` (`REVOKE ALL ON SCHEMA private FROM PUBLIC, anon`, `GRANT USAGE TO authenticated, service_role`).
   - Created `private.current_customer_id()` (`SECURITY DEFINER`, `STABLE`, `SET search_path = public, pg_temp`, `(SELECT auth.uid())`, `EXECUTE` granted only to `authenticated, service_role`).
   - Updated all `9` customer RLS policies (`customer_addresses_own_all`, `orders_customer_select`, `order_items_customer_select`, `order_framing_configs_customer_select`, `order_status_history_customer_select`, `payments_customer_select`, `payment_refunds_customer_select`, `shipments_customer_select`, `shipment_events_customer_select`) to call `(SELECT private.current_customer_id())`.
   - Dropped `public.current_customer_id()`.
4. **InitPlan & Helper Updates:**
   - Updated `public.is_artist_admin()` to use `(SELECT auth.uid())`; preserved `public` schema placement for [authService.ts](file:///c:/webdevelopement/theartist/src/services/authService.ts#L17) (`REVOKE ALL FROM PUBLIC, anon`, `GRANT EXECUTE TO authenticated, service_role`).
   - Updated `admin_users_self_select` and `customers_own_select` policies to use `(SELECT auth.uid())`.
   - Revoked `PUBLIC` and `anon` `EXECUTE` on trigger functions `set_updated_at()`, `enforce_refund_within_captured_limit()`, `validate_order_item_consistency()`, and `prevent_immutable_history_mutation()`.
5. **Non-Lockout Admin MFA (`AAL2`) Helper:**
   - Added `public.is_artist_admin_aal2()` (`SECURITY DEFINER`, `STABLE`, `SET search_path = public, pg_temp`, `EXECUTE` granted to `authenticated, service_role`), returning `TRUE` only when `public.is_artist_admin()` is `TRUE` and `(SELECT auth.jwt() ->> 'aal') = 'aal2'`.
   - Left `public.is_artist_admin()` non-blocking at `aal1` so the artist administrator is not locked out prior to TOTP MFA enrollment and ordinary visitors/customers are unaffected.

---

## 4. Verification Results

### 4.1 Environment & Migration Execution (Isolated Disposable PostgreSQL `16.11`)

- **Local Binaries Verified:** `psql.exe`, `initdb.exe`, `pg_ctl.exe` — `PostgreSQL 16.11`.
- **Disposable Cluster:** Initialized in scratch directory on `127.0.0.1:55432` (stopped and deleted in `finally` block; zero connection to hosted `medevquytqjeclzzdxzr`).
- **Local Shim Applied:** [00_supabase_local_shim.sql](file:///c:/webdevelopement/theartist/supabase/tests/00_supabase_local_shim.sql) + local `storage.buckets` / `storage.objects` policies matching [0010_rls_policies.original.sql](file:///c:/webdevelopement/theartist/supabase/backups/0010_rls_policies.original.sql).
- **Migrations Executed (`ON_ERROR_STOP=1`):** `0001` through `0013` all succeeded cleanly (`0` SQL errors).
- **Post-Test Catalog Verification on Local Cluster:**
  - `public.public_artwork_images`: `reloptions = {security_invoker=true}`
  - `public.public_studio_settings`: `reloptions = {security_invoker=true}`
  - `public_rls_enabled_tables`: `24` (`22` core tables + `2` projection tables, all `relrowsecurity = true`)

### 4.2 SQL Regression Test Results (All 4 Suites Passed)

| Suite | Scope Verified | Result |
|---|---|---|
| [01_constraints_and_inventory_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/01_constraints_and_inventory_tests.sql) | Schema defaults (`checkout_enabled = false`), `NULL` metadata preservation, inventory XOR/cap constraints, order/payment math, refund cap trigger, inventory RPCs | **PASS** (`CONSTRAINT_AND_INVENTORY_TESTS_PASSED`) |
| [02_negative_rls_security_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/02_negative_rls_security_tests.sql) | `anon` denial on PII/orders/payments/inquiries/`artwork_images`, metadata-spoofing anti-escalation, customer cross-tenant isolation, admin access, `audit_logs` immutability | **PASS** (`NEGATIVE_RLS_SECURITY_TESTS_PASSED`) |
| [03_phase41b_security_regression_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/03_phase41b_security_regression_tests.sql) | `order_items` consistency, concurrent print reservation idempotency, single captured payment per order, full-refund guard, simulated Storage bucket isolation, shipment anti-delete & history immutability | **PASS** (`PHASE_41B_SECURITY_REGRESSION_TESTS_PASSED`) |
| [04_phase43c1_security_remediation_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/04_phase43c1_security_remediation_tests.sql) | All 13 remediation scenarios: `security_invoker=true` on both views; `anon` & customer read of approved projections only; `original_path` and `tax/shipping/cod_configuration` inaccessible; `public_studio_profile` write blocked for `anon`/customers; `private.current_customer_id()` isolation & `NULL` for unlinked users; `is_artist_admin()` & `is_artist_admin_aal2()` (`aal1` vs `aal2`, forged metadata rejected); sync triggers from admin writes; RPC/trigger execute privilege restrictions; inventory/order RPC locks intact | **PASS** (`PHASE_43C1_SECURITY_REMEDIATION_TESTS_PASSED`) |

### 4.3 Application Typecheck, Unit Tests & Production Build

- **`npx tsc --noEmit`:** Exit code `0` (`0` errors).
- **`npm test` (`vitest run`):** `5` test files passed, `67` tests passed (`audit.test.ts` `5`, `foundation.test.ts` `13`, `supabaseRepositories.test.ts` `14`, `repositories.test.ts` `19`, `uiIntegration.test.tsx` `16`).
- **`npm run build` (`tsc -b && vite build`):** Exit code `0`, `2810` modules transformed, `dist/` built cleanly.

---

## 5. Runtime vs. Mocked Test Coverage & Remaining Limitations

- **Runtime SQL Coverage (Real PostgreSQL 16.11 Engine):** All constraints, triggers, RLS expressions, `SET LOCAL ROLE anon` / `SET LOCAL ROLE authenticated`, `GRANT`/`REVOKE` permissions, `SECURITY INVOKER` view execution, `SECURITY DEFINER` sync triggers, and `private` schema isolation were tested at **actual PostgreSQL SQL runtime**.
- **Mocked / Simulated Layers:**
  - `vitest` tests in [supabaseRepositories.test.ts](file:///c:/webdevelopement/theartist/src/utils/__tests__/supabaseRepositories.test.ts) use an in-memory mocked `SupabaseClient` (not a live network call to hosted PostgREST).
  - [00_supabase_local_shim.sql](file:///c:/webdevelopement/theartist/supabase/tests/00_supabase_local_shim.sql) simulates `auth.uid()`, `auth.jwt()`, `auth.users`, and `storage.buckets`/`storage.objects` via session GUCs and local tables.
- **What Cannot Be Verified Locally (Requires Hosted Staging Verification Post-Push):**
  - Execution on hosted PostgreSQL **`17.12`** (local verification ran on `16.11`).
  - Live PostgREST HTTP API surface & schema cache behavior (`/rest/v1/public_artwork_images`, `/rest/v1/public_studio_settings`, `/rest/v1/rpc/is_artist_admin`, confirming `private.current_customer_id` is absent from OpenAPI/PostgREST).
  - Hosted Supabase Database Linter (`get_issues`) confirming `0010_security_definer_view`, `0003_auth_rls_initplan`, and `current_customer_id` `0029` warnings are cleared.
  - Live Supabase GoTrue TOTP MFA enrollment and `aal2` JWT claim issuance.

---

## 6. Required Manual Approvals & Admin MFA Procedure

### 6.1 Public Studio Contact Information Approval
- `public.public_studio_settings` exposes `whatsapp_number` (`NULL` by default) and `email` (`''` by default) for the website's public Contact & WhatsApp inquiry workflow.
- **Deployment Requirement:** Before seeding `studio_settings (id = 1)` on staging/production, Siddhesh Gaonkar must explicitly approve that the configured `whatsapp_number` and `email` are dedicated public studio contact channels (not personal private contact details).

### 6.2 Admin TOTP MFA Enrollment & Recovery Procedure
1. **Provision & Enroll:** After creating the artist administrator account in Supabase Auth and inserting their UUID into `public.admin_users`, enroll at least one TOTP authenticator app (`[auth.mfa.totp] enroll_enabled = true`, `verify_enabled = true` in [supabase/config.toml](file:///c:/webdevelopement/theartist/supabase/config.toml#L40-L45)) plus a backup authenticator/recovery method.
2. **Verify `aal2`:** Confirm `auth.jwt() ->> 'aal' = 'aal2'` in an authenticated admin session before gating sensitive Edge Functions (`request-refund`, `admin-confirm-cod`, `export-leads`, `admin-update-order`) or privileged RLS policies on `public.is_artist_admin_aal2()`.
3. **Recovery:** If the primary TOTP device is lost and no secondary factor is available, an owner with Supabase Dashboard access resets the user's MFA factors out-of-band under **Authentication → Users → MFA Factors** and requires immediate re-enrollment.

---

## 7. Deployment Instructions (When Authorized)

1. Verify linked staging ref `medevquytqjeclzzdxzr`:
   ```powershell
   npx supabase migration list --remote -p <masked-db-password>
   npx supabase db push --dry-run --remote -p <masked-db-password>
   ```
   Confirm `0001`–`0012` are applied and only `0013_security_view_and_policy_hardening.sql` is queued.
2. Apply migration `0013`:
   ```powershell
   npx supabase db push --remote -p <masked-db-password>
   ```
3. Run Supabase MCP `get_issues` and `execute_sql` on `medevquytqjeclzzdxzr` to verify `0` `security_definer_view` critical findings, `0` `auth_rls_initplan` warnings, `private.current_customer_id()` isolation, and `security_invoker = true` on both public views.

---

## Final Result

**PASS — Local migration and security tests pass.**

Migration `0013` and regression test suite `04` are implemented and verified locally with zero SQL, TypeScript, unit test, or build errors. Hosted staging (`medevquytqjeclzzdxzr`) remains untouched awaiting authorization to deploy `0013`.
