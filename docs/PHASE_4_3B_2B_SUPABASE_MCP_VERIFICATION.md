# Sid's Artverse — Phase 4.3B.2B: Supabase MCP Staging Verification Report

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Target Supabase Project Ref:** `medevquytqjeclzzdxzr` (`yuvrajghadi's Project`, `ap-southeast-1` / Singapore)  
**Verification Mode:** Strictly Read-Only (Zero DDL, Zero DML, Zero Bucket/User/Config Mutations)  
**Verified At:** `2026-12-15` (`22:04+05:30` / `16:34 UTC`)  
**Verification Status:** **PASS** — MCP connection and staging database verified.

> **Source Distinction:** Sections 1–7 report **live hosted results** retrieved directly from Supabase MCP tools against project `medevquytqjeclzzdxzr`. Section 8 reports **local file inspection** of `supabase/migrations/0001_*.sql` through `0012_*.sql` and compares them against the hosted state. Sections 9–10 synthesize deployment risks and readiness for Phase 4.3B.1.

---

## 1. MCP Connection Status *(Live MCP Verification)*

- **MCP Server Availability:** Connected (`supabase_mcp` server active in Antigravity).
- **Authentication:** Successful (read-only project, extension, SQL, branch, and Edge Function queries executed without auth errors).
- **Target Scope Confirmation:** `list_projects` returned 1 accessible project matching the intended staging workspace target (`medevquytqjeclzzdxzr`).
- **Available MCP Tool Categories:**
  - **Database & Schema:** `list_tables`, `list_extensions`, `list_migrations`, `execute_sql`, `apply_migration`, `generate_typescript_types`
  - **Project & Config:** `list_projects`, `get_project`, `get_project_url`, `get_publishable_keys`, `pause_project`, `restore_project`, `create_project`
  - **Debugging & Health:** `get_issues`, `get_advisors`, `query_logs`
  - **Documentation:** `search_docs`
  - **Edge Functions & Branching:** `list_edge_functions`, `get_edge_function`, `deploy_edge_function`, `create_edge_function_secret`, `list_branches`, `create_branch`, `delete_branch`, `merge_branch`, `reset_branch`, `rebase_branch`
  - **Account / Notebooks / Feedback:** `list_organizations`, `get_organization`, `create_notebook`, `list_notebooks`, `get_notebook`, `run_notebook`, `delete_notebook`, `submit_feedback`, `delete_feedback`
- **Additional Non-DB Hosted Inspections:**
  - `list_edge_functions`: `[]` (`0` Edge Functions deployed)
  - `list_branches`: `[]` (`0` preview/dev branches)
  - `get_issues` (`type: "all"`, `severity: "info"`): `issues: []`, checks `security`, `performance`, and `health` all `complete`.

---

## 2. Confirmed Project Reference *(Live MCP Verification)*

Verified via `get_project(id: "medevquytqjeclzzdxzr")`, `get_project_url`, and local [supabase/.temp/project-ref](file:///c:/webdevelopement/theartist/supabase/.temp/project-ref):

| Field | Hosted MCP Value | Expected / Local Linked Value | Match |
|---|---|---|---|
| **Project ID / Ref** | `medevquytqjeclzzdxzr` | `medevquytqjeclzzdxzr` | Yes |
| **Project Name** | `yuvrajghadi's Project` | `yuvrajghadi's Project` | Yes |
| **Organization ID / Slug** | `bhlkrzjsikrmytxbqoaw` | `bhlkrzjsikrmytxbqoaw` | Yes |
| **Region** | `ap-southeast-1` (Singapore) | Singapore (`ap-southeast-1`) | Yes |
| **Status** | `ACTIVE_HEALTHY` | `ACTIVE_HEALTHY` | Yes |
| **Database Host** | `db.medevquytqjeclzzdxzr.supabase.co` | `db.medevquytqjeclzzdxzr.supabase.co` | Yes |
| **API URL** | `https://medevquytqjeclzzdxzr.supabase.co` | `https://medevquytqjeclzzdxzr.supabase.co` | Yes |
| **Postgres Engine** | `17` (`17.12.0.002`, `ga`) | `17.12` | Yes |

---

## 3. Database Health *(Live MCP Verification)*

Executed read-only SQL via MCP `execute_sql`:

- **PostgreSQL Version (`version()`):** `PostgreSQL 17.12 on aarch64-unknown-linux-gnu, compiled by gcc (GCC) 15.2.0, 64-bit` (matches expected `17.12`).
- **Database Name (`current_database()`):** `postgres`
- **Connected Role (`current_user`):** `postgres`
- **Recovery / Read-Replica State (`pg_is_in_recovery()`):** `false` (primary writable instance)
- **Available Schemas (`information_schema.schemata`):**
  - `auth` (`supabase_admin`)
  - `extensions` (`postgres`)
  - `graphql` (`supabase_admin`)
  - `graphql_public` (`supabase_admin`)
  - `information_schema` (`supabase_admin`)
  - `pg_catalog` (`supabase_admin`)
  - `pg_toast` (`supabase_admin`)
  - `pgbouncer` (`pgbouncer`)
  - `public` (`pg_database_owner`)
  - `realtime` (`supabase_admin`)
  - `storage` (`supabase_admin`)
  - `vault` (`supabase_admin`)
- **Installed Extensions (`list_extensions`):**
  - `pgcrypto` `1.3` (schema `extensions`)
  - `uuid-ossp` `1.1` (schema `extensions`)
  - `pg_stat_statements` `1.11` (schema `extensions`)
  - `supabase_vault` `0.3.2` (schema `vault`)
  - `plpgsql` `1.0` (schema `pg_catalog`)

---

## 4. Migration History *(Live MCP Verification)*

Checked via both MCP `list_migrations` and read-only SQL inspection of `supabase_migrations.schema_migrations`:

- **`to_regclass('supabase_migrations.schema_migrations')`:** `null` (migration history table does **not** exist yet).
- **`information_schema.tables` where `table_schema = 'supabase_migrations'`:** `null` (0 tables; `supabase_migrations` schema has not been initialized yet).
- **MCP `list_migrations`:** `{"migrations": []}` (`0` applied migrations).
- **Pending Local Migrations:** All 12 local migrations (`0001` through `0012`) are pending.
- **Unexpected / Orphaned Versions:** None (`0`).

---

## 5. Existing Database Objects *(Live MCP Verification)*

Inspected live catalog metadata (`information_schema`, `pg_proc`, `pg_indexes`, `pg_class`, `pg_policies`) via read-only `execute_sql` and `list_tables`:

| Object Category | Hosted Live Count | Expected After `0001`–`0012` | Hosted Objects Found |
|---|---|---|---|
| **Public Base Tables** | `0` | `22` | None (`[]`) |
| **Public Views** | `0` | `2` | None (`[]`) |
| **Public Functions** | `0` | `13` | None (`[]`) |
| **Public Triggers** | `0` | `22` | None (`[]`) |
| **Public Indexes** | `0` | `34` explicit (+ PK/UNIQUE indexes) | None (`[]`) |
| **Public Constraints** | `0` | All PK/FK/UNIQUE/CHECK constraints | None (`[]`) |
| **RLS-Enabled Public Tables** | `0` | `22` | None (`[]`) |
| **Public RLS Policies** | `0` | `34` net policies (`0010` + `0012`) | None (`[]`) |

*(Note: `information_schema.triggers` returned 13 Supabase-managed internal triggers in `storage.buckets` and `storage.objects` such as `enforce_bucket_name_length_trigger`, `protect_buckets_delete`, and `protect_objects_delete`; zero triggers exist in `public` or `auth`.)*

---

## 6. Storage Inspection *(Live MCP Verification)*

Inspected `storage.buckets`, `storage.objects`, `pg_class` (`storage` schema), and `pg_policies` (`schemaname = 'storage'`):

- **Existing Buckets (`storage.buckets`):** `[]` (**`0` buckets**).
- **Bucket Visibility:** N/A (`0` buckets exist).
- **Existing Storage Objects (`storage.objects`):** **`0` rows**.
- **Storage RLS Status:** RLS is enabled (`relrowsecurity = true`) on all 10 managed `storage` tables (`buckets`, `objects`, `migrations`, `bucket_lifecycle_states`, `buckets_analytics`, `buckets_vectors`, `lifecycle_abandoned_artifacts`, `s3_multipart_uploads`, `s3_multipart_uploads_parts`, `vector_indexes`).
- **Storage RLS Policies (`pg_policies` where `schemaname = 'storage'`):** `[]` (**`0` policies**).

Matches expectation: the 5 application buckets (`artwork-originals`, `artwork-display`, `artwork-thumbnails`, `journal-media`, `private-documents`) and 2 `storage.objects` policies (`public_media_read`, `admin_storage_all`) are not yet provisioned and were **not** created.

---

## 7. Authentication Inspection *(Live MCP Verification)*

Inspected `auth` schema tables and admin authorization infrastructure via read-only `execute_sql`:

- **Auth Schema Tables:** All 27 Supabase-managed `auth.*` tables are present (`users`, `identities`, `sessions`, `refresh_tokens`, `mfa_factors`, `mfa_challenges`, `mfa_amr_claims`, `audit_log_entries`, `one_time_tokens`, etc.).
- **Auth Users (`auth.users`):** **`0`**
- **Auth Identities (`auth.identities`):** **`0`**
- **Auth Sessions (`auth.sessions`):** **`0`**
- **Auth MFA Factors (`auth.mfa_factors`):** **`0`**
- **Admin Table (`public.admin_users`):** `null` (not yet created).
- **`is_artist_admin()` Helper:** Not present (`[]` across all schemas in `pg_proc`).

---

## 8. Local Migration Comparison *(Local File Inspection)*

Inspected all 12 files in [supabase/migrations](file:///c:/webdevelopement/theartist/supabase/migrations), [supabase/config.toml](file:///c:/webdevelopement/theartist/supabase/config.toml), and [supabase/backups/0010_rls_policies.original.sql](file:///c:/webdevelopement/theartist/supabase/backups/0010_rls_policies.original.sql):

### 8.1 Ordered Migration Inventory

| # | Migration Filename | Purpose & Created/Modified Objects | Dependencies |
|---|---|---|---|
| `0001` | [0001_extensions_and_helpers.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0001_extensions_and_helpers.sql) | `CREATE EXTENSION IF NOT EXISTS pgcrypto`; `set_updated_at()` | `pgcrypto` (already installed in `extensions`) |
| `0002` | [0002_identity_and_customers.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0002_identity_and_customers.sql) | Tables: `admin_users`, `customers`, `customer_addresses` (3); Functions: `is_artist_admin()`, `current_customer_id()` (2) | `0001`, `auth.users`, `auth.uid()` |
| `0003` | [0003_artwork_and_catalogue.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0003_artwork_and_catalogue.sql) | Tables: `artworks`, `artwork_images`, `artwork_print_sizes`, `journal_entries` (4) | `0001` |
| `0004` | [0004_frames_and_settings.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0004_frames_and_settings.sql) | Tables: `frame_profiles`, `studio_settings` (2) | `0001` |
| `0005` | [0005_inventory_and_inquiries.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0005_inventory_and_inquiries.sql) | Tables: `inventory`, `customer_inquiries`, `inquiry_framing_configs` (3) | `0002`, `0003` |
| `0006` | [0006_orders_and_order_items.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0006_orders_and_order_items.sql) | Tables: `orders`, `order_items`, `order_framing_configs`, `order_status_history` (4); FK `customer_inquiries.converted_order_id -> orders(id)` | `0002`, `0003`, `0004`, `0005` |
| `0007` | [0007_payments_and_refunds.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0007_payments_and_refunds.sql) | Tables: `payments`, `payment_events`, `payment_refunds` (3) | `0002`, `0006` |
| `0008` | [0008_shipping_and_audit.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0008_shipping_and_audit.sql) | Tables: `shipments`, `shipment_events`, `audit_logs` (3) | `0006` |
| `0009` | [0009_indexes_and_constraints.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0009_indexes_and_constraints.sql) | 33 explicit `CREATE [UNIQUE] INDEX` definitions across `0002`–`0008` tables | `0002`–`0008` |
| `0010` | [0010_rls_policies.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0010_rls_policies.sql) | Enables RLS on all 22 tables; `REVOKE ALL` + least-privilege `GRANT`s; 2 views (`public_studio_settings`, `public_artwork_images`); 32 `public.*` RLS policies (`storage.*` DDL already removed to backup) | `0002`–`0009` |
| `0011` | [0011_database_triggers.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0011_database_triggers.sql) | 14 `updated_at` triggers; `enforce_refund_within_captured_limit()` + `trg_payment_refunds_cap_guard`; 4 inventory RPCs (`reserve_inventory_item`, `release_inventory_reservation`, `confirm_inventory_sale`, `expire_unpaid_order_reservations`) | `0001`–`0008` |
| `0012` | [0012_security_and_concurrency_hardening.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0012_security_and_concurrency_hardening.sql) | `order_items.inventory_state` column; `validate_order_item_consistency()` + trigger; replaces `reserve_inventory_item` & `expire_unpaid_order_reservations`; adds `reserve_order_inventory`, `release_order_inventory`, `confirm_order_inventory_sale`; `payments_single_captured_per_order_uidx`; tightens `enforce_refund_within_captured_limit()`; replaces `shipments_admin_all` with select/insert/update policies & `REVOKE DELETE`; `prevent_immutable_history_mutation()` + 6 immutability/anti-delete triggers | `0006`–`0011` |

### 8.2 Consistency & Safety Checks

- **Expected vs. Local Object Counts:**
  - **Tables:** `3 + 4 + 2 + 3 + 4 + 3 + 3 = 22` tables — matches expected `22` application tables.
  - **Views:** `2` (`public_studio_settings`, `public_artwork_images`) — matches expected `2` views.
  - **Functions:** `1` (`0001`) + `2` (`0002`) + `5` (`0011`, 3 replaced in `0012`) + `5` new (`0012`) = `13` distinct functions — matches expected `13` functions.
  - **Triggers:** `15` (`0011`) + `7` (`0012`) = `22` triggers.
- **SQL Ordering & Dependencies:** Strictly linear; zero forward-reference errors (`customer_inquiries.converted_order_id` FK is cleanly deferred to `0006` after `orders` creation).
- **Destructive Operations Check:** Zero `DROP TABLE`, `TRUNCATE`, or `DELETE` statements. `0010` performs `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated` before granting least-privilege access. `0012` executes `DROP POLICY IF EXISTS shipments_admin_all ON public.shipments` and `REVOKE DELETE ON public.shipments FROM authenticated` before creating replacement `SELECT`/`INSERT`/`UPDATE` policies.
- **Managed Schema / Permission Check:**
  - `0010` no longer touches `storage.buckets` or `storage.objects` (extracted to [0010_rls_policies.original.sql](file:///c:/webdevelopement/theartist/supabase/backups/0010_rls_policies.original.sql) and documented in [PHASE_4_2B_3A_STAGING_MIGRATION_PREPARATION.md](file:///c:/webdevelopement/theartist/docs/PHASE_4_2B_3A_STAGING_MIGRATION_PREPARATION.md)), avoiding SQLSTATE `42501: must be owner of table objects`.
  - `pgcrypto 1.3` is already installed in `extensions`, so `CREATE EXTENSION IF NOT EXISTS pgcrypto` in `0001` is an idempotent no-op.
  - All `SECURITY DEFINER` functions (`is_artist_admin`, `current_customer_id`, and inventory RPCs) explicitly set `SET search_path = public, pg_temp` and revoke `PUBLIC` execute permissions.
- **Architecture Alignment:** Preserves integer `BIGINT` paise pricing (`currency_code = 'INR'`), `studio_settings.checkout_enabled DEFAULT FALSE`, `artworks.artist_name = 'Siddhesh Gaonkar'` vs `studio_settings.studio_name = 'Sid''s Artverse'`, guest order token hashing, and append-only audit/history tables.

---

## 9. Potential Deployment Risks & Special Handling

1. **CLI Control-Plane Role Creation (`544 DbConfigLoginRoleStatusError`):**
   - As documented in [PHASE_4_3B_1_SUPABASE_STAGING_MIGRATION_REPORT.md](file:///c:/webdevelopement/theartist/docs/PHASE_4_3B_1_SUPABASE_STAGING_MIGRATION_REPORT.md) and [PHASE_4_3B_2A_SUPABASE_SQL_DIAGNOSTIC.md](file:///c:/webdevelopement/theartist/docs/PHASE_4_3B_2A_SUPABASE_SQL_DIAGNOSTIC.md), passwordless `npx supabase migration list --remote` / `db push --remote` can fail at `cli/login-role` with HTTP `544`, and direct `db.medevquytqjeclzzdxzr.supabase.co:5432` relies on IPv6 DNS.
   - **Mitigation:** [supabase/.temp/pooler-url](file:///c:/webdevelopement/theartist/supabase/.temp/pooler-url) is configured for Supavisor Session Mode (`aws-1-ap-southeast-1.pooler.supabase.com:5432`). Deploy via `npx supabase db push --remote -p <password>` using a masked local password prompt (`Read-Host -AsSecureString`) rather than embedding credentials in files or command history.
2. **Post-Push Manual Storage Provisioning Required:**
   - Because `storage.*` DDL was intentionally separated from `0010`, deploying `0001`–`0012` will **not** create the 5 storage buckets or the 2 `storage.objects` policies.
   - **Mitigation:** After `0001`–`0012` succeed (so `public.is_artist_admin()` exists), create the 5 buckets and 2 policies (`public_media_read`, `admin_storage_all`) in Supabase Dashboard following [PHASE_4_2B_3A_STAGING_MIGRATION_PREPARATION.md](file:///c:/webdevelopement/theartist/docs/PHASE_4_2B_3A_STAGING_MIGRATION_PREPARATION.md).
3. **Post-Push Out-of-Band Admin & Singleton Settings Seed:**
   - `auth.users`, `public.admin_users`, and `public.studio_settings` (`id = 1`) will all be empty immediately after DDL push.
   - **Mitigation:** Provision the initial staging artist user in **Authentication → Users**, insert their UUID into `public.admin_users`, and seed `public.studio_settings (id = 1)` with `checkout_enabled = FALSE`.
4. **Public Projection Views (`security_invoker` Note):**
   - `public.public_studio_settings` and `public.public_artwork_images` in `0010` use default view-owner security (`security_invoker = false`) intentionally so `anon`/`authenticated` can query public projections while base tables (`studio_settings`, `artwork_images`) remain admin-only under RLS. Post-push `get_issues` / `get_advisors` may flag `security_definer_view` informational notices for these two views — verify they are strictly those two non-sensitive projections before making any changes.
5. **Dual MCP Server Entry in Local Config (Non-Blocking):**
   - Both the installed Supabase plugin (`supabase_mcp`) and a manual `"supabase"` entry in `C:\Users\ghadi\.gemini\config\mcp_config.json` exist; this does not affect CLI deployments or database state.

---

## 10. Migration Deployment Checklist & Final Readiness Recommendation

### Pre-Deployment Checklist

- [x] MCP connection verified against exact project ref `medevquytqjeclzzdxzr` (`ap-southeast-1`)
- [x] Hosted PostgreSQL version verified (`17.12` / `17.12.0.002`)
- [x] Hosted `supabase_migrations.schema_migrations` verified uninitialized (`0` applied migrations)
- [x] Hosted `public` schema verified clean (`0` tables, `0` views, `0` functions, `0` triggers, `0` policies)
- [x] Hosted `storage` verified unconfigured (`0` buckets, `0` objects, `0` policies)
- [x] Hosted `auth` verified clean (`0` users, `0` identities, `0` sessions)
- [x] All 12 local migrations (`0001`–`0012`) inspected and confirmed ordered, non-destructive, and free of `storage.objects` ownership DDL
- [ ] **Next (Phase 4.3B.1 — Authorized Execution):** Run `npx supabase migration list --remote -p ...`, `npx supabase db push --dry-run --remote -p ...`, and `npx supabase db push --remote -p ...` via Supavisor Session Mode (`aws-1-ap-southeast-1.pooler.supabase.com:5432`)
- [ ] **Post-Push:** Verify `22` tables, `2` views, `13` functions, `22` triggers, RLS, and `get_issues` via MCP; provision 5 Storage buckets + 2 `storage.objects` policies in Dashboard; create staging Auth user + `admin_users` row + `studio_settings` row (`checkout_enabled = FALSE`)

### Final Readiness Recommendation

**Status: PASS — MCP connection and staging database verified.**

The staging project `medevquytqjeclzzdxzr` is clean, conflict-free, and **ready for Phase 4.3B.1 migration deployment (`0001`–`0012`)** via the Supabase CLI (using Supavisor Session Mode `-p` authentication if `cli/login-role` continues returning HTTP `544`). No migrations, buckets, auth users, or configuration files were modified during this verification.
