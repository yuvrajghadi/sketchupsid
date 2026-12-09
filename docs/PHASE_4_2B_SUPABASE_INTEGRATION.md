# Sid's Artverse — Phase 4.2B: Supabase Remote Repository Integration

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Artist:** Siddhesh Gaonkar (`Virar, Maharashtra, India`)  
**Phase:** 4.2B — Remote Supabase Adapters, Client Setup & Auth Preparation  
**Status:** Adapters & Unit Tests Complete (`local` remains active default until staging provisioning and Phase 4.2C UI migration)

---

## 1. Configuration & Provider Status

- **Installed Package:** `@supabase/supabase-js` added cleanly to `package.json`.
- **Centralized Client ([src/services/supabaseClient.ts](file:///C:/webdevelopement/theartist/src/services/supabaseClient.ts)):**
  - Reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` via `import.meta.env`.
  - Rejects empty values, `.env.example` placeholders, malformed non-HTTPS URLs, and accidentally supplied `service_role` / `sb_secret_` credentials without ever echoing secret text.
- **Provider Factory ([src/repositories/provider.ts](file:///C:/webdevelopement/theartist/src/repositories/provider.ts)):**
  - Supports `'local'` (default) and `'supabase'` (`createSupabaseRepositoryProvider()`).
  - Throws an explicit `RepositoryError('UNEXPECTED_ERROR')` when `'supabase'` is requested without valid environment configuration.
  - **Zero Silent Fallback:** Failed Supabase network calls (`NETWORK_ERROR`), RLS denials (`UNAUTHORIZED` / SQLSTATE `42501`), or constraint conflicts (`CONFLICT`) never fall back silently to `localStorage`.
- **Environment State on Workspace Host:** `.env.example` exists with placeholders only; no `.env.local` file, Docker runtime, or `supabase` CLI is provisioned on this machine yet.

---

## 2. Supabase Repository Adapters Implemented

All 8 Phase 4.2A asynchronous interfaces now have concrete adapters under `src/repositories/supabase/`:

| Repository Interface | Adapter Class | Primary Tables / Views / RPCs | Security & Mapping Behavior |
|---|---|---|---|
| `ArtworkRepository` | `SupabaseArtworkRepository` | `artworks`, `public_artwork_images`, `artwork_print_sizes` | Reads `public_artwork_images` (never exposes private `original_path` on public reads); hydrates print sizes; soft-archives on `delete()`; converts integer `base_price_paise` <-> whole `basePriceINR` cleanly and preserves `NULL` dimensions/prices on insert. |
| `FrameRepository` | `SupabaseFrameRepository` | `frame_profiles` | Maps `price_per_running_foot_paise` <-> `pricePerRunningFootINR`, preserves 2D/3D hex & grain metadata, filters canvas compatibility, soft-deactivates via `is_active = false`. |
| `SettingsRepository` | `SupabaseSettingsRepository` | `public_studio_settings` (read), `studio_settings` (admin write) | Separates studio brand (`artistName: "Sid's Artverse"`) from artist identity (`displayArtistName: "Siddhesh Gaonkar"`); rejects `delete()` with `CONFLICT`. |
| `JournalRepository` | `SupabaseJournalRepository` | `journal_entries` | Filters `status = 'published'` for `listPublished()` and public `getBySlug()`; enforces RLS draft isolation; supports `publish()` / `unpublish()` and slug generation. |
| `InquiryRepository` | `SupabaseInquiryRepository` | `customer_inquiries`, `customers`, `inquiry_framing_configs` | Validates phone (`>= 7` digits) & customer name; respects `customer_inquiries_admin_all` (blocks unauthorized direct browser writes with `UNAUTHORIZED` until public Edge Function submission exists); rejects `delete()` with `CONFLICT`. |
| `InventoryRepository` | `SupabaseInventoryRepository` | `inventory`, RPCs `reserve_inventory_item`, `release_inventory_reservation`, `confirm_inventory_sale` | Enforces XOR (`artworkId` vs `printSizeId`); delegates reservations/releases/confirmations strictly to SQL RPCs (`service_role` gated in `0011`/`0012`); rejects `delete()` with `CONFLICT`. |
| `OrderRepository` | `SupabaseOrderRepository` | `orders`, `order_items` | Verifies integer paise order total equation (`subtotal - discount + tax + shipping + cod_fee = total`); respects customer/admin SELECT RLS and server-only order creation; rejects `delete()` with `CONFLICT`. |
| `CustomerRepository` | `SupabaseCustomerRepository` | `customers`, `customer_addresses` | Validates 7–15 phone digits, resolves `auth_user_id`, manages single `is_default` address toggling per customer. |

---

## 3. Schema vs. Repository Mismatches & Notes

Inspection of migrations `0001` through `0012` highlighted key structural boundaries handled by `supabaseMappers.ts` and the repositories:

1. **Normalized Child Media & Print Tables:** `artworks` has no flat `image_url` or `print_sizes` column; adapters hydrate `public_artwork_images` and `artwork_print_sizes` and map DB `code` (`print-sm`, `print-md`, `print-lg`) to `PrintSizeOption.id`.
2. **Nullable Provisional Values vs. Current UI Types:** DB allows `NULL` for unknown `width_inches`, `height_inches`, `depth_inches`, `year`, and `base_price_paise`, while legacy frontend `Artwork` currently declares numeric primitives (`0` / fallback year when unconfirmed). `mapArtworkRowToDomain` maps `null` safely to `0` while keeping `isProvisional` intact, and `mapArtworkCreateToDb` writes `null` back for unknown zero dimensions. Making `Artwork` dimensions/price nullable cleanly in TypeScript should be evaluated alongside UI migration in Phase 4.2C.
3. **Public Views & RLS Separation:** Public settings read from `public_studio_settings` (view on `studio_settings WHERE id = 1`) and public artwork images read from `public_artwork_images` (excluding private `original_path`).
4. **Public Inquiry Submissions & Checkout:** Under `0010_rls_policies.sql`, anonymous visitors have **zero** direct `INSERT` permission on `customer_inquiries` or `orders`. Direct browser `create()` calls fail with `RepositoryError('UNAUTHORIZED')` as intended until Edge Functions (`submit-inquiry`, later checkout) are deployed in Phase 4.3+.
5. **Transactional Inventory RPC Permissions:** `reserve_inventory_item`, `release_inventory_reservation`, and `confirm_inventory_sale` are granted exclusively to `service_role` in `0011`/`0012`. Browser callers invoking them receive SQLSTATE `42501` (`UNAUTHORIZED`), preserving server authority over stock locking.

---

## 4. Authentication Preparation & RLS Posture

- Added [src/services/authService.ts](file:///C:/webdevelopement/theartist/src/services/authService.ts):
  - `signInArtistAdmin(email, password)`: Signs in via Supabase Auth, immediately verifies `public.is_artist_admin()` RPC (`public.admin_users`), and signs out cleanly with `RepositoryError('UNAUTHORIZED')` if the authenticated user is not an active `artist_admin`.
  - No public admin registration route or auto-escalation metadata logic exists.
- RLS on all 22 tables (`0010_rls_policies.sql`) and immutability triggers (`0012_security_and_concurrency_hardening.sql`) remain strictly enforced.

---

## 5. UI Migration Boundary (Deferred to Phase 4.2C)

Existing React pages (`HomePage`, `ArtworkDetailPage`, `JournalPage`, `JournalDetailPage`, `AboutPage`, `ContactPage`, `CommissionPage`, `AdminPage`) and legacy services (`artworkService`, `frameService`, `journalService`, `leadService`, `settingsService`) **still operate synchronously on `storageService.ts` (`localStorage`)**.

**Safe Migration Sequence for Phase 4.2C:**
1. Provision staging Supabase project, apply migrations `0001..0012`, create `.env.local`, and run real staging integration tests against a staging test dataset.
2. Add async data hooks / React context around `getRepositoryProvider()` (`'local'` fallback switchable cleanly via env/feature flag for staging QA before production switch).
3. Migrate **public read paths first** (`/`, `/artwork/:slug`, `/about`, `/contact`, `/journal`, `/journal/:slug`) to async `ArtworkRepository`, `FrameRepository`, `SettingsRepository`, and `JournalRepository` with explicit loading and error states.
4. Build and connect the rate-limited public `submit-inquiry` Edge Function so public inquiry & commission submissions persist safely to `customer_inquiries` while preserving WhatsApp handoff.
5. Add Admin login UI via `signInArtistAdmin()` on `/admin` and migrate Admin CRUD & Lead inbox to authenticated Supabase adapters (`useMutation` / optimistic feedback with real `UNAUTHORIZED` / `CONFLICT` handling).
6. Migrate curated/approved initial dataset from `localStorage` to staging/production Postgres cleanly using the Phase 4.2A migration plan (`checkout_enabled` still `false`).

---

## 6. Verification Scope (Mocked vs. Live Staging)

- **Executed & Passed (Mocked Unit / Contract Suite):**
  - `npx tsc --noEmit` — passed (`0` errors).
  - `vitest run` — **67 / 67** tests passing across 5 files, including **14 mocked unit tests** in `src/utils/__tests__/supabaseRepositories.test.ts` verifying client config validation, secret-key rejection, mapper snake_case/camelCase + paise conversions, RLS `42501` mapping, `NETWORK_ERROR` handling, RPC parameters, auth admin check, and zero silent `localStorage` fallback.
  - `npm run build` (`tsc -b && vite build`) — passed.
- **Not Executed / Blocked Pending Provisioning:**
  - Live remote staging migrations (`supabase db push`) and live remote Supabase integration tests were **not executed** because no staging project URL/key or `supabase` CLI is configured on this host yet.

---

## 7. Phase 4.2C Readiness Decision

**READY FOR STAGING SETUP & PHASE 4.2C ASYNC UI/AUTH INTEGRATION** once staging Supabase project credentials (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`) are created, migrations `0001..0012` are applied and verified on staging, and the initial artist administrator user is provisioned out-of-band.
