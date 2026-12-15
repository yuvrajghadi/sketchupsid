# Sid's Artverse — Phase 4.3B.1: Supabase Staging Migration Deployment Report

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Target Supabase Project Ref:** `medevquytqjeclzzdxzr` (`yuvrajghadi's Project`, Singapore `ap-southeast-1`)  
**PostgreSQL Version:** `17.12` (`17.12.0.002`)  
**Deployment Timestamp:** `2026-12-15` (`22:20+05:30` / `16:50:09 UTC`)  
**Supabase CLI Version:** `3.6.0`  
**Final Status:** **PASS** — All 12 migrations (`0001`–`0012`) successfully applied and verified.

---

## 1. Pre-Deployment Checks

- **Workspace Root:** `C:\webdevelopement\theartist`
- **Target Configuration ([supabase/config.toml](file:///c:/webdevelopement/theartist/supabase/config.toml)):** `major_version = 17`
- **CLI Version (`npx supabase --version`):** `3.6.0`
- **Project Verification (`npx supabase projects list`):**
  - `id` / `ref`: `medevquytqjeclzzdxzr`
  - `name`: `yuvrajghadi's Project`
  - `region`: `ap-southeast-1`
  - `status`: `ACTIVE_HEALTHY`
  - `database.version`: `17.12.0.002`
  - `linked`: `true`
- **Linked Config ([supabase/.temp/project-ref](file:///c:/webdevelopement/theartist/supabase/.temp/project-ref) & [supabase/.temp/pooler-url](file:///c:/webdevelopement/theartist/supabase/.temp/pooler-url)):** `medevquytqjeclzzdxzr` via Supavisor Session Mode (`aws-1-ap-southeast-1.pooler.supabase.com:5432`).
- **Local Migrations (`supabase/migrations/`):** 12 ordered files (`0001_extensions_and_helpers.sql` through `0012_security_and_concurrency_hardening.sql`).
- **Git Ignore & Secret Hygiene:**
  - `git check-ignore -v .env.local supabase/.temp/` confirmed both are ignored by [`.gitignore`](file:///c:/webdevelopement/theartist/.gitignore).
  - `.env.local` contains only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (zero `SUPABASE_SERVICE_ROLE_KEY` or secret keys exposed).
- **Credential Handling:** Staging database password was entered by the user into an interactive masked Windows Forms dialog (`UseSystemPasswordChar = $true`), passed strictly in memory via `-p` to the cached CLI binary (`supabase.exe`), never printed, saved, or committed, and cleared in a `finally` block.

---

## 2. Migration History Before & After Deployment

### Before Deployment (CLI Step 3: `migration list --remote -p`)
- **Exit Code:** `0`
- **Output Summary:** All 12 local migrations (`0001`–`0012`) listed with `"remote": ""` (`0` applied remotely; zero unexpected versions).

### After Deployment (Verified via Supabase MCP `list_migrations` & `execute_sql`)
`supabase_migrations.schema_migrations` now contains **12** applied versions (`0` unexpected versions):

| Version | Name |
|---|---|
| `0001` | `extensions_and_helpers` |
| `0002` | `identity_and_customers` |
| `0003` | `artwork_and_catalogue` |
| `0004` | `frames_and_settings` |
| `0005` | `inventory_and_inquiries` |
| `0006` | `orders_and_order_items` |
| `0007` | `payments_and_refunds` |
| `0008` | `shipping_and_audit` |
| `0009` | `indexes_and_constraints` |
| `0010` | `rls_policies` |
| `0011` | `database_triggers` |
| `0012` | `security_and_concurrency_hardening` |

---

## 3. Dry-Run Output Summary (Step 4)

Executed `db push --dry-run --remote -p <in-memory>` via Supavisor Session Mode:

- **Exit Code:** `0`
- **Target:** `yuvrajghadi's Project (medevquytqjeclzzdxzr) · production`
- **JSON Summary:** `upToDate: false`, `dryRun: true`, `seeds: []`, `roles: []`
- **Scheduled Migrations (12 exact):**
  1. `0001_extensions_and_helpers.sql`
  2. `0002_identity_and_customers.sql`
  3. `0003_artwork_and_catalogue.sql`
  4. `0004_frames_and_settings.sql`
  5. `0005_inventory_and_inquiries.sql`
  6. `0006_orders_and_order_items.sql`
  7. `0007_payments_and_refunds.sql`
  8. `0008_shipping_and_audit.sql`
  9. `0009_indexes_and_constraints.sql`
  10. `0010_rls_policies.sql`
  11. `0011_database_triggers.sql`
  12. `0012_security_and_concurrency_hardening.sql`
- **Safety Verification:** Zero resets, zero destructive drops, zero unexpected migrations or roles/seeds.

---

## 4. Actual Deployment Result (Step 5)

Executed `db push --remote --yes -p <in-memory>`:

- **Exit Code:** `0`
- **Result:** `Confirmed by --yes: Apply 12 migrations on project yuvrajghadi's Project (medevquytqjeclzzdxzr) · production` → `Finished supabase db push.` (`dryRun: false`, `seeds: []`, `roles: []`).
- **Migrations Applied Cleanly:** `0001_extensions_and_helpers.sql` through `0012_security_and_concurrency_hardening.sql` (`0` SQL errors).

---

## 5. Verified Hosted Database Object Counts (Step 6 via MCP)

Inspected live hosted PostgreSQL catalog metadata via Supabase MCP `list_tables`, `list_migrations`, and read-only `execute_sql`:

| Object Category | Verified Hosted Count | Notes |
|---|---|---|
| **Applied Migrations** | `12` | `0001` through `0012`; zero unexpected entries |
| **Public Base Tables** | `22` | All 22 tables created with `0` rows |
| **Public Views** | `2` | `public_artwork_images`, `public_studio_settings` |
| **Public Functions** | `13` | All 13 set `search_path=public, pg_temp`; 7 inventory/order RPCs restricted strictly to `service_role`; `is_artist_admin()` and `current_customer_id()` granted to `authenticated, service_role` (revoked from `PUBLIC`/`anon`); 4 trigger functions |
| **Public Triggers** | `22` | 14 `updated_at` triggers, `trg_payment_refunds_cap_guard`, `trg_order_items_consistency`, 2 immutability triggers (`audit_logs`, `order_status_history`), 4 anti-delete triggers (`orders`, `payments`, `payment_refunds`, `shipments`) |
| **Public Indexes** | `70` total (`34` explicit + `36` constraint-backing) | Matches 33 explicit indexes from `0009` + `payments_single_captured_per_order_uidx` from `0012` (`34`), plus 22 `_pkey` and 14 `UNIQUE` column constraint indexes (`36`) |
| **RLS-Enabled Public Tables** | `22 / 22` | `relrowsecurity = true` on all 22 tables |
| **Public RLS Policies** | `42` net policies | Matches 40 policies created in `0010` minus `shipments_admin_all` dropped in `0012` plus 3 replacement `shipments` policies added in `0012` (`40 - 1 + 3 = 42`) |

### Verified 22 Application Tables (All `rls_enabled: true`, `rows: 0`)
`admin_users`, `artwork_images`, `artwork_print_sizes`, `artworks`, `audit_logs`, `customer_addresses`, `customer_inquiries`, `customers`, `frame_profiles`, `inquiry_framing_configs`, `inventory`, `journal_entries`, `order_framing_configs`, `order_items`, `order_status_history`, `orders`, `payment_events`, `payment_refunds`, `payments`, `shipment_events`, `shipments`, `studio_settings`.

---

## 6. RLS & Security Linter Verification (MCP `get_issues`)

Executed `get_issues(project_id: "medevquytqjeclzzdxzr", type: "all", severity: "info")` after deployment (`security`, `performance`, `health` checks all `complete`):

- **Critical (`1` rule, `2` views): `security_definer_view`**
  - `public.public_artwork_images` and `public.public_studio_settings`
  - *Context:* Expected by design in [0010_rls_policies.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0010_rls_policies.sql#L79-L127). Both views omit sensitive base columns (`original_path`, `tax_configuration`, `shipping_configuration`, `cod_configuration`) while base tables `artwork_images` and `studio_settings` remain admin-restricted (`is_artist_admin()`). No unauthorized data is exposed, though this should be reviewed/tracked before production sign-off.
- **Warnings (`3` rules):**
  - `auth_rls_initplan` (`2`): `admin_users_self_select` (`admin_users`) and `customers_own_select` (`customers`) call `auth.uid()` directly rather than `(select auth.uid())` (minor per-row planner warning).
  - `authenticated_security_definer_function_executable` (`2`): `public.current_customer_id()` and `public.is_artist_admin()` are `SECURITY DEFINER` and executable by `authenticated` (intentional for RLS evaluation, also reachable via `/rest/v1/rpc/...` returning only the caller's own UUID or admin boolean).
  - `multiple_permissive_policies` (`14`): 14 tables have both a customer/public `SELECT` policy and an admin `SELECT`/`ALL` policy for `authenticated` (intentional separation in `0010`).
- **Info (`2` rules):**
  - `unindexed_foreign_keys` (`7`): covering indexes not yet added on 7 low-volume/FK columns (`customer_inquiries.assigned_to`, `customer_inquiries.converted_order_id`, `inquiry_framing_configs.artwork_id`, `order_framing_configs.frame_profile_id`, `order_items.print_size_id`, `payment_events.payment_id`, `payment_refunds.initiated_by`).
  - `unused_index` (`26` total, `20` listed): expected on a newly migrated empty database prior to runtime traffic.

---

## 7. Boundary Compliance & Next Phase Handoff

Per Phase 4.3B.1 boundaries, **none** of the following were performed:
- Storage buckets or `storage.objects` policies created (`0` buckets remain)
- Initial auth or `admin_users` record created (`0` auth users remain)
- Initial `studio_settings` row inserted (`0` rows; checkout remains unconfigured/disabled)
- Frontend provider switched (`'local'` unchanged), React/repository edits, Vercel changes, or Git commits/pushes

### Final Status

**PASS — All 12 migrations successfully applied and verified.**

Staging project `medevquytqjeclzzdxzr` is deployed and verified for `0001`–`0012` and is ready for the next phase (Storage bucket/policy provisioning, out-of-band staging admin & `studio_settings` setup, and Phase 4.1B RLS/security testing).
