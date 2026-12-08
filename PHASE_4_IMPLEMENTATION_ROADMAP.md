# SKETCHUPSID — Phase 4 Implementation Roadmap, Storage Pipeline & Operations

---

## 1. Artwork Image Storage & Optimization Pipeline

### 1.1 Bucket Topology & Asset Rules
| Bucket | Access Policy | Contents | Cache-Control |
|---|---|---|---|
| `artwork-originals` | **Private** (`artist_admin` signed read/write only) | Unaltered high-res studio originals (e.g. `5694×5738 px` `20261206_111834.jpg`, raw artist uploads `<= 15 MB`) | `private, max-age=3600` |
| `artwork-public` | **Public CDN Read** / Authenticated Admin Write | Non-destructive web derivatives (`display`, `thumb`), published journal covers, artist portrait | `public, max-age=31536000, immutable` |

### 1.2 Non-Destructive Derivative Specification
Never crop, stretch, or overwrite the artist's original file:
- **`display` derivative**: Max `1800px` longest edge (`WebP` + `JPEG` fallback), strict original pixel aspect ratio locked, sRGB color space — powers Fullscreen Lightbox, Artwork Detail, 2D Canvas Framing, and 3D Three.js textures. Target `< 350 KB`.
- **`thumb` derivative**: Max `720px` longest edge (`WebP`), strict original pixel aspect ratio locked — powers Homepage Archive plates and Admin thumbnails. Target `< 90 KB`.
- Browser delivery leverages `<picture>` (or content-negotiated WebP/AVIF via CDN/Supabase Storage Transform on Pro) + `priority`-aware `loading="eager" | "lazy"` in [ArtworkImage.tsx](file:///c:/webdevelopement/theartist/src/components/common/ArtworkImage.tsx).

---

## 2. Frontend Service Abstraction Strategy (Zero UI Regression)

Currently all pages/components read synchronously from [storageService.ts](file:///c:/webdevelopement/theartist/src/services/storageService.ts). Introducing an async repository interface prevents rewriting Canvas/3D/pricing components:

```mermaid
flowchart LR
    UI["Pages & Framing Components<br/>(Pricing & Canvas/3D math unchanged)"]
    Services["Domain Facades / Hooks<br/>artworkService, frameService, journalService,<br/>leadService, useArtistSettings"]
    Interface["Async GalleryDataProvider Interface"]
    LocalAdapter["LocalStorageAdapter<br/>(Retained for unit tests & dev fallback)"]
    SupabaseAdapter["SupabaseAdapter<br/>(Public RLS Reads + Edge Fn Writes + Admin JWT)"]

    UI --> Services --> Interface
    Interface -->|VITE_DATA_PROVIDER=local| LocalAdapter
    Interface -->|VITE_DATA_PROVIDER=supabase| SupabaseAdapter
```

### Key Frontend Compatibility Rules
1. Keep [pricing.ts](file:///c:/webdevelopement/theartist/src/utils/pricing.ts) (`calculateFramingQuotation`) pure and synchronous — share the exact same TypeScript module between frontend preview/quotation UI and server-side Edge Function calculation so WhatsApp quotes never drift.
2. Wrap initial page/detail loads (`HomePage`, `ArtworkDetailPage`, `JournalPage`, `JournalDetailPage`) with lightweight in-memory cache + loading skeleton placeholders matching existing `#E8DFD0` paper frames so zero layout shift occurs.
3. Preserve URL query parameters (`?q=&medium=&status=&collection=&sort=`, `?customize=frame&frame=&mat=&matColor=&glazing=&view=&print=`) cleanly, matching frames by `legacy_id` or `uuid` during hydration.

---

## 3. Environment Variable Requirements

### Public Client Variables (`VITE_*` — safe to bundle in Vite SPA)
| Variable | Purpose |
|---|---|
| `VITE_DATA_PROVIDER` | `'local'` (default in unit tests / offline dev) or `'supabase'` (staging/production) |
| `VITE_SUPABASE_URL` | Supabase project HTTPS base URL |
| `VITE_SUPABASE_ANON_KEY` | Public RLS-restricted `anon` key (can only read public catalog/journal/settings) |
| `VITE_PUBLIC_SITE_URL` | Canonical production origin for OpenGraph / canonical links |

### Private Server-Only Variables (Supabase Edge Functions / Vercel Secrets — NEVER prefix with `VITE_`)
| Secret | Purpose |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Used exclusively by server-side `submit-inquiry` & admin upload helper to insert inquiries and bypass public read block |
| `ALLOWED_ORIGIN` | CORS strict origin allowlist (`https://sketchupsid...`) |
| `RATE_LIMIT_SALT` | Secret salt for ephemeral IP hash rate-limiting |

---

## 4. Infrastructure Costs (Verified Reference Figures)

| Stage | Recommended Setup | Verified Monthly Cost | Important Caveats |
|---|---|---|---|
| **Development / Internal Testing** | Supabase Free + Vercel Hobby (non-commercial dev preview) | **`$0 / month`** | **Not production-safe:** Supabase Free pauses after **7 days** of inactivity and has **no automated backups**; Vercel Hobby terms forbid commercial use. |
| **Production Baseline (Option A — Vercel)** | Supabase Pro (`$25/mo`) + Vercel Pro (`$20/mo`) | **`~$45 / month`** | Always-on Postgres (8 GB), 100 GB storage, 250 GB egress, daily 7-day DB backups, commercial license, 1 TB Vercel transfer. |
| **Production Cost-Optimized (Option B — Cloudflare Pages)** | Supabase Pro (`$25/mo`) + Cloudflare Pages Paid (`$5/mo`) | **`~$30 / month`** *(or `$25/mo` within Pages Free quotas where applicable)* | Static Vite SPA works identically on Cloudflare Pages with zero egress overage fees; requires moving `vercel.json` SPA rewrite to `_redirects`. |

*Note: External DNS/custom domain registration (~$10–$15/year) and optional transactional email notifications (if email alerts beyond WhatsApp are added later) are extra.*

---

## 5. Phased Implementation Plan

### Phase 4.1 — Database Schema, Storage Buckets & Auth Provisioning
- Initialize `supabase/` migrations with tables from `PHASE_4_DATABASE_SCHEMA.md` + RLS policies (`is_artist_admin()`).
- Provision `artwork-originals` (private) and `artwork-public` (public) buckets.
- Disable public Auth signups; provision artist Admin user + optional TOTP MFA.
- Dry-run seed migration script (`SEED_ARTWORKS`, `SEED_FRAMES`, `DEFAULT_ARTIST_SETTINGS`, image derivatives).
- **Gate:** Automated SQL/RLS negative tests prove `anon` cannot `SELECT` `customer_inquiries`, `audit_logs`, or `status = 'draft'` journal entries.

### Phase 4.2 — Secure Inquiry Edge Function & Admin Auth UI
- Build server-side `submit-inquiry` Edge Function sharing `calculateFramingQuotation()` rules, rate-limiting, validation, and `audit_logs` insertion.
- Build `/admin/login` and `/admin/reset-password` flows; gate `AdminPage` behind verified Supabase session + `artist_admin` role check; add Logout control.
- Add formula-safe CSV export and storage quota health handling across all forms.
- **Gate:** Unauthorized `curl` requests to Admin APIs return `401/403`; tampered inquiry prices are overridden cleanly by server recalculation.

### Phase 4.3 — Frontend Data Provider Cutover & Media Upload Pipeline
- Introduce async repository adapter (`VITE_DATA_PROVIDER=local | supabase`), retaining `storageService.ts` strictly for test/dev mode.
- Wire `HomePage`, `ArtworkDetailPage`, `JournalPage`, `JournalDetailPage`, `CommissionPage`, `AboutPage`, `ContactPage`, and all 5 Admin managers to async loading + optimistic UX feedback.
- Upgrade `ArtworkManager` & `JournalManager` upload handlers to upload archival original + web derivatives directly via signed URLs instead of `localStorage` Base64.
- **Gate:** Vitest suite + end-to-end Playwright/Puppeteer suite passes against staging backend across all 4 viewports (`1440×900`, `1366×768`, `768×1024`, `390×844`).

### Phase 4.4 — Pre-Launch Client Migration, Data Sign-Off & Cutover
- Add Admin **"Export Full Studio Backup (JSON)"** + **"Import Browser Data"** wizard.
- Import Siddhesh Gaonkar's confirmed artwork metadata (resolving the 13 provisional works & Plate 03/13 aspect dimensions), unframed/framed pricing, and verified shipping policy copy.
- Enable security headers (`CSP`, `HSTS`, `X-Frame-Options`), enable Supabase Pro daily backups, flip `VITE_DATA_PROVIDER=supabase` in production env.

### Phase 4.5 — Post-Launch Hardening & Self-Hosted Fonts (Optional)
- Self-host Cormorant Garamond, Space Grotesk, DM Mono, and Caveat WOFF2 font subsets in `public/fonts/` so typography works zero-latency offline without `fonts.googleapis.com` failures.
- Darken `#A7A19A` metadata contrast to WCAG AA `>= 4.5:1` and add dedicated 404 route view.

---

## 6. Testing Strategy (Phase 4.1–4.4)
1. **Unit & Formula Parity Tests**: Existing Vitest pricing/validation suites continue green; add parity assertions verifying client `calculateFramingQuotation` equals Edge Function output on all frame/mat/glazing/sold/print permutations.
2. **RLS & Security Penetration Tests**: Automated integration script executing anonymous requests against `customer_inquiries` (`SELECT`/`UPDATE`/`DELETE`), draft journal slugs, admin mutations, and malformed/oversized `.svg` upload rejections.
3. **Browser Regression Suite**: Repeat full Chrome matrix (`1440×900`, `1366×768`, `768×1024`, `390×844`) covering offline fallback messages, signed-in Admin CRUD persistence across hard reload, and WhatsApp URL verification.

---

## 7. Implementation Risks & Dependencies
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| **Supabase Free tier pauses in staging/UAT** | High | Medium | Explicitly upgrade to Supabase Pro (`$25/mo`) before public launch; test only on Free during active dev. |
| **Client edits provisional catalog locally before cutover** | Medium | High | Ship Admin JSON Backup + Import Wizard before switching off `localStorage`. |
| **Raw `20261206_111834.jpg` (5.24 MB) slows mobile loading** | High | Medium | Generate `display` (`~250 KB`) & `thumb` (`~70 KB`) WebP derivatives during Phase 4.1 asset migration while archiving raw file in `artwork-originals`. |
| **Collector inquiry fails if backend temporarily unreachable** | Low | High | Keep non-blocking WhatsApp link fallback with clear error banner if `submit-inquiry` fails, so inquiries can still reach `+91 87932 42979`. |
| **Sync-to-async refactor breaks existing Vitest tests** | Medium | Medium | Preserve synchronous `storageService` behind `LocalStorageAdapter` for existing unit tests while adding async adapter tests separately. |
