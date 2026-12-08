# SKETCHUPSID — Phase 4.0 Architecture Audit & Backend Technology Evaluation

**Workspace:** `C:\webdevelopement\theartist\`  
**Phase:** 4.0 (Read-Only Architecture Planning — Zero Source Code Changes)  
**Target Artist & Studio:** Siddhesh Gaonkar (`SKETCH_UP_SID`), Virar, Maharashtra, India  

---

## 1. Existing Architecture & Persistence Audit

### 1.1 Technology Stack & Deployment Baseline
| Layer | Current Implementation | Config File |
|---|---|---|
| Frontend | React `19.2.4`, Vite `8.4.0`, TypeScript `~7.0.2`, Tailwind CSS `4.2.2` | [package.json](file:///c:/webdevelopement/theartist/package.json), [vite.config.ts](file:///c:/webdevelopement/theartist/vite.config.ts) |
| Routing | Client-side `BrowserRouter` (`react-router-dom` `7.14.0`) + SPA rewrite | [App.tsx](file:///c:/webdevelopement/theartist/src/App.tsx), [vercel.json](file:///c:/webdevelopement/theartist/vercel.json) |
| Previews | 2D HTML5 Canvas, Three.js (`0.183.2`) + R3F WebGL lazy chunk, CSS Room Scale | [ArtworkFramePreview.tsx](file:///c:/webdevelopement/theartist/src/components/framing/ArtworkFramePreview.tsx), [Frame3DViewer.tsx](file:///c:/webdevelopement/theartist/src/three/Frame3DViewer.tsx), [GalleryRoom.tsx](file:///c:/webdevelopement/theartist/src/three/GalleryRoom.tsx) |
| Persistence | Browser `localStorage` (`art_gallery_*_v1`) + `sessionStorage` draft + in-memory quota fallback | [storageService.ts](file:///c:/webdevelopement/theartist/src/services/storageService.ts), [InquiryModal.tsx](file:///c:/webdevelopement/theartist/src/components/quotation/InquiryModal.tsx) |
| Testing | Vitest `4.1.2` + `jsdom` (34/34 tests passing across 3 suites) | [vitest.config.ts](file:///c:/webdevelopement/theartist/vitest.config.ts) |
| Env Vars | None configured (`import.meta.env` unused; `.env*` absent) | — |

### 1.2 Service & Storage Dependency Graph

All data access currently flows synchronously through domain service facades backed by `storageRepository` inside [storageService.ts](file:///c:/webdevelopement/theartist/src/services/storageService.ts):

```mermaid
flowchart TD
    UI_Public["Public Pages<br/>HomePage, AboutPage, ArtworkDetailPage,<br/>JournalPage, JournalDetailPage, CommissionPage, ContactPage"]
    UI_Admin["Unauthenticated Admin Views<br/>AdminPage: ArtworkManager, FrameManager,<br/>JournalManager, LeadsManager, SettingsManager"]

    Hook["useArtistSettings()<br/>window custom event + 'storage' listener"]

    SvcArt["artworkService"]
    SvcFrm["frameService"]
    SvcJrn["journalService"]
    SvcLead["leadService<br/>+ buildWhatsAppUrl()"]
    SvcSet["settingsService"]

    Repo["storageRepository<br/>(Synchronous localStorage + memoryFallback)"]
    Seeds["seedData.ts<br/>13 SEED_ARTWORKS, 7 SEED_FRAMES, DEFAULT_ARTIST_SETTINGS"]

    UI_Public --> SvcArt & SvcFrm & SvcJrn & SvcLead & Hook
    UI_Admin --> SvcArt & SvcFrm & SvcJrn & SvcLead & Hook
    Hook --> SvcSet
    SvcArt & SvcFrm & SvcJrn & SvcLead & SvcSet --> Repo
    Repo --> Seeds
```

### 1.3 Complete Audit of `localStorage` Keys & Dependent Modules

| Key | Purpose | Consumers (Read / Write) | Known Production Limitations |
|---|---|---|---|
| `art_gallery_catalog_v1` | Catalogued artworks & `printSizes` | `HomePage`, `ArtworkDetailPage`, `CommissionPage`, `ArtworkManager` | Isolated per browser; custom uploaded Data URLs consume ~5 MB quota quickly |
| `art_gallery_frames_v1` | 7+ frame molding profiles (`SKU`, dimensions, `INR/ft`) | `ArtworkDetailPage`, `FrameManager` | Unsynchronized edits; Admin pricing tampering risk |
| `art_gallery_leads_v1` | Customer inquiries & commission briefs (PII + quotes) | `InquiryModal`, `CommissionPage`, `LeadsManager` | **Critical:** Exposed unauthenticated at `/admin`; visitor inquiries stay in visitor's browser only |
| `art_gallery_settings_v1` | Artist bio, studio title, WhatsApp number, portrait | `useArtistSettings`, `SettingsManager`, `Header`, `Footer`, all pages | Anyone opening `/admin` can alter artist WhatsApp number |
| `art_gallery_journal_v1` | Studio journal drafts & published articles | `HomePage`, `JournalPage`, `JournalDetailPage`, `JournalManager` | Drafts/published articles are browser-local |
| `art_gallery_sketchupsid_v2_public_artworks` | One-time migration marker replacing Phase 1 demo placeholders | `getArtworks()` | Browser-local migration marker |
| `art_gallery_sketchupsid_v4_artist_profile` | One-time migration marker upgrading placeholder copy | `getArtistSettings()` | Browser-local migration marker |
| `sketchupsid_inquiry_draft_v1` (`sessionStorage`) | Temporary contact draft while switching artworks | `InquiryModal` | Ephemeral UX convenience; safe to retain client-side |

### 1.4 Image Processing & Static Asset Audit
- Customer/Admin uploads pass through `processUploadedArtworkImage` in [imageUtils.ts](file:///c:/webdevelopement/theartist/src/utils/imageUtils.ts), which downscales to max `1400px` (`900px` portrait), locks exact aspect ratio, and encodes JPEG under `1,100,000` Base64 chars to fit `localStorage`.
- `getStorageHealth()` tracks estimated UTF-16 byte size and sets `lastStorageQuotaExceeded = true` on `QuotaExceededError`, falling back to `memoryFallback` (ephemeral; lost on refresh). `SettingsManager`, `InquiryModal`, and `CommissionPage` do not currently display this warning.
- Static catalog assets reside in `public/artworks/` (`14` files including raw `20261206_111834.jpg` at `5.24 MB`, vs `130–342 KB` for other plates).

### 1.5 Data Models Preserved Across Migration
- `Artwork`, `PrintSizeOption`, `ArtworkStatus` (`'available' | 'sold' | 'print_edition'`), `ArtworkMedium` ([artwork.ts](file:///c:/webdevelopement/theartist/src/types/artwork.ts))
- `FrameMolding`, `FrameStyle`, `GrainPattern`, `MatboardWidthInches`, `MatboardColorId`, `GlazingOptionId`, `PriceBreakdown` ([framing.ts](file:///c:/webdevelopement/theartist/src/types/framing.ts))
- `JournalEntry`, `JournalStatus` (`'draft' | 'published'`) ([journal.ts](file:///c:/webdevelopement/theartist/src/types/journal.ts))
- `CustomerLead`, `InquiryType`, `LeadStatus` ([lead.ts](file:///c:/webdevelopement/theartist/src/types/lead.ts))
- `ArtistSettings` ([settings.ts](file:///c:/webdevelopement/theartist/src/types/settings.ts))

---

## 2. Backend Technology Evaluation

Three viable architectures were evaluated specifically for a **single-artist portfolio + custom framing studio** on an existing React + Vite + Vercel deployment (`vercel.json` already present), zero assumed credentials, and relational inquiry/quotation requirements.

| Criterion | Option A: **Supabase (PostgreSQL + Auth + Storage) + Thin Serverless / Edge Write Endpoint** | Option B: **Firebase (Auth + Firestore + Cloud Storage + Cloud Functions)** | Option C: **Custom Node API (Express/Hono) + Managed PostgreSQL + S3/R2** |
|---|---|---|---|
| **Database Relationships** | Native PostgreSQL relational integrity: FKs between `artworks` ↔ `artwork_print_sizes`, `inquiries` ↔ `artworks`/`frames`, normalized `inquiry_framing_configs`, SQL constraints & JSONB `audit_logs` | Document-based (Firestore): no native FK joins; denormalization required across inquiries, print editions, and frames; manual cascade handling | Full PostgreSQL relational integrity (identical SQL schema power) |
| **Security & Authorization** | Supabase Auth (`email + password`, `MFA`, no public signup) + PostgreSQL Row-Level Security (RLS) + server-side Edge/Vercel route for rate-limited inquiry submission & price verification | Firebase Auth + Firestore Security Rules + Cloud Functions; security rules require duplicate validation logic across client rules and functions | Full custom middleware, JWT/HttpOnly cookie session, CSRF, password reset email wiring, and brute-force lockout built from scratch |
| **Image Storage & Delivery** | Supabase Storage (S3-backed private/public buckets with CDN caching; Image Transformations on Pro or pre-generated derivatives) + direct signed Admin uploads | Firebase Cloud Storage (requires Blaze billing plan linked for modern buckets) + CDN; no built-in responsive transformation pipeline | Separate S3 / Cloudflare R2 bucket provisioning + pre-signed URL generator + separate CDN config |
| **Hosting Compatibility** | Seamless static SPA hosting (Vercel / Cloudflare Pages) + direct `@supabase/supabase-js` read queries + serverless/Edge endpoint for public inquiry POST | Seamless with Vercel/Firebase Hosting, though Cloud Functions live cleanly only on Google Cloud | Requires managing two deployment targets: static frontend + always-on API container (Railway/Render) + Postgres instance |
| **Development Complexity** | **Low–Medium:** Schema via SQL migrations, generated TypeScript types, zero boilerplate auth/reset/CRUD plumbing | **Medium:** Rule syntax quirks, NoSQL data reshaping, Cold starts + Blaze setup | **High:** Auth routes, password reset mailer, session store, ORM migrations, storage presigning, server ops |
| **Monthly Cost (Verifiable)** | **Dev/Staging:** Free Tier (`$0/mo`, 500 MB DB, 1 GB Storage — *pauses after 7 days inactivity, no backups*).<br/>**Production Baseline:** Supabase Pro `$25/mo` (always-on, 8 GB DB, 100 GB storage, 250 GB egress, daily backups) + Vercel Pro `$20/mo` (commercial use) *or* Cloudflare Pages Free/Pro (`$0–$5/mo`) | Spark (`$0/mo`, hard caps & Cloud Functions disabled) → **Blaze (pay-as-you-go)**: Auth free ≤50k MAU, Firestore ~`50k reads/day` free, Storage `$0.02–$0.10/GB` + `$0.12/GB` egress + Cloud Functions usage; unpredictable spike risk without budget caps | Railway Pro `$20/mo` (includes `$20` credit) or Render (`$25/mo` workspace + `$7/mo` web + `$6+/mo` Postgres = `$38+/mo`) + Cloudflare R2 / S3 + transactional email service |
| **Backup & Recovery** | Supabase Pro: automated daily PostgreSQL backups (7-day retention) + `pg_dump` export | Scheduled Firestore exports to GCS bucket (extra setup + Blaze cost) | Managed Postgres automated snapshots (plan-dependent) |
| **Long-Term Maintenance** | **Low:** Standard SQL + managed Postgres (portable out of Supabase anytime via `pg_dump`) | **Medium–High:** Vendor-coupled Firestore SDK & Security Rules | **High:** Ongoing Node dependencies, OS/runtime security patches, uptime monitoring |

---

## 3. Recommended Architecture & Target Topology

### Recommendation: **Supabase (PostgreSQL + Supabase Auth + Supabase Storage) + Stateless Server-Side Inquiry Endpoint**

**Why this best fits SKETCHUPSID:**
1. **Single-Artist Auth Without Custom Auth Plumbing**: Disables public signup in Supabase Auth; provisions only Siddhesh Gaonkar's admin account cleanly with optional TOTP 2FA and built-in password recovery.
2. **Strict Relational & Financial Integrity**: Native Postgres foreign keys, `CHECK` constraints, and RLS ensure public visitors can **read** published artworks/frames/journal/settings, **never** read collector inquiries (`customer_inquiries` / PII) or draft journal entries, and **never** supply manipulated quotation totals.
3. **Server-Side Pricing Verification**: Public inquiry submissions route through a thin server-side endpoint (`Supabase Edge Function` `submit-inquiry` or Vercel serverless function `POST /api/inquiries`) that validates input, rate-limits spam, **recomputes `calculateFramingQuotation` server-side**, stores the lead atomically, and returns `{ leadId, whatsappUrl }` so the WhatsApp handoff continues identically.
4. **Zero-Regret Lock-In**: Pure PostgreSQL + standard SQL + S3-compatible image keys + repository adapter pattern allows moving cleanly to self-hosted Postgres later if needed.

### Target Production System Architecture

```mermaid
flowchart LR
    Visitor["Collector / Visitor<br/>(Desktop, Tablet, Mobile)"]
    Admin["Artist Admin<br/>(Siddhesh Gaonkar)"]

    SPA["React + Vite SPA<br/>(Public Gallery, 2D/3D/Room Studio, Journal)"]
    AdminUI["Authenticated Admin SPA<br/>(/admin protected by Supabase Auth session)"]

    ReadAPI["Supabase PostgREST (Anon Key + RLS)<br/>Reads public artworks, frames, published journal, public studio settings"]
    EdgeFn["Serverless Inquiry Endpoint<br/>(Edge Function / API Route)<br/>Rate limit + Validation + Server Price Recalc"]
    AdminAPI["Authenticated Admin Endpoints / RLS<br/>(JWT required + role='artist_admin')"]

    DB[("Supabase PostgreSQL<br/>(RLS + Foreign Keys + Audit Triggers)")]
    Storage[("Supabase Storage + CDN<br/>Private/Original Archive + Public Web Derivatives")]
    WA["WhatsApp Web / App<br/>(wa.me/918793242979?text=...)"]

    Visitor --> SPA
    SPA -->|Public catalog/journal read| ReadAPI --> DB
    SPA -->|Artwork images| Storage
    SPA -->|POST inquiry submission| EdgeFn
    EdgeFn -->|Service-role insert + audit log| DB
    EdgeFn -->|Verified leadId + quote| SPA --> WA

    Admin --> AdminUI
    AdminUI -->|Sign in / MFA / Refresh| AdminAPI
    AdminUI -->|Signed upload original + web derivatives| Storage
    AdminUI -->|Authenticated CRUD + CSV export| AdminAPI --> DB
```
