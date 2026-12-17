# Phase 4.8A — Supabase Staging Pre-Deployment Verification Report

**Project:** Sid's Artverse (`theartist`)  
**Phase:** 4.8A — Staging Pre-Deployment Verification (READ-ONLY Preflight)  
**Date (UTC):** 2026-12-17  
**Target Supabase Project Ref:** `medevquytqjeclzzdxzr` (`yuvrajghadi's Project`)  
**Verdict:** **NO-GO (Blocked Pending Backup/Snapshot Exception or PG 17 `pg_dump` + Post-`0014` Storage & Edge Secret Prerequisites)**

---

## 1. Verified Target Identity

Independently verified via read-only Supabase MCP (`list_projects`, `get_project`, `get_organization`) and Supabase CLI (`3.6.0` `projects list`) plus local `.temp` metadata (`supabase/.temp/project-ref`, `supabase/.temp/linked-project.json`):

| Check | Verified Value | Source |
| :--- | :--- | :--- |
| Linked Project Ref | `medevquytqjeclzzdxzr` | `supabase projects list`, `supabase/.temp/project-ref` |
| Project Name | `yuvrajghadi's Project` | `get_project`, `supabase projects list` |
| Organization | `yuvrajghadi's Org` (`bhlkrzjsikrmytxbqoaw`) | `get_organization` |
| Organization Plan | `free` (`tier_free`) | `get_organization` |
| Region | `ap-southeast-1` (Singapore) | `get_project`, `supabase projects list` |
| Project Status | `ACTIVE_HEALTHY` | `get_project`, `supabase projects list` |
| Database Version | `17.12.0.002` (`PostgreSQL 17.12 on aarch64-unknown-linux-gnu`) | `get_project`, `SELECT version()`, `supabase/.temp/postgres-version` |
| GoTrue / PostgREST / Storage Versions | `v2.199.0` / `v17.1` / `v1.100.1-version.1` | `supabase/.temp/{gotrue,rest,storage}-version` |
| Supabase CLI Version | `3.6.0` (cached binary in `%LOCALAPPDATA%\npm-cache\_npx\...`) | `supabase.cmd --version` |
| Total Projects on Account | `1` (`medevquytqjeclzzdxzr` only; no production project link risk) | `supabase projects list` |

Target identity is unambiguous and matches the authorized dedicated staging project `medevquytqjeclzzdxzr`.

---

## 2. Hosted Database, Auth, Storage, and Edge Function State

Read-only inspection via `supabase_mcp` (`execute_sql`, `get_advisors`, `list_edge_functions`) and `supabase secrets list --remote` confirmed the hosted project is currently at the clean Phase 4.3C.2B post-`0013` baseline:

- **Applied Migrations (`supabase_migrations.schema_migrations`):** Exactly **13** migrations (`0001` through `0013`):
  - `0001_extensions_and_helpers` through `0013_security_view_and_policy_hardening`
- **Public Tables (`public` schema):** **24** tables, **all 24 have RLS enabled** (`rls_enabled = true`), **44** RLS policies total (`pg_policies`).
- **Public Views:** **2** views (`public_artwork_images`, `public_studio_settings`), both verified with `security_invoker=true`.
- **Database Functions (`public` + `private`):** **16** total functions (`15` in `public`, `1` in `private`: `private.current_customer_id()`), all configured with explicit `search_path=public, pg_temp`. No `private` tables or sequences exist yet.
- **Database Row Counts:** **`0` rows across all 24 `public` tables**:
  - `admin_users`: 0, `artwork_images`: 0, `artwork_print_sizes`: 0, `artworks`: 0, `audit_logs`: 0, `customer_addresses`: 0, `customer_inquiries`: 0, `customers`: 0, `frame_profiles`: 0, `inquiry_framing_configs`: 0, `inventory`: 0, `journal_entries`: 0, `order_framing_configs`: 0, `order_items`: 0, `order_status_history`: 0, `orders`: 0, `payment_events`: 0, `payment_refunds`: 0, `payments`: 0, `public_artwork_image_catalogue`: 0, `public_studio_profile`: 0, `shipment_events`: 0, `shipments`: 0, `studio_settings`: 0.
- **Auth Users:** `0` rows in `auth.users`.
- **Storage State:** `0` buckets in `storage.buckets`, `0` objects in `storage.objects`, `0` policies on `storage.*`.
- **Deployed Edge Functions:** `0` (`list_edge_functions` returned `[]`).
- **Custom Edge Function Secrets:** `0` custom secrets configured (`supabase secrets list --remote` count = `0`).
- **Supabase Advisors:**
  - `get_advisors(health)`: `lints: []` (clean).
  - `get_advisors(security)`: Only the 2 expected `WARN` entries noting `public.is_artist_admin()` and `public.is_artist_admin_aal2()` are executable by `authenticated` (required for RLS policies).
- **Database Role & Extension Ownership Check (`execute_sql`):**
  - Current MCP/migration execution role: `postgres`.
  - Storage table owners: `storage.buckets` owned by `supabase_storage_admin`; `storage.objects` owned by `supabase_storage_admin`.
  - `pgcrypto` installed in `extensions`; `pg_catalog.sha256(bytea)` available natively on PG 17.12.

---

## 3. Local vs. Hosted Migration Comparison & Preflight (`0014`–`0019`)

Local `supabase/migrations/` contains **19** sequential migrations (`0001`–`0019`), leaving **6 pending migrations** (`0014`–`0019`) — note there are 6 pending files (`0014` through `0019`), not 5:

| Order | Local Migration File | Size (Bytes) | SHA-256 Checksum | Hosted Status |
| :---: | :--- | :---: | :--- | :--- |
| 1 | `0014_artwork_storage_setup.sql` | 4,971 | `DC958C9370C5FB0E98398868F6B95535042FD8769F3012AC1C88C7B45DA3F2E6` | Pending |
| 2 | `0015_inquiry_crm_security_and_submission.sql` | 12,134 | `5AC42C0DC9A2EA74046A5983854148AEFD17FD8CF95E8C2D1F15D6D7DEAD3EAA` | Pending |
| 3 | `0016_inquiry_security_remediation.sql` | 16,719 | `B22C96CD44695C13B5EF35157E7CFCC1629611B9BC523C67166298DFD1EFB4DE` | Pending |
| 4 | `0017_inquiry_security_review_remediation.sql` | 14,587 | `BBF954A161024A54AE37553A3EC4E1F7803D27CE2D703D2BE256D930D9E89018` | Pending |
| 5 | `0018_artwork_media_idempotency_and_cas.sql` | 21,187 | `74A60942F6C58A1788A0027E57341BABC150FFBFD7CAE9B737067EB56B92CD78` | Pending |
| 6 | `0019_artwork_image_version_cas_enforcement.sql` | 10,325 | `02F65708FB483DE2188CAF7A07EEDB6230899CCDF7FD2E4BEFA0BC0468F5182F` | Pending |

### CLI Dry-Run Result

Executed read-only against linked staging project `medevquytqjeclzzdxzr`:

- `supabase migration list --remote`: Exited `0`. Confirmed `0001`–`0013` applied remotely and `0014`–`0019` pending.
- `supabase db push --remote --dry-run --yes`: Exited `0`. Output confirmed no unexpected files, no seed/role pushes, and exact pending list `0014`–`0019`.

### PG 17.12 Compatibility & Schema Dependency Check

- **`0014_artwork_storage_setup.sql`:**
  - Wraps `storage.buckets` upserts in `BEGIN ... EXCEPTION WHEN insufficient_privilege` and checks `pg_tables.tableowner = current_user` before altering `storage.objects` policies. Because hosted `storage.objects` is owned by `supabase_storage_admin` while `db push` connects as `postgres`, `0014` **will succeed without SQL error**, **but `artwork_public_read` policy creation on `storage.objects` will be skipped** (`RAISE NOTICE`), and bucket upserts may be skipped if `postgres` lacks `INSERT`/`UPDATE` on `storage.buckets`.
- **`0015`, `0016`, `0017` (Inquiry CRM & Hardening):**
  - `0015` revokes `DELETE` on `customer_inquiries` and `inquiry_framing_configs`, replaces `customer_inquiries` RLS policies, adds `private.inquiry_number_seq` and `private.inquiry_rate_limits`. `REVOKE ALL ON SCHEMA private FROM PUBLIC, anon; GRANT USAGE ON SCHEMA private TO service_role;` preserves `authenticated` `USAGE` granted in `0013`.
  - `0016` and `0017` both use PostgreSQL built-in `sha256(convert_to(..., 'UTF8'))` (from `pg_catalog`), avoiding `extensions.digest(...)` search_path failures under PG 17.12.
  - `0017` explicitly enforces `REVOKE CREATE ON SCHEMA private FROM authenticated; GRANT USAGE ON SCHEMA private TO authenticated, service_role`, ensuring `private.current_customer_id()` continues working in RLS while locking down `private.*` objects.
- **`0018`, `0019` (Artwork Media Idempotency & CAS):**
  - Depend cleanly on `public.artworks`, `public.artwork_images`, `public.public_artwork_image_catalogue`, and `public.public_artwork_images` created in `0003` and `0013`.
  - `0018` adds `artwork_images.version`, partial unique index `artwork_images_primary_sort0_uidx`, `private.artwork_upload_idempotency`, and CAS/idempotency RPCs.
  - `0019` adds `trg_enforce_artwork_images_version_cas` and mandatory dual-CAS preconditions (`expectedVersion`, `expectedDisplayPath`).

---

## 4. Backup & Recovery Verification

| Mechanism | Status on `medevquytqjeclzzdxzr` | Details |
| :--- | :--- | :--- |
| Supabase Automated Daily Backups / PITR | **UNAVAILABLE** | Organization `yuvrajghadi's Org` is on `free` plan (`tier_free`). Automated backups and PITR require Pro+. |
| CLI Logical Dump (`supabase db dump --remote`) | **UNAVAILABLE LOCALLY** | `supabase db dump --remote --dry-run` verified connection script generation, but actual execution requires Docker (to run PG 17 `pg_dump`), and **Docker Desktop is not installed**. Workstation's native `pg_dump` is **PostgreSQL 16.11**, which cannot dump a **PostgreSQL 17.12** server due to client/server major-version mismatch. |
| Read-Only Logical Baseline Snapshot | **CAPTURED (Metadata Only)** | Captured timestamped JSON baseline snapshot via MCP `execute_sql` at `2026-12-17T05:42:13.725552+00:00` into conversation scratch (`pre_4_8_staging_snapshot.json`): confirms `0001`–`0013` applied, `24` RLS-enabled tables, `2` `security_invoker` views, `44` public policies, `0` rows across all 24 tables, `0` auth users, `0` storage objects/buckets. |

**Recovery Assessment:** Because this dedicated staging project currently holds **0 application rows, 0 auth users, and 0 storage objects**, no user data can be lost during migration `0014`–`0019` deployment; full schema recovery would consist of resetting `public`/`private` and replaying `0001`–`0013` from Git. However, under strict Phase 4.8A preflight gating (*"establish a verified recoverable schema/data snapshot BEFORE declaring GO (stop/report if unachievable)"*), neither a platform snapshot nor a verified PG 17 `pg_dump` archive can be produced with current tooling (`Free` plan + no Docker + `pg_dump` 16.11 vs server 17.12).

---

## 5. Storage Architecture Readiness

Local `0014_artwork_storage_setup.sql`, `supabase/config.toml`, and `supabase/functions/_shared/storagePolicy.ts` define a consistent two-bucket design:

1. **`artwork-public`**
   - `public = true`
   - `file_size_limit = 5242880` (5 MiB)
   - `allowed_mime_types = ['image/jpeg', 'image/png', 'image/webp']`
   - Canonical paths: `artworks/<uuid>/<uuid>/(thumb|display).webp`, `journal/<uuid>/<uuid>/display.webp`, `studio/<uuid>/display.webp`
   - Requires Storage RLS `SELECT` policy `artwork_public_read` restricted to approved canonical regex paths (and no client-side `INSERT`/`UPDATE`/`DELETE` policies; writes happen exclusively server-side via Edge Function service-role client).
2. **`artwork-originals`**
   - `public = false`
   - `file_size_limit = 15728640` (15 MiB; matches `supabase/config.toml` `file_size_limit = "15MiB"`)
   - `allowed_mime_types = ['image/jpeg', 'image/png', 'image/webp']`
   - Canonical paths: `originals/<uuid>/<uuid>.(jpg|png|webp)`
   - Zero public or authenticated Storage policies; read access strictly via 180-second signed URLs issued by `admin-original-signed-url`.

**Critical Action Required in Phase 4.8B:** Immediately after applying `0014`, query `storage.buckets` and `pg_policies` (`schemaname = 'storage'`). Because `storage.objects` is owned by `supabase_storage_admin`, `artwork_public_read` **must** be verified and created via Supabase Dashboard (SQL Editor with storage-admin privileges or Storage Policy UI) / Storage API if skipped by `0014`.

---

## 6. Edge Function Readiness

All Edge Function source files verified under `supabase/functions/`:

- `supabase/functions/deno.json` (`@supabase/supabase-js` `2.109.0`, aligned with `package.json` `^2.109.0`)
- `supabase/functions/admin-artwork-media/index.ts` (handles upload, replacement, delete, editorial upload/delete, and **`action: 'retry-artwork-cleanup'`** — note there is no standalone `retry-artwork-cleanup/` directory)
- `supabase/functions/admin-original-signed-url/index.ts`
- `supabase/functions/submit-inquiry/index.ts`
- `supabase/functions/_shared/{adminAuth,artworkStorageWorkflow,edgeRuntime,imageProcessor,inquirySubmission,storagePolicy}.ts`

### Deployment & Configuration Checklist

1. **Dockerless Bundling:** Docker and Deno are not installed on the local workstation. `supabase functions deploy --help` confirms `--use-api` bundles functions server-side without local Docker.
2. **JWT Gate Alignment (`supabase/config.toml`):**
   - `admin-artwork-media`: `verify_jwt = true`
   - `admin-original-signed-url`: `verify_jwt = true`
   - `submit-inquiry`: `verify_jwt = false` (anonymous public form endpoint)
3. **Mandatory Edge Secrets (`0` custom secrets currently configured):**
   - `ALLOWED_ORIGIN` **(CRITICAL BLOCKER if omitted):** All 3 functions fail closed in non-development mode with HTTP `500 SERVER_CONFIG_MISSING` if `ALLOWED_ORIGIN` is unset or contains `*`. Must be set to exact staging/preview origins before activating callers (e.g., Vercel preview origin + local dev origin only if authorized).
   - `ADMIN_REQUIRE_AAL2`: Optional (`'true'` enables authoritative server-side AAL2 enforcement alongside client `VITE_ADMIN_REQUIRE_AAL2`).
   - Auto-injected platform env vars consumed by `_shared/edgeRuntime.ts`: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
4. **Known Runtime Design Constraint:** `supabase/functions/_shared/imageProcessor.ts` intentionally returns `501 IMAGE_ENCODER_UNAVAILABLE` when a request requires server-side WebP encoding without client-prepared WebP derivatives. Admin uploads rely on browser-side WebP derivative preparation validated server-side.
5. **Runtime Verification Gap:** Live Deno execution on Supabase Edge Runtime remains unverified prior to staging deployment.

---

## 7. Risks, Blockers, and Mitigations

| ID | Severity | Finding | Mitigation / Prerequisite |
| :--- | :---: | :--- | :--- |
| **BLK-48A-01** | **HIGH** | **No automated backup or PG 17 `pg_dump` available.** Free plan lacks backups/PITR; native `pg_dump` is `16.11` (server is `17.12`); Docker is absent. | **Either** install PG 17 client tools / Docker (or upgrade plan) to capture a full `pg_dump` schema snapshot first, **or** explicitly waive binary dump requirement given verified `0`-row DB baseline and `0001`–`0013` Git replayability. |
| **RSK-48A-02** | **HIGH** | **`0014` skips `storage.objects` policy creation as `postgres`.** Hosted `storage.objects` owner is `supabase_storage_admin`. | Verify `storage.buckets` (`2` buckets) and create `artwork_public_read` policy on `storage.objects` via Supabase Dashboard / Storage API right after `db push`. |
| **RSK-48A-03** | **HIGH** | **Edge Function secret `ALLOWED_ORIGIN` is unset (`0` custom secrets).** Deploying functions without it causes fail-closed `500 SERVER_CONFIG_MISSING` on every call. | Configure exact `ALLOWED_ORIGIN` (comma-separated explicit HTTPS origins, no `*`) before invoking deployed functions. |
| **RSK-48A-04** | **MED** | **No local Docker/Deno runtime verification.** Edge Functions were verified via TypeScript/Vitest mocks, not live Deno bundling/execution. | Deploy with `--use-api` and immediately execute live staging smoke tests (CORS preflight, `401`/`403` fail-closed auth checks, `submit-inquiry`, `501` check). |
| **RSK-48A-05** | **LOW** | **Pending uncommitted local work (`git status`).** Workspace contains local modifications from Phases 4.5D–4.7F (`0018`, `0019`, Edge Functions, React components, tests). | Keep staging deployment scoped exclusively to `medevquytqjeclzzdxzr`; keep Vercel `VITE_DATA_PROVIDER=local` until staging backend + auth + smoke tests pass. |

---

## 8. Exact Safe Deployment Order (Once Authorized / Resolved)

1. **Pre-Push Gate (Required before `db push`):** Either obtain a PG 17 `pg_dump` schema export (using PG 17 client or Docker) OR formally record staging empty-DB waiver against `pre_4_8_staging_snapshot.json`.
2. **Database Migrations (`0014`–`0019`):**
   - Verify active linked project is `medevquytqjeclzzdxzr` (`supabase migration list --remote`).
   - Run `supabase db push --remote --yes` cleanly (if passwordless login role hits transient HTTP 544 at execution time, use Supavisor Session Mode `-p` with masked secure input; note dry-run succeeded passwordlessly in this session).
   - Verify `supabase_migrations.schema_migrations` shows `0001`–`0019`, `private.inquiry_rate_limits` and `private.artwork_upload_idempotency` exist, and all `public` views remain `security_invoker=true`.
3. **Storage Buckets & Policy Verification:**
   - Query `storage.buckets` and `pg_policies` (`schemaname = 'storage'`).
   - Provision/repair `artwork-public` (public, 5 MiB, `image/jpeg,image/png,image/webp`), `artwork-originals` (private, 15 MiB, `image/jpeg,image/png,image/webp`), and `artwork_public_read` RLS policy via Supabase Dashboard / Storage API if skipped by `0014`.
4. **Edge Secrets & Function Deployment:**
   - Set `ALLOWED_ORIGIN` (and `ADMIN_REQUIRE_AAL2` once Admin MFA/TOTP enrollment is planned/completed).
   - Deploy `admin-artwork-media`, `admin-original-signed-url`, and `submit-inquiry` using `supabase functions deploy <name> --use-api --remote` (respecting `config.toml` `verify_jwt` settings).
5. **Post-Deployment Smoke Verification:**
   - Verify `list_edge_functions` shows all 3 functions `ACTIVE`.
   - Test fail-closed CORS (`403 ORIGIN_NOT_ALLOWED`), unauthenticated rejection on admin functions (`401`/`403`), and `submit-inquiry` validation/rate-limiting on staging before enabling any Admin user or frontend `VITE_DATA_PROVIDER=supabase`.

---

## 9. Final Verdict

**Verdict: NO-GO** (pending explicit resolution or staging waiver of **BLK-48A-01**).

- Database target identity, schema baseline (`0001`–`0013`), PG 17.12 migration compatibility (`0014`–`0019`), CLI dry-run, and Storage/Edge architecture **PASS** preflight checks.
- Deployment is held at **NO-GO** strictly because the Phase 4.8A backup gate requires a verified recoverable snapshot before `db push`, and hosted Free tier + missing Docker + PG `16.11` client mismatch currently prevent taking a platform snapshot or `pg_dump` archive.
- **To transition to GO:** Either capture a PG 17 `pg_dump` schema snapshot first, or explicitly accept the empty-DB staging waiver (`0` rows across all 24 tables, `0` Auth users, `0` Storage objects, full schema replayable from Git migrations `0001`–`0013`) and proceed with the post-`0014` Storage policy + `ALLOWED_ORIGIN` secret steps in Section 8.
