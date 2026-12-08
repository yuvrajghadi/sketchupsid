# SKETCHUPSID — Phase 4.0 Security & Authentication Plan

**Scope:** Admin authentication, API & database authorization, PII safety, rate limiting, server-side price verification, and media upload security.  
**Policy Rule:** Single authorized administrator only (Siddhesh Gaonkar). **Zero public Admin registration.**

---

## 1. Authentication Architecture (Single-Artist Admin)

### 1.1 Provisioning & Registration Lockdown
- **Disable Public Signups**: Set Supabase Auth **Enable email signup = OFF**. Nobody can register via public `/auth/signup` endpoints or UI.
- **Admin Account Provisioning**: Create the single artist user out-of-band via Supabase Dashboard / Admin CLI using Siddhesh Gaonkar's verified email, and insert matching row in `public.admin_users` (`role = 'artist_admin'`, `is_active = TRUE`).
- **Admin Login Route (`/admin/login` or gated `/admin`)**: Standard email + password sign-in with **optional TOTP 2FA (Authenticator App MFA)** enforced via Supabase `auth.mfa` (`aal2` check in RLS `is_artist_admin()` once enrolled).
- **Password Recovery**: Standard self-service "Forgot Password" triggers a signed one-time recovery email strictly to already-existing `admin_users.email` (`resetPasswordForEmail` -> `/admin/reset-password`). Non-existent emails return a generic confirmation toast to avoid account enumeration.

### 1.2 Session & Token Handling
- Short-lived JWT access tokens (`1 hour` default expiry) with automatic refresh token rotation (`autoRefreshToken: true`) and **automatic single-use refresh reuse detection** enabled in Supabase Auth.
- Public visitor pages (`/`, `/about`, `/journal`, `/artwork/:slug`, `/commission`, `/contact`) never carry an authenticated user token — only the read-scoped `anon` public key restricted by RLS.
- When Admin signs out (`supabase.auth.signOut()`), clear all client caches (`customer_inquiries`, draft entries, studio settings draft) immediately so shared browser sessions cannot inspect cached PII.

---

## 2. Authorization & API Endpoint Design

### 2.1 Public vs. Protected API Boundary

```mermaid
sequenceDiagram
    participant Visitor as Visitor Browser
    participant API as POST /functions/v1/submit-inquiry (or /api/inquiries)
    participant DB as PostgreSQL (Service Role)
    participant WA as wa.me Handoff

    Visitor->>API: Submit customer info + IDs (artworkId, printId, frameId, matWidth, glazingId)
    Note over API: Verify IP/phone rate limit & payload schema
    API->>DB: Read authoritative artwork, print_size, frame_profile & studio_settings
    Note over API: Recompute PriceBreakdown via calculateFramingQuotation()<br/>Force artworkBasePrice = 0 if status === 'sold'
    API->>DB: INSERT customer_inquiries + inquiry_framing_configs + audit_logs
    DB-->>API: Return lead ID & reference_code
    API-->>Visitor: 201 Created { id, referenceCode, verifiedTotalINR, whatsappUrl }
    Visitor->>WA: Open pre-filled WhatsApp chat
```

### 2.2 Proposed Endpoint Catalog

| Route / Function | Caller | Auth Required | Purpose & Validation |
|---|---|---|---|
| `GET` PostgREST `/rest/v1/artworks`, `frame_profiles`, `journal_entries` (`published`), `studio_settings` | Public SPA | `anon` key + RLS | Read-only catalog & public studio copy. Drafts, archived records, and leads completely invisible. |
| `POST /functions/v1/submit-inquiry` | `InquiryModal`, `CommissionPage` | Public (Rate-limited) | **Only write path for visitors.** Validates schema, recomputes exact framing/sold totals server-side, stores inquiry + audit log, returns `{ id, referenceCode, whatsappUrl }`. Never returns stored leads list. |
| `POST/PATCH/DELETE` Admin PostgREST (`artworks`, `frame_profiles`, `journal_entries`, `studio_settings`) | `AdminPage` | `artist_admin` JWT | Guarded by `is_artist_admin()` RLS; Admin changes automatically trigger `audit_logs` rows. |
| `GET/PATCH /rest/v1/customer_inquiries` | `LeadsManager` | `artist_admin` JWT | Strictly `is_artist_admin()` only. Updates allowed only on `status` (`new` / `contacted` / `archived`). |
| `GET /functions/v1/export-leads?format=csv|json` | `LeadsManager` | `artist_admin` JWT | Server-side formula-safe CSV/JSON export; writes `EXPORT_LEADS` event to `audit_logs`. |
| `POST /functions/v1/create-upload-url` | `ArtworkManager`, `JournalManager`, `SettingsManager` | `artist_admin` JWT | Issues 120s signed upload URL after validating MIME type (`image/jpeg`, `image/png`, `image/webp`) and byte limit (`<= 15 MB`). |

---

## 3. Input Validation, Quotation Integrity & Spam Control

1. **Strict Server-Side Schema Validation (Zod)**:
   - `customerName`: trimmed `1..120` chars.
   - `phone`: stripped numeric length `7..15` digits.
   - `email`: optional; if non-empty, validated RFC pattern `<= 180` chars.
   - `notes`: trimmed `<= 2000` chars; HTML/control chars sanitized before storage/export (WhatsApp uses `encodeURIComponent`).
   - `matboardWidth`: strict enum `[0, 1.5, 2.5]`.
   - `glazingId`: strict enum `['none', 'clear-acrylic', 'museum-glass']`.
2. **Authoritative Server-Side Pricing Calculation**:
   - The server **never trusts client-submitted prices or subtotals**. It fetches live `artworks` + `artwork_print_sizes` + `frame_profiles` rows, enforces `isStretchedCanvas` floater compatibility, forces `basePrice = 0` for `status === 'sold'`, executes `calculateFramingQuotation()` identically to [pricing.ts](file:///c:/webdevelopement/theartist/src/utils/pricing.ts), and records the verified snapshot.
3. **Rate Limiting & Bot Mitigation (Non-Intrusive)**:
   - Sliding-window rate limit on `submit-inquiry` (e.g. `5` inquiries per IP per `15` minutes, `20` per IP per day) via Upstash Redis / Postgres counter table.
   - Invisible honeypot field + optional Cloudflare Turnstile verification if bot abuse appears — preserving smooth conversion for genuine collectors.
   - Auth login brute-force throttling enforced via Supabase Auth built-in IP rate limits + account lockout alerts.

---

## 4. PII Protection & CSV Export Hardening

- **Data Minimization**: Collect only `customer_name`, `phone`, optional `email`, `notes`, and artwork/framing config. No IP addresses, browser fingerprints, or third-party trackers persisted on `customer_inquiries` (IP hashes for rate limiting live strictly in ephemeral cache with `<= 24h` TTL).
- **Zero Public Lead Caching**: Public browsers only receive `{ referenceCode, whatsappUrl }` after submission. Leads are never cached in visitor `localStorage`.
- **Audit Log Redaction**: `audit_logs` records `inquiry_id`, `artwork_id`, and `total_price_inr` — never raw phone numbers, emails, or free-text collector notes.
- **CSV Formula Injection Neutralization**: Update CSV cell escaping during Phase 4 implementation so values starting with `=`, `+`, `-`, `@`, `\t`, or `\r` are prefixed with a single quote (`'`) inside CSV quotes.

---

## 5. Secure Artwork Image Upload Controls

- **Allowlist Only**: Accept `image/jpeg`, `image/png`, `image/webp` verified by **file magic bytes** on upload verification (reject `.svg` and disguised binaries to eliminate stored XSS / polyglot payloads).
- **Size Caps**: Maximum `15 MB` raw archival original (`original_path` stored in private bucket), max `2 MB` per web derivative (`display_path` and `thumb_path`).
- **Original Isolation**: Private `artwork-originals` bucket requires `artist_admin` signed URLs; public visitors access only CDN-cached `artwork-public` bucket containing non-destructive web derivatives.

---

## 6. Deployment Security Headers (`vercel.json` Baseline)

Configure strict HTTP response headers in production deployment:
- `Content-Security-Policy` allowing `'self'`, configured Supabase project API/Storage origin, and Google Fonts (or self-hosted fonts). Avoid `unsafe-inline` scripts.
- `Strict-Transport-Security: max-age=31536000; includeSubDomains`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `X-Frame-Options: DENY`
