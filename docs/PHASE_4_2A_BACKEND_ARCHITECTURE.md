# Sid's Artverse — Phase 4.2A: Backend Architecture Preparation

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Artist:** Siddhesh Gaonkar (`Virar, Maharashtra, India`)  
**Phase:** 4.2A — Code Preparation & Provider-Neutral Repository Layer  
**Status:** Prepared (No remote backend connected; `checkout_enabled` remains `false`; `localStorage` remains active)

---

## 1. Backend Provider Verification

Static inspection of `package.json`, `.env*`, Vite config, `vercel.json`, and `src/` confirms:

1. **No backend database provider is currently configured or connected.**
   - Installed dependencies in `package.json` contain zero database/BaaS client libraries (`@supabase/supabase-js`, `@neondatabase/serverless`, `pg`, `prisma`, `drizzle-orm`, and `kysely` are all absent).
   - No `.env`, `.env.local`, or `.env.production` files exist in the repository root.
   - No serverless API functions (`api/` or `server/`) exist yet; `vercel.json` serves only the Vite SPA rewrite rule.
2. **Existing SQL & Architecture Artifacts Are Historical Checkpoints Only.**
   - `supabase/migrations/0001..0012` and `supabase/config.toml` exist as local PostgreSQL schema/RLS/concurrency definitions created during Phases 4.1A–4.1B, not connected to any live cloud instance.
   - Phase 4.1C (`PHASE_4_NEON_*`) documented an architectural preference for **Neon PostgreSQL** paired with serverless API endpoints and external object storage, while keeping `supabase/migrations/0001..0012` as the unapplied PostgreSQL baseline until a provider is finalized.
3. **Architecture Decision.**
   - Because no remote backend is active yet, Phase 4.2A introduces a **provider-neutral async repository boundary** (`src/repositories/`) backed by `LocalStorage` adapters today and swappable for either a serverless REST/RPC adapter (Neon PostgreSQL + serverless backend) or Supabase client adapter once the target provider credentials and backend API exist.

---

## 2. Existing `localStorage` Dependency Audit

Inspection across all source modules under `src/` verified strict isolation:

| Scope | Key / Storage Target | Purpose | Runtime Location |
|---|---|---|---|
| Portfolio Catalogue | `art_gallery_catalog_v1` | Artwork records & admin edits | `src/services/storageService.ts` |
| Framing Profiles | `art_gallery_frames_v1` | 7 seeded frames + custom admin frames | `src/services/storageService.ts` |
| Customer Inquiries | `art_gallery_leads_v1` | WhatsApp & studio inquiry leads | `src/services/storageService.ts` |
| Studio Settings | `art_gallery_settings_v1` | Artist & brand settings (`Siddhesh Gaonkar` / `Sid's Artverse`) | `src/services/storageService.ts` |
| Studio Journal | `art_gallery_journal_v1` | Draft and published journal entries | `src/services/storageService.ts` |
| Legacy Migration Markers | `art_gallery_sketchupsid_v2_public_artworks`, `art_gallery_sids_artverse_v5_catalog`, `art_gallery_sketchupsid_v4_artist_profile`, `art_gallery_sids_artverse_v5_settings` | Idempotent client migrations | `src/services/storageService.ts` |
| Phase 4.2A Commerce Prep | `art_gallery_inventory_v1`, `art_gallery_orders_v1`, `art_gallery_customers_v1`, `art_gallery_customer_addresses_v1` | Typed commerce adapter persistence (inactive in UI) | `src/repositories/local/localStoreHelper.ts` |
| Ephemeral UI Draft (`sessionStorage`) | `sketchupsid_inquiry_draft_v1` | Session-only `name`, `phone`, `email` draft in `InquiryModal` | `src/components/quotation/InquiryModal.tsx` |

Zero UI pages or presentation components directly read or write `window.localStorage`.

---

## 3. Provider-Neutral Repository Architecture

All domain persistence contracts live under `src/repositories/`:

```
src/
  repositories/
    index.ts                       # Public barrel exports
    errors.ts                      # Typed RepositoryError & guards
    types.ts                       # Core & commerce domain DTOs (integer paise for orders)
    interfaces.ts                  # Async Promise-based repository interfaces & RepositoryProvider
    provider.ts                    # Provider factory (getRepositoryProvider('local' | 'remote'))
    local/
      localStoreHelper.ts          # Browser Storage helper, quota checks, JSON corruption guards
      localCoreRepositories.ts     # Artworks, Frames, Settings, Journal, Inquiries adapters
      localCommerceRepositories.ts # Inventory, Orders, Customers adapters
```

### Repository Interfaces (`src/repositories/interfaces.ts`)

All 8 interfaces extend a uniform `BaseCrudRepository<TEntity, TCreate, TUpdate, TListOptions>` defining Promise-based `getById`, `getAll`, `create`, `update`, and `delete`, plus domain methods:

1. **`ArtworkRepository`**: `getBySlug`, `getMediums`, `getCategories`.
2. **`FrameRepository`**: `getBySku`, `listCompatibleForArtwork`.
3. **`SettingsRepository`**: `getSettings`, `updateSettings`. (Deletion throws `CONFLICT`.)
4. **`JournalRepository`**: `getBySlug(slug, { includeDrafts })`, `listPublished`, `publish`, `unpublish`.
5. **`InquiryRepository`**: `updateStatus`, `exportLeads('json' | 'csv')`. (Deletion throws `CONFLICT`.)
6. **`InventoryRepository`**: `getByArtworkId`, `getByPrintSizeId`, `reserve`, `release`, `confirmSale` — enforcing single-target XOR (`artworkId` vs `printSizeId`), unique original capacity `<= 1`, and oversell conflict detection (`CONFLICT`).
7. **`OrderRepository`**: `getByOrderNumber`, `getByCustomerId`, `updateStatus` — validating integer paise order totals (`subtotalPaise - discountPaise + taxPaise + shippingPaise + codFeePaise === totalPaise`) and anti-delete rules (`CONFLICT`).
8. **`CustomerRepository`**: `getByAuthUserId`, `listAddresses`, `saveAddress` (single default toggling), `deleteAddress`.

### Remote Adapter Boundary (`getRepositoryProvider('remote')`)

- Requesting `'remote'` before a remote backend is configured throws a typed `RepositoryError('UNEXPECTED_ERROR')` explicitly instead of silently falling back or returning empty arrays.
- Existing UI routes continue calling existing synchronous services (`artworkService`, `frameService`, `journalService`, `leadService`, `settingsService`, `pricing.ts`), preserving 100% behavioral stability.

---

## 4. Financial Data & Rounding Architecture (`src/utils/money.ts`)

Frontend portfolio display & framing quotations in `src/utils/pricing.ts` currently operate in whole-rupee INR integers (`Math.round` / `Math.ceil`), while PostgreSQL commerce tables (`orders`, `order_items`, `payments`, `payment_refunds`) require `BIGINT` integer paise (`1 INR = 100 paise`).

Helpers implemented in `src/utils/money.ts`:

| Helper | Input | Behavior / Rounding Rule |
|---|---|---|
| `inrToPaise(amountINR)` | Finite `number` (INR) | Validates `Number.isFinite`; returns `Math.round(amountINR * 100)` to eliminate IEEE-754 float drift (`₹1,250.50` -> `125050` paise; whole INR `14500` -> `1450000` paise). |
| `nullableInrToPaise(amountINR)` | `number \| null \| undefined` | Preserves `null` / `undefined` as `null` without ever coercing unknown/unpriced values to `0`. |
| `paiseToInr(amountPaise)` | Integer paise | Validates `Number.isInteger(amountPaise)`; returns exact decimal INR (`amountPaise / 100`). |
| `paiseToWholeInr(amountPaise)` | Integer paise | Validates `Number.isInteger(amountPaise)`; returns `Math.round(amountPaise / 100)` matching whole-rupee portfolio formatting. |
| `nullablePaiseToInr(amountPaise)` | `number \| null \| undefined` | Preserves `null` / `undefined` cleanly across boundary reads. |
| `formatPaiseINR(amountPaise)` | Integer paise | Validates `Number.isInteger`; formats whole-rupee multiples without `.00` (`₹14,500`) and sub-rupee paise with `.00` precision via `Intl.NumberFormat('en-IN')`. |

**Existing Pricing Unchanged:** `src/utils/pricing.ts` formulas, glazing rates (`0`, `150`, `380`), matboard rate (`120 INR/sq.ft`), minimum 4 ft billed perimeter rule, and sold-artwork `artworkBasePriceINR = 0` logic remain untouched.

---

## 5. Error Handling Contract (`src/repositories/errors.ts`)

Every repository translates operational failures into a typed `RepositoryError` carrying:

- `code: RepositoryErrorCode`:
  - `NOT_FOUND` (HTTP 404 equivalent)
  - `VALIDATION_ERROR` (HTTP 400/422 equivalent — invalid inputs, corrupted stored JSON, mismatched order totals)
  - `UNAUTHORIZED` (HTTP 401/403 equivalent)
  - `NETWORK_ERROR` (HTTP 502/503/offline equivalent)
  - `CONFLICT` (HTTP 409 equivalent — duplicate SKUs, inventory oversell, deleting historical orders/leads/settings)
  - `UNEXPECTED_ERROR` (HTTP 500 or quota/storage failure)
- `cause?: unknown` and `details?: Record<string, unknown>`

Repositories never swallow storage corruption or validation errors by returning empty arrays.

---

## 6. Readiness Decision & Recommended Next Step

- **Architecture Readiness Decision:** **READY FOR BACKEND IMPLEMENTATION AFTER PROVIDER CONFIRMATION.**  
  The frontend persistence boundary is cleanly typed, tested (`53/53` Vitest cases passing, `tsc --noEmit` passing, production build verified), and free of scattered `localStorage` coupling outside `storageService.ts` and `src/repositories/local/`.
- **Recommended Next Step (Phase 4.2B):**  
  1. Confirm the single production runtime target (**Neon PostgreSQL + serverless `/api/*` backend + Cloudinary/R2 object storage** per Phase 4.1C, OR **Supabase managed Auth/DB/Storage** per Phase 4.1B).  
  2. Provision staging database credentials outside Git and apply adapted SQL migrations.  
  3. Build authentication & remote HTTP/SDK adapters implementing `RepositoryProvider` behind `getRepositoryProvider('remote')`, starting with public read routes (`/`, `/artwork/:slug`, `/journal`, `/about`, `/contact`) and Admin authentication before enabling lead ingestion or commerce checkout (`checkout_enabled` stays `false` until Phase 4.4).
