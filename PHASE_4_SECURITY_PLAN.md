# Sid's Artverse — Phase 4 Security, Authentication & RLS Specification

**Scope:** Multi-persona access control (Anonymous Visitor, Guest Buyer, Registered Customer, Artist Administrator), PostgreSQL Row-Level Security (RLS), Edge Function authorization, Payment Webhook verification, PII handling, Storage validation, and Negative Security Test Plan.

---

## 1. Identity Tiers & Privilege Escalation Prevention

| Persona | Auth Mechanism | Privilege Source | Registration Policy |
|---|---|---|---|
| **Anonymous Visitor** | Unauthenticated (`anon` key) | RLS `anon` SELECT policies | N/A |
| **Guest Buyer** | No Supabase Auth account required (`customers.auth_user_id IS NULL`) | Opaque 256-bit guest token -> `orders.guest_access_token_hash` (Edge Fn validated) | Checkout without signup |
| **Registered Customer** | Supabase Auth (`auth.users`) | Matching row `customers.auth_user_id = auth.uid()` | Public customer signup permitted; gets customer scope ONLY |
| **Artist Administrator** | Supabase Auth + out-of-band `admin_users` row (+ optional TOTP MFA `aal2`) | Server-side `public.is_artist_admin()` lookup against `public.admin_users` | **Zero public signup / zero client-role elevation** |

### Anti-Escalation Guarantee
- **Never read roles from `auth.users.raw_user_meta_data`** (users can pass arbitrary JSON in client signup requests!).
- **`is_artist_admin()` checks `public.admin_users` directly:**
```sql
CREATE OR REPLACE FUNCTION public.is_artist_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin_users
    WHERE id = auth.uid()
      AND is_active = TRUE
      AND role = 'artist_admin'
  );
$$;
```
- **TOTP MFA Support:** When MFA is enrolled for Siddhesh Gaonkar, sensitive Admin operations (`admin-confirm-cod`, `request-refund`, `export-leads`, `/admin` mutations) can require `auth.jwt()->>'aal' = 'aal2'`.
- **Guest Order Account Linking (`link-guest-order`):** A registered customer cannot claim an existing guest order simply by matching phone or email; linking requires **both** authenticated customer ownership and verified custody of the unhashed guest order token or verified OTP/email confirmation.

---

## 2. Complete Row-Level Security (RLS) Matrix

Every table in `public` must have `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;`. Default behavior with no matching policy is **DENY ALL**.

| Table | `anon` (Public Visitor) | `authenticated` Customer (`NOT is_artist_admin()`) | `authenticated` Admin (`is_artist_admin()`) | Service Role (Edge Functions) |
|---|---|---|---|---|
| `admin_users` | **DENY** | **DENY** | `SELECT` own row only | Full (provisioning/CLI only) |
| `customers` | **DENY** | `SELECT` own (`auth_user_id = auth.uid()`) | `SELECT`, `UPDATE` | Full |
| `customer_addresses` | **DENY** | `SELECT`/`INSERT`/`UPDATE`/`DELETE` where `customer_id IN (own customer)` | `SELECT` | Full |
| `artworks` | `SELECT` (`is_archived = false`) | `SELECT` (`is_archived = false`) | Full CRUD | Full |
| `artwork_images` | `SELECT` (unarchived parent; public URL columns only via view/public paths) | `SELECT` (same) | Full CRUD | Full |
| `artwork_print_sizes` | `SELECT` (`is_active = true`) | `SELECT` (`is_active = true`) | Full CRUD | Full |
| `frame_profiles` | `SELECT` (`is_active = true`) | `SELECT` (`is_active = true`) | Full CRUD | Full |
| `studio_settings` | `SELECT` via `public_studio_settings` view (excludes internal config if restricted) | `SELECT` | `SELECT`, `UPDATE` | Full |
| `inventory` | **DENY** direct; availability exposed via safe view/RPC | **DENY** direct | `SELECT` (+ RPC updates) | Full (atomic tx lock) |
| `customer_inquiries` | **DENY** | **DENY** (submitted via Edge Fn) | `SELECT`, `UPDATE` (`status`, `internal_notes`, `converted_order_id`) | `INSERT`, `SELECT` |
| `inquiry_framing_configs` | **DENY** | **DENY** | `SELECT` | `INSERT` |
| `orders` | **DENY** | `SELECT` own (`customer_id IN own customer`); **NO UPDATE/INSERT** | `SELECT`, `UPDATE` (via controlled RPC/Edge Fn) | Full |
| `order_items` | **DENY** | `SELECT` own orders only | `SELECT` | `INSERT` |
| `order_framing_configs` | **DENY** | `SELECT` own orders only | `SELECT` | `INSERT` |
| `order_status_history` | **DENY** | `SELECT` own orders only | `SELECT` (append via RPC/Edge Fn) | `INSERT` |
| `payments` | **DENY** | `SELECT` own orders only (`amount`, `status`, `provider`, `paid_at` summary) | `SELECT` | `INSERT`, `UPDATE` |
| `payment_events` | **DENY** | **DENY** | `SELECT` (debug/reconciliation) | `INSERT`, `UPDATE` |
| `payment_refunds` | **DENY** | `SELECT` own order refunds (`amount`, `status`) | `SELECT` | `INSERT`, `UPDATE` |
| `shipments` | **DENY** | `SELECT` own orders only | `SELECT` | Full |
| `shipment_events` | **DENY** | `SELECT` own orders only | `SELECT` | `INSERT` |
| `journal_entries` | `SELECT` (`status = 'published'`) | `SELECT` (`status = 'published'`) | Full CRUD (incl. drafts) | Full |
| `audit_logs` | **DENY** | **DENY** | `SELECT` (append-only; **NO UPDATE/DELETE**) | `INSERT` |

---

## 3. Edge Function API Boundary & Validation Contracts

### 3.1 Public & Customer Operations
| Edge Function | Validation & Security Controls |
|---|---|
| `submit-inquiry` | IP/phone sliding-window rate limit; Zod input validation; server fetches live artwork/frame/settings; recalculates framing quotation in integer paise (`0` base price on sold); writes `customer_inquiries` + `inquiry_framing_configs` + `audit_logs`; returns `{ inquiryNumber, verifiedTotalPaise, whatsappUrl }`. Never returns lead list. |
| `create-checkout` | Validates cart line items; checks `studio_settings.checkout_enabled === true`; runs transactional inventory lock (`FOR UPDATE`); recomputes artwork/print/frame/mat/glazing/tax/shipping/COD totals server-side; generates 256-bit random `guestToken`, stores only `SHA-256(guestToken)` hash in `orders.guest_access_token_hash`; creates `pending_payment` or COD `placed` order + `order_items` + `order_framing_configs`. Returns `guestToken` **once** over TLS. |
| `get-guest-order` | Accepts `orderNumber` + `guestToken` (constant-time hash comparison); rate-limited per IP against brute force; returns sanitized summary (order number, status, payment/shipping state, items, framing snapshot) without exposing internal admin notes or payment secrets. |
| `create-payment` | Requires ownership (customer JWT or valid `guestToken`); ensures order is `pending_payment`; fetches authoritative `orders.total_paise`; creates Razorpay Order via secret API; creates new `payments` row (`status='created'`). |
| `verify-payment-status` | Polls gateway order/payment API server-side or inspects verified `payments` row. Never trusts URL query flags (`?razorpay_payment_id=...`) without server HMAC verification / Razorpay API fetch. |
| `payment-webhook` | **Unauthenticated public webhook endpoint:** Verifies `X-Razorpay-Signature` HMAC-SHA256 using raw request body + webhook secret; validates `provider_order_id`, `amount_paise`, `currency = 'INR'`; inserts `payment_events` with `UNIQUE (provider, provider_event_id)` for idempotency; marks `payments.status = 'captured'` and moves order `pending_payment -> placed`. |
| `link-guest-order`, `manage-customer-profile`, `manage-customer-address` | Requires authenticated customer JWT; ownership verified; updates customer addresses without mutating historical `orders.address_snapshot`. |

### 3.2 Admin Operations (`is_artist_admin()` Verified)
- `admin-update-order`, `admin-confirm-cod`, `admin-create-shipment`, `admin-update-shipment`, `admin-adjust-inventory`, `admin-convert-inquiry`, `admin-update-catalogue`, `request-refund`, `export-leads`, `create-upload-url`.
- Every operation verifies JWT + `is_artist_admin()`, executes transactional DB state transitions (including refund cap checks `<= captured_paise`), writes an `audit_logs` entry, and hides raw gateway credentials.

---

## 4. Storage Security & Upload Validation

| Bucket | Public Read | Signed Upload | Allowed Files & Size Caps |
|---|---|---|---|
| `artwork-originals` | **NO (Private Admin signed URL only)** | Admin JWT via `create-upload-url` | JPEG / PNG / WebP (magic-byte verified), `<= 15 MB`. **SVG strictly rejected.** |
| `artwork-display` | Yes (CDN) | Server / Admin Edge Fn only | Derived aspect-locked display assets (`<= 2 MB`). |
| `artwork-thumbnails` | Yes (CDN) | Server / Admin Edge Fn only | Derived aspect-locked grid thumbnails (`<= 300 KB`). |
| `journal-media` | Yes (CDN) | Admin JWT via `create-upload-url` | JPEG / PNG / WebP (`<= 5 MB`). |
| `private-documents` | **NO** | Admin JWT only | Internal administrative/tax export documents if added later. |

---

## 5. PII Protection & Service-Role Secret Hygiene

- **Service Role Isolation:** `SUPABASE_SERVICE_ROLE_KEY`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and `RATE_LIMIT_SALT` exist strictly inside Supabase Edge Function secrets — **never** in `.env` variables prefixed with `VITE_`, client bundles, source maps, or Git.
- **Data Minimization:** `audit_logs` never stores customer passwords, tokens, raw cards/UPI IDs, or unnecessary personal text.
- **CSV Export Neutralization:** `export-leads` wraps cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with a leading `'` inside CSV quotes to stop Excel formula injection.
- **Browser Storage Safeguards:** Once backend mode activates, collector orders, payments, and leads are never cached in `localStorage`.

---

## 6. Mandatory Negative Security Test Matrix (Phase 4.1B & 4.7)

| Test ID | Attack Scenario | Expected Outcome |
|---|---|---|
| **SEC-01** | Customer A attempts `SELECT` on Customer B's `orders` / `order_items` | Empty result set (`0` rows via RLS) |
| **SEC-02** | Customer A attempts `SELECT`/`UPDATE`/`DELETE` on Customer B's `customer_addresses` | `0` rows / RLS policy violation (`403`) |
| **SEC-03** | Anonymous (`anon`) client queries `payments`, `payment_events`, `customer_inquiries`, or `audit_logs` | Denied (`401`/`403` / `0` rows) |
| **SEC-04** | Authenticated customer sends `UPDATE` to `orders.total_paise` or `orders.status` | Blocked by RLS (zero customer UPDATE policy) |
| **SEC-05** | Authenticated customer sends `UPDATE` to `payments.status` (`'captured'`) or triggers `request-refund` | Blocked by RLS & `is_artist_admin()` guard (`403`) |
| **SEC-06** | Anonymous or customer user sends `UPDATE` to `inventory.quantity_available` | Denied by RLS |
| **SEC-07** | New customer registers passing `user_metadata: { role: 'artist_admin' }` and queries `/admin` APIs | `is_artist_admin()` returns `false`; `admin_users` blocks self-insert (`403`) |
| **SEC-08** | Non-admin user attempts `INSERT`/`UPDATE`/`DELETE` on `artworks`, `frame_profiles`, or `studio_settings` | Denied (`403`) |
| **SEC-09** | Anonymous visitor requests unauthenticated object URL from private `artwork-originals` bucket or uploads `.svg` | Denied (`401`/`403`) / MIME magic-byte rejection (`400`) |
| **SEC-10** | Guest lookup endpoint queried with wrong or missing `guestToken` | Denied (`403`/`404`) + rate-limited |
| **SEC-11** | Checkout request submits tampered client total (`100` paise) or calls browser success URL without valid webhook | Server overrides using authoritative paise price; payment stays `pending_online` until valid signed webhook arrives |
| **SEC-12** | Razorpay delivers identical `payment.captured` webhook payload twice concurrently | `payment_events` unique `(provider, provider_event_id)` handles second delivery idempotently (`ignored_duplicate`) without double capture |

---

## 7. Phase 4.1B Security Review & Verification Status

### 7.1 SQL & Concurrency Hardening Applied (`0012_security_and_concurrency_hardening.sql`)
1. **Per-Order Inventory Idempotency Ledger:** Added `order_items.inventory_state` (`'unreserved' | 'reserved' | 'released' | 'sold'`) plus transactional RPCs (`reserve_order_inventory`, `release_order_inventory`, `confirm_order_inventory_sale`) so repeated cancellations, expiries, or webhooks never inflate `quantity_available` or steal another customer's active reservation.
2. **Independent Print Edition Reservation:** Updated `reserve_inventory_item` so selling/reserving an original painting does not block archival print editions (blocks only if parent artwork is `is_archived` or `availability_status = 'unavailable'`).
3. **Order-Item Print/Artwork Validation:** Added `validate_order_item_consistency()` trigger preventing mismatched `(artwork_id, print_size_id)` pairs and validating active edition caps.
4. **Payment Single-Capture & Refund Guard:** Added partial unique index `payments_single_captured_per_order_uidx` and disallowed new refunds against payments already in `'refunded'` state.
5. **Financial History Immutability:** Revoked `DELETE` on `shipments` and added `prevent_immutable_history_mutation()` triggers across `audit_logs`, `order_status_history`, `orders`, `payments`, `payment_refunds`, and `shipments`.

### 7.2 Controls Deferred to Future Edge Functions / Storage Runtime
Direct PostgreSQL RLS cannot inspect HTTP request bodies or binary file headers. These controls are required at the Edge Function layer (Phases 4.2–4.5):
- Magic-byte MIME verification (`image/jpeg`, `image/png`, `image/webp` allowlist; SVG rejected) & `<= 15 MB` upload validation in `create-upload-url`.
- Sliding-window IP/phone rate limiting (`submit-inquiry`, `get-guest-order`), opaque guest token generation/verification (`guest_access_token_hash`), and Razorpay HMAC webhook signature checking (`payment-webhook`).
- Real GoTrue HTTP auth flow (`POST /auth/v1/signup`, `/token`, MFA TOTP enrollment) and HTTP Storage bucket object URL checks.

### 7.3 Verification Distinction
- **Standalone PostgreSQL 16.11 (`0001`..`0012` + `00_supabase_local_shim.sql`):** Executed `01_constraints_and_inventory_tests.sql`, `02_negative_rls_security_tests.sql`, and `03_phase41b_security_regression_tests.sql` — all passed (`0` errors, all `22` tables RLS-enabled).
- **Local Supabase Container Runtime (`supabase start` / GoTrue / Storage HTTP):** **Blocked** — Docker Desktop and Supabase CLI are not installed on the current host. Must be executed against local Docker/Supabase CLI or an isolated Supabase staging project before production cutover.
