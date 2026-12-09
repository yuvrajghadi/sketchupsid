# Sid's Artverse — Phase 4 Implementation Roadmap, Policies & Operational Governance

---

## 1. Business Policies Requiring Artist Approval (Pre-Checkout Gate)

**Hard Rule:** Do **not** set `studio_settings.checkout_enabled = true` until Siddhesh Gaonkar explicitly approves every item below. Inquiry & portfolio workflows operate safely with `checkout_enabled = false`.

| Policy / Data Area | Current Status | Unresolved Questions Requiring Client Sign-Off |
|---|---|---|
| **Provisional Artworks (All 13 Records)** | `is_provisional = true` | Confirm exact title, medium, creation year, price (INR), availability (`available`, `sold`, `commission_only`), and dimensions — notably Plate 03 (`image15.jpeg`) and Plate 13 (`image14.jpeg`) where image ratio is portrait (`~0.70`) vs `14"×14"`. Also confirm disposition of unlinked `public/artworks/image4.jpeg`. |
| **Inventory Classification per Work** | Unassigned in `localStorage` | Classify each artwork: `unique_original` (qty = 1), `limited_edition` (exact `edition_limit` per print size), or `unlimited_commission`. |
| **GST / Tax Policy (`tax_configuration`)** | Unapproved | Is artwork/framing exempt, GST-inclusive, or GST-exclusive (+ rate % / SAC/HSN handling)? |
| **Shipping Charges (`shipping_configuration`)** | Unapproved (deferred to inquiry) | Flat rates, weight/dimension/crating tiers, domestic India zones, international shipping rules, or free-shipping thresholds. |
| **COD Policy (`cod_configuration`)** | Unapproved / disabled | Is COD enabled? Allowed for custom-framed or high-value originals? Eligible PIN codes / max cart value? Applicable COD fee (paise)? |
| **Reservation Duration** | Proposed default `10–15 min` | Exact hold duration for `pending_payment` online checkouts before automatic inventory release. |
| **Cancellation, Refund & Return Policies** | Unapproved | Pre-shipment cancellation window, non-refundable custom framing rules (if bespoke frame cut started), transit damage claims, and processing timelines. |
| **Delivery Estimates** | Unapproved | Realistic dispatch timelines separately for unframed works vs. custom-framed pieces. |
| **Razorpay Merchant Onboarding** | Not started | Live Razorpay business KYC, Merchant ID, webhook setup, and settlement bank details. |

---

## 2. Shipping Architecture (Manual Launch -> Future Courier Adapter)

### Initial Phase 4.6 Launch (Manual Fulfillment)
- Artist uses `/admin` Shipping management to: mark order `ready_to_ship`, choose courier manually, input tracking number & tracking URL, record dispatch timestamp (`shipped`), update delivery status (`in_transit`, `out_for_delivery`, `delivered`, `delivery_failed`, `returned`), and append `shipment_events`.

### Future Provider-Neutral Shipping Adapter
- Introduce a TypeScript `ShippingProviderAdapter` interface isolated in backend Edge Functions:
  - `calculateRates(addressSnapshot, dimensions, insuredValuePaise)`
  - `checkServiceability(postalCode, paymentMethod)`
  - `createShipment(orderId)`
  - `generateLabel(shipmentId)`
  - `syncTracking(shipmentId)` -> writes `shipment_events` cleanly without coupling `orders`/`shipments` tables to a single vendor.
- **Invariant:** Shipping events update fulfillment/delivery status only; **a courier webhook may never unilaterally alter `orders.payment_status` for online payments** (COD remittance requires explicit confirmation).

---

## 3. Phased Implementation Roadmap (Phase 4.1A – Phase 4.7)

| Phase | Scope & Deliverables | Engineering Prerequisites | Client / Business Gate |
|---|---|---|---|
| **Phase 4.1A**<br/>Schema & Security Foundation | Author versioned Supabase SQL migrations (`22` tables, UUIDs, `BIGINT` paise, FKs, `CHECK` constraints, `inventory` unique locks), `is_artist_admin()`, RLS policies, storage buckets, and out-of-band `admin_users` provisioning. | Supabase project provisioned; zero frontend changes yet. | None (safe dev foundation; `checkout_enabled = false`). |
| **Phase 4.1B**<br/>RLS & Auth Verification | Execute automated negative security test suite (**SEC-01`..`SEC-12**) against staging DB: verify customer isolation, zero `anon` read on PII/payments/orders, anti-escalation checks, and private bucket blocks. | Phase 4.1A SQL deployed cleanly. | All 12 security assertions pass 100%. |
| **Phase 4.2**<br/>Supabase Adapter & Migration | Build async `GalleryDataProvider` (`VITE_DATA_PROVIDER=local|supabase`), integer INR <-> paise boundary helpers, idempotent seed script, aspect-locked `display`/`thumbnail` WebP/JPEG generator (keeping originals untouched), and Admin localStorage backup + dry-run Import Wizard. Preserve `studio_settings.artist_name` vs `studio_name`. | Phase 4.1B passed. | Existing 34+ Vitest tests & UI previews pass in both `local` and `supabase` modes. |
| **Phase 4.3**<br/>Inquiry & Admin CRM | Deploy rate-limited `submit-inquiry` Edge Function (server-side quotation recalc + WhatsApp handoff), Admin Inquiry inbox (`new`..`converted`..`spam`), internal notes, formula-safe CSV export, and Artist-approved **Inquiry-to-Order conversion** (requires re-checking stock + fresh customer approval). | Phase 4.2 live; authenticated `/admin` gated with optional TOTP MFA. | Artist can authenticate cleanly, view leads centrally, and receive WhatsApp follow-ups. |
| **Phase 4.4**<br/>Cart, Customer Accounts & Checkout | Implement Cart UI (client persisted + server-revalidated on checkout), optional Customer Signup/Login/Order History/Addresses, Guest checkout without forced registration + `get-guest-order` hashed token flow, `create-checkout` transactional inventory lock (`FOR UPDATE`), and unpaid reservation expiration cleanup job. | **Requires Artist Approvals:** provisional artwork catalog + inventory classification + GST + shipping + COD + reservation rules finalized. | Concurrent overselling stress test passes cleanly on staging. |
| **Phase 4.5**<br/>Online Payments & COD | Integrate Razorpay payment creation (`create-payment`), raw-body HMAC `payment-webhook` idempotency (`payment_events`), `verify-payment-status` polling fallback, separate COD `pending_cod`/`collected` lifecycle, Admin `request-refund` reconciliation (`<= captured_paise`), and gateway test-mode E2E suite. | Razorpay merchant account KYC + sandbox/live keys & webhook secret provisioned. | Verified payment webhooks only mark `captured`; duplicate webhooks safely ignored; refunds reconciled. |
| **Phase 4.6**<br/>Admin Orders & Shipping | Build unified 12-section Admin Console (Dashboard excluding pending/uncollected revenue, Orders, Inquiries, Artworks, Frames, Inventory, Customers, Payments/Refunds, Shipping, Journal, Settings, Audit Logs), manual courier dispatch, customer/guest tracking view, and provider-neutral shipping adapter stub. | Phases 4.4 & 4.5 complete. | Pre-shipment cancellations cleanly release inventory; address edits leave order snapshots immutable. |
| **Phase 4.7**<br/>QA, Launch & Flip `checkout_enabled` | Full regression QA across Desktop (`1440×900`), Laptop (`1366×768`), Tablet (`768×1024`), Mobile (`390×844`), backup/restore drill, security headers (`CSP`, `HSTS`), Supabase Pro daily backups, flip `VITE_DATA_PROVIDER=supabase` and `checkout_enabled=true`. | Phases 4.1–4.6 complete + verified production billing (Supabase Pro `$25/mo`, commercial frontend hosting). | Final sign-off from Siddhesh Gaonkar. |

---

## 4. Environment Variable Separation

| Prefix / Scope | Variables | Exposure Rule |
|---|---|---|
| **Browser (`VITE_*`)** | `VITE_DATA_PROVIDER`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_PUBLIC_SITE_URL`, `VITE_RAZORPAY_KEY_ID` (public Checkout key only) | Safe in SPA bundle; never grants write access to leads, orders, or payments. |
| **Server-Side Secrets (Edge Functions Only)** | `SUPABASE_SERVICE_ROLE_KEY`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RATE_LIMIT_SALT`, `ALLOWED_ORIGIN` | Strictly forbidden from `VITE_*`, client code, Git history, and public logs. |

---

## 5. Pre-Authorization Check Before Starting Phase 4.1A
1. Confirm Phase 4 Commerce schema & RLS architecture across `PHASE_4_*.md` documents.
2. Provision staging Supabase project credentials out-of-band (kept strictly in local untracked secrets during Phase 4.1A).
3. Prioritize artist sign-off on Section 1 business policies in parallel so Phases 4.1A–4.3 (Database, Auth, Inquiries, Portfolio Migration) can proceed without blocking on Razorpay KYC or GST decisions.

---

## 6. Local Supabase Setup & Phase 4.1B Status

- **Configuration Created:** [supabase/config.toml](file:///c:/webdevelopement/theartist/supabase/config.toml) (`project_id = "sids-artverse-local"`, PG 16, customer signup enabled, TOTP MFA enabled, `15MiB` storage limit).
- **Host Tooling Blocker:** `docker` (Docker Desktop) and `supabase` CLI are not currently installed on this Windows host; PostgreSQL `16.11` (`initdb`, `pg_ctl`, `psql`) IS installed and verified all 12 migrations (`0001`–`0012`) cleanly.
- **To Boot Full Local Supabase Runtime Once Tooling Is Installed:**
  ```powershell
  supabase start
  supabase db reset   # Applies 0001..0012 cleanly inside Docker Postgres + GoTrue + Storage
  ```
- **Next Steps Before Phase 4.2 Code Changes:**
  1. Run `supabase db reset` + smoke-test live GoTrue Auth signup/JWT + HTTP Storage signed upload/private URL blocks once Docker Desktop & Supabase CLI are available (or on an isolated staging Supabase project).
  2. Begin Phase 4.2 repository abstraction (`VITE_DATA_PROVIDER=local|supabase`) while keeping `checkout_enabled = false` until artist policy sign-off.
