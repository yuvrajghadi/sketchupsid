# Phase 4.8C — CORS and Trusted Client IP Security Separation Report

**Project:** Sid's Artverse (`theartist`)  
**Phase:** 4.8C — CORS and Trusted Client IP Security Separation (Local Implementation & Verification)  
**Date (UTC):** 2026-12-17  
**Verdict:** **PASS**

---

## 1. Root Cause

During Phase 4.8B Stage D preflight on `medevquytqjeclzzdxzr`, inspection of `supabase/functions/_shared/edgeRuntime.ts` identified that `parseAllowedOrigins()` coupled `ALLOWED_ORIGIN` protocol validation to `isDevelopmentEdgeEnvironment()`:

```ts
const validProtocol =
  url.protocol === 'https:' ||
  (isDevelopment && url.protocol === 'http:' && isLoopbackHost(url.hostname));
```

Meanwhile, `submit-inquiry/index.ts` also passed `isDevelopmentEdgeEnvironment()` into `deriveRateLimitBucketKey(req, { isDevelopment: isDev })` in `supabase/functions/_shared/inquirySubmission.ts`.

As a result:
1. Setting `ALLOWED_ORIGIN=https://sketchupsid.vercel.app,http://localhost:5173` on hosted Supabase (where `SUPABASE_URL` uses `https://` and `ENVIRONMENT` is unset so `isDevelopment === false`) rejected `http://localhost:5173` into `invalidEntries`, causing `hasValidCorsConfig()` to return `false` and **all requests (including HTTPS origins) to fail closed with HTTP `500 SERVER_CONFIG_MISSING`**.
2. Setting `ENVIRONMENT=development` to work around CORS would have activated the `dev-local` fallback inside `deriveRateLimitBucketKey()`, weakening hosted `cf-connecting-ip` enforcement on `submit-inquiry`.

---

## 2. Architecture Audit Summary (`isDevelopmentEdgeEnvironment` Call Graph)

- `supabase/functions/_shared/edgeRuntime.ts`:
  - `isDevelopmentEdgeEnvironment()` inspects `options?.isDevelopment`, `ENVIRONMENT`/`APP_ENV`/`DENO_ENV`, or loopback HTTP `SUPABASE_URL` only — never `ALLOWED_ORIGIN`, `Origin`, or client headers.
- `supabase/functions/_shared/adminAuth.ts`:
  - No dependency on `isDevelopmentEdgeEnvironment` or `ALLOWED_ORIGIN`.
- `supabase/functions/admin-artwork-media/index.ts`, `supabase/functions/admin-original-signed-url/index.ts`, `supabase/functions/submit-inquiry/index.ts`:
  - `admin-artwork-media` and `admin-original-signed-url` use `isDev` strictly for CORS helpers.
  - `submit-inquiry` uses `isDev` for both CORS helpers and `deriveRateLimitBucketKey(req, { isDevelopment: isDev })`.

---

## 3. Exact Files Changed

| File | Change Summary |
| :--- | :--- |
| `supabase/functions/_shared/edgeRuntime.ts` | Added `APPROVED_PRODUCTION_DEV_LOOPBACK_ORIGINS` (`http://localhost:5173`, `http://127.0.0.1:5173`), allowing explicitly configured port-`5173` loopback HTTP origins in `parseAllowedOrigins()` without enabling `isDevelopmentEdgeEnvironment`; rejected empty comma segments and duplicate entries into `invalidEntries`. |
| `src/utils/__tests__/inquirySecurityAudit.test.ts` | Updated `NEW-05` `hasValidCorsConfig` test expectations and added `Phase 4.8C — CORS & Hosted Trusted Client IP Security Separation` suite covering all 11 CORS checks and 8 hosted IP enforcement checks. |
| `src/utils/__tests__/supabaseEdgeRuntime.test.ts` | Added production-mode (`isDevelopment: false`) multi-origin verification for `admin-artwork-media` and `admin-original-signed-url` with `https://sketchupsid.vercel.app,http://localhost:5173`. |
| `docs/PHASE_4_8C_CORS_AND_TRUSTED_IP_SECURITY_REPORT.md` | Created this remediation report. |

---

## 4. CORS Behavior Before and After

| Configuration / Request (`isDevelopment: false`) | Before (Phase 4.8B) | After (Phase 4.8C) |
| :--- | :--- | :--- |
| `ALLOWED_ORIGIN=https://sketchupsid.vercel.app,http://localhost:5173` | **Invalid (`500 SERVER_CONFIG_MISSING` for all requests)** | **Valid (`true`)**; accepts exact `https://sketchupsid.vercel.app` and `http://localhost:5173` only |
| Request `Origin: https://sketchupsid.vercel.app` | Failed closed (`500`) if `localhost:5173` also listed | **Accepted (`200` preflight, exact `Access-Control-Allow-Origin` + `Vary: Origin`)** |
| Request `Origin: http://localhost:5173` (when explicitly in `ALLOWED_ORIGIN`) | Failed closed (`500`) | **Accepted (`200` preflight, exact `Access-Control-Allow-Origin` + `Vary: Origin`)** |
| Request `Origin: http://127.0.0.1:5173` (when NOT in `ALLOWED_ORIGIN`) | Rejected | **Rejected (`403 ORIGIN_NOT_ALLOWED`, no reflected header)** |
| `ALLOWED_ORIGIN=https://sketchupsid.vercel.app,http://127.0.0.1:5173` | Invalid (`500`) | **Valid** when `http://127.0.0.1:5173` is explicitly configured |
| Request or config `http://localhost:3000` or arbitrary `http://...` | Rejected | **Rejected (`invalidEntries` / `403`, never allowed in prod `ALLOWED_ORIGIN`)** |
| Substring/arbitrary HTTPS origin (`https://attacker.example`, `https://sketchupsid.vercel.app.evil.example`) | Rejected | **Rejected (`403 ORIGIN_NOT_ALLOWED`, `Vary: Origin`, never reflected)** |
| Wildcard `*`, missing/empty config, trailing comma, trailing `/`, or duplicate entries | Duplicates silently deduped; trailing comma ignored | **All fail closed (`hasValidCorsConfig() === false` -> `500 SERVER_CONFIG_MISSING`)** |

---

## 5. Hosted Trusted Client IP Enforcement Verification

Confirmed unchanged strict enforcement in `supabase/functions/_shared/inquirySubmission.ts` and `supabase/functions/submit-inquiry/index.ts`:

- `isDevelopmentEdgeEnvironment({ supabaseUrl: 'https://medevquytqjeclzzdxzr.supabase.co', environment: 'production' })` remains `false`.
- Approving `http://localhost:5173` inside `ALLOWED_ORIGIN` never activates `dev-local` fallback.
- Requests missing `cf-connecting-ip` (even with `Origin: http://localhost:5173`, `x-forwarded-for`, and `x-real-ip` headers present) fail closed before any RPC call with **HTTP `403 TRUSTED_CLIENT_IP_REQUIRED`**.
- Invalid `cf-connecting-ip` values (e.g., `:::`) fail closed before RPC with **HTTP `403 TRUSTED_CLIENT_IP_REQUIRED`**.
- Valid `cf-connecting-ip` hashes into `ip:<32-hex>` (different from `dev-local`), pairs with IP-bound `ip-phone:<32-hex>`, and triggers HTTP **`429 RATE_LIMITED`** when `rateLimitMax` is exceeded.

---

## 6. Verification & Independent Diff Review

Executed cleanly after final edits:

| Check | Outcome | Observed Result |
| :--- | :---: | :--- |
| `npx tsc --noEmit` | **PASS** | Exit code `0` |
| `npm test` (`vitest run`) | **PASS** | **20 test files passed (`20`), 165 tests passed (`165`), 0 failed, 0 skipped** |
| `npm run build` (`tsc -b && vite build`) | **PASS** | Built `dist/` cleanly in `2.54s` |
| Independent diff audit (`git diff supabase/functions/_shared/edgeRuntime.ts`) | **PASS** | Change strictly isolated to `parseAllowedOrigins`; zero changes to DB migrations (`0001`–`0019`), `adminAuth.ts`, `inquirySubmission.ts`, or client repositories |

---

## 7. Remaining Risks & Hosted Environment Confirmation

- **Remaining Risk:** Edge Function behavior in Phase 4.8C is verified via Vitest unit/runtime harnesses simulating Deno Request/Response handlers; live hosted Deno execution on `medevquytqjeclzzdxzr` remains unverified until `ALLOWED_ORIGIN` is configured and functions are deployed in a subsequent deployment phase.
- **Unchanged Hosted / Deployment State Confirmed:**
  - Hosted Supabase Edge Functions (`list_edge_functions`): `[]` (`0` deployed).
  - Hosted Supabase Edge Secrets (`supabase secrets list --remote`): `CustomSecretsCount=0`.
  - Hosted database (`0001`–`0019`), Storage buckets/policies, Vercel configuration, `local` default provider, checkout state, Auth users, and Git commit state (`49fb577` + uncommitted local Phase 4.8C changes) were **NOT modified or pushed**.
