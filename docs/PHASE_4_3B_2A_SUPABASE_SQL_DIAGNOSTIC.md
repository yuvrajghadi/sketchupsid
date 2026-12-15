# Sid's Artverse — Phase 4.3B.2A: Hosted Supabase SQL Diagnostic Report

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Authorized Staging Project Ref:** `medevquytqjeclzzdxzr` (`yuvrajghadi's Project`, Singapore `ap-southeast-1`)  
**Expected & Verified PostgreSQL Version:** `17.12`  
**Supabase CLI Version:** `3.6.0`  
**Final Diagnostic Status:** **PASS** *(All read-only hosted database diagnostics succeeded via `npx supabase db query --remote --read-only` as `supabase_read_only_user`, confirming a clean, conflict-free PostgreSQL `17.12` database with `0` applied migrations and all `12` local migrations `0001`–`0012` cleanly pending. Deployment CLI push should use `-p` via Supavisor Session Mode port `5432` to bypass the `cli/login-role` HTTP `544` issue.)*

---

## 1. Target Project Verification

Verified via `supabase/.temp/project-ref` and `npx supabase projects list`:
- **Project Reference:** `medevquytqjeclzzdxzr` (`linked: true`)
- **Project Name:** `yuvrajghadi's Project`
- **Region:** `ap-southeast-1` (Singapore)
- **Status:** `ACTIVE_HEALTHY`
- **Database Version:** `17.12.0.002` (`postgres_engine: 17`, `release_channel: ga`)
- **Config Validation (`npx supabase config validate`):** `valid: true`, `errors: []`, `warnings: []`

---

## 2. Diagnostic Execution Method & Transparency Note

- **Chrome Dashboard Web UI Attempt (`browser` subagent):** Blocked because `chrome_devtools` MCP could not connect to Chrome (`DevToolsActivePort` missing at `C:\Users\ghadi\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`).
- **Hosted Management API Read-Only SQL (`npx supabase db query --remote --read-only`):** **Succeeded cleanly.** Executed all diagnostic queries over HTTPS Management API in a strict read-only transaction as `supabase_read_only_user`, directly inspecting the hosted `medevquytqjeclzzdxzr` PostgreSQL `17.12` database without writing any state.

---

## 3. Database Health Diagnostic Result

Executed:
```sql
SELECT
    current_database() AS database_name,
    current_user AS connected_role,
    current_setting('server_version') AS postgres_version,
    now() AS checked_at;
```
Actual hosted result:
- `database_name`: `postgres`
- `connected_role`: `supabase_read_only_user`
- `postgres_version`: `17.12`
- `checked_at`: `2026-12-15 16:15:02.754571+00`

---

## 4. Migration History Diagnostic Result

Executed:
```sql
SELECT EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'supabase_migrations'
      AND table_name = 'schema_migrations'
) AS migration_history_table_exists;
```
Actual hosted result:
- `migration_history_table_exists`: **`false`**

Because `supabase_migrations.schema_migrations` does not exist yet on this fresh staging database, no query against `schema_migrations` was needed and the table was **not** created. Migration history is clean (`0` applied migrations).

---

## 5. Existing Hosted Public Tables, Views, Functions & Baseline Extensions

All queries returned actual live hosted PostgreSQL metadata:

- **Public Base Tables (`information_schema.tables` where `table_schema = 'public' AND table_type = 'BASE TABLE'`):** `[]` (**`0` tables**)
- **Public Views (`information_schema.views` where `table_schema = 'public'`):** `[]` (**`0` views**)
- **Public Routines (`information_schema.routines` where `routine_schema = 'public'`):** `[]` (**`0` functions/procedures**)
- **Storage Buckets (`storage.buckets`):** `[]` (**`0` buckets configured yet**)
- **Auth Users (`auth.users`):** `auth_users_count: 0`
- **Installed PostgreSQL Extensions (`pg_extension`):**
  - `pgcrypto` (`1.3`, schema `extensions`)
  - `uuid-ossp` (`1.1`, schema `extensions`)
  - `pg_stat_statements` (`1.11`, schema `extensions`)
  - `supabase_vault` (`0.3.2`, schema `vault`)
  - `plpgsql` (`1.0`, schema `pg_catalog`)

---

## 6. Comparison Against Local Migrations `0001`–`0012`

| Category | Hosted Staging (`medevquytqjeclzzdxzr`) | Local (`supabase/migrations/`) | Result |
|---|---|---|---|
| Applied Migrations | `0` (`schema_migrations` not yet created) | `0001` through `0012` (`12` files) | All `12` migrations pending cleanly |
| Unexpected / Orphaned Migrations | None | None | Zero version conflicts |
| Public Tables Expected | `0` existing | `22` tables to create | Zero naming/schema conflicts |
| Public Views Expected | `0` existing | `2` views (`public_studio_settings`, `public_artwork_images`) | Zero conflicts |
| Public Functions Expected | `0` existing | `13` distinct functions | Zero conflicts |
| `0001` `pgcrypto` Extension | `pgcrypto 1.3` already installed in `extensions` | `CREATE EXTENSION IF NOT EXISTS pgcrypto;` | Safe idempotent no-op |
| `0010` Storage Ownership DDL | `0` buckets (`storage.*` managed) | `storage.*` DDL already separated into `supabase/backups/0010_rls_policies.original.sql` | Safe (`0010` creates `public` policies only) |

---

## 7. CLI `544 DbConfigLoginRoleStatusError` Investigation

- **Why `npx supabase migration list --remote` fails without `-p`:**
  - Inspected `npx supabase migration list --help`, `npx supabase db push --help`, and `npx supabase db query --help` on CLI `3.6.0`:
  - `db query --remote --read-only` succeeds because it uses the Management API `/database/query` endpoint (`database_read` scope) cleanly as `supabase_read_only_user`.
  - Passwordless `migration list --remote` and `db push --remote` require the Management API `cli/login-role` bootstrap (`database_write` ephemeral role creation), which consistently times out with HTTP `544` (`Failed to create login role: Connection terminated due to connection timeout`).
- **Supported Direct Database Connection Alternative:**
  - `supabase/.temp/pooler-url` already targets Supavisor **Session Mode** (`aws-1-ap-southeast-1.pooler.supabase.com`, port `5432`), previously verified reachable over IPv4 (`TcpTestSucceeded: True`) and compatible with session-bound DDL/migrations.
  - Passing `-p` / `--password` via a local masked prompt (`Read-Host -AsSecureString`) connects CLI directly over PostgreSQL wire protocol through Session Mode port `5432`, bypassing the failing `cli/login-role` endpoint without exposing credentials in files, chat, or command history.

---

## 8. Potential Migration Conflicts & Remaining Pre-Live Checks

- **Schema/Data Conflicts on Hosted PG `17.12`:** **None detected** (`public` schema is completely empty, `0` applied migrations, `pgcrypto 1.3` already present in `extensions`).
- **Post-Push Dependencies (Already Documented):**
  - After pushing `0001..0012`, manually create the 5 Storage buckets and 2 `storage.objects` policies via Dashboard Storage Policies (documented in `docs/PHASE_4_2B_3A_STAGING_MIGRATION_PREPARATION.md`).
  - Provision initial staging `admin_users` UUID out-of-band after creating an Auth user.
  - Verify `.env.local` and `supabase/.temp/` remain git-ignored (`verified`), checkout stays `FALSE`, and active frontend provider remains `'local'`.

---

## 9. Recommended Next Step

The staging database `medevquytqjeclzzdxzr` is verified clean and **ready for the approved `0001`–`0012` migration deployment** via local masked password authentication (`-p`) on `aws-1-ap-southeast-1.pooler.supabase.com:5432`:

```powershell
$cred = [System.Net.NetworkCredential]::new(
  '',
  (Read-Host -AsSecureString 'Enter staging database password (masked)')
)
try {
  npx supabase migration list --remote -p $cred.Password
  if ($LASTEXITCODE -eq 0) {
    npx supabase db push --dry-run --remote -p $cred.Password
  }
} finally {
  $cred = $null
}
```

Once those two read-only checks confirm `0` applied migrations and queue `0001`–`0012`, execute `npx supabase db push --remote -p $cred.Password` using the same masked prompt pattern and verify created tables/views/functions/RLS cleanly using `npx supabase db query --remote --read-only`!
