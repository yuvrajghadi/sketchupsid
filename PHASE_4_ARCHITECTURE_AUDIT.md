# Sid's Artverse — Phase 4 Architecture Audit & System Blueprint

**Project:** Sid's Artverse  
**Artist:** Siddhesh Gaonkar (Virar, Maharashtra, India)  
**Tagline:** Where imagination becomes art.  
**Workspace:** `C:\webdevelopement\theartist\`  
**Document Status:** Reconciled Documentation Baseline (Documentation-Only — Zero Application Code Changes)  

---

## 1. Executive Summary & Architectural Scope Transition

Sid's Artverse is transitioning from a client-side `localStorage` portfolio + WhatsApp inquiry prototype into a full single-artist gallery and commerce platform supporting three verified customer journeys:
1. **Direct Inquiry**: Gallery / custom framing inquiry persisted centrally in PostgreSQL with optional WhatsApp continuation and artist-initiated conversion to a formal order.
2. **Direct Online Purchase**: Available original artworks or limited/active print editions (with optional custom framing) purchased via guest checkout or registered customer account using Razorpay online payment or Cash on Delivery (COD), backed by transactional inventory locks.
3. **Customer Account Portal**: Optional customer registration/login for order history, tracking, and saved delivery addresses without forcing guest buyers to register.

**Critical Identity Rule:**
- **Artist Name (`artist_name`):** `Siddhesh Gaonkar`
- **Studio / Brand Name (`studio_name` / public wordmark):** `Sid's Artverse`
- **Tagline (`tagline`):** `Where imagination becomes art.`

---

## 2. Existing Codebase & Persistence Audit

### 2.1 Current Runtime Baseline
| Layer | Current Implementation | Inspected Source |
|---|---|---|
| UI Stack | React `19.2.4`, Vite `8.4.0`, TypeScript `~7.0.2`, Tailwind CSS `4.2.2`, `lucide-react` | [package.json](file:///c:/webdevelopement/theartist/package.json), [vite.config.ts](file:///c:/webdevelopement/theartist/vite.config.ts) |
| Routing | Client-side `BrowserRouter` (`react-router-dom` `7.14.0`) + SPA rewrite (`/* -> /index.html`) | [App.tsx](file:///c:/webdevelopement/theartist/src/App.tsx), [vercel.json](file:///c:/webdevelopement/theartist/vercel.json) |
| Framing Previews | 2D HTML5 Canvas renderer, lazy Three.js/R3F 3D mesh + orbit viewer, CSS room-scale preview | [ArtworkFramePreview.tsx](file:///c:/webdevelopement/theartist/src/components/framing/ArtworkFramePreview.tsx), [Frame3DViewer.tsx](file:///c:/webdevelopement/theartist/src/three/Frame3DViewer.tsx), [GalleryRoom.tsx](file:///c:/webdevelopement/theartist/src/three/GalleryRoom.tsx) |
| Pricing Engine | Pure integer-INR calculator (`Math.ceil` perimeter feet, `Math.round` line items) + `Intl.NumberFormat('en-IN')` | [pricing.ts](file:///c:/webdevelopement/theartist/src/utils/pricing.ts), [formatCurrency.ts](file:///c:/webdevelopement/theartist/src/utils/formatCurrency.ts) |
| Persistence | Synchronous `storageRepository` (`localStorage` keys + in-memory quota fallback) + `sessionStorage` modal contact draft | [storageService.ts](file:///c:/webdevelopement/theartist/src/services/storageService.ts), [InquiryModal.tsx](file:///c:/webdevelopement/theartist/src/components/quotation/InquiryModal.tsx) |
| Test Baseline | Vitest `4.1.2` (`jsdom`, 34/34 tests passing across 3 test files) | [vitest.config.ts](file:///c:/webdevelopement/theartist/vitest.config.ts) |
| Env Config | Zero environment variables or backend SDKs installed (`import.meta.env` unused) | — |

### 2.2 Current Service & `localStorage` Dependency Map

```mermaid
flowchart TD
    PublicPages["Public Routes<br/>/, /about, /artwork/:slug, /journal, /journal/:slug, /commission, /contact"]
    AdminPages["Unauthenticated /admin<br/>ArtworkManager, FrameManager, JournalManager, LeadsManager, SettingsManager"]

    SettingsHook["useArtistSettings()<br/>custom event + window 'storage' listener"]

    Facades["Domain Facades<br/>artworkService, frameService, journalService, leadService, settingsService"]
    Repo["storageRepository (storageService.ts)<br/>localStorage + memoryFallback on QuotaExceededError"]
    Seeds["seedData.ts (13 artworks, 7 frame profiles, DEFAULT_ARTIST_SETTINGS)"]

    PublicPages --> Facades & SettingsHook
    AdminPages --> Facades & SettingsHook
    SettingsHook --> Facades
    Facades --> Repo --> Seeds
```

| Browser Storage Key | Location | Purpose | Production Blocker / Risk |
|---|---|---|---|
| `art_gallery_catalog_v1` | `localStorage` | 13 seeded + custom artworks | Single-device only; image Data URLs exhaust ~5 MB quota |
| `art_gallery_frames_v1` | `localStorage` | 7 seeded + custom frame mouldings | Unauthenticated admin edits; client-side rates untrusted for checkout |
| `art_gallery_leads_v1` | `localStorage` | Customer names, phones, emails, quotes | **Critical:** Publicly readable at unauthenticated `/admin`; inquiries do not reach central system |
| `art_gallery_settings_v1` | `localStorage` | Artist profile, brand, WhatsApp destination | Unauthenticated write exposure (WhatsApp redirection risk) |
| `art_gallery_journal_v1` | `localStorage` | Draft & published studio notes | Not shared across devices |
| `art_gallery_sketchupsid_v2_public_artworks`, `art_gallery_sketchupsid_v4_artist_profile`, `art_gallery_sids_artverse_v5_catalog`, `art_gallery_sids_artverse_v5_settings` | `localStorage` | Idempotent client migration flags | Retained for local dev fallback compatibility |
| `sketchupsid_inquiry_draft_v1` | `sessionStorage` | Keeps `customerName`, `phone`, `email` across modal open/close (never `notes` or leads) | Benign ephemeral UX helper; safe to preserve |

---

## 3. Codebase Incompatibilities & Boundary Contracts Discovered

Inspecting actual TypeScript models (`src/types/*`), `src/data/seedData.ts`, `src/utils/pricing.ts`, `src/pages/JournalPage.tsx`, and `src/pages/JournalDetailPage.tsx` revealed seven exact incompatibilities that Phase 4.1–4.2 must handle explicitly:

1. **Identity Field Inversion in Current `ArtistSettings` & `SEED_ARTWORKS`:**
   - Currently [ArtistSettings](file:///c:/webdevelopement/theartist/src/types/settings.ts) stores `artistName: "Sid's Artverse"` (the studio brand) and `displayArtistName: "Siddhesh Gaonkar"` (the person), and [SEED_ARTWORKS](file:///c:/webdevelopement/theartist/src/data/seedData.ts) + `ArtworkManager.tsx` store `artwork.artistName = "Sid's Artverse"`.
   - The target PostgreSQL schema enforces: `studio_settings.studio_name = "Sid's Artverse"`, `studio_settings.artist_name = "Siddhesh Gaonkar"`, and `artworks.artist_name = "Siddhesh Gaonkar"`. The adapter & migration scripts must normalize this mapping explicitly rather than copying `settings.artistName` directly into `studio_settings.artist_name`.
2. **Whole-INR vs. Integer Paise Conversion Boundary (`1 INR = 100 paise`):**
   - Current seed data (`basePriceINR`, `pricePerRunningFootINR`, `printSizes[].priceINR`), UI display ([formatCurrency.ts](file:///c:/webdevelopement/theartist/src/utils/formatCurrency.ts)), and [pricing.ts](file:///c:/webdevelopement/theartist/src/utils/pricing.ts) (`MATBOARD_RATE_PER_SQFT_INR = 120`, `GLAZING_OPTIONS` rates `0`, `150`, `320`) use whole integer INR.
   - All PostgreSQL financial columns store `BIGINT` paise (`₹100.00 = 10000`, `₹1,250.50 = 125050`). No floating-point currency math may appear in DB or Edge Functions.
   - Conversion rule:
     - **Frontend/Seed INR -> Backend Paise:** `paise = Math.round(inr) * 100` (exact integer multiplication for `basePriceINR`, `pricePerRunningFootINR`, mat rate, glazing rates).
     - **Server-Side Pricing Calculation:** Execute framing formulas cleanly in integer math preserving existing `Math.ceil(perimeterFeet)` and `Math.round()` rupee rounding semantics (`frameCostPaise = Math.round(billedPerimeterFeet * frameRateINR) * 100` or integer paise equivalent preserving identical INR rounding so quotes never drift by 1 rupee), OR compute `calculateFramingQuotation()` identically in INR and scale verified outputs (`* 100`) before adding server tax/shipping/COD paise. Documented cleanly in `PHASE_4_DATABASE_SCHEMA.md`.
     - **Backend Paise -> Frontend Display:** Whole rupees `Math.round(paise / 100)` when displaying whole INR (`formatINR`), and paise-exact `(paise / 100)` formatting (`₹1,250.50`) for checkout/order breakdowns containing GST/paise fractions.
3. **`ArtworkStatus` (`'available' | 'sold' | 'print_edition'`) vs. Commerce Availability + Inventory Split:**
   - Current TypeScript uses `status: 'print_edition'` as a combined product-type + availability flag (`art-sketchupsid-rajmudra`).
   - Target PostgreSQL separates `artworks.availability_status` (`available | reserved | sold | commission_only | unavailable`) from `artwork_print_sizes` and `inventory.tracking_mode` (`unique_original | limited_edition | unlimited_commission`). Migration maps `'print_edition'` artworks cleanly to `availability_status = 'available'` + print edition inventory, while adapter reads reconstruct `'print_edition'` for legacy UI compatibility where needed.
4. **Print Size String IDs (`print-sm`, `print-md`, `print-lg`) vs. UUID Primary Keys:**
   - `ArtworkDetailPage.tsx` reads/writes `?print=print-lg` against `PrintSizeOption.id`. Target `artwork_print_sizes` uses UUID primary keys, so retaining a unique `(artwork_id, code)` column storing `'print-sm'`, `'print-md'`, `'print-lg'` preserves existing shareable URLs.
5. **`frame_profiles` Missing 2D/3D Rendering Columns in Initial Spec List:**
   - Section 3.2's high-level `frame_profiles` summary listed `material` and `finish`, whereas [FrameMolding](file:///c:/webdevelopement/theartist/src/types/framing.ts) + `ArtworkFramePreview.tsx` + `Frame3DViewer.tsx` + `GalleryRoom.tsx` strictly require `sku`, `style`, `border_width_inches`, `depth_inches`, `primary_color_hex`, `secondary_color_hex`, `grain_pattern`, `is_floater`, and `compatible_with_canvas`. Retaining all of these in `frame_profiles` prevents breaking 2D/3D visualizers.
6. **Journal Card & SEO Fields (`JournalPage.tsx`, `JournalDetailPage.tsx`):**
   - Both pages render `excerpt` (also used for `<meta name="description">`) and optional `tags: string[]` badges, in addition to `title`, `slug`, `content`, `status`, `cover_image_path`, and `published_at`. Both columns must be retained on `journal_entries`.
7. **Unoptimized Raw Asset & Hardcoded Framing Rates:**
   - [20261206_111834.jpg](file:///c:/webdevelopement/theartist/public/artworks/20261206_111834.jpg) (`5.24 MB`, `5694×5738 px`) must be kept untouched as original and delivered via responsive derivatives (`display` + `thumb`).
   - `MATBOARD_RATE_PER_SQFT_INR` (`120`) and glazing rates (`0`, `150`, `320`) are currently constants in `pricing.ts` and will move into `studio_settings` (`mat_price_per_sqft_paise`, `glazing_rates JSONB`) once backend integration begins.

---

## 4. Target Backend Technology Stack & Recommendation

### Evaluated Options
1. **Option A — Supabase (PostgreSQL + Supabase Auth + Supabase Storage + Edge Functions + RLS)** + Static Frontend Hosting (Vercel / Cloudflare Pages).
2. **Option B — Firebase (Auth + Firestore + Cloud Storage + Cloud Functions)** — Document store lacks native relational FKs, SQL `SERIALIZABLE`/row locking (`SELECT ... FOR UPDATE`), atomic transactional inventory reservations alongside relational order items/snapshots, and clean SQL audit reporting.
3. **Option C — Custom Node/PostgreSQL API (Railway/Render) + S3/R2** — Requires maintaining custom auth, password reset flows, token rotation, signed S3 URL brokers, CORS/session middleware, and dual-deploy operations.

### Final Recommendation: **Supabase Stack + Edge Functions + Provider-Neutral Payment & Shipping Adapters**

- **Database:** Supabase PostgreSQL with UUID PKs, `BIGINT` integer paise, strict FKs, `CHECK` constraints, transactional SQL RPCs / `FOR UPDATE` locking for inventory, and RLS.
- **Auth:** Supabase Auth supporting optional customer email/password sign-up (`customers` role only) + strictly out-of-band `admin_users` provisioning with optional TOTP MFA (`auth.mfa`).
- **Server-Side Business Logic:** Supabase Edge Functions (Deno/TypeScript) holding `SUPABASE_SERVICE_ROLE_KEY`, Razorpay secret/webhook secret, and shipping adapter keys — enforcing server-side price recalculation, guest order token hashing, webhook idempotency, and inventory reservations.
- **External Integrations:**
  - **Payment Gateway:** Razorpay (pending merchant onboarding/KYC & webhook setup), interfaced behind a clean payment service boundary.
  - **Shipping:** Manual courier workflow at launch; future courier aggregator integrated behind a provider-neutral shipping adapter interface without altering order/shipment tables.
  - **WhatsApp:** Communication and inquiry follow-up link (`wa.me/<digits>?text=...`) — strictly decoupled from authoritative order records.

### Target Commerce System Architecture

```mermaid
flowchart TB
    Guest["Guest Visitor / Buyer"]
    Customer["Registered Customer<br/>(Orders & Addresses)"]
    Admin["Artist Administrator<br/>(Siddhesh Gaonkar)"]

    SPA["Sid's Artverse React SPA<br/>(Gallery, Framing Studio, Cart, Checkout, Order Tracking, Admin)"]

    PublicRead["Supabase PostgREST (Anon / Customer JWT + RLS)<br/>Catalog, Frames, Published Journal, Public Settings,<br/>Own Customer Profile / Addresses / Orders"]

    EdgePublic["Public & Customer Edge Functions<br/>submit-inquiry, create-checkout, get-guest-order,<br/>create-payment, verify-payment-status, link-guest-order"]
    EdgeWebhook["payment-webhook Edge Function<br/>(Razorpay HMAC Signature Verification)"]
    EdgeAdmin["Admin Edge Functions (Artist JWT + is_artist_admin())<br/>admin-update-order, admin-confirm-cod, admin-create-shipment,<br/>admin-adjust-inventory, admin-convert-inquiry, request-refund"]

    PG[("Supabase PostgreSQL<br/>(Transactional Inventory, Orders, Paise Snapshots, RLS, Audit Logs)")]
    Buckets[("Supabase Storage + CDN<br/>artwork-originals (private) | artwork-display, artwork-thumbnails, journal-media (public)")]

    Razorpay["Razorpay API & Webhooks"]
    Courier["Manual Courier / Future Adapter"]
    WA["WhatsApp Chat Follow-up"]

    Guest & Customer --> SPA
    SPA -->|Public & Customer RLS reads| PublicRead --> PG
    SPA -->|Media CDN| Buckets
    SPA -->|Checkout, Payment Init, Inquiry, Guest Token Lookup| EdgePublic
    EdgePublic -->|Service-Role Atomic Tx| PG
    EdgePublic --> Razorpay
    Razorpay -->|Async Signed Event| EdgeWebhook --> PG

    Admin --> SPA
    SPA -->|Admin Auth + TOTP MFA| EdgeAdmin --> PG
    EdgeAdmin --> Razorpay & Courier
    SPA -->|Inquiry Follow-up| WA
```

---

## 5. Monthly Infrastructure Cost Baseline (Verifiable Figures)

| Stage | Platform Stack | Estimated Cost | Operational Caveats |
|---|---|---|---|
| **Development / Internal Testing** | Supabase Free + Vercel Hobby | `$0 / month` | **Not for live commerce:** Supabase Free pauses after 7 days of inactivity with no daily backups; Vercel Hobby forbids commercial storefronts. |
| **Production Option A** | Supabase Pro (`$25/mo`) + Vercel Pro (`$20/mo`) | `~$45 / month` + gateway fees | Always-on Postgres (8 GB), 100 GB storage, 250 GB egress, daily 7-day DB backups, commercial Vercel hosting. Razorpay transaction fees & shipping charges extra. |
| **Production Option B** | Supabase Pro (`$25/mo`) + Cloudflare Pages Paid (`$5/mo`) | `~$30 / month` + gateway fees | Zero static egress overages on Cloudflare Pages; requires updating `vercel.json` SPA rewrites to Cloudflare `_redirects`. |

*(Domain registration ~$10–$15/yr, transactional order/reset email providers if scaling past built-in Auth SMTP quotas, and Razorpay merchant transaction fees depend on final artist vendor selection.)*
