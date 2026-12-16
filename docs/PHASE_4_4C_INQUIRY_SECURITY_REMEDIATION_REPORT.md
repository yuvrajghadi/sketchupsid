# Phase 4.4C — Inquiry Security Remediation & Concurrency Verification Report

**Project:** Sid's Artverse  
**Workspace:** `C:\webdevelopement\theartist\`  
**Date:** December 15, 2026  
**Scope:** Local remediation and verification of all audit findings (`F-01` through `F-06`) from [PHASE_4_4B_INQUIRY_SECURITY_AUDIT.md](file:///c:/webdevelopement/theartist/docs/PHASE_4_4B_INQUIRY_SECURITY_AUDIT.md). Hosted Supabase (`medevquytqjeclzzdxzr`), migrations `0014`–`0016`, Edge Functions, Vercel, checkout, default local provider, and Git commits remain untouched.

---

## Executive Summary

All six findings (`F-01` through `F-06`) were remediated via forward-only migration [0016_inquiry_security_remediation.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0016_inquiry_security_remediation.sql), hardened Edge Function helpers ([inquirySubmission.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/inquirySubmission.ts) and [submit-inquiry/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/submit-inquiry/index.ts)), and regression/concurrency test suites.

- **TypeScript (`npx tsc --noEmit`):** PASS (`exit 0`)
- **Vitest (`npm test`):** PASS (`9` files, **`100/100` passed**)
- **Vite Production Build (`npm run build`):** PASS (`2868` modules, `1.30s`, `exit 0`)
- **Isolated PostgreSQL `16.11` (`0001`–`0016` + SQL `01, 02, 04, 05, 06, 07` + 4-way simultaneous OS-process concurrency):** PASS (`ALL_44C_PG16_SQL_AND_CONCURRENCY_TESTS_PASSED`)
- **Remaining Local Runtime Blocker:** Docker Desktop & Deno CLI remain absent on the workstation, so live Deno/Edge Gateway HTTP execution awaits Docker + Deno installation.

**Final Recommendation:** **CONDITIONAL PASS**

---

## 1. Remediation Summary by Audit Finding

### F-01 [HIGH] — Trusted Gateway IP Extraction & Secondary Phone Rate-Limit Bucket
- **Supabase Gateway Research:** Supabase managed Edge Functions run behind Cloudflare + Envoy API Gateway. Cloudflare overwrites `cf-connecting-ip` at the edge with the connecting client IP (preventing external client spoofing); `x-real-ip` may be set by the upstream gateway, whereas `x-forwarded-for` can contain client-prepended leftmost entries and unverified proxy hops.
- **Fix Implemented:**
  - Updated `deriveRateLimitBucketKey(req)` in [inquirySubmission.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/inquirySubmission.ts#L387-L406) to accept **only** syntactically validated IPv4/IPv6 literals from `cf-connecting-ip` (first) or `x-real-ip` (fallback), **completely ignoring `x-forwarded-for`** proxy chains. Returns `null` safely when neither trusted IP header is present (avoiding a shared headerless DoS bucket).
  - Added `derivePhoneRateLimitBucketKey(phone)` (`phone:<sha256_prefix>`) in Edge + SQL fallback in `submit_public_inquiry()` (`0016`), enforcing secondary rate limits on normalized digits without storing raw IP addresses or phone numbers in `private.inquiry_rate_limits`.
- **Anti-Abuse Evaluation (Turnstile):** Cloudflare Turnstile remains the recommended UI anti-bot layer prior to high-volume public promotion; deferred until a Turnstile verification endpoint/widget architecture is approved cleanly without breaking headless API tests.

### F-02 [HIGH] — Canonical SHA-256 Payload Binding, Expiration & Rate-Limit Charging
- **Migration [0016](file:///c:/webdevelopement/theartist/supabase/migrations/0016_inquiry_security_remediation.sql):** Added `idempotency_payload_hash` and `idempotency_expires_at` (default TTL `86400s` / `24h`, configurable via `p_idempotency_ttl_seconds`) to `public.customer_inquiries`.
- **SQL & Edge Behavior:**
  - `submit_public_inquiry()` computes canonical `encode(sha256(convert_to(..., 'UTF8')), 'hex')` in PostgreSQL over `(name, phoneDigits, email, inquiryType, artworkId, subject, message, medium, requestedWidth, requestedHeight, source, framingSnapshot, estimatedTotalPaise)`.
  - Uses transaction-scoped advisory lock (`pg_advisory_xact_lock(hashtext('sids_artverse_idem'), hashtext(v_idem_key))`) + `FOR UPDATE` so parallel identical submissions commit **1** inquiry row (`deduplicated = false` then `true`).
  - Reusing an existing `idempotency_key` with a **different payload** or after `idempotency_expires_at` raises `P0003` (`IDEMPOTENCY_CONFLICT` / `IDEMPOTENCY_EXPIRED`), mapped in `inquirySubmission.ts` to **HTTP `409`, `code: 'IDEMPOTENCY_CONFLICT'`** without returning hashes or customer PII.
  - Added `public.consume_inquiry_rate_limit(...)` (`service_role` only) called cleanly on `400` validation failures and `409` conflicts so invalid/conflicting probes commit rate-limit increments independently of rolled-back writes.

### F-03 [HIGH] — Advisory Lock Eliminating Concurrent Guest Customer Creation Race
- **Migration [0016](file:///c:/webdevelopement/theartist/supabase/migrations/0016_inquiry_security_remediation.sql):** Acquires 64-bit transaction-scoped advisory lock `pg_advisory_xact_lock(hashtext('sids_artverse_guest_phone'), hashtext(v_phone_digits))` *before* checking `public.customers WHERE auth_user_id IS NULL AND regexp_replace(...) = v_phone_digits`.
- Preserves strict `auth_user_id IS NULL` isolation so registered collector accounts are never linked or altered by unverified guest submissions (`CRM-02` preserved).
- Verified via **4 simultaneous `psql.exe` OS processes** executing concurrently: all 4 inquiries linked to **1** shared guest `customers.id`.

### F-04 [MEDIUM] — Bounded Non-Blocking Cleanup for `private.inquiry_rate_limits`
- **Design & Retention:** Set retention window to `24 hours` (`p_retention_seconds = 86400`, clamped `>= 3600` seconds and `>= window_seconds`), ensuring active rate-limit windows (`900s`) are never removed prematurely.
- **Implementation:** Added index `inquiry_rate_limits_last_sub_idx (last_submission_at ASC)` and `private.cleanup_stale_inquiry_rate_limits(p_retention_seconds, p_batch_limit)` using `ORDER BY last_submission_at ASC LIMIT ... FOR UPDATE SKIP LOCKED`. Executed opportunistically inside `consume_inquiry_rate_limit(..., 50)` so cleanup never blocks concurrent submissions and requires zero hosted `pg_cron` dependency (verified in `07_phase44c_inquiry_remediation_tests.sql`, `REM-11`..`REM-13`).

### F-05 [MEDIUM] — Database-Level Validation Bounds
- **Migration [0016](file:///c:/webdevelopement/theartist/supabase/migrations/0016_inquiry_security_remediation.sql):** Added direct `CHECK` constraints AND matching validation inside `public.submit_public_inquiry()`:
  - `subject <= 200` chars
  - `message <= 4000` chars (non-empty)
  - `medium_request <= 120` chars
  - `pg_column_size(configuration_snapshot) <= 16384` (16 KB)
  - `idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'`
- Verified independently by negative SQL assertions `REM-01` through `REM-05` bypassing Edge runtime completely.

### F-06 [MEDIUM] — Streaming `32 KiB` Request Body Ceiling (`submit-inquiry`)
- **Edge Function ([submit-inquiry/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/submit-inquiry/index.ts)):**
  - Enforces `MAX_INQUIRY_REQUEST_BYTES = 32768` (`32 KiB`).
  - Validates `Content-Length` syntax (`400 INVALID_CONTENT_LENGTH`) and rejects `> 32768` early (`413 PAYLOAD_TOO_LARGE`).
  - Streams `req.body.getReader()` chunk-by-chunk, cancelling and returning `413 PAYLOAD_TOO_LARGE` immediately if cumulative wire bytes exceed `32 KiB` even when `Content-Length` is missing or spoofed low.
  - Decodes strictly with `TextDecoder('utf-8', { fatal: true })`, maps invalid/empty JSON to `400 INVALID_JSON`, and charges the rate limiter on malformed JSON attempts.

---

## 2. Verification & Test Matrix

### TypeScript, Mocked Vitest & Vite Build (`task-887`)
- `npx tsc --noEmit`: **PASS** (`exit 0`)
- `npm test` (`vitest run` — *mocked Edge RPC / mocked provider UI environment*): **PASS** (`9` files, **`100/100` passed**):
  - [inquirySecurityAudit.test.ts](file:///c:/webdevelopement/theartist/src/utils/__tests__/inquirySecurityAudit.test.ts): **4/4 passed** (spoofed `X-Forwarded-For` proxy-chain immunity, missing IP safety + phone bucket throttling, `409 IDEMPOTENCY_CONFLICT` without PII/hash leakage, invalid-probe rate-limit charging, `32 KiB` `Content-Length` + streaming `413` caps, malformed `Content-Length`/`JSON`, forbidden fields, and `500` DB secret redaction).
  - [inquiryCrm.test.tsx](file:///c:/webdevelopement/theartist/src/utils/__tests__/inquiryCrm.test.tsx): **7/7 passed**.
  - Remaining 7 suites (`audit`, `foundation`, `supabaseEdgeRuntime`, `supabaseStorageSecurity`, `supabaseRepositories`, `repositories`, `uiIntegration`): **89/89 passed**.
- `npm run build` (`tsc -b && vite build`): **PASS** (`2868` modules transformed, `1.30s`, `exit 0`).

### Isolated Local PostgreSQL `16.11` & Multi-Process Concurrency (`task-906`) — *Real Database Engine*
Executed on an isolated local PostgreSQL `16.11` cluster with [00_supabase_local_shim.sql](file:///c:/webdevelopement/theartist/supabase/tests/00_supabase_local_shim.sql):
- **Migrations `0001`–`0016`:** Applied cleanly (`exit 0`).
- [01_constraints_and_inventory_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/01_constraints_and_inventory_tests.sql): **PASS** (`CONSTRAINT_AND_INVENTORY_TESTS_PASSED`)
- [02_negative_rls_security_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/02_negative_rls_security_tests.sql): **PASS** (`NEGATIVE_RLS_SECURITY_TESTS_PASSED`)
- [04_phase43c1_security_remediation_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/04_phase43c1_security_remediation_tests.sql): **PASS** (`PHASE_43C1_SECURITY_REMEDIATION_TESTS_PASSED`)
- [05_phase43d2_storage_setup_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/05_phase43d2_storage_setup_tests.sql): **PASS** (`PHASE_43D2_STORAGE_SETUP_TESTS_PASSED`)
- [06_phase44a_inquiry_crm_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/06_phase44a_inquiry_crm_tests.sql): **PASS** (`PHASE_44A_INQUIRY_CRM_TESTS_PASSED` — updated `CRM-03` retry fixture to include identical framing arguments matching F-02 digest enforcement)
- [07_phase44c_inquiry_remediation_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/07_phase44c_inquiry_remediation_tests.sql): **PASS** (`PHASE_44C_INQUIRY_REMEDIATION_TESTS_PASSED`)
- **4-Way Parallel OS Process Concurrency Tests (`psql.exe`):**
  - **Guest Phone Race (4 simultaneous connections):** Created **1** guest `customers` row (`cc43f234-a237-413a-b061-7faf1409bba5`) shared across all 4 inquiries (`CONC-01`, `CONC-02` PASSED).
  - **Shared Idempotency Race (4 simultaneous connections):** Created **1** inquiry (`e5567fea-b7e7-4707-a533-a14dd16e58cb`), returning `1` `deduplicated = f` and `3` `deduplicated = t` (`CONC-03` PASSED).

---

## 3. Remaining Deployment Blockers

1. **Deno & Docker Desktop Absent Locally:** `deno check`, `supabase start`, and live Deno Edge Runtime HTTP tests against Supabase's Cloudflare/gateway headers remain unverified until Docker Desktop + Deno CLI are installed.
2. **Staging Deployment Prerequisites (For Future Authorized Phase):**
   - Deploy migrations `0014`, `0015`, and `0016` via `supabase db push` in order.
   - Deploy `submit-inquiry` Edge Function with strict `ALLOWED_ORIGIN`.
   - Gate `/admin` behind authenticated `authService` admin checks before switching `VITE_DATA_PROVIDER=supabase`.

**Final Status: CONDITIONAL PASS** — All F-01..F-06 remediations implemented locally, proven under mocked Vitest (`100/100`), real PG `16.11` SQL suites (`01, 02, 04, 05, 06, 07`), and parallel multi-session PostgreSQL concurrency tests; live Deno Edge Runtime execution awaits workstation Docker + Deno setup.
