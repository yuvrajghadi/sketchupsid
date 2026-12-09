# Sid's Artverse — Phase 4.2B: Staging Supabase Setup & Admin Provisioning Guide

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Scope:** Development / Staging Supabase Setup Only (Never connect production credentials during development)

---

## 1. Local Environment Setup (Development / Staging Only)

1. Create a dedicated **Staging / Development** Supabase project in the Supabase Dashboard (separate from any future production project).
2. Copy `.env.example` to `.env.local` (git-ignored by `.gitignore` rules `*.local`, `.env`, `.env.*`, `!.env.example`):
   ```env
   VITE_SUPABASE_URL=https://your-staging-project-ref.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_your_staging_publishable_key
   ```
3. **Strict Key Rule:**
   - Use ONLY the Supabase **Publishable Key** (`sb_publishable_...` or staging anon/publishable key) in `VITE_SUPABASE_PUBLISHABLE_KEY`.
   - NEVER put `SUPABASE_SERVICE_ROLE_KEY`, `sb_secret_...`, or database passwords into `.env.local` or any `VITE_*` variable. Client builds embed all `VITE_*` variables publicly.

---

## 2. Migration Verification & Safe Staging Application

Inspect all 12 SQL files under `supabase/migrations/` (`0001` through `0012`) before executing them:

- `0001_extensions_and_helpers.sql` — `pgcrypto`, `set_updated_at()`
- `0002_identity_and_customers.sql` — `admin_users`, `is_artist_admin()`, `customers`, `current_customer_id()`, `customer_addresses`
- `0003_artwork_and_catalogue.sql` — `artworks`, `artwork_images`, `artwork_print_sizes`, `journal_entries`
- `0004_frames_and_settings.sql` — `frame_profiles`, `studio_settings` (`checkout_enabled = false`)
- `0005_inventory_and_inquiries.sql` — `inventory`, `customer_inquiries`, `inquiry_framing_configs`
- `0006_orders_and_order_items.sql` — `orders`, `order_items`, `order_framing_configs`, `order_status_history`
- `0007_payments_and_refunds.sql` — `payments`, `payment_events`, `payment_refunds`
- `0008_shipping_and_audit.sql` — `shipments`, `shipment_events`, `audit_logs`
- `0009_indexes_and_constraints.sql` — performance & partial unique indexes
- `0010_rls_policies.sql` — RLS enablement on all 22 tables, `public_studio_settings` view, `public_artwork_images` view, Storage buckets
- `0011_database_triggers.sql` — `updated_at` triggers, refund cap guard, transactional inventory RPCs
- `0012_security_and_concurrency_hardening.sql` — order-item inventory ledger, single-captured-payment index, append-only immutability triggers

### Pre-Apply Checklist

1. Confirm `supabase link --project-ref <STAGING_PROJECT_REF>` targets strictly the **staging** project.
2. Check existing migration history first:
   ```bash
   supabase migration list
   ```
3. If the staging database already holds test rows, export a database backup first (`supabase db dump`).
4. Apply pending migrations in deterministic order without modifying already-applied SQL:
   ```bash
   supabase db push
   ```
5. Verify RLS & Views post-apply using the Supabase SQL Editor or local `psql`:
   - Confirm `relrowsecurity = true` across all 22 `public` tables.
   - Confirm `public.public_studio_settings` and `public.public_artwork_images` return `SELECT` cleanly for `anon`, while `customer_inquiries`, `orders`, `payments`, and `audit_logs` deny `anon`.
   - Confirm storage buckets created: `artwork-display` (public), `artwork-thumbnails` (public), `journal-media` (public), `artwork-originals` (private), `private-documents` (private).

---

## 3. Out-of-Band Artist Administrator Provisioning

Administrator access is **never** granted by public signup, email pattern matching, or editable `user_metadata`. It requires an explicit row in `public.admin_users`:

1. Create or invite the artist's staging Auth user in **Supabase Dashboard -> Authentication -> Users** (enable TOTP MFA recommended).
2. Copy the user's UUID from `auth.users.id`.
3. In the **Supabase SQL Editor** (or privileged backend script, never client browser code), provision the admin role out-of-band:
   ```sql
   INSERT INTO public.admin_users (id, role, is_active)
   VALUES ('<AUTH_USER_UUID>', 'artist_admin', TRUE)
   ON CONFLICT (id) DO UPDATE SET role = 'artist_admin', is_active = TRUE;
   ```
4. Seed initial singleton `studio_settings` row if empty:
   ```sql
   INSERT INTO public.studio_settings (
     id, studio_name, artist_name, display_artist_name, studio_title, tagline, hero_headline, whatsapp_number, location, checkout_enabled
   )
   VALUES (
     1,
     'Sid''s Artverse',
     'Siddhesh Gaonkar',
     'Siddhesh Gaonkar',
     'Siddhesh Gaonkar · Virar, Maharashtra, India',
     'Where imagination becomes art.',
     'Where imagination becomes art.',
     '918793242979',
     'Virar, Maharashtra, India',
     FALSE
   )
   ON CONFLICT (id) DO NOTHING;
   ```
5. Sign in via `signInArtistAdmin(email, password)` (`src/services/authService.ts`) — the client verifies `is_artist_admin()` RPC before treating any session as administrator-authorized.

---

## 4. Running Live Staging Integration Verification (When Provisioned)

Once staging credentials are added in `.env.local`:

1. Confirm unauthenticated reads succeed only on public catalogue/frames/settings/published journal tables and fail (`UNAUTHORIZED` / `42501`) on `inventory`, `customer_inquiries`, `orders`, and draft journal rows.
2. Confirm signing in with a regular customer account still rejects admin writes and `is_artist_admin()` returns `false`.
3. Confirm signing in with the provisioned `artist_admin` account passes `signInArtistAdmin()` and can create/archive a disposable test journal draft or artwork record cleanly without touching real customer/payment rows.
