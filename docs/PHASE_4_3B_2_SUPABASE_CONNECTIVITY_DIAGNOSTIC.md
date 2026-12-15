# Sid's Artverse — Phase 4.3B.2: Supabase Staging Connectivity Diagnostic Report

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Authorized Staging Project:** `medevquytqjeclzzdxzr` (`yuvrajghadi's Project`, Singapore `ap-southeast-1`)  
**Diagnostic Date:** `2026-12-13`  
**Final Status:** **BLOCKED** *(CLI login-role endpoint returns HTTP `544` timeout, and Dashboard SQL Editor access could not be verified automatically from this host without an active Chrome DevTools debugging session.)*

---

## 1. Project & Service Health

- **`npx supabase projects list`:**
  - `id` / `ref`: `medevquytqjeclzzdxzr`
  - `name`: `yuvrajghadi's Project`
  - `region`: `ap-southeast-1`
  - `status`: `ACTIVE_HEALTHY`
  - `database.version`: `17.12.0.002` (`postgres_engine: 17`, `release_channel: ga`)
  - `linked`: `true`
- **Supabase Public Service Status (`https://status.supabase.com/api/v2/summary.json`):**
  - `indicator`: `none` (`All Systems Operational`)
  - `active_incidents`: `0`
- **Local Supabase CLI & Config:**
  - `npx supabase --version`: `3.6.0`
  - `npx supabase config validate`: `valid: true`, `complete: true`, `errors: []`, `warnings: []`

---

## 2. Exact CLI Error Reproduced

Executed once (read-only):

```powershell
npx supabase migration list --remote
```

Observed output (exit code `1`):

```text
Target: project yuvrajghadi's Project (medevquytqjeclzzdxzr) · production
Initialising login role...
{"target":{"kind":"linked","project_ref":"medevquytqjeclzzdxzr","project_name":"yuvrajghadi's Project","environment":"production"},"_tag":"Error","error":{"code":"DbConfigLoginRoleStatusError","message":"unexpected login role status 544: {\"message\":\"Failed to create login role: Connection terminated due to connection timeout\"}"}}
```

---

## 3. Database & Network Connectivity Results

| Target / Endpoint | Check Method | Result | Interpretation |
|---|---|---|---|
| `aws-1-ap-southeast-1.pooler.supabase.com:5432` *(Supavisor Session Mode, parsed from `supabase/.temp/pooler-url`)* | `Test-NetConnection` | **`TcpTestSucceeded: True`** (`3.1.167.181`) | Session Mode Supavisor pooler is directly reachable over IPv4 and supports full session-bound Postgres operations (`CREATE TRIGGER`, locks, `PREPARE`). |
| `aws-1-ap-southeast-1.pooler.supabase.com:6543` *(Transaction Mode)* | `Test-NetConnection` | **`TcpTestSucceeded: True`** (`13.213.241.248`) | Reachable, though port `5432` (Session Mode) is preferred for schema migrations over port `6543` (Transaction Mode). |
| `db.medevquytqjeclzzdxzr.supabase.co:5432` *(Direct Postgres Host)* | `Test-NetConnection` | `TcpTestSucceeded: False` *(Name resolution failed)* | Expected on IPv4-only local networks when Supabase's direct DB endpoint uses IPv6-only routing; CLI uses the Supavisor pooler URL stored in `supabase/.temp/pooler-url`. |
| `https://medevquytqjeclzzdxzr.supabase.co` *(API Gateway)* | HTTPS GET (`/auth/v1/health` & `/rest/v1/`) | Gateway responds (`401 Unauthorized` without full auth context) | HTTPS edge routing is live. |
| Supabase CLI login-role provisioning (`Initialising login role...`) | `npx supabase migration list --remote` | **Failed (`544 DbConfigLoginRoleStatusError`)** | Fails on Supabase's control-plane `cli/login-role` API before CLI connects to Supavisor. |

---

## 4. Dashboard SQL Editor Verification (Manual Step Needed)

Automated Dashboard verification could not run from this workstation (`chrome_devtools` MCP `DevToolsActivePort` unavailable). **Dashboard SQL verification is therefore NOT YET VERIFIED** and must be checked manually in the Supabase Dashboard.

Run these **strictly read-only** queries in **Supabase Dashboard → Project `medevquytqjeclzzdxzr` → SQL Editor** (do **not** create or alter `supabase_migrations.schema_migrations`):

```sql
-- 1. Confirm live PostgreSQL connection and version
SELECT version(), current_database(), current_user, NOW() AS checked_at;

-- 2. Check whether Supabase migration history table exists yet
SELECT to_regclass('supabase_migrations.schema_migrations') AS migration_table;

-- 3. ONLY if step 2 returned 'supabase_migrations.schema_migrations', inspect applied versions:
SELECT version, name
FROM supabase_migrations.schema_migrations
ORDER BY version ASC;
```

Compare results against the `12` untouched local migrations:
`0001_extensions_and_helpers.sql` through `0012_security_and_concurrency_hardening.sql`.

---

## 5. Remote Migration History Status

- **Remote CLI inspection today:** Blocked by `544 DbConfigLoginRoleStatusError`.
- **Last known verified remote state (`2026-12-09` in Phase 4.2B.3B):** `0` applied migrations (`""` for `0001`–`0012`). Confirm whether Dashboard shows `migration_table = NULL` (or empty `0` rows) before proceeding.

---

## 6. Root Cause & Most Likely Explanation

`npx supabase migration list --remote` (and `db push --remote`) without `-p` / `--password` calls Supabase Management API's ephemeral `cli/login-role` endpoint to create a temporary `cli_login_postgres` database user. That control-plane call is timing out on HTTP `544` (`Connection terminated due to connection timeout`), even though:
- `status.supabase.com` reports `All Systems Operational`,
- project `medevquytqjeclzzdxzr` reports `ACTIVE_HEALTHY`, and
- Supavisor Session Mode (`aws-1-ap-southeast-1.pooler.supabase.com:5432`) accepts TCP connections cleanly over IPv4 (`TcpTestSucceeded: True`).

Possible causes on the hosted project side:
1. Transient control-plane -> Postgres connectivity timeout on `cli_login_postgres` role creation in `ap-southeast-1` (sometimes resolved by restarting the database instance in Supabase Dashboard → Settings → Database / General).
2. Direct DB / control-plane role bootstrap delay that is completely avoided when connecting directly to Supavisor Session Mode (`5432`) using the project's **database password**.

---

## 7. Safe Recovery Procedure (Read-Only CLI Verification First)

### Option A — Check Dashboard & Restart Database (if Dashboard SQL Editor fails or stalls)

1. Open Supabase Dashboard for `medevquytqjeclzzdxzr` (`yuvrajghadi's Project`) and run the read-only SQL queries in Section 4.
2. If SQL Editor fails to connect or times out, restart the staging database cleanly from **Project Settings → General / Database**, wait ~60 seconds, and test `npx supabase migration list --remote` once.

### Option B — Bypass `cli/login-role` via Direct Session-Mode Password Authentication (Local Only)

`npx supabase migration list --help` confirms `-p` / `--password` targets the linked project directly without invoking `Initialising login role...`, connecting through the cached Supavisor Session Mode URL (`aws-1-ap-southeast-1.pooler.supabase.com:5432`).

To avoid saving your database password in chat, files, `.env*`, or PowerShell `PSReadLine` history, run this **read-only check locally** in PowerShell:

```powershell
$cred = [System.Net.NetworkCredential]::new(
  '',
  (Read-Host -AsSecureString 'Enter staging database password (masked)')
)
try {
  npx supabase migration list --remote -p $cred.Password
} finally {
  $cred = $null
}
```

- Uses masked `Read-Host -AsSecureString` input so nothing echoes to screen or saves to `.env*` / command history.
- Connects over Supavisor **Session Mode (`port 5432`)**, which supports migrations and DDL safely (unlike Transaction Mode `6543`).
- Do **not** run `db push` until `npx supabase migration list --remote` succeeds and confirms expected migration state (`0` applied).

---

## 8. Local Project Integrity & Remaining Blockers

- **Local Integrity Verified:**
  - All 12 migrations (`0001`–`0012`) untouched.
  - `supabase/config.toml` passes `npx supabase config validate`.
  - `.env.local` and `supabase/.temp/` ignored (`git check-ignore -v`).
  - Git working tree untouched (`docs/PHASE_4_3A_3_VERCEL_DEPLOYMENT_VERIFICATION.md`, `docs/PHASE_4_3B_1_SUPABASE_STAGING_MIGRATION_REPORT.md` preserved).
  - Active frontend provider remains `'local'`; `checkout_enabled` remains `FALSE`.
- **Remaining Blockers:**
  1. **Remote DB access confirmation:** Confirm Dashboard SQL Editor works and resolve `544 DbConfigLoginRoleStatusError` (via DB restart or Option B masked `-p` connection via Session Mode port `5432`).
  2. **Migrations `0001`–`0012`:** Pending deployment after read-only `migration list --remote` passes cleanly.
  3. **Storage & Auth:** Still pending manual Dashboard setup and verification post-push.
