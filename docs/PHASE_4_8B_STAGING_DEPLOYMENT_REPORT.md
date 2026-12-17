# Phase 4.8B — Controlled Supabase Staging Deployment Report

**Project:** Sid's Artverse (`theartist`)  
**Phase:** 4.8B — Controlled Supabase Staging Deployment  
**Date (UTC):** 2026-12-17  
**Target Supabase Project Ref:** `medevquytqjeclzzdxzr` (`yuvrajghadi's Project`)  
**Final Verdict:** **FAIL / STOPPED** *(Cleanly halted at Stage D per stopping criteria and explicit user confirmation: Stage A, Stage B, and Stage C succeeded and were verified; Stage D secret configuration, Stage E Edge Function deployment, and Edge Function live HTTP smoke verification were NOT executed due to an unapproved CORS vs. IP-fail-closed conflict.)*

---

## 1. Verified Project Identity

- **Project Ref:** `medevquytqjeclzzdxzr`
- **Project Name:** `yuvrajghadi's Project`
- **Organization ID:** `bhlkrzjsikrmytxbqoaw` (`free` tier; binary backup requirement explicitly waived by user for empty staging)
- **Region:** `ap-southeast-1`
- **Status:** `ACTIVE_HEALTHY`
- **Database Engine:** `PostgreSQL 17.12 on aarch64-unknown-linux-gnu, compiled by gcc (GCC) 15.2.0, 64-bit` (`17.12.0.002`)
- **CLI Version:** `3.6.0`

---

## 2. Stage-by-Stage Execution Summary

| Stage | Scope | Outcome | Details |
| :---: | :--- | :---: | :--- |
| **A** | Pre-deployment identity, dry-run & empty baseline check | **PASS** | Verified `medevquytqjeclzzdxzr`, `0001`–`0013` applied, exact 6 pending migrations (`0014`–`0019`), `0` application rows, `0` Auth users, `0` Storage objects/buckets, `0` Edge Functions. |
| **B** | Apply migrations `0014`–`0019` & verify hosted DB objects | **PASS** | `supabase db push --remote --yes` succeeded (`0` errors). Verified `0001`–`0019` applied, all 24 `public` tables RLS-enabled, both views `security_invoker=true`, CAS trigger, indexes, and grants. |
| **C** | Configure & verify Storage buckets + RLS policy | **PASS** | `0014` created both buckets (`artwork-public`, `artwork-originals`). Created and verified `artwork_public_read` `SELECT` policy on `storage.objects`. |
| **D** | Configure `ALLOWED_ORIGIN` Edge secret | **STOPPED** | Stopped after inspecting `_shared/edgeRuntime.ts` and `_shared/inquirySubmission.ts`: combining `http://localhost:5173` with hosted `SUPABASE_URL` fails closed (`500 SERVER_CONFIG_MISSING`) unless `ENVIRONMENT=development` is added, which weakens `submit-inquiry` client-IP enforcement. User chose to stop deployment here. |
| **E** | Deploy `admin-artwork-media`, `admin-original-signed-url`, `submit-inquiry` | **SKIPPED** | Not deployed (`list_edge_functions` verified `[]`, `0` custom secrets configured). |
| **F** | Safe live HTTP verification | **PARTIAL** | Verified Storage endpoints only (`400` returned for nonexistent canonical object paths under `artwork-public` and `artwork-originals` with `0` objects stored). Live Edge Function HTTP/CORS/auth smoke checks remain unverified (functions not deployed). |
| **G** | Local verification & final report | **PASS** | `npx tsc --noEmit`, `npm test` (`20` files, `162` tests), and `npm run build` passed. Repository and Vercel/checkout/provider config confirmed untouched. |

---

## 3. Applied Migrations (`0001`–`0019`) & Hosted Database Security Verification

Independently verified via `supabase_mcp` (`execute_sql`, `get_advisors`) after `supabase db push --remote --yes`:

- **Applied Migration History (`supabase_migrations.schema_migrations`):** `19` versions (`0001` through `0019`):
  - Newly applied in Phase 4.8B: `0014_artwork_storage_setup`, `0015_inquiry_crm_security_and_submission`, `0016_inquiry_security_remediation`, `0017_inquiry_security_review_remediation`, `0018_artwork_media_idempotency_and_cas`, `0019_artwork_image_version_cas_enforcement`.
- **Tables & Views (`public` + `private`):**
  - `24` `public` base tables — all `24` have `rls_enabled = true`.
  - `2` `public` views (`public_artwork_images`, `public_studio_settings`) — both retain `security_invoker=true`.
  - `2` `private` tables (`private.artwork_upload_idempotency` with `rls_enabled = true`, `private.inquiry_rate_limits`) and `2` `private` sequences (`artwork_upload_idempotency_id_seq`, `inquiry_number_seq`).
- **CAS Enforcement, Triggers & Indexes:**
  - Trigger `trg_enforce_artwork_images_version_cas` (`public.enforce_artwork_images_version_cas()`) active (`enabled = 'O'`) on `public.artwork_images`.
  - Verified indexes: `artwork_images_primary_sort0_uidx`, `artwork_upload_idempotency_scope_uniq`, `artwork_upload_idempotency_expires_idx`, `customer_inquiries_idempotency_uidx`, `inquiry_rate_limits_pkey`, `inquiry_rate_limits_last_sub_idx`.
- **Privilege & Grant Verification (`execute_sql` + `pg_proc.proacl`):**
  - `private` schema: `anon` has `USAGE = false`; `authenticated` has `USAGE = true` and `CREATE = false`; `service_role` has `USAGE = true`.
  - `private.artwork_upload_idempotency` & `private.inquiry_rate_limits`: `anon` and `authenticated` have `SELECT = false`; `service_role` has full privileges.
  - `public.customer_inquiries`: `anon` `INSERT = false`; `authenticated` `DELETE = false`.
  - Service-role-only RPCs (`begin_artwork_upload_idempotency`, `finalize_artwork_upload_idempotency`, `fail_artwork_upload_idempotency`, `commit_artwork_image_replacement`, `find_referenced_artwork_paths`, `consume_inquiry_rate_limit`, `submit_public_inquiry`): executable only by `postgres` and `service_role`.
  - Admin-gated RPC (`commit_artwork_direct_image_url`) and RLS helpers (`is_artist_admin`, `is_artist_admin_aal2`): executable by `authenticated`, `postgres`, and `service_role`.
- **Security Advisor (`get_advisors`):**
  - `rls_enabled_no_policy` (`INFO`): `private.artwork_upload_idempotency` has RLS enabled with `0` policies (intentional fail-closed protection).
  - `authenticated_security_definer_function_executable` (`WARN`): `commit_artwork_direct_image_url`, `is_artist_admin`, `is_artist_admin_aal2` (all 3 intentionally callable by `authenticated` with internal admin checks).
- **Zero Data Mutation Confirmed:** `auth.users = 0`, `storage.objects = 0`, `artworks = 0`, `artwork_images = 0`, `customers = 0`, `customer_inquiries = 0`, `studio_settings = 0`.

---

## 4. Storage Bucket Configuration & Policy Verification

Independently verified via `execute_sql` on `storage.buckets`, `pg_class`, and `pg_policies`:

| Bucket | `public` | `file_size_limit` | `allowed_mime_types` | Source |
| :--- | :---: | :---: | :--- | :--- |
| `artwork-public` | `true` | `5242880` (5 MiB) | `["image/jpeg", "image/png", "image/webp"]` | Created by `0014` |
| `artwork-originals` | `false` | `15728640` (15 MiB) | `["image/jpeg", "image/png", "image/webp"]` | Created by `0014` |

- `storage.objects`: `rls_enabled = true`.
- `storage.buckets`: `rls_enabled = true` (`0` policies).
- **Created & Verified Storage RLS Policy (`pg_policies`):**
  - Because `storage.objects` is owned by `supabase_storage_admin`, `0014` skipped `artwork_public_read` creation. Created directly as `postgres` (permitted via Supabase Storage policy hooks without modifying table ownership) and verified in `pg_policies`:
    - `policyname`: `artwork_public_read` (`PERMISSIVE`, `SELECT`, roles `{anon,authenticated}`)
    - `qual`: `bucket_id = 'artwork-public' AND name ~ '^(artworks/<uuid>/<uuid>/(thumb|display)\.webp|journal/<uuid>/<uuid>/display\.webp|studio/<uuid>/display\.webp)$'`
  - Verified `0` `INSERT`, `UPDATE`, or `DELETE` policies exist on `storage.objects` for `anon`/`authenticated`, and `0` policies expose `artwork-originals`.

### Storage HTTP Smoke Checks (Non-Destructive)

With `0` stored objects in staging:

- `GET https://medevquytqjeclzzdxzr.supabase.co/storage/v1/object/public/artwork-public/artworks/00000000-0000-0000-0000-000000000000/00000000-0000-0000-0000-000000000000/display.webp` → HTTP `400`
- `GET https://medevquytqjeclzzdxzr.supabase.co/storage/v1/object/public/artwork-originals/originals/00000000-0000-0000-0000-000000000000/00000000-0000-0000-0000-000000000000.webp` → HTTP `400`
- `GET https://medevquytqjeclzzdxzr.supabase.co/storage/v1/object/artwork-originals/originals/00000000-0000-0000-0000-000000000000/00000000-0000-0000-0000-000000000000.webp` → HTTP `400`

*(Note: Actual authenticated object download, signed URL issuance, and browser-side WebP uploads were NOT tested because Edge Functions and admin users were not deployed/created.)*

---

## 5. Stage D Stopping Reason — `ALLOWED_ORIGIN` vs. `isDevelopment` Conflict

Code inspection of `supabase/functions/_shared/edgeRuntime.ts` (lines 36–136) and `supabase/functions/_shared/inquirySubmission.ts` (lines 481–493) identified the following runtime behavior before setting secrets:

1. `parseAllowedOrigins()` splits `ALLOWED_ORIGIN` on `,`, and checks:
   `url.protocol === 'https:' || (isDevelopment && url.protocol === 'http:' && isLoopbackHost(url.hostname))`
2. On hosted Supabase (`SUPABASE_URL` uses `https://`), `isDevelopmentEdgeEnvironment()` returns `false` unless `ENVIRONMENT`, `APP_ENV`, or `DENO_ENV` equals `'development'` or `'local'`.
3. Passing `http://localhost:5173` inside `ALLOWED_ORIGIN=https://sketchupsid.vercel.app,http://localhost:5173` while `isDevelopment` is `false` adds `http://localhost:5173` to `invalidEntries`, which causes `hasValidCorsConfig()` to return `false` and **all Edge Function requests (including HTTPS origins) to fail closed with HTTP `500 SERVER_CONFIG_MISSING`**.
4. Adding `ENVIRONMENT=development` to allow `http://localhost:5173` would simultaneously enable `options?.isDevelopment === true` inside `deriveRateLimitBucketKey()` (`inquirySubmission.ts:489-491`), disabling fail-closed rejection (`403 TRUSTED_CLIENT_IP_REQUIRED`) when `cf-connecting-ip` is missing.
5. Per Phase 4.8B safety rules (*"Do not introduce additional secrets unless the existing code demonstrably requires them"* / *"Do not weaken security"*), the user instructed to **stop deployment here** before configuring Stage D secrets or deploying Stage E Edge Functions.

### Verified Unchanged Edge Runtime State

- `supabase secrets list --remote --output json`: `CustomSecretsCount=0`
- `supabase_mcp: list_edge_functions`: `{"functions": []}` (`0` Edge Functions deployed)

---

## 6. Local Verification Results (Stage G)

Executed after stopping deployment cleanly:

| Check | Outcome | Result |
| :--- | :---: | :--- |
| `npx tsc --noEmit` | **PASS** | Exit code `0` |
| `npm test` (`vitest run`) | **PASS** | `20` test files passed, `162` tests passed |
| `npm run build` (`tsc -b && vite build`) | **PASS** | Built `dist/` cleanly in `2.47s` |
| Local PostgreSQL SQL regression run | **NOT RUN** | `Get-Service "*postgres*"` could not query Service Control Manager inside sandbox; migrations `0014`–`0019` were applied and verified directly against hosted PostgreSQL 17.12. |

---

## 7. Scope & Unchanged Configuration Confirmation

Verified by `git status --short`, `git log -n 1 --oneline` (`49fb577`), `src/repositories/provider.ts`, `vercel.json`, and `execute_sql`:

- **Frontend provider:** Unchanged — `VITE_DATA_PROVIDER` unset/empty defaults safely to `'local'` (`resolveConfiguredProviderKind` in `src/repositories/provider.ts`).
- **Vercel configuration & deployments:** Unchanged (`vercel.json` untouched; no Vercel env or deployment changes performed).
- **Checkout & payments:** Unchanged (disabled).
- **Git history & tracked source code:** Unchanged at commit `49fb577` prior to creating this report.
- **Auth users & artist data:** Unchanged (`0` `auth.users`, `0` rows across application tables, `0` `storage.objects`).
- **WebP encoding guard:** Unchanged (`_shared/imageProcessor.ts` retains `501 IMAGE_ENCODER_UNAVAILABLE` fail-closed behavior; server-side WebP processing is not active).

---

## 8. Required Next Steps to Resume Stages D–F

1. Choose one CORS/security policy for hosted staging:
   - **Option A (Recommended — strictly HTTPS):** Set `ALLOWED_ORIGIN=https://sketchupsid.vercel.app` (no `http://localhost:5173`, no `ENVIRONMENT=development`), preserving fail-closed `403 TRUSTED_CLIENT_IP_REQUIRED` protection on `submit-inquiry`.
   - **Option B (Explicit code change first):** Update `edgeRuntime.ts` in a dedicated reviewed change if loopback `http://localhost:5173` must be permitted on HTTPS staging **without** toggling `isDevelopment` inside `deriveRateLimitBucketKey()`.
2. Set `ALLOWED_ORIGIN` via `supabase secrets set --remote`.
3. Deploy `admin-artwork-media`, `admin-original-signed-url`, and `submit-inquiry` using `supabase functions deploy <name> --use-api --remote` (respecting `supabase/config.toml` `verify_jwt` settings).
4. Execute non-destructive live Stage F HTTP verification against all 3 deployed Edge Functions.
