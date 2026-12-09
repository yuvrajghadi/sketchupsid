# Sid's Artverse — Phase 4.2B.1: Supabase Staging Deployment & Verification Report

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Artist:** Siddhesh Gaonkar (`Virar, Maharashtra, India`)  
**Phase:** 4.2B.1 — Dedicated Staging Deployment & Compatibility Verification  
**Overall Staging Verification Status:** **BLOCKED** (No staging project reference, CLI auth token, or `.env.local` staging credentials present on host)  
**Frontend & Local Behavior:** Unchanged (`local` provider remains default; `checkout_enabled = false`; no `localStorage` data migrated)

---

## 1. Staging Project Verification

Read-only inspection of the workspace and local host environment confirmed:

- `.env.local` and `.env*` secret files: **Not present** (only template [.env.example](file:///C:/webdevelopement/theartist/.env.example) exists).
- Linked Supabase workspace state (`supabase/.temp/`): **Not present**.
- Supabase CLI global installation (`supabase`), `winget`, `scoop`, `choco`: **Not installed** (only `npx.ps1` and local `psql.exe` v16 exist).
- CLI authentication session (`~/.supabase` / `%APPDATA%\supabase`): **Not present** (`False`).
- OS environment variables matching `SUPABASE`, `POSTGRES`, or `DATABASE`: **None configured**.

Per safety rules ("Verify the target project is staging before running any command" and "Confirm the project reference matches the staging project"), no remote project ref was guessed, created, or linked without explicit staging confirmation.

---

## 2. Static Inspection of Migrations `0001`–`0012`

All 12 migrations under [supabase/migrations/](file:///C:/webdevelopement/theartist/supabase/migrations) were inspected line by line prior to any staging push:

| Migration | Verified Objects & Constraints | Hosted Staging Notes |
|---|---|---|
| `0001_extensions_and_helpers.sql` | `pgcrypto`, `public.set_updated_at()` | Safe (`SET search_path = public, pg_temp`). |
| `0002_identity_and_customers.sql` | `admin_users`, `is_artist_admin()`, `customers`, `current_customer_id()`, `customer_addresses` | `is_artist_admin()` & `current_customer_id()` revoke `PUBLIC` execute and grant strictly to `authenticated, service_role`. |
| `0003_artwork_and_catalogue.sql` | `artworks`, `artwork_images`, `artwork_print_sizes`, `journal_entries` | `base_price_paise` and dimensions permit `NULL`. |
| `0004_frames_and_settings.sql` | `frame_profiles`, singleton `studio_settings` (`id = 1`) | Defaults `checkout_enabled = FALSE`. |
| `0005_inventory_and_inquiries.sql` | `inventory` (`num_nonnulls(artwork_id, print_size_id) = 1`), `customer_inquiries`, `inquiry_framing_configs` | Strict single-target XOR constraint and unique-original cap `<= 1`. |
| `0006_orders_and_order_items.sql` | `orders`, `order_items`, `order_framing_configs`, `order_status_history` | Enforces `total_paise` equation and `ON DELETE RESTRICT`. |
| `0007_payments_and_refunds.sql` | `payments`, `payment_events`, `payment_refunds` | Strict provider & status enums. |
| `0008_shipping_and_audit.sql` | `shipments`, `shipment_events`, `audit_logs` | Append-only design. |
| `0009_indexes_and_constraints.sql` | Performance & partial unique indexes (`customers_phone_idx`, `inventory_unique_*`, `payments_provider_*`, `payment_events_provider_event_uidx`) | Idempotency unique indexes in place. |
| `0010_rls_policies.sql` | RLS on all 22 tables, `public_studio_settings` view, `public_artwork_images` view, Storage buckets (`artwork-originals`, `artwork-display`, `artwork-thumbnails`, `journal-media`, `private-documents`) | **Important Hosted Caveat:** Lines 393–407 execute `DROP POLICY` / `CREATE POLICY` directly on `storage.objects`. On hosted Supabase cloud, `storage.objects` is typically owned by `supabase_storage_admin` rather than `postgres`, which can cause SQLSTATE `42501: must be owner of table objects` during `supabase db push` unless Storage policies are applied with storage owner privileges or split/created via Supabase Dashboard / Storage API. |
| `0011_database_triggers.sql` | `updated_at` triggers, `enforce_refund_within_captured_limit()`, inventory RPCs | **RPC Name Finding Fixed in Code:** `0011` defines `public.release_inventory_reservation(...)` (fixed mismatch in `SupabaseInventoryRepository.release()` which previously referenced `release_inventory_item`). |
| `0012_security_and_concurrency_hardening.sql` | `order_items.inventory_state`, `validate_order_item_consistency()`, `reserve_order_inventory()`, `release_order_inventory()`, `confirm_order_inventory_sale()`, `expire_unpaid_order_reservations()`, single-captured-payment index, `prevent_immutable_history_mutation()` | Anti-delete triggers guard `orders`, `payments`, `payment_refunds`, `shipments`, `audit_logs`, and `order_status_history`. |

---

## 3. Execution Results (Live Staging Checks vs. Blocked Items)

Because no staging Supabase project reference, CLI session, or `.env.local` credentials exist on this host:

- **Migration Push (`supabase migration list` / `supabase db push`):** **BLOCKED** — Not executed.
- **Live Schema, Views, Indexes, Constraints, Triggers Verification:** **BLOCKED** — Not executed against remote staging.
- **Live Anonymous & Authenticated RLS Verification:** **BLOCKED** — Not executed against remote staging (covered only by static SQL review and offline mock tests in `supabaseRepositories.test.ts`).
- **Live Supabase Auth & Admin Provisioning (`admin_users`):** **BLOCKED** — Not executed against remote staging.
- **Live Storage API & Bucket Policy Verification:** **BLOCKED** — Not executed against remote staging.
- **Live Public Read & Temporary Test-Data Verification:** **BLOCKED** — No test rows added (none needed cleanup).

### Local Adapter & RPC Contract Fix Applied During Audit

While auditing `0011_database_triggers.sql` vs `src/repositories/supabase/`:
- Updated `SupabaseInventoryRepository.release()` in [supabaseCommerceRepositories.ts](file:///C:/webdevelopement/theartist/src/repositories/supabase/supabaseCommerceRepositories.ts) to call `release_inventory_reservation` (matching `0011` lines 220–279).
- Updated [supabaseRepositories.test.ts](file:///C:/webdevelopement/theartist/src/utils/__tests__/supabaseRepositories.test.ts) and [PHASE_4_2B_SUPABASE_INTEGRATION.md](file:///C:/webdevelopement/theartist/docs/PHASE_4_2B_SUPABASE_INTEGRATION.md) to assert and document the exact RPC name.

---

## 4. RPC Security Analysis & Edge Functions Required

Review of `0010_rls_policies.sql`, `0011_database_triggers.sql`, and `0012_security_and_concurrency_hardening.sql` confirms strict separation of browser vs. trusted server execution:

### Privileged RPCs Restricted Strictly to `service_role`

All seven transactional inventory/order lifecycle functions revoke `PUBLIC` execute and grant `EXECUTE` strictly to `service_role`:
- `reserve_inventory_item(p_artwork_id, p_print_size_id, p_quantity)`
- `release_inventory_reservation(p_artwork_id, p_print_size_id, p_quantity)`
- `confirm_inventory_sale(p_artwork_id, p_print_size_id, p_quantity)`
- `reserve_order_inventory(p_order_id)`
- `release_order_inventory(p_order_id, p_new_order_status)`
- `confirm_order_inventory_sale(p_order_id)`
- `expire_unpaid_order_reservations(p_batch_limit)`

Direct calls from browser `anon` or customer `authenticated` JWTs are blocked at the PostgreSQL privilege boundary (`42501`). `VITE_*` variables never hold `service_role`.

### Operations Requiring Supabase Edge Functions (`service_role` server-side)

| Operation | Edge Function Name (Planned) | Required Controls |
|---|---|---|
| **Public Visitor Inquiry / Commission Submission** | `submit-inquiry` | Public rate limiting, payload & phone validation, server-side quotation recalculation, insert guest `customers` + `customer_inquiries` + `inquiry_framing_configs` (since `customer_inquiries` has no anonymous RLS INSERT policy). |
| **Checkout & Transactional Order Creation** *(future Phase 4.4, `checkout_enabled = false` today)* | `create-order` | Recalculate artwork, print, frame, mat, glazing totals server-side in integer paise; call `reserve_order_inventory(p_order_id)` with idempotency key; hash high-entropy guest lookup token before inserting `orders`. |
| **Inventory Reservation Expiry Sweep** | `expire-reservations` *(scheduled cron Edge Function)* | Invoke `expire_unpaid_order_reservations()` periodically using `service_role` without exposing cron control publicly. |
| **Guest Order Lookup** | `get-guest-order` | Verify order number + constant-time SHA-256 comparison against `orders.guest_access_token_hash`; return strictly sanitized summary (no full customer PII dump). |
| **Payment Gateway Webhook Handler** *(future Phase 4.4)* | `payment-webhook` | Verify HMAC gateway signature (`razorpay`), record idempotent `payment_events (provider, provider_event_id)`, invoke `confirm_order_inventory_sale()` / `release_order_inventory()`, never trust browser redirects. |
| **Private Original Artwork Signed URL** | `get-original-asset-url` | Verify active `is_artist_admin()` session before generating short-lived signed URLs for `artwork-originals` or `private-documents`. |

---

## 5. Exact Commands Executed in Phase 4.2B.1

1. Environment & CLI discovery (read-only):
   - `Get-ChildItem -Force -Filter ".env*"; Test-Path "$env:USERPROFILE\.supabase"; Test-Path "$env:APPDATA\supabase"; Get-Command supabase,winget,scoop,choco,npx -ErrorAction SilentlyContinue | Select-Object Name,Source`
   - `Get-ChildItem -Force supabase | Select-Object Name; Get-ChildItem Env: | Where-Object { $_.Name -match "SUPABASE|POSTGRES|DATABASE" } | Select-Object Name`
2. Local static/unit/build checks after `release_inventory_reservation` RPC fix:
   - `npx tsc --noEmit` — **Passed (exit 0)**
   - `npm test -- --run` — **Passed (67 / 67 across 5 test files; mocked adapter suite, NOT live Supabase)**
   - `npm run build` — **Passed (`tsc -b && vite build`)**

---

## 6. Unresolved Blockers & Staging Readiness Decision

### Blockers Remaining Before Live Staging Verification Can Complete

1. **Staging Project Ref & CLI Login Required:** Provide the staging project reference ID and authenticate Supabase CLI (`npx supabase login` or local session) — confirm explicitly it is the **staging** project.
2. **Staging `.env.local` Publishable Credentials Required:** Provide staging `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in local `.env.local` (never committed).
3. **Storage Policy Ownership Check (`0010_rls_policies.sql`):** Verify when running `npx supabase db push` whether hosted staging permits `postgres` to apply the `storage.objects` policies in lines 393–407, or create those 2 policies via the Supabase Storage Policies dashboard / CLI role if Postgres raises `42501`.
4. **Out-of-Band Staging Admin Account:** Provision one staging Auth user in Supabase Dashboard and insert its UUID into `public.admin_users`.

### Final Readiness Decision

**STAGING DEPLOYMENT & LIVE VERIFICATION: BLOCKED ON CREDENTIALS / CLI LINK.**  
Migrations `0001..0012` and the frontend TypeScript Supabase adapters are statically verified and pass local mocked contract tests (`67/67`), **but do NOT begin Phase 4.2C remote cutover** until the staging Supabase project is linked, `0001..0012` are applied cleanly, and live RLS, Auth, Storage, and `service_role` RPC denials are verified against the running staging project.
