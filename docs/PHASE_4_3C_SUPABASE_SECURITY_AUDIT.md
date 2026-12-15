# Sid's Artverse — Phase 4.3C: Supabase Post-Migration Security Audit

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Supabase Project Ref:** `medevquytqjeclzzdxzr` (`yuvrajghadi's Project`, `ap-southeast-1`)  
**Migrations Audited:** `0001` through `0012` (`12` applied)  
**Audit Mode:** Strictly Read-Only (Zero DDL, DML, Storage, Auth, or Frontend Modifications)  
**Audit Date:** `2026-12-15` (`22:25+05:30`)  
**Final Audit Status:** **CONDITIONAL PASS** — Findings require remediation before public integration.

---

## Executive Summary

A complete read-only security audit of the live hosted PostgreSQL `17.12` database (`medevquytqjeclzzdxzr`) confirms that **zero unauthenticated PII leaks, zero payment exposure, and zero privilege escalation paths exist** across all `22` application tables, `42` net `public` RLS policies, `13` functions, `22` triggers, and table/check constraints.

However, the audit returns **CONDITIONAL PASS** rather than `PASS` because Supabase's Database Security Linter flags **2 `critical` findings (`security_definer_view`)** on `public.public_artwork_images` and `public.public_studio_settings`. A naive `ALTER VIEW ... SET (security_invoker = true)` would either break public website reads or require opening base tables that hold sensitive columns (`original_path`, `tax_configuration`, `shipping_configuration`, `cod_configuration`). Additionally, `2` warning-level RLS/function items (`auth_rls_initplan` and API-exposed `public.current_customer_id()`) should be hardened before public frontend integration.

---

## 1. Critical Findings (`severity: critical`)

### CRIT-01: `security_definer_view` on `public.public_artwork_images` and `public.public_studio_settings`

- **Linter ID:** `0010_security_definer_view` (Supabase Security Linter — `critical`)
- **Affected Objects:**
  - `public.public_artwork_images` (`relkind = 'v'`, `view_owner = postgres`, `reloptions = null`)
  - `public.public_studio_settings` (`relkind = 'v'`, `view_owner = postgres`, `reloptions = null`)

#### Live Inspection Details

| Attribute | `public.public_artwork_images` | `public.public_studio_settings` |
|---|---|---|
| **Uses `SECURITY DEFINER` behavior?** | **Yes** (`security_invoker` unset → defaults to `false`, executing as owner `postgres`) | **Yes** (`security_invoker` unset → defaults to `false`, executing as owner `postgres`) |
| **Bypasses intended RLS?** | Intentionally bypasses `artwork_images_admin_all` (admin-only base RLS) while filtering `WHERE a.is_archived = false` | Intentionally bypasses `studio_settings_admin_all` (admin-only base RLS) while filtering `WHERE id = 1` |
| **Underlying tables hold private data?** | **Yes** — `artwork_images.original_path` (private high-res bucket path) | **Yes** — `studio_settings.tax_configuration`, `shipping_configuration`, `cod_configuration` (internal commerce policy JSONB) |
| **Public access restricted to safe fields?** | **Yes** — omits `original_path`; exposes only `id, artwork_id, display_path, thumbnail_path, alt_text, natural_width, natural_height, sort_order, created_at` | **Yes** — omits `tax/shipping/cod_configuration`; exposes studio profile, `mat_price_per_sqft_paise`, `glazing_rates`, `checkout_enabled` |
| **View ownership & grants** | Owner `postgres`; `PUBLIC`: none; `anon`/`authenticated`/`service_role`: `SELECT` only | Owner `postgres`; `PUBLIC`: none; `anon`/`authenticated`/`service_role`: `SELECT` only |
| **Compatible with public website?** | Functional for public catalogue, **but** flags critical security lint and blocks naive `security_invoker = true` remediation | Functional for public settings, **but** flags critical security lint and blocks naive `security_invoker = true` remediation |

#### Why a Naive Fix Is Unsafe
Running `ALTER VIEW public.public_artwork_images SET (security_invoker = true)` or `ALTER VIEW public.public_studio_settings SET (security_invoker = true)` alone **breaks public reads** (`anon` and customers lack `SELECT` / RLS policies on `artwork_images` and `studio_settings`). Conversely, adding a public `SELECT` RLS policy to `artwork_images` or `studio_settings` while `authenticated` retains table-level `GRANT SELECT` would expose `original_path` and `tax/shipping/cod_configuration` to any signed-in customer via PostgREST.

#### Recommended Safest Correction (Choose Before Phase 4.2 Integration)
**Option A (Recommended — `security_invoker = true` + Companion Private Tables, Zero Critical Lints):**
1. Split private columns into admin-only companion tables (`public.artwork_original_assets` for `original_path`, and `public.studio_internal_configs` for `tax_configuration`, `shipping_configuration`, `cod_configuration`) gated strictly by `is_artist_admin()`.
2. Grant `SELECT` on the public-safe columns/base tables (`artwork_images` with `EXISTS (SELECT 1 FROM artworks a WHERE a.id = artwork_id AND a.is_archived = false)`, and `studio_settings` `WHERE id = 1`) to `anon, authenticated`.
3. Recreate/alter both views with `WITH (security_invoker = true)`.

*Alternative Option B (Zero Table Splits — Replace Views with Explicit Public RPCs):* Move the projection logic into `STABLE SECURITY DEFINER` functions in a private/controlled boundary or replace the views with explicit RPC endpoints (`get_public_artwork_images()`, `get_public_studio_settings()`) and drop the views from `public` (note: this clears `0010_security_definer_view`, though PostgREST-exposed `SECURITY DEFINER` functions still trigger `0029` warning if `authenticated` can call them).

---

## 2. High-Risk Findings

**None discovered (`0` high-risk findings).**  
No table permits anonymous writes, customer cross-tenant reads, unverified payment/order mutations, or client-supplied role escalation.

---

## 3. Medium-Risk Findings (Warnings & Hardening Opportunities)

### MED-01: `authenticated_security_definer_function_executable` (`0029`)
- **Affected Objects:**
  - `public.current_customer_id()` (`SECURITY DEFINER`, `GRANT EXECUTE` to `authenticated, service_role`)
  - `public.is_artist_admin()` (`SECURITY DEFINER`, `GRANT EXECUTE` to `authenticated, service_role`)
- **Risk Assessment:** Both functions filter strictly by `auth.uid()` (`WHERE auth_user_id = auth.uid()` and `WHERE id = auth.uid()`), so neither leaks cross-user data or grants privileges. However, because they reside in the API-exposed `public` schema, PostgREST exposes `/rest/v1/rpc/current_customer_id` and `/rest/v1/rpc/is_artist_admin`.
- **Observation:** [src/services/authService.ts](file:///c:/webdevelopement/theartist/src/services/authService.ts#L17) intentionally invokes `client.rpc('is_artist_admin')`, whereas `current_customer_id()` is used purely inside RLS policies and has no frontend RPC caller.
- **Recommended Correction:** Move `current_customer_id()` into a non-API-exposed schema (e.g., `private.current_customer_id()`) with `GRANT USAGE ON SCHEMA private TO authenticated, service_role` and update RLS policies to call `private.current_customer_id()`. Keep `is_artist_admin()` only if `authService.ts` continues calling it directly (or transition `authService.ts` to query `admin_users` via `admin_users_self_select`).

### MED-02: `auth_rls_initplan` Per-Row Re-evaluation (`0003`)
- **Affected Objects:**
  - `public.admin_users` → policy `admin_users_self_select` (`((id = auth.uid()) AND is_artist_admin())`)
  - `public.customers` → policy `customers_own_select` (`(auth_user_id = auth.uid())`)
- **Risk Assessment:** Performance warning (not a data leak); `auth.uid()` is re-evaluated per row rather than once per statement via `(select auth.uid())`.
- **Recommended Correction:** Replace `auth.uid()` with `(select auth.uid())` in both policies (and inside `is_artist_admin()` / `current_customer_id()`).

### MED-03: Guest Order & Inquiry Boundary + Studio Contact Field Confirmation
- **Affected Objects:** `public.orders` (`guest_access_token_hash`), `public.customer_inquiries`, `public.public_studio_settings` (`whatsapp_number`, `email`)
- **Findings:**
  - `orders` and `customer_inquiries` have **zero `anon` access** and **zero customer `INSERT` policies**, confirming guest checkout and inquiry submission **must** run strictly through rate-limited Edge Functions (`submit-inquiry`, `create-checkout`, `get-guest-order`) using `service_role`.
  - `public_studio_settings` exposes `whatsapp_number` and `email` to `anon`; verify during Phase 4.2 seed that these hold public studio contact details rather than private personal numbers.
  - `is_artist_admin()` does not yet enforce `auth.jwt() ->> 'aal' = 'aal2'` at the DB layer; keep admin mutations in Edge Functions (or require `aal2` once MFA is enrolled for Siddhesh Gaonkar).

---

## 4. Informational Warnings & Low-Risk Items

- **INFO-01 (`0006_multiple_permissive_policies` — 14 tables):** `artwork_print_sizes`, `artworks`, `customer_addresses`, `customers`, `frame_profiles`, `journal_entries`, `order_framing_configs`, `order_items`, `order_status_history`, `orders`, `payment_refunds`, `payments`, `shipment_events`, `shipments` each have one `SELECT` (or `ALL`) policy for public/customer and one for `is_artist_admin()` on role `authenticated`. **Verified safe:** `is_artist_admin()` evaluates to `false` for all non-admin users, so policies never broaden non-admin access; consolidating into single `SELECT` policies (or restricting `*_admin_all` to `INSERT`/`UPDATE`/`DELETE` + unified `SELECT`) is an optional performance polish.
- **INFO-02 (`0001_unindexed_foreign_keys` — 7 FKs):** `customer_inquiries.assigned_to`, `customer_inquiries.converted_order_id`, `inquiry_framing_configs.artwork_id`, `order_framing_configs.frame_profile_id`, `order_items.print_size_id`, `payment_events.payment_id`, `payment_refunds.initiated_by`. Low priority on staging; add covering indexes before high-volume production writes/deletes.
- **INFO-03 (`0005_unused_index` — 26 indexes):** Expected on a newly migrated database with `0` rows and `0` application queries.
- **INFO-04 (Trigger functions `PUBLIC` `EXECUTE`):** `set_updated_at()`, `enforce_refund_within_captured_limit()`, `validate_order_item_consistency()`, and `prevent_immutable_history_mutation()` retain default `PUBLIC` `EXECUTE` grants. Because all 4 return `trigger` (`SECURITY INVOKER`, `search_path=public, pg_temp`), PostgreSQL blocks direct RPC/SQL invocation; revoking `PUBLIC` `EXECUTE` is optional defense in depth.
- **INFO-05 (Storage Not Yet Provisioned):** `0` buckets and `0` `storage.objects` policies exist yet (expected; scheduled for the Storage configuration phase).

---

## 5. Comprehensive Audit Matrix

### 5.1 RLS & Privilege Matrix Across All 22 Tables

All `22` tables have `relrowsecurity = true` (`rls_enabled = true`) and zero `PUBLIC` privileges (`REVOKE ALL` verified).

| Table | `anon` Grants & Policy | Customer (`authenticated`, non-admin) | Artist Admin (`is_artist_admin()`) | `service_role` | Risk Check |
|---|---|---|---|---|---|
| `admin_users` | None (`0` access) | `SELECT` grant, blocked by `id = auth.uid() AND is_artist_admin()` → `0` rows | `SELECT` own row only (`admin_users_self_select`) | Full | Safe (out-of-band only) |
| `customers` | None | `SELECT` own row only (`auth_user_id = auth.uid()`); no `INSERT`/`UPDATE`/`DELETE` | `ALL` (`customers_admin_all`) | Full | Safe (cannot hijack guest rows) |
| `customer_addresses` | None | `ALL` own rows (`customer_id = current_customer_id()`) | `SELECT` (`customer_addresses_admin_select`) | Full | Safe |
| `artworks` | `SELECT` (`is_archived = false`) | `SELECT` (`is_archived = false`) | `ALL` (`artworks_admin_all`) | Full | Safe |
| `artwork_images` | None | `SELECT` grant, blocked by `artwork_images_admin_all` → `0` rows | `ALL` (`artwork_images_admin_all`) | Full | Safe (via view see CRIT-01) |
| `artwork_print_sizes` | `SELECT` (`is_active` + unarchived parent) | `SELECT` (`is_active` + unarchived parent) | `ALL` (`artwork_print_sizes_admin_all`) | Full | Safe |
| `frame_profiles` | `SELECT` (`is_active = true`) | `SELECT` (`is_active = true`) | `ALL` (`frame_profiles_admin_all`) | Full | Safe |
| `journal_entries` | `SELECT` (`status = 'published'`) | `SELECT` (`status = 'published'`) | `ALL` (includes drafts) | Full | Safe (drafts isolated) |
| `studio_settings` | None | `SELECT` grant, blocked by `studio_settings_admin_all` → `0` rows | `ALL` (`studio_settings_admin_all`) | Full | Safe (via view see CRIT-01) |
| `inventory` | None | `SELECT` grant, blocked by `inventory_admin_select` → `0` rows | `SELECT` only (writes via `service_role` RPC) | Full | Safe |
| `customer_inquiries` | None | `SELECT`/`INSERT`/`UPDATE`/`DELETE` grants blocked by `customer_inquiries_admin_all` → `0` rows | `ALL` (`customer_inquiries_admin_all`) | Full | Safe (Edge Fn intake only) |
| `inquiry_framing_configs` | None | Blocked by `inquiry_framing_configs_admin_select` → `0` rows | `SELECT` only | Full | Safe |
| `orders` | None | `SELECT` own orders only (`customer_id = current_customer_id()`); no `INSERT`/`UPDATE`/`DELETE` | `SELECT`, `UPDATE` (no `DELETE`) | Full | Safe (totals/status protected) |
| `order_items` | None | `SELECT` own order items only | `SELECT` only | Full | Safe |
| `order_framing_configs` | None | `SELECT` own order items' framing only | `SELECT` only | Full | Safe |
| `order_status_history` | None | `SELECT` own order history only | `SELECT`, `INSERT` (no `UPDATE`/`DELETE`) | Full | Safe (append-only) |
| `payments` | None | `SELECT` own order payments only | `SELECT` only | Full | Safe |
| `payment_events` | None | Blocked by `payment_events_admin_select` → `0` rows | `SELECT` only | Full | Safe (webhook payloads isolated) |
| `payment_refunds` | None | `SELECT` own order refunds only | `SELECT` only | Full | Safe |
| `shipments` | None | `SELECT` own order shipments only | `SELECT`, `INSERT`, `UPDATE` (`DELETE` revoked in `0012`) | Full | Safe |
| `shipment_events` | None | `SELECT` own shipment events only | `SELECT`, `INSERT` | Full | Safe |
| `audit_logs` | None | Blocked by `audit_logs_admin_*` → `0` rows | `SELECT`, `INSERT` (immutable trigger) | Full | Safe (append-only) |

### 5.2 Database Functions Audit (`13` Functions)

| Function | `SECURITY DEFINER` | `search_path` | Executable By | Security Assessment |
|---|---|---|---|---|
| `is_artist_admin()` | `true` | `public, pg_temp` | `authenticated`, `service_role` | Safe lookup against `admin_users` (never `user_metadata`); see MED-01/02 |
| `current_customer_id()` | `true` | `public, pg_temp` | `authenticated`, `service_role` | Safe lookup by `auth.uid()`; see MED-01 to move out of `public` |
| `reserve_inventory_item(uuid, uuid, int)` | `true` | `public, pg_temp` | `service_role` only | Locks artwork/print & inventory rows (`FOR UPDATE`), checks `unique_original` & quantity |
| `release_inventory_reservation(uuid, uuid, int)` | `true` | `public, pg_temp` | `service_role` only | `FOR UPDATE` lock; prevents underflow (`quantity_reserved < p_quantity`) |
| `confirm_inventory_sale(uuid, uuid, int)` | `true` | `public, pg_temp` | `service_role` only | `FOR UPDATE` lock; marks `unique_original` as `sold` |
| `reserve_order_inventory(uuid)` | `true` | `public, pg_temp` | `service_role` only | Locks `orders` & `order_items` (`inventory_state = 'unreserved'`), enforces `edition_limit` |
| `release_order_inventory(uuid, text)` | `true` | `public, pg_temp` | `service_role` only | Releases only `'reserved'` items; idempotent against repeat calls |
| `confirm_order_inventory_sale(uuid)` | `true` | `public, pg_temp` | `service_role` only | Confirms only `'reserved'` items; prevents double-counting sales |
| `expire_unpaid_order_reservations(int)` | `true` | `public, pg_temp` | `service_role` only | `FOR UPDATE SKIP LOCKED` batching + idempotent `release_order_inventory()` |
| `set_updated_at()` | `false` | `public, pg_temp` | Trigger (`PUBLIC` default) | Safe `BEFORE UPDATE` timestamp setter |
| `enforce_refund_within_captured_limit()` | `false` | `public, pg_temp` | Trigger (`PUBLIC` default) | `FOR UPDATE` lock on `payments`; blocks refunds exceeding `amount_paise` or on `'refunded'` payments |
| `validate_order_item_consistency()` | `false` | `public, pg_temp` | Trigger (`PUBLIC` default) | Enforces `print_edition` requires `print_size_id` and matches parent `artwork_id` |
| `prevent_immutable_history_mutation()` | `false` | `public, pg_temp` | Trigger (`PUBLIC` default) | Raises `insufficient_privilege` on prohibited `UPDATE`/`DELETE` |

### 5.3 Constraints, Triggers & Data Exposure Verification

- **Inventory Consistency:** `inventory_single_target_chk` (`num_nonnulls(artwork_id, print_size_id) = 1`), `inventory_unique_original_cap_chk` (`(available + reserved + sold) <= 1`), non-negative counts, partial unique indexes (`inventory_unique_artwork_uidx`, `inventory_unique_print_uidx`), and `order_items.inventory_state` state machine (`unreserved | reserved | released | sold`).
- **Order & Payment Integrity:** `orders_total_math_chk`, `order_items_total_chk`, `currency_code = 'INR'`, `payments_provider_order_uidx`, `payments_provider_payment_uidx`, `payment_events_provider_event_uidx`, and `payments_single_captured_per_order_uidx` (at most 1 captured/refunded payment per order).
- **Refund Guards:** `payment_refunds_amount_paise_check` (`> 0`) + `trg_payment_refunds_cap_guard` (`BEFORE INSERT OR UPDATE`).
- **Immutability & Anti-Delete:** `trg_audit_logs_immutable` & `trg_order_status_history_immutable` (`BEFORE DELETE OR UPDATE`); `trg_orders_prevent_delete`, `trg_payments_prevent_delete`, `trg_payment_refunds_prevent_delete`, `trg_shipments_prevent_delete` (`BEFORE DELETE`); `ON DELETE RESTRICT` on financial FKs (`orders.customer_id`, `order_items.order_id`, `payments.order_id`, `payment_refunds.payment_id`, `shipments.order_id`).
- **Data Exposure Checks:**
  - Private customer PII (`customers`, `customer_addresses`, `customer_inquiries`) → zero `anon` access; customer reads isolated to `auth.uid()` / `current_customer_id()`.
  - Payment & webhook secrets (`payments`, `payment_events`, `payment_refunds`) → zero `anon` access; webhook payloads (`payment_events`) strictly admin/`service_role`.
  - Guest order enumeration → `orders` has zero `anon` policy (`guest_access_token_hash` never readable by `anon`; guest retrieval requires Edge Function token hash verification).
  - Admin records (`admin_users`) → non-admins get `0` rows; `is_artist_admin()` checks `admin_users` only.
  - Unpublished journal entries → `journal_entries_public_select` strictly enforces `status = 'published'`.
  - Internal studio rules → `tax_configuration`, `shipping_configuration`, `cod_configuration` excluded from `public_studio_settings`.

---

## 6. Recommended SQL Corrections (For Next Hardening Migration `0013` — Not Applied)

### 6.1 Fix `MED-01` & `MED-02` (Non-Breaking Hardening)

```sql
-- 1. Move internal RLS helper out of exposed public schema (resolves MED-01 for current_customer_id)
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.current_customer_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT id
  FROM public.customers
  WHERE auth_user_id = (SELECT auth.uid())
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION private.current_customer_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.current_customer_id() TO authenticated, service_role;

-- Update RLS policies referencing public.current_customer_id() to private.current_customer_id(),
-- then DROP FUNCTION public.current_customer_id();

-- 2. Fix auth_rls_initplan warnings (resolves MED-02)
ALTER POLICY admin_users_self_select ON public.admin_users
  USING (id = (SELECT auth.uid()) AND public.is_artist_admin());

ALTER POLICY customers_own_select ON public.customers
  USING (auth_user_id = (SELECT auth.uid()));
```

### 6.2 Fix `CRIT-01` (`security_definer_view` — Option A: Private Companion Tables + `security_invoker = true`)

```sql
-- Move sensitive base columns into admin-only companion tables so public base tables
-- can safely grant public SELECT and views can enforce security_invoker = true:
--
-- 1) Create public.artwork_original_assets (artwork_image_id PK/FK, original_path) with admin-only RLS.
-- 2) Drop original_path from public.artwork_images (or keep null/migrated) and add:
--      CREATE POLICY artwork_images_public_select ON public.artwork_images
--        FOR SELECT TO anon, authenticated
--        USING (EXISTS (SELECT 1 FROM public.artworks a WHERE a.id = artwork_id AND a.is_archived = false));
--      GRANT SELECT ON public.artwork_images TO anon;
--      ALTER VIEW public.public_artwork_images SET (security_invoker = true);
--
-- 3) Create public.studio_internal_configs (id PK/FK, tax_configuration, shipping_configuration, cod_configuration)
--    with admin-only RLS, drop those 3 columns from public.studio_settings, add:
--      CREATE POLICY studio_settings_public_select ON public.studio_settings
--        FOR SELECT TO anon, authenticated USING (id = 1);
--      GRANT SELECT ON public.studio_settings TO anon;
--      ALTER VIEW public.public_studio_settings SET (security_invoker = true);
```

### Before-and-After Security Expectations

| Check | Before Remediation (Current Staging State) | After Hardening Migration (`0013`) |
|---|---|---|
| `security_definer_view` (`critical`) | `2` views flagged (`public_artwork_images`, `public_studio_settings`) | `0` critical linter findings (`security_invoker = true` enforced; private columns isolated in admin-only tables) |
| `auth_rls_initplan` (`warning`) | `2` policies re-evaluate `auth.uid()` per row | `0` `auth_rls_initplan` warnings (`(SELECT auth.uid())` evaluated once) |
| `authenticated_security_definer_function_executable` (`warning`) | `2` functions in `public` (`current_customer_id`, `is_artist_admin`) | `current_customer_id()` moved to `private` schema (removed from PostgREST RPC); `is_artist_admin()` retained only if client `authService.ts` RPC remains |
| Public / Customer Data Isolation | All PII, orders, payments, drafts, and private paths protected | Preserved identically, with zero `critical` Security Advisor findings |

---

## Final Status

**CONDITIONAL PASS — Findings require remediation before public integration.**

No unauthorized data exposure or privilege escalation was found, and all `22` tables, `42` RLS policies, `13` functions, and `22` triggers enforce fail-closed isolation. Before proceeding to public frontend integration, review and authorize remediation of `CRIT-01` (`security_definer_view` on `public_artwork_images` and `public_studio_settings`), `MED-01`, and `MED-02`, alongside the planned Storage bucket/policy setup. Stopping here and awaiting approval.
