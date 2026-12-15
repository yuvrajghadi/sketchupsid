# Sid's Artverse — Phase 4.3C.2B: Migration `0013` Staging Deployment Report

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Target Supabase Project Ref:** `medevquytqjeclzzdxzr` (`yuvrajghadi's Project`, Singapore `ap-southeast-1`)  
**PostgreSQL Version:** `17.12` (`17.12.0.002`)  
**Migration Applied:** [supabase/migrations/0013_security_view_and_policy_hardening.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0013_security_view_and_policy_hardening.sql)  
**Migration SHA-256:** `DEF4922E665C18840F7191CA3C9214B507359B1EF1040BA5CFD241AE3DBC7A2E`  
**Deployment Timestamp:** `2026-12-15` (`22:59+05:30` / `17:29:43 UTC`)  
**Final Status:** **PASS** — Migration `0013` applied cleanly and all post-deployment database, PostgREST, and Security Linter checks verified.

---

## 1. Pre-Deployment Verification

- **Project Identity (`get_project` & `npx supabase projects list`):** `medevquytqjeclzzdxzr` (`yuvrajghadi's Project`, `ap-southeast-1`, `ACTIVE_HEALTHY`, `linked: true`, PostgreSQL `17.12.0.002`).
- **Migration History Pre-Check (`migration list --remote -p` & MCP `list_migrations`):** Exit code `0`; versions `0001`–`0012` applied (`remote == local`), and `0013` confirmed as the **only** pending migration (`"remote": ""`).
- **Dry-Run Pre-Check (`db push --dry-run --remote -p`):** Exit code `0`; `dryRun: true`, scheduled `migrations: ["0013_security_view_and_policy_hardening.sql"]`, `seeds: []`, `roles: []`.

---

## 2. Deployment Execution Result

Executed `db push --remote --yes -p <in-memory>` via Supabase CLI `3.6.0` (Supavisor Session Mode port `5432`, masked Windows Forms password prompt cleared immediately in `finally`, zero `--include-all` or reset flags):

- **Exit Code:** `0`
- **CLI Result:** `Confirmed by --yes: Apply 1 migration on project yuvrajghadi's Project (medevquytqjeclzzdxzr) · production` → `Applying migration 0013_security_view_and_policy_hardening.sql...` → `Finished supabase db push.` (`dryRun: false`, `seeds: []`, `roles: []`).

---

## 3. Before / After Migration History (`medevquytqjeclzzdxzr`)

| State | Applied Versions | Pending Versions |
|---|---|---|
| **Before Deployment** | `0001`–`0012` (`12`) | `0013` (`1`) |
| **After Deployment (`list_migrations`)** | `0001`–`0013` (`13`) | None (`0`) |

---

## 4. Post-Deployment Database, RLS, View & Function Verification (MCP)

Verified via read-only Supabase MCP `list_tables`, `list_migrations`, and `execute_sql`:

### 4.1 Views & Public Projection Tables
- **Views (`pg_class`):**
  - `public.public_artwork_images`: `reloptions = ["security_invoker=true"]`, `anon_sel = true`, `auth_sel = true`, `pub_sel = false`.
  - `public.public_studio_settings`: `reloptions = ["security_invoker=true"]`, `anon_sel = true`, `auth_sel = true`, `pub_sel = false`.
- **All `24` Public Tables Have `rls_enabled = true` (`0` rows across all tables):**
  - Original `22` tables (`admin_users`..`studio_settings`) + `public.public_artwork_image_catalogue` + `public.public_studio_profile`.
- **Table Privileges:**
  - `public_artwork_image_catalogue` & `public_studio_profile`: `anon_sel = true`, `auth_sel = true`; `INSERT`/`UPDATE`/`DELETE` all `false` for `anon` and `authenticated`; `PUBLIC` `SELECT` = `false`; read-only RLS policies active (`artworks.is_archived = false` and `id = 1`).
  - Base source tables `public.artwork_images` & `public.studio_settings`: `anon_sel = false` (and zero `anon` write privileges); non-admin `authenticated` users remain blocked (`0` rows) by `artwork_images_admin_all` and `studio_settings_admin_all`.
- **Synchronization Triggers (`pg_trigger`):**
  - `trg_sync_public_artwork_image_catalogue` on `public.artwork_images` (`tgenabled = 'O'`, `AFTER INSERT OR DELETE OR UPDATE`) → `sync_public_artwork_image_catalogue()` (`SECURITY DEFINER`, `search_path=public, pg_temp`, `EXECUTE` restricted strictly to `service_role`).
  - `trg_sync_public_studio_profile` on `public.studio_settings` (`tgenabled = 'O'`, `AFTER INSERT OR DELETE OR UPDATE`) → `sync_public_studio_profile()` (`SECURITY DEFINER`, `search_path=public, pg_temp`, `EXECUTE` restricted strictly to `service_role`).

### 4.2 Private Schema, Customer Policies & Admin/Trigger Functions
- **Private Schema & Helper:**
  - `public.current_customer_id()` no longer exists (`to_regprocedure('public.current_customer_id()') = null`).
  - `private.current_customer_id()` exists (`SECURITY DEFINER`, `search_path=public, pg_temp`, `pub_exec = false`, `anon_exec = false`, `auth_exec = true`, `svc_exec = true`).
  - Schema `private` privileges: `anon_private_usage = false`, `auth_private_usage = true`, `svc_private_usage = true`.
- **All `9` Customer Policies Verified Using `(SELECT private.current_customer_id())`:**
  `customer_addresses_own_all`, `orders_customer_select`, `order_items_customer_select`, `order_framing_configs_customer_select`, `order_status_history_customer_select`, `payments_customer_select`, `payment_refunds_customer_select`, `shipments_customer_select`, `shipment_events_customer_select`.
- **RLS InitPlan Policies Verified:** `admin_users_self_select` and `customers_own_select` both use `(SELECT auth.uid())`.
- **Admin Functions:**
  - `public.is_artist_admin()`: `SECURITY DEFINER`, `search_path=public, pg_temp`, `pub_exec = false`, `anon_exec = false`, `auth_exec = true`, `svc_exec = true`.
  - `public.is_artist_admin_aal2()`: `SECURITY DEFINER`, `search_path=public, pg_temp`, `pub_exec = false`, `anon_exec = false`, `auth_exec = true`, `svc_exec = true`.
- **4 Trigger Functions:** `set_updated_at()`, `enforce_refund_within_captured_limit()`, `validate_order_item_consistency()`, and `prevent_immutable_history_mutation()` all have `pub_exec = false`, `anon_exec = false`, `auth_exec = true`, `svc_exec = true`.
- **Side-Effect Free Baseline Confirmed:** `auth_users_count = 0`, `storage_buckets_count = 0`, `storage_objects_count = 0`, all `24` tables have `0` rows.

---

## 5. Live PostgREST-Facing Verification (Publishable `anon` Key, Read-Only `GET`)

Executed read-only HTTP `GET` checks against `https://medevquytqjeclzzdxzr.supabase.co/rest/v1`:

| Endpoint | HTTP Status | Observed Response |
|---|---|---|
| `/public_artwork_images?select=*` | `200` | `[]` (`SECURITY INVOKER` view readable) |
| `/public_studio_settings?select=*` | `200` | `[]` (`SECURITY INVOKER` view readable) |
| `/artwork_images?select=*` | `401` | `42501`: `permission denied for table artwork_images` |
| `/studio_settings?select=*` | `401` | `42501`: `permission denied for table studio_settings` |
| `/rpc/current_customer_id` | `404` | `PGRST202`: function not found in public schema cache |
| `/rpc/is_artist_admin` | `401` | `42501`: `permission denied for function is_artist_admin` |
| `/rpc/is_artist_admin_aal2` | `401` | `42501`: `permission denied for function is_artist_admin_aal2` |
| `/rpc/reserve_inventory_item` | `404` | `PGRST202`: `service_role`-only function hidden from `anon` |

---

## 6. Supabase Security Linter (`get_issues`) Comparison

Executed `get_issues(project_id: "medevquytqjeclzzdxzr", type: "all", severity: "info")` after `0013` deployment:

| Linter Rule | Severity | Before `0013` | After `0013` | Status |
|---|---|---|---|---|
| `0010_security_definer_view` | Critical | `2` (`public_artwork_images`, `public_studio_settings`) | **`0`** | **Resolved** |
| `0003_auth_rls_initplan` | Warning | `2` (`admin_users_self_select`, `customers_own_select`) | **`0`** | **Resolved** |
| `0029_authenticated_security_definer_function_executable` | Warning | `2` (`current_customer_id`, `is_artist_admin`) | `2` (`is_artist_admin`, `is_artist_admin_aal2`) | **`current_customer_id` resolved**; admin helpers intentional for RPC check (`authService.ts`) |
| `0006_multiple_permissive_policies` | Warning | `14` tables | `14` tables | Pre-existing (no new tables added) |
| `0001_unindexed_foreign_keys` | Info | `7` FKs | `7` FKs | Pre-existing (zero new unindexed FKs) |
| `0005_unused_index` | Info | `26` indexes | `27` indexes | Pre-existing + `public_artwork_image_catalogue_artwork_sort_idx` on empty DB |

---

## 7. Warnings, Limitations & Scope Compliance

- **Live Authenticated Customer / Admin Session Tests:** Not executed in this phase because `auth.users` remains empty (`0` users created per strict scope). Live GoTrue `aal2` JWT testing will occur once Storage & staging Auth users are provisioned in the authorized onboarding phase.
- **Strict Boundaries Honored:** No Storage buckets, Auth users, application data seeds, frontend/Vercel modifications, checkout activation, or Git commits/pushes were performed.

### Final Status

**PASS** — Migration `0013_security_view_and_policy_hardening.sql` is deployed and verified on `medevquytqjeclzzdxzr` with zero `critical` Security Linter findings remaining.
