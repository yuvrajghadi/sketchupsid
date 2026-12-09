# Sid's Artverse — Phase 4.2B.3B: Supabase Staging Deployment Preflight Report

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Target Environment:** STAGING ONLY  
**Supabase Project Ref:** `medevquytqjeclzzdxzr` (`yuvrajghadi's Project`, `ap-southeast-1`, `ACTIVE_HEALTHY`)  
**Hosted PostgreSQL Version:** `17.12.0.002` (`postgres_engine: 17`, `ga`)  
**Supabase CLI Version:** `3.5.0`  
**Checkout Flag:** `checkout_enabled = FALSE` (Remains disabled)

---

## 1. Staging Target & History Verification

1. `supabase/.temp/project-ref` confirmed: `medevquytqjeclzzdxzr`.
2. `npx supabase projects list` confirmed: `id/ref = medevquytqjeclzzdxzr`, `linked = true`, `status = ACTIVE_HEALTHY`, `database.version = 17.12.0.002`. *(CLI `migration list --remote` displays `"environment": "production"` for single-branch hosted projects; user-confirmed staging target is `medevquytqjeclzzdxzr`.)*
3. `npx supabase migration list --remote` confirmed: `0` migrations applied remotely (`"remote": ""` across all 12 entries `0001`–`0012`), zero conflicts.

---

## 2. Migration-by-Migration Audit (`0001`–`0012` Execution Order)

| Order | File | Audit Scope (FKs, Dependencies, Grants, Security, PG 17.12 Compatibility) | Risk / Notes |
|---|---|---|---|
| **1** | `0001_extensions_and_helpers.sql` | Enables `pgcrypto` (`IF NOT EXISTS`) and creates `public.set_updated_at()` trigger helper with `SET search_path = public, pg_temp`. | Clean. On hosted Supabase `pgcrypto` already lives in `extensions`; all UUID PKs use core PostgreSQL built-in `gen_random_uuid()` (no bare `pgcrypto` calls). |
| **2** | `0002_identity_and_customers.sql` | Creates `admin_users` (FK `auth.users(id)`), `is_artist_admin()`, `customers` (FK `auth.users(id)`), `current_customer_id()`, `customer_addresses` (FK `customers(id)`). | Clean. Both `SECURITY DEFINER` helpers pin `SET search_path = public, pg_temp`, revoke `EXECUTE` from `PUBLIC`, and grant only to `authenticated, service_role`. `is_artist_admin()` avoids recursive RLS and never reads `user_metadata`. |
| **3** | `0003_artwork_and_catalogue.sql` | Creates `artworks`, `artwork_images` (FK `artworks`), `artwork_print_sizes` (FK `artworks`), `journal_entries`. | Clean. Preserves `NULL` for unknown prices/dimensions and print edition codes (`print-sm`, `print-md`, `print-lg`). |
| **4** | `0004_frames_and_settings.sql` | Creates `frame_profiles` and singleton `studio_settings` (`id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1)`). | Clean. Identity separation (`Sid's Artverse` vs `Siddhesh Gaonkar`), `mat_price_per_sqft_paise = 12000`, `checkout_enabled = FALSE`. |
| **5** | `0005_inventory_and_inquiries.sql` | Creates `inventory` (`num_nonnulls(artwork_id, print_size_id) = 1`, `unique_original` cap `<= 1`), `customer_inquiries` (`converted_order_id` FK deferred to `0006`), `inquiry_framing_configs`. | Clean. FK dependency on `orders` correctly deferred to `0006`. |
| **6** | `0006_orders_and_order_items.sql` | Creates `orders` (`ON DELETE RESTRICT` on `customer_id`, paise equation check, `guest_access_token_hash`), attaches `customer_inquiries.converted_order_id` FK, creates `order_items`, `order_framing_configs`, `order_status_history`. | Clean. `guest_access_token_hash` stores hashed token only with no public SELECT RLS. |
| **7** | `0007_payments_and_refunds.sql` | Creates `payments` (`ON DELETE RESTRICT` on `order_id`), `payment_events`, `payment_refunds` (`ON DELETE RESTRICT` on `payment_id`). | Clean. Payment provider (`razorpay`, `cod`) and separate status enums intact. |
| **8** | `0008_shipping_and_audit.sql` | Creates `shipments`, `shipment_events`, `audit_logs`. | Clean. Append-only audit design preserved. |
| **9** | `0009_indexes_and_constraints.sql` | Creates partial/unique business indexes (`customer_addresses_single_default_uidx`, `inventory_unique_*`, `payment_events_provider_event_uidx`, `shipment_events_dedup_uidx`, etc.). | Clean. Standard transactional DDL (no `CONCURRENTLY`), valid on PG 17.12. |
| **10** | `0010_rls_policies.sql` | Enables RLS on all 22 `public` tables, resets table grants, creates `public_studio_settings` & `public_artwork_images` views, and binds RLS policies across all 22 `public` tables. | Clean after Phase 4.2B.3A separation (`storage.*` DDL removed). *Informational Note:* Both views intentionally run with owner privileges (no `security_invoker = true`) so `anon` reads safe public columns/filters while base tables `studio_settings` and `artwork_images` remain admin-restricted. |
| **11** | `0011_database_triggers.sql` | Attaches 14 `updated_at` triggers, `enforce_refund_within_captured_limit()`, and transactional inventory RPCs (`reserve_inventory_item`, `release_inventory_reservation`, `confirm_inventory_sale`, `expire_unpaid_order_reservations`). | Clean. All inventory RPCs pin `SET search_path = public, pg_temp`, lock rows with `FOR UPDATE`, revoke `PUBLIC`, and grant `EXECUTE` strictly to `service_role`. |
| **12** | `0012_security_and_concurrency_hardening.sql` | Adds `order_items.inventory_state`, `validate_order_item_consistency()`, `reserve_order_inventory()`, `release_order_inventory()`, `confirm_order_inventory_sale()`, `payments_single_captured_per_order_uidx`, hardened refund trigger, replaces `shipments_admin_all` (revoking `DELETE`), and binds immutability triggers (`BEFORE UPDATE OR DELETE` / `BEFORE DELETE`). | Clean. Idempotent state transitions prevent repeated inventory releases or double sales; historical financial & audit rows cannot be deleted even by admin. |

### Managed-Schema & Transaction Check

- **Managed schema modifications:** Zero `storage.*` or `auth.*` DDL remains in `0001`–`0012` (`0002` only adds FKs to `auth.users(id)` and calls `auth.uid()`).
- **Transaction safety:** All 12 files execute single-transaction-safe DDL/DML; zero `CREATE INDEX CONCURRENTLY` or `VACUUM` statements exist.

---

## 3. Storage Separation & Security Parity Review

1. **Migration 0010 Verification:** Inspected [supabase/migrations/0010_rls_policies.sql](file:///C:/webdevelopement/theartist/supabase/migrations/0010_rls_policies.sql) lines 374–381 — confirms zero executable `storage.buckets` or `storage.objects` DDL remains.
2. **Comparison Against Backup:** Compared [0010_rls_policies.original.sql](file:///C:/webdevelopement/theartist/supabase/backups/0010_rls_policies.original.sql) lines 377–409 against [PHASE_4_2B_3A_STAGING_MIGRATION_PREPARATION.md](file:///C:/webdevelopement/theartist/docs/PHASE_4_2B_3A_STAGING_MIGRATION_PREPARATION.md) Sections 2–3:
   - Private buckets preserved: `artwork-originals` (`FALSE`), `private-documents` (`FALSE`).
   - Public buckets preserved: `artwork-display` (`TRUE`), `artwork-thumbnails` (`TRUE`), `journal-media` (`TRUE`).
   - Policy `public_media_read` SQL & roles (`SELECT TO anon, authenticated`, `USING (bucket_id IN ('artwork-display', 'artwork-thumbnails', 'journal-media'))`) match backup verbatim.
   - Policy `admin_storage_all` SQL & roles (`ALL TO authenticated`, `USING (public.is_artist_admin())`, `WITH CHECK (public.is_artist_admin())`) match backup verbatim.

---

## 4. Dry-Run Result & Honest Scope Limit

Executed:
```powershell
npx supabase db push --dry-run --remote
```
Observed CLI output:
```text
Target: project yuvrajghadi's Project (medevquytqjeclzzdxzr) · production
Initialising login role...
DRY RUN: migrations will *not* be pushed to the database.
Would push these migrations:
 • 0001_extensions_and_helpers.sql
 ...
 • 0012_security_and_concurrency_hardening.sql
{"upToDate":false,"dryRun":true,...}
```
Verified immediately afterward via `npx supabase migration list --remote`: **`0` migrations applied remotely**.

**Explicit Dry-Run Scope Note:** In Supabase CLI `3.5.0`, `supabase db push --dry-run --remote` authenticates the remote project connection, diffs local vs remote migration history, and outputs the ordered pending migration list (`0001`–`0012`). It does **not** execute the SQL statements inside a rolled-back transaction on hosted PostgreSQL `17.12`. Full hosted execution validation occurs when `db push --remote` runs in the approved deployment phase.

---

## 5. Expected Remote Database Changes (Once Approved)

1. `22` tables created in schema `public` with RLS enabled on all `22`.
2. `2` read-projection views (`public_studio_settings`, `public_artwork_images`).
3. `13` distinct functions (across `16` `CREATE` / `CREATE OR REPLACE` statements: `2` auth/customer helpers, `7` `service_role` inventory/order RPCs, `4` trigger functions) + `22` triggers (`14` `updated_at`, `2` validation/refund guards, `6` immutability triggers).
4. `35` explicit custom indexes & partial unique constraints (`0009` + `0012`).
5. **Post-Migration Manual Dashboard Dependency:** Create the 5 Storage buckets and 2 `storage.objects` policies documented in [PHASE_4_2B_3A_STAGING_MIGRATION_PREPARATION.md](file:///C:/webdevelopement/theartist/docs/PHASE_4_2B_3A_STAGING_MIGRATION_PREPARATION.md) immediately after `0010` succeeds (because `admin_storage_all` references `public.is_artist_admin()`).

---

## 6. Rollback & Recovery Plan

- **Before Push:** Remote database is completely empty (`0` applied migrations).
- **During Push Failure:** Because each migration file runs transactionally, any single failing file rolls back cleanly without partial table/policy state; prior committed migrations are tracked in `supabase_migrations.schema_migrations`. Inspect the exact failing migration file number via `npx supabase migration list --remote`, diagnose the SQL error, and resolve cleanly before retrying.
- **After Push / Staging Recovery:** Never mutate already-recorded remote migrations silently; add ordered corrective forward migrations (`0013_...sql`) or take a manual DB backup prior to any authorized staging cleanup. Keep frontend `getRepositoryProvider('local')` as the active default so public portfolio visitors experience zero impact.

---

## 7. Exact Deployment Command for Next Approved Phase

Once Phase 4.2B.3C (execution) is authorized:

```powershell
npx supabase db push --remote
```
Followed immediately by Dashboard Storage bucket/policy setup (Section 4 of [PHASE_4_2B_3A_STAGING_MIGRATION_PREPARATION.md](file:///C:/webdevelopement/theartist/docs/PHASE_4_2B_3A_STAGING_MIGRATION_PREPARATION.md)), staging `admin_users` provisioning, and live verification.

---

## Final Decision

**READY FOR APPROVED STAGING MIGRATION**
