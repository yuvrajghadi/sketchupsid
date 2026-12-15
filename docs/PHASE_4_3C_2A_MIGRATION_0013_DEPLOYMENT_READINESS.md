# Sid's Artverse — Phase 4.3C.2A: Migration `0013` Deployment Readiness Review

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Target Staging Ref:** `medevquytqjeclzzdxzr` (`yuvrajghadi's Project`, `ap-southeast-1` / Singapore)  
**Migration Reviewed:** [supabase/migrations/0013_security_view_and_policy_hardening.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0013_security_view_and_policy_hardening.sql)  
**Review Mode:** Strictly Read-Only (Local Inspection + Hosted MCP Read-Only Verification)  
**Review Date:** `2026-12-15` (`22:57+05:30`)  
**Final Recommendation:** **READY** for staging deployment (subject to standard post-push MCP verification and existing pre-seed approvals).

---

## 1. Executive Summary

An independent, line-by-line review of [0013_security_view_and_policy_hardening.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0013_security_view_and_policy_hardening.sql) alongside a read-only MCP inspection of hosted staging project `medevquytqjeclzzdxzr` confirms that migration `0013` is **safe, non-destructive, PostgreSQL `17.12` compatible, and READY for staging deployment**:

- Migrations `0001`–`0012` remain completely unmodified (`git diff --stat supabase/migrations/ src/` shows zero changes to existing migrations or application source files).
- Hosted staging (`medevquytqjeclzzdxzr`) remains cleanly at migration `0012` (`22` tables, `2` views, `13` functions, `42` policies, `0` auth users, `0` storage buckets, `0` rows).
- Migration `0013` eliminates the `critical` `security_definer_view` linter finding by converting `public.public_artwork_images` and `public.public_studio_settings` to `WITH (security_invoker = true)` backed by zero-secret, read-only public projection tables (`public.public_artwork_image_catalogue` and `public.public_studio_profile`), relocates `current_customer_id()` to `private`, optimizes `auth.uid()` initplans, and adds the non-lockout `is_artist_admin_aal2()` helper.

---

## 2. Findings by Severity

| Severity | Count | Summary |
|---|---|---|
| **Critical** | `0` | None. Zero data leaks, zero destructive DDL, zero RLS bypass regressions. |
| **High** | `0` | None. |
| **Medium** | `0` | None. |
| **Low / Informational** | `4` | See observations `OBS-01`–`OBS-04` below (non-blocking architectural/operational notes). |

### Informational Observations (Non-Blocking)
- **OBS-01 (Projection Tables in `public` API Schema):** `public.public_artwork_image_catalogue` and `public.public_studio_profile` live in `public`, so PostgREST exposes them alongside the views `public_artwork_images` and `public_studio_settings`. This is benign because both tables omit all sensitive columns (`original_path`, `tax_configuration`, `shipping_configuration`, `cod_configuration`), deny all writes from `anon`/`authenticated`, and enforce the exact same read-only RLS filters (`artworks.is_archived = FALSE` and `id = 1`).
- **OBS-02 (`0029` Warning Remains Intentionally on `is_artist_admin` / `is_artist_admin_aal2`):** Because [authService.ts](file:///c:/webdevelopement/theartist/src/services/authService.ts#L17) intentionally calls `client.rpc('is_artist_admin')`, `public.is_artist_admin()` and `public.is_artist_admin_aal2()` remain in `public` and executable by `authenticated`. Post-push `get_issues` will still list them under `0029_authenticated_security_definer_function_executable` (`warning`), while `current_customer_id()` is removed from `0029`.
- **OBS-03 (Hosted PostgREST / GoTrue Verification Pending Push):** Local PG `16.11` tests (`00_supabase_local_shim.sql` + `01`–`04`) verify SQL/RLS runtime behavior, but cannot exercise live PostgREST OpenAPI exposure, GoTrue JWT/MFA claims, or Supabase's hosted linter on PG `17.12` until `0013` is pushed.
- **OBS-04 (Pre-Existing Studio Contact & MFA Approvals):** Unchanged from Phase 4.3C.1: Siddhesh Gaonkar must approve public contact values before seeding `studio_settings (id = 1)`, and enroll TOTP MFA before gating sensitive admin endpoints on `is_artist_admin_aal2()`.

---

## 3. Migration `0013` Line-by-Line Review

- **Existing Migrations `0001`–`0012`:** Verified untouched via `git status --short supabase/migrations/` and `git diff --stat supabase/migrations/ src/`.
- **Destructive Operations:** Zero `DROP TABLE`, zero `TRUNCATE`, zero data `DELETE` statements. Only `DROP POLICY IF EXISTS` (immediately recreated), `DROP TRIGGER IF EXISTS` (immediately recreated), `CREATE OR REPLACE VIEW`, and `DROP FUNCTION IF EXISTS public.current_customer_id()` (after all `9` dependent RLS policies are atomically updated via `ALTER POLICY`).
- **Repeat-Safety / Idempotency:** Uses `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `DROP ... IF EXISTS`, `CREATE OR REPLACE`, `ON CONFLICT (id) DO UPDATE`, `CREATE SCHEMA IF NOT EXISTS private`, and `ALTER POLICY`. Backfill `INSERT ... ON CONFLICT DO UPDATE` safely handles both empty (`0` rows on staging) and pre-populated databases.
- **View Security Mode:** Both `public.public_artwork_images` and `public.public_studio_settings` specify `WITH (security_invoker = true)`, `REVOKE ALL ... FROM PUBLIC`, and `GRANT SELECT ... TO anon, authenticated, service_role`.

---

## 4. RLS, Customer/Admin & Privilege Review

- **Private Source Tables Protected:** `public.artwork_images` and `public.studio_settings` grants and policies are untouched (`anon` has zero privileges; non-admin `authenticated` gets `0` rows). Private columns (`original_path`, `tax_configuration`, `shipping_configuration`, `cod_configuration`) remain inaccessible to `anon` and non-admin `authenticated`.
- **`private.current_customer_id()`:** Created in non-exposed `private` schema (`REVOKE ALL ON SCHEMA private FROM PUBLIC, anon`, `GRANT USAGE TO authenticated, service_role`), using `SECURITY DEFINER`, `SET search_path = public, pg_temp`, `(SELECT auth.uid())`, and `EXECUTE` granted strictly to `authenticated, service_role`.
- **All 9 Customer RLS Policies Updated:** `customer_addresses_own_all`, `orders_customer_select`, `order_items_customer_select`, `order_framing_configs_customer_select`, `order_status_history_customer_select`, `payments_customer_select`, `payment_refunds_customer_select`, `shipments_customer_select`, and `shipment_events_customer_select` all updated via `ALTER POLICY` to `(SELECT private.current_customer_id())` before dropping `public.current_customer_id()`.
- **Admin Helpers & MFA:**
  - `public.is_artist_admin()` preserves exact signature and `authService.ts` compatibility, adds `(SELECT auth.uid())`, and restricts `EXECUTE` to `authenticated, service_role` (revoked from `PUBLIC, anon`).
  - `public.is_artist_admin_aal2()` enforces `public.is_artist_admin() AND COALESCE((SELECT auth.jwt() ->> 'aal'), '') = 'aal2'`, allowing future MFA enforcement on sensitive admin endpoints without locking out the admin prior to TOTP enrollment.
- **RLS InitPlan & Trigger Functions:** `admin_users_self_select` and `customers_own_select` updated to `(SELECT auth.uid())`. All 4 trigger functions (`set_updated_at`, `enforce_refund_within_captured_limit`, `validate_order_item_consistency`, `prevent_immutable_history_mutation`) have `PUBLIC` and `anon` `EXECUTE` revoked.

---

## 5. Projection-Table Synchronization Review

| Aspect | `public.public_artwork_image_catalogue` | `public.public_studio_profile` |
|---|---|---|
| **Source Table** | `public.artwork_images` | `public.studio_settings` |
| **Trigger & Function** | `trg_sync_public_artwork_image_catalogue` → `sync_public_artwork_image_catalogue()` | `trg_sync_public_studio_profile` → `sync_public_studio_profile()` |
| **Security Attributes** | `SECURITY DEFINER`, `SET search_path = public, pg_temp`, owned by `postgres` (`rolbypassrls = true` on hosted staging) | `SECURITY DEFINER`, `SET search_path = public, pg_temp`, owned by `postgres` (`rolbypassrls = true` on hosted staging) |
| **Function Execution Grants** | `REVOKE ALL` from `PUBLIC, anon, authenticated`; `GRANT EXECUTE` to `service_role` only | `REVOKE ALL` from `PUBLIC, anon, authenticated`; `GRANT EXECUTE` to `service_role` only |
| **Direct Client Writes** | Blocked (`REVOKE ALL`; `GRANT SELECT` only to `anon, authenticated`; no `INSERT`/`UPDATE`/`DELETE` RLS policy) | Blocked (`REVOKE ALL`; `GRANT SELECT` only to `anon, authenticated`; no `INSERT`/`UPDATE`/`DELETE` RLS policy) |
| **Sync Coverage (`I/U/D`)** | Handles `INSERT`/`UPDATE` (`ON CONFLICT (id) DO UPDATE`) and `DELETE` (`DELETE WHERE id = OLD.id` + `ON DELETE CASCADE` FK) | Handles `INSERT`/`UPDATE` (`ON CONFLICT (id) DO UPDATE`) and `DELETE` (`DELETE WHERE id = OLD.id` + `ON DELETE CASCADE` FK) |
| **Sensitive Column Exclusion** | `original_path` column does not exist on table or trigger target list | `tax_configuration`, `shipping_configuration`, `cod_configuration` columns do not exist on table or trigger target list |

---

## 6. PostgreSQL `17.12`, PostgREST & Repository Compatibility Assessment

- **PostgreSQL `17.12` Compatibility:** Verified live on `medevquytqjeclzzdxzr`: `server_version = 17.12`, `postgres` role has `rolbypassrls = true`, `rolcreaterole = true`, and `postgres_can_create_schema = true` (`CREATE SCHEMA IF NOT EXISTS private` is permitted). All SQL syntax in `0013` (`WITH (security_invoker = true)`, `ALTER POLICY`, `CREATE SCHEMA`, `ON CONFLICT DO UPDATE`) is standard PostgreSQL 15+ / 17 syntax.
- **PostgREST Exposure Behavior:**
  - `private` schema is excluded from default PostgREST `schemas = ["public", "storage"]`, removing `current_customer_id()` from `/rest/v1/rpc/*`.
  - `public.public_artwork_images` and `public.public_studio_settings` remain exposed for `SELECT` with `security_invoker = true`, evaluating caller (`anon` / `authenticated`) permissions against `public_artwork_image_catalogue`, `artworks`, and `public_studio_profile`.
- **Supabase Auth / JWT Assumptions:** `is_artist_admin_aal2()` safely handles missing or `aal1` JWT claims via `COALESCE((SELECT auth.jwt() ->> 'aal'), '') = 'aal2'` without affecting anonymous visitors or `aal1` customer/admin logins.
- **Frontend & Local Provider Contracts:**
  - [SupabaseArtworkRepository](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts#L84-L90) (`public_artwork_images` reads, `artwork_images` inserts), [SupabaseSettingsRepository](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts#L411-L455) (`public_studio_settings` reads, `studio_settings` updates), and [authService.ts](file:///c:/webdevelopement/theartist/src/services/authService.ts#L17) (`is_artist_admin` RPC) remain 100% compatible without code edits.
  - Local provider (`'local'`), Vercel settings, and `checkout_enabled = false` are unchanged.

---

## 7. Hosted Staging Baseline (Live MCP Read-Only Verification)

Verified via Supabase MCP (`get_project`, `list_migrations`, `list_tables`, `execute_sql`) on `2026-12-15`:

- **Project Identity:** `medevquytqjeclzzdxzr` (`yuvrajghadi's Project`, `ap-southeast-1`, `ACTIVE_HEALTHY`, PostgreSQL `17.12.0.002`).
- **Applied Migrations:** `0001` through `0012` (`12` total; `0013` has **not** been applied).
- **Schema Baseline:** `22` `public` base tables (all `rls_enabled = true`, `0` rows), `2` views, `13` functions, `42` `public` RLS policies, `0` `private` schema (`private_schema_count = 0`).
- **Auth & Storage Baseline:** `0` `auth.users`, `0` `storage.buckets`, `0` `storage.objects`.

---

## 8. Known Limitations & Required Corrections

- **Required SQL Corrections:** **None (`0`).** Migration `0013` requires no changes prior to staging push.
- **Known Verification Limitations:** Local tests ran on PostgreSQL `16.11` with `00_supabase_local_shim.sql` and mocked `vitest` clients (`67/67` passing). Hosted PostgREST routing, live `get_issues` Security Linter re-evaluation, and GoTrue `aal2` JWT claim behavior must be verified via MCP immediately after `0013` is deployed.

---

## 9. Final Recommendation

**READY** for staging deployment.

Migration [0013_security_view_and_policy_hardening.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0013_security_view_and_policy_hardening.sql) is approved from a security, compatibility, and idempotency standpoint to deploy to staging (`medevquytqjeclzzdxzr`) once authorized, followed immediately by post-push MCP `get_issues` and catalog verification.
