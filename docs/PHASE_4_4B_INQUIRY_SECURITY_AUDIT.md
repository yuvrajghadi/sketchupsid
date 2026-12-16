# Phase 4.4B — Inquiry Submission Security & Concurrency Audit

**Project:** Sid's Artverse  
**Workspace:** `C:\webdevelopement\theartist\`  
**Audit Date:** December 15, 2026  
**Audit Scope:** Independent read-only security and concurrency review of Phase 4.4A (`0015_inquiry_crm_security_and_submission.sql`, `submit-inquiry/index.ts`, `inquirySubmission.ts`, `edgeRuntime.ts`) plus adversarial verification tests. *(No production SQL or Edge Function code was modified during this audit.)*

---

## Executive Summary

The core PostgreSQL fail-closed authorization model (`REVOKE DELETE`, command-specific `is_artist_admin()` policies, `service_role`-only `submit_public_inquiry()`, `SET search_path = public, private, pg_temp`, guest `auth_user_id IS NULL` isolation, and sanitized HTTP error responses) is **structurally sound**.

However, this audit identified **3 High-severity**, **3 Medium-severity**, and **1 Low-severity** findings that should be remediated before deploying migration `0015` and `submit-inquiry` to hosted staging:

1. **HIGH — Client-spoofable leftmost `X-Forwarded-For` header bypasses rate limiting** (and missing headers collapse all anonymous callers into a single global bucket).
2. **HIGH — Idempotency key is not bound to a canonical payload hash or expiry**, allowing conflicting payloads under the same key to silently return `200` and omitting brute-force throttling on mismatch probes.
3. **HIGH — Concurrent first-time guest submissions from the same phone number can race and insert duplicate guest `customers` rows** under `READ COMMITTED`.

**Overall Audit Recommendation:** **CONDITIONAL PASS (Remediation recommended before staging deployment of `0015` / `submit-inquiry`).**

---

## 1. Findings by Severity

### High Severity

#### F-01 [HIGH]: Rate Limiter Trusts Spoofable Leftmost `X-Forwarded-For` IP Header
- **Evidence:** [inquirySubmission.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/inquirySubmission.ts#L376-L386) (`deriveRateLimitBucketKey`):
  ```ts
  const forwarded = req.headers.get('x-forwarded-for');
  const realIp = req.headers.get('x-real-ip') ?? req.headers.get('cf-connecting-ip');
  const rawIp = forwarded ? forwarded.split(',')[0].trim() : (realIp?.trim() || 'anonymous-client');
  ```
- **Risk:** An attacker can supply arbitrary spoofed `X-Forwarded-For: 1.2.3.x` headers on every request, rotating `bucket_key` infinitely to bypass the `5 / 15 min` rate limit (verified by [inquirySecurityAudit.test.ts](file:///c:/webdevelopement/theartist/src/utils/__tests__/inquirySecurityAudit.test.ts#L129-L143)). Conversely, if all IP headers are omitted, `'anonymous-client'` forces all headerless requests into one shared bucket (DoS amplification).
- **Recommended Fix:**
  1. Never trust the leftmost client-supplied `x-forwarded-for` token. Prefer trusted edge headers (`cf-connecting-ip` first, then `x-real-ip`, or only the rightmost proxy-appended IP in `x-forwarded-for`).
  2. Enforce a secondary server-side rate-limit bucket by normalized phone digest (`phone:<sha256(digits)>`) inside `submit_public_inquiry` so rotating proxies/IPs cannot flood the same target or spam endlessly.
  3. Require a valid bot-verification token (e.g., Cloudflare Turnstile) before accepting unauthenticated submissions in production.

#### F-02 [HIGH]: Idempotency Key Not Bound to Payload Digest or Expiry
- **Evidence:** [0015_inquiry_crm_security_and_submission.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0015_inquiry_crm_security_and_submission.sql#L118-L143) (`submit_public_inquiry()`): checks `WHERE ci.idempotency_key = v_idem_key` before validation/rate-limiting and returns `deduplicated = TRUE` without verifying that the request payload matches the original request.
- **Risk:**
  1. Sending `idempotencyKey = "same-key-1234"` with Payload B returns Payload A's inquiry (`200`) rather than failing with `409 IDEMPOTENCY_CONFLICT`.
  2. Keys have no expiration window (`created_at` TTL) and bypass rate limits on replay, allowing unauthenticated guesswork/probing of predictable `idempotencyKey` strings (`INQUIRY` ID/status metadata disclosure).
- **Recommended Fix:**
  1. Add `idempotency_payload_hash TEXT NULL` to `public.customer_inquiries`. Compute a deterministic SHA-256 hash in `submit-inquiry` (and verify inside SQL) over canonical `(phoneDigits, inquiryType, artworkId, message, framingSnapshot)`.
  2. If `idempotency_key` matches an existing row within TTL (e.g., 24 hours) and the payload hash **matches**, return `200 deduplicated: true`; if the hash **differs**, raise `P0003` (`409 IDEMPOTENCY_CONFLICT`) and count the request against the rate limiter.

#### F-03 [HIGH]: Concurrent First-Time Guest Customer Creation Race Condition
- **Evidence:** [0015_inquiry_crm_security_and_submission.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0015_inquiry_crm_security_and_submission.sql#L234-L252): uses `SELECT ... FROM public.customers WHERE auth_user_id IS NULL AND regexp_replace(phone, '[^0-9]', '', 'g') = v_phone_digits ... FOR UPDATE`, followed by `INSERT` when `NOT FOUND`.
- **Risk:** Under PostgreSQL `READ COMMITTED`, `SELECT ... FOR UPDATE` acquires zero row locks when no matching guest row exists yet. Two concurrent first-time submissions with the same phone number both observe `NOT FOUND` and insert duplicate `public.customers` rows. Additionally, reusing an existing guest row silently overwrites `NULL` `email` even if two distinct callers happened to mistype/share a number.
- **Recommended Fix:** Acquire `PERFORM pg_advisory_xact_lock(hashtext('guest_phone:' || v_phone_digits));` before Step 5 (`SELECT ... INSERT`), or enforce a partial unique expression index if single-row-per-guest-phone is approved after checking existing data.

---

### Medium Severity

#### F-04 [MEDIUM]: Unbounded Growth in `private.inquiry_rate_limits`
- **Evidence:** [0015_inquiry_crm_security_and_submission.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0015_inquiry_crm_security_and_submission.sql#L53-L61): inserts one permanent row per unique `bucket_key` without any TTL purge or scheduled cleanup.
- **Risk:** Sustained probing with varying bucket keys grows `private.inquiry_rate_limits` indefinitely.
- **Recommended Fix:** Add an index on `last_submission_at` and either clean up a small bounded batch (`ctid IN (SELECT ctid FROM private.inquiry_rate_limits WHERE last_submission_at < NOW() - interval '24 hours' LIMIT 100)`) opportunistically inside `submit_public_inquiry()` or schedule cleanup via `pg_cron`.

#### F-05 [MEDIUM]: Missing Length & Size Guards Directly Inside `submit_public_inquiry()` RPC
- **Evidence:** [inquirySubmission.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/inquirySubmission.ts#L92-L108) enforces `subject <= 200`, `message <= 4000`, `mediumRequest <= 120`, and `idempotencyKey` character allowlist (`IDEMPOTENCY_REGEX`), whereas SQL `submit_public_inquiry()` in [0015](file:///c:/webdevelopement/theartist/supabase/migrations/0015_inquiry_crm_security_and_submission.sql#L145-L185) only checks `full_name`, `phone`, `email`, `idempotency_key <= 128`, and non-empty `message`.
- **Risk:** Defense-in-depth gap if `submit_public_inquiry()` is ever called from another server workflow or script with oversized strings or bloated `p_framing_snapshot` JSONB (`> 16 KB`). Also note client-submitted `totalPriceINR` is stored as `estimated_total_paise` without server-side catalogue price recomputation (acceptable only as an advisory inquiry estimate, never for checkout pricing).
- **Recommended Fix:** Enforce `char_length(v_subject) <= 200`, `char_length(v_message) <= 4000`, `char_length(v_medium) <= 120`, `pg_column_size(p_framing_snapshot) <= 16384`, and `v_idem_key ~ '^[A-Za-z0-9._:-]{8,128}$'` inside `submit_public_inquiry()`.

#### F-06 [MEDIUM]: Missing Request Body Byte Ceiling in `handleSubmitInquiryRequest`
- **Evidence:** [submit-inquiry/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/submit-inquiry/index.ts#L50-L60) calls `await req.json()` directly without checking `Content-Length` or payload byte size.
- **Risk:** Large JSON payloads could consume unnecessary Edge isolate CPU/memory before rejection.
- **Recommended Fix:** Reject `Content-Length > 32768` (32 KiB) and parsed body text `> 32768` bytes with HTTP `413 PAYLOAD_TOO_LARGE` prior to `JSON.parse`.

---

### Low Severity & Verified Clean Areas

#### F-07 [LOW / Hygiene]: `0010` `GRANT DELETE` on `public.customers` & PostgREST Query Hygiene
- Confirmed [0015](file:///c:/webdevelopement/theartist/supabase/migrations/0015_inquiry_crm_security_and_submission.sql#L7-L31) properly revoked `DELETE` on `customer_inquiries` and `inquiry_framing_configs`, replaced `customer_inquiries_admin_all` (`FOR ALL`) with explicit `SELECT`, `INSERT`, and `UPDATE` policies (`is_artist_admin()`), and kept `inquiry_framing_configs` `SELECT`-only for `authenticated`.
- Confirmed `public.submit_public_inquiry` uses `SECURITY DEFINER`, `SET search_path = public, private, pg_temp`, and grants `EXECUTE` strictly to `service_role` (revoked from `PUBLIC`, `anon`, `authenticated`).
- Confirmed guest customer linking checks `c.auth_user_id IS NULL` so authenticated collector accounts cannot be overwritten or merged by guest inquiries (`CRM-02` verified on PG `16.11`).
- Confirmed **zero error/PII leakage**: [submit-inquiry/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/submit-inquiry/index.ts) logs zero PII and [inquirySubmission.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/inquirySubmission.ts#L422-L450) masks internal PostgreSQL/connection errors behind generic safe messages (`INQUIRY_PERSISTENCE_FAILED` / `INVALID_INQUIRY_DATA`), verified by adversarial test in [inquirySecurityAudit.test.ts](file:///c:/webdevelopement/theartist/src/utils/__tests__/inquirySecurityAudit.test.ts#L102-L127).
- Minor note for future hardening: [0010_rls_policies.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0010_rls_policies.sql#L62-L64) still grants `DELETE` on `public.customers` for admins (`customers_admin_all`), though order foreign keys (`ON DELETE RESTRICT`) already protect buyers with orders.

---

## 2. Adversarial & Regression Test Results

### Vitest & Build Verification (`task-847`) — *Mocked Edge RPC / UI Environment*
- `npx tsc --noEmit`: **PASS** (`exit 0`)
- `npm test` (`vitest run`): **PASS** (`9` files, **`101/101` passed**):
  - [inquirySecurityAudit.test.ts](file:///c:/webdevelopement/theartist/src/utils/__tests__/inquirySecurityAudit.test.ts): **5/5 passed** (method/content-type/array-JSON rejection, untrusted CORS non-reflection, all 11 camelCase/snake_case forbidden admin fields, negative/corrupt framing prices & emails/idempotency validation, Postgres credential/PII redaction in `500` error bodies, and PoC confirmation of `F-01` leftmost `X-Forwarded-For` header sensitivity).
  - [inquiryCrm.test.tsx](file:///c:/webdevelopement/theartist/src/utils/__tests__/inquiryCrm.test.tsx): **7/7 passed** *(mocked RPC & mocked provider)*.
  - All prior 7 suites (`foundation`, `audit`, `supabaseEdgeRuntime`, `supabaseStorageSecurity`, `supabaseRepositories`, `repositories`, `uiIntegration`): **89/89 passed**.
- `npm run build` (`tsc -b && vite build`): **PASS** (`2868` modules, `1.19s`, `exit 0`).

### Isolated Local PostgreSQL `16.11` Verification (`task-851`) — *Real Database Engine (`00_supabase_local_shim.sql`)*
- Migrations `0001`–`0015` applied cleanly (`exit 0`).
- [01_constraints_and_inventory_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/01_constraints_and_inventory_tests.sql): **PASS** (`CONSTRAINT_AND_INVENTORY_TESTS_PASSED`)
- [02_negative_rls_security_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/02_negative_rls_security_tests.sql): **PASS** (`NEGATIVE_RLS_SECURITY_TESTS_PASSED`)
- [04_phase43c1_security_remediation_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/04_phase43c1_security_remediation_tests.sql): **PASS** (`PHASE_43C1_SECURITY_REMEDIATION_TESTS_PASSED`)
- [05_phase43d2_storage_setup_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/05_phase43d2_storage_setup_tests.sql): **PASS** (`PHASE_43D2_STORAGE_SETUP_TESTS_PASSED`)
- [06_phase44a_inquiry_crm_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/06_phase44a_inquiry_crm_tests.sql): **PASS** (`PHASE_44A_INQUIRY_CRM_TESTS_PASSED`)

---

## 3. Deployment Blockers

1. **Must Fix Before Staging `0015` & `submit-inquiry` Deployment:** Remediate findings **F-01** (trusted proxy IP extraction + secondary phone rate-limit bucket), **F-02** (payload hash binding & `409 IDEMPOTENCY_CONFLICT` + expiry on `idempotency_key`), and **F-03** (`pg_advisory_xact_lock` serializing concurrent guest customer creation), plus **F-04/F-05/F-06** hardening.
2. **Workstation Runtime Blocker:** Docker Desktop and Deno CLI are not installed locally, so live `deno check`, `supabase functions serve`, and multi-connection PostgreSQL concurrency tests against Deno Edge Runtime remain unverified.
3. **Production Launch Controls:** Configure `ALLOWED_ORIGIN` strictly for `submit-inquiry`, protect `/admin` behind `authService` before enabling `VITE_DATA_PROVIDER=supabase`, and evaluate Cloudflare Turnstile / CAPTCHA for public bot defense.

---

**Final Audit Status:** **CONDITIONAL PASS** — RLS isolation, `REVOKE DELETE`, `service_role`-only RPC, and error/PII redaction are verified cleanly; remediate **F-01 through F-06** before deploying `0015` and `submit-inquiry` to staging.
