# Phase 4.4D — Independent Inquiry Security Review

**Project:** Sid's Artverse  
**Workspace:** `C:\webdevelopement\theartist\`  
**Date:** December 16, 2026  
**Scope:** Independent, read-only security and concurrency review of the Phase 4.4C inquiry remediation ([0015](file:///c:/webdevelopement/theartist/supabase/migrations/0015_inquiry_crm_security_and_submission.sql), [0016](file:///c:/webdevelopement/theartist/supabase/migrations/0016_inquiry_security_remediation.sql), [inquirySubmission.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/inquirySubmission.ts), [submit-inquiry/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/submit-inquiry/index.ts), [edgeRuntime.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/edgeRuntime.ts), frontend forms, and repository integration). No application source code, SQL migrations, hosted Supabase state, or Git commits were modified.

---

## Executive Verdict

**Verdict: CONDITIONAL PASS**

The primary Phase 4.4C security controls—strict `service_role`-only RPC boundaries, fail-closed `customer_inquiries` / `inquiry_framing_configs` RLS with `REVOKE DELETE`, SHA-256 idempotency payload binding (`409 IDEMPOTENCY_CONFLICT`) + TTL expiry, transaction-scoped advisory locks eliminating guest customer creation races (`auth_user_id IS NULL`), bounded `SKIP LOCKED` rate-limit cleanup, `cf-connecting-ip` priority over spoofable `x-forwarded-for`, and chunk-streamed `32 KiB` (`413`) body enforcement—**passed independent code inspection and real PostgreSQL `16.11` single-process and parallel concurrency testing**.

However, independent testing and static review identified **2 new Medium-severity defects**, **3 Low-severity defense-in-depth findings**, and **unverified live Deno / Supabase Cloudflare gateway runtime behavior** (Docker Desktop and Deno CLI are not installed locally).

---

## 1. Finding-by-Finding Independent Verification (`F-01`–`F-06`)

| ID | Finding | Independent Verdict | Verified Evidence & Residual Gaps |
| --- | --- | --- | --- |
| **F-01** | Trusted IP Headers & Secondary Phone Bucket | **PARTIAL / CONDITIONAL PASS** *(see **NEW-01**)* | Official Supabase/Cloudflare docs confirm `cf-connecting-ip` is overwritten at Cloudflare's edge and is non-spoofable from external clients on managed Supabase Cloud; `x-forwarded-for` leftmost entries are client-spoofable and are now ignored ([inquirySubmission.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/inquirySubmission.ts#L413-L423)). Missing IP safely returns `null` (no shared anonymous DoS bucket), and secondary SHA-256 phone bucketing (`phone:<hash>`) works without storing raw IPs or phone numbers (`REM-09`, `REM-10`). **Residual gap:** fallback to `x-real-ip` (`lines 418-421`) is proxy-dependent and spoofable whenever `cf-connecting-ip` is absent; missing IP + rotating fake phone numbers bypasses rate limits; Turnstile CAPTCHA remains unimplemented; live Cloudflare headers cannot be verified locally. |
| **F-02** | Idempotency Digest Binding & Expiry | **VERIFIED PASS** | [0016](file:///c:/webdevelopement/theartist/supabase/migrations/0016_inquiry_security_remediation.sql#L289-L339) hashes canonical `(name, phoneDigits, email, inquiryType, artworkId, subject, message, medium, width, height, source, framing_snapshot::text, estimated_total_paise)` under `pg_advisory_xact_lock` + `FOR UPDATE`. Same-key different payloads and expired keys raise `P0003` -> HTTP `409 IDEMPOTENCY_CONFLICT` ([inquirySubmission.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/inquirySubmission.ts#L530-L546)) and charge `consume_inquiry_rate_limit` without leaking hashes or PII. Verified under both 4-way identical and 2-way conflicting parallel PG16 processes (`task-1061`). Minor note: `concat_ws('\|', ...)` could theoretically allow boundary-shift ambiguity across text fields; `jsonb_build_array(...)::text` is cleaner. |
| **F-03** | Guest Customer Concurrency | **VERIFIED PASS** | [0016](file:///c:/webdevelopement/theartist/supabase/migrations/0016_inquiry_security_remediation.sql#L369-L389) acquires transaction-scoped `pg_advisory_xact_lock(hashtext('sids_artverse_guest_phone'), hashtext(v_phone_digits))` prior to `SELECT ... WHERE c.auth_user_id IS NULL ... FOR UPDATE`. 32-bit `hashtext` collisions only serialize lock waiters harmlessly; exact `regexp_replace` checks prevent cross-customer merges, and `CRM-02` confirms registered `auth_user_id` accounts are untouched. 4-way parallel PG16 execution (`task-1061`) created `1` customer and `4` inquiries. |
| **F-04** | Rate-Limit Cleanup | **VERIFIED PASS** | [0016](file:///c:/webdevelopement/theartist/supabase/migrations/0016_inquiry_security_remediation.sql#L93-L118) adds `inquiry_rate_limits_last_sub_idx` and `private.cleanup_stale_inquiry_rate_limits` with `LIMIT` (`50` per call), `FOR UPDATE SKIP LOCKED`, and `v_retention >= 3600` (`86400s` default vs `<= 86400s` window). `REM-11`..`REM-13` confirm active buckets remain intact. Minor note: clamp `p_retention_seconds >= p_rate_limit_window_seconds` inside `consume_inquiry_rate_limit` (`line 134`) for direct SQL callers. |
| **F-05** | Database Validation Bounds | **PARTIAL PASS** *(see **NEW-04**)* | Table `CHECK` constraints ([0016](file:///c:/webdevelopement/theartist/supabase/migrations/0016_inquiry_security_remediation.sql#L22-L37)) and `submit_public_inquiry` (`lines 224-282`) enforce `subject <= 200`, `message <= 4000`, `medium_request <= 120`, `pg_column_size(configuration_snapshot) <= 16384`, and `idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'` (`REM-01`..`REM-05`). **SQL edge cases found in PG16 probes (`task-1041`):** `NULL` `p_inquiry_type` / `p_source` bypasses `NOT IN` 3-valued logic to hit `23502`, and non-object JSONB (`["bad","array"]`) is accepted (`ARRAY_SNAPSHOT_ACCEPTED=true`). |
| **F-06** | Streaming `32 KiB` Request Body Limit | **VERIFIED IN STATIC/MOCKED TESTS** | `readBoundedJsonBody` ([submit-inquiry/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/submit-inquiry/index.ts#L41-L122)) rejects malformed `Content-Length` (`400`) and `> 32768` (`413`) before body read, reads `req.body.getReader()` chunk-by-chunk calling `reader.cancel()` immediately past `32768` bytes, rejects `0`-byte bodies (`400`), decodes with `TextDecoder('utf-8', { fatal: true })`, parses JSON (`400`), and charges rate limit on `INVALID_JSON` (`lines 180-187`). Live Deno `ReadableStream` behavior remains unverified without Deno. |

---

## 2. New Findings Identified in Phase 4.4D

### Medium Severity

#### NEW-01 [MEDIUM] — `x-real-ip` Fallback & Unthrottled `404 ARTWORK_NOT_FOUND` UUID Probing
- **Evidence:**
  1. [inquirySubmission.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/inquirySubmission.ts#L413-L423): falls back to `x-real-ip` whenever `cf-connecting-ip` is absent; when both are absent (`rateLimitKey = null`), `consume_inquiry_rate_limit` skips IP tracking (`0016:136-142`) and attackers rotating arbitrary phone digits receive unlimited submissions. Additionally `IPV6_REGEX` (`line 12`) excludes IPv4-mapped IPv6 (`::ffff:192.0.2.1`) and matches invalid colon runs like `:::`.
  2. [0016](file:///c:/webdevelopement/theartist/supabase/migrations/0016_inquiry_security_remediation.sql#L341-L362) & [inquirySubmission.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/inquirySubmission.ts#L547-L553): `submit_public_inquiry()` calls `consume_inquiry_rate_limit` before `SELECT ... FROM public.artworks WHERE id = p_artwork_id AND is_archived = FALSE`, then raises `P0002` (`ARTWORK_NOT_FOUND`). PostgreSQL rolls back the rate-limit increment on `P0002`, and `inquirySubmission.ts` returns `404` **without** calling `chargeInquiryRateLimit()`.
- **Impact:** Attackers can probe valid vs archived/missing artwork UUIDs via `submit-inquiry` without consuming IP/phone rate-limit quota, and requests lacking `cf-connecting-ip` can bypass IP rate limiting via spoofed `x-real-ip` or rotating phone numbers.
- **Recommended Fix:** Reject or avoid trusting `x-real-ip` in production unless behind a verified gateway override, and invoke `chargeInquiryRateLimit()` on `P0002` (`ARTWORK_NOT_FOUND`) in `inquirySubmission.ts`. Evaluate Cloudflare Turnstile before production launch.

#### NEW-02 [MEDIUM] — Raw Exception Message Exposure in `errorToResponse()` Fallback
- **Evidence:** [edgeRuntime.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/edgeRuntime.ts#L62-L68) called at [submit-inquiry/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/submit-inquiry/index.ts#L216):
  ```ts
  const message = err instanceof Error ? err.message : 'Unexpected server error.';
  return jsonResponse({ error: message, code: 'UNEXPECTED_ERROR' }, 500, corsHeaders);
  ```
- **Impact:** While `submitPublicInquiryWorkflow` handles `{ data, error }` RPC objects safely behind `INQUIRY_PERSISTENCE_FAILED`, any uncaught thrown `Error` (e.g., `serviceClient.rpc` fetch exception, `chargeInquiryRateLimit` transport failure, or WebCrypto/runtime failure) exposes raw `err.message` directly to public HTTP clients in a `500` JSON body.
- **Recommended Fix:** Return a generic client-safe message (`'Unexpected server error.'`) from `errorToResponse()` for non-domain `500` errors while keeping detailed diagnostics server-side without PII.

### Low Severity

#### NEW-03 [LOW] — Unauthenticated Phone-Bucket Griefing (`429` Lockout on Victim Phone Numbers)
- **Evidence:** [inquirySubmission.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/inquirySubmission.ts#L484-L493) calls `chargeInquiryRateLimit` using `tryExtractPhoneFromRaw(rawPayload)` even on failing `400` validation requests (e.g., empty `customerName` or `FORBIDDEN_FIELDS`).
- **Impact:** Sending 5 malformed `400` requests containing a victim's phone number exhausts `phone:<hash>` for `15` minutes across all IPs, temporarily blocking legitimate inquiries from that visitor.
- **Recommended Fix:** Separate phone-bucket limits from IP limits (e.g., allow a higher burst threshold for `phone:<hash>` or composite `ip+phone` bucketing) so invalid probes charge the IP bucket primarily.

#### NEW-04 [LOW] — Incomplete `REVOKE` on `private.*` Functions & Direct SQL Input Edge Cases
- **Evidence (Directly Verified on PostgreSQL `16.11`, `task-1041` & `task-1061`):**
  1. `has_schema_privilege('authenticated', 'private', 'USAGE') = true` (inherited from `0013` because [0015](file:///c:/webdevelopement/theartist/supabase/migrations/0015_inquiry_crm_security_and_submission.sql#L42) only revoked `PUBLIC, anon`, omitting `authenticated`) and `has_function_privilege('authenticated', 'private.cleanup_stale_inquiry_rate_limits(integer, integer)', 'EXECUTE') = true` & `private.apply_rate_limit_bucket` = `true` ([0016](file:///c:/webdevelopement/theartist/supabase/migrations/0016_inquiry_security_remediation.sql#L44-L118)). Privilege escalation does **not** occur because `AUTH_PRIVATE_TBL = false` and `AUTH_DIRECT_CLEANUP_BLOCKED_ON_TABLE = true` (`insufficient_privilege` on `private.inquiry_rate_limits`), so this is least-privilege hygiene. Also `submit_public_inquiry` (`0016:198`) lists `public, private` before `pg_catalog`.
  2. `submit_public_inquiry(p_inquiry_type => NULL)` and `(p_source => NULL)` skip `NOT IN` checks (`0016:239, 243`) via SQL 3-valued logic and fail at `INSERT` with `23502` (`not_null_violation`) instead of `23514` (`check_violation`).
  3. `submit_public_inquiry(p_framing_snapshot => '["bad","array"]'::jsonb)` succeeded (`ARRAY_SNAPSHOT_ACCEPTED=true`) because `jsonb_typeof(p_framing_snapshot) = 'object'` is not checked in SQL (`0016:36-37, 265`).
- **Recommended Fix:** Add `REVOKE ALL ON FUNCTION private.apply_rate_limit_bucket(...)`, `private.cleanup_stale_inquiry_rate_limits(...)` from `PUBLIC, anon, authenticated`; use `IS NULL OR ... NOT IN` and `jsonb_typeof(...) = 'object'` in SQL; place `pg_catalog` first in `search_path`.

#### NEW-05 [LOW / INFO] — Client Retry UX on `409`, `413` Error Mapping, & Deployment Defaults
- **Evidence:**
  - [supabaseCoreRepositories.ts](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts#L699): maps `400/415/422` to validation errors, leaving `413 PAYLOAD_TOO_LARGE` mapped to `UNEXPECTED`.
  - [InquiryModal.tsx](file:///c:/webdevelopement/theartist/src/components/quotation/InquiryModal.tsx#L209-L225) & [CommissionPage.tsx](file:///c:/webdevelopement/theartist/src/pages/CommissionPage.tsx#L110-L131): if a submission actually persisted server-side during a network drop and the user edits text before retrying, `submit-inquiry` correctly returns `409 IDEMPOTENCY_CONFLICT`, but the UI reuses `idempotencyKeyRef.current` until modal reopen/refresh.
  - [edgeRuntime.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/edgeRuntime.ts#L36): defaults `ALLOWED_ORIGIN` to `http://localhost:5173` (fails closed for production domains until configured).
  - [supabase/config.toml](file:///c:/webdevelopement/theartist/supabase/config.toml): no `[functions.submit-inquiry]` `verify_jwt` block (defaults to `true`, compatible with `supabase.functions.invoke` anon Bearer header).
  - **No silent `localStorage` fallback:** Verified [provider.ts](file:///c:/webdevelopement/theartist/src/repositories/provider.ts#L99-L117) and [supabaseCoreRepositories.ts](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts#L643-L789) never fall back to `localStorage`; `'local'` remains the explicit default until Supabase activation.

---

## 3. Evidence Classification & Tests Executed

### A. Real PostgreSQL `16.11` Verification (`task-1041`, `task-1061`)
Executed on an isolated disposable PostgreSQL `16.11` cluster with [00_supabase_local_shim.sql](file:///c:/webdevelopement/theartist/supabase/tests/00_supabase_local_shim.sql):
- **Migrations `0001`–`0016`:** Applied cleanly (`exit 0`).
- **SQL Suites:** `01` (`CONSTRAINT_AND_INVENTORY_TESTS_PASSED`), `02` (`NEGATIVE_RLS_SECURITY_TESTS_PASSED`), `04` (`PHASE_43C1_SECURITY_REMEDIATION_TESTS_PASSED`), `05` (`PHASE_43D2_STORAGE_SETUP_TESTS_PASSED`), `06` (`PHASE_44A_INQUIRY_CRM_TESTS_PASSED`), `07` (`PHASE_44C_INQUIRY_REMEDIATION_TESTS_PASSED`) — all **PASS**.
- **Parallel Multi-Session OS Process Concurrency (`psql.exe`, `task-1061`):**
  - **4-way Guest Phone Race:** `CUSTOMERS=1`, `INQUIRIES=4`.
  - **4-way Identical Idempotency Race:** `IDEM_RACE_ROWS=1` (`1` `deduplicated=f`, `3` `deduplicated=t` on `891328f3-f76f-4d3f-945b-be60cf855d99`).
  - **2-way Conflicting Idempotency Race:** Session A committed `0b9d994d-05a0-433b-9ee9-0ff035135cde` (`deduplicated=f`), Session B raised `ERROR: IDEMPOTENCY_CONFLICT`, `CONFLICT_RACE_ROWS=1`.
- **Privilege & Boundary Probes (`task-1041`, `task-1061`):** Confirmed `PRIVATE_SCHEMA_ANON_USAGE=f`, `PRIVATE_SCHEMA_AUTH_USAGE=t`, `AUTH_EXEC_CLEANUP=t`, `AUTH_EXEC_BUCKET=t`, `AUTH_PRIVATE_TBL=f`, `AUTH_DIRECT_CLEANUP_BLOCKED_ON_TABLE=t`, `NULL_INQUIRY_TYPE_SQLSTATE=23502`, `NULL_SOURCE_SQLSTATE=23502`, `ARRAY_SNAPSHOT_ACCEPTED=true`.

### B. Mocked Frontend & Edge Handler Verification (`task-993`)
- `npx tsc --noEmit`: **PASS** (`exit 0`).
- `npm test` (`vitest run` — *mocked `PublicInquiryRpcClient` and mocked repository/UI tests*): **PASS** (`9` files, **`100/100`** passed, including `inquirySecurityAudit.test.ts` `4/4` and `inquiryCrm.test.tsx` `7/7`).
- `npm run build` (`tsc -b && vite build`): **PASS** (`2868` modules, `3.61s`, `exit 0`).

### C. Static Inspection Only
- Checked all [0015](file:///c:/webdevelopement/theartist/supabase/migrations/0015_inquiry_crm_security_and_submission.sql), [0016](file:///c:/webdevelopement/theartist/supabase/migrations/0016_inquiry_security_remediation.sql), [inquirySubmission.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/inquirySubmission.ts), [submit-inquiry/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/submit-inquiry/index.ts), [edgeRuntime.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/edgeRuntime.ts), [supabaseCoreRepositories.ts](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts), [InquiryModal.tsx](file:///c:/webdevelopement/theartist/src/components/quotation/InquiryModal.tsx), [CommissionPage.tsx](file:///c:/webdevelopement/theartist/src/pages/CommissionPage.tsx), [LeadsManager.tsx](file:///c:/webdevelopement/theartist/src/components/admin/LeadsManager.tsx), [AdminPage.tsx](file:///c:/webdevelopement/theartist/src/pages/AdminPage.tsx), and [supabase/config.toml](file:///c:/webdevelopement/theartist/supabase/config.toml).

### D. Unverified Hosted Gateway / Runtime Behavior
- **Docker Desktop and Deno CLI are absent locally**, so `deno check`, `supabase start`, live Deno `ReadableStream` chunking, Supabase Gateway `verify_jwt` enforcement, live Cloudflare `cf-connecting-ip` / `x-real-ip` header injection, and live `ALLOWED_ORIGIN` CORS responses remain unverified at runtime.

---

## 4. Remaining Blockers & Next-Phase Recommendation

1. **Before Staging Deployment of `0015`/`0016` & `submit-inquiry` (Phase 4.4E — Small Targeted Remediation):**
   - **Fix `NEW-01`:** Charge rate limit on `P0002` (`ARTWORK_NOT_FOUND`), narrow/remove client-spoofable `x-real-ip` fallback when Cloudflare `cf-connecting-ip` is absent, and fix IPv6 literal validation.
   - **Fix `NEW-02`:** Mask raw `err.message` in `errorToResponse()` for HTTP `500` responses.
   - **Fix `NEW-03` & `NEW-04`:** Harden phone griefing thresholds, explicitly revoke `EXECUTE` on `private.*` rate-limit functions from `PUBLIC, anon, authenticated`, reject `NULL` `p_inquiry_type`/`p_source` in Step 1 (`check_violation`), require `jsonb_typeof(configuration_snapshot) = 'object'`, and enforce `retention >= window_seconds` inside `consume_inquiry_rate_limit`.
   - **Fix `NEW-05`:** Map `413` cleanly in `SupabaseInquiryRepository` and rotate `idempotencyKeyRef` on `409 Conflict`.
2. **Runtime Verification Blocker:** Install Docker Desktop + Deno CLI (or verify in dedicated staging smoke test after authorization) to test live Edge Runtime + Cloudflare header behavior and `ALLOWED_ORIGIN`, and ensure `/admin` is gated behind `authService` before switching `VITE_DATA_PROVIDER=supabase`.
