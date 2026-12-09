# Sid's Artverse — Phase 4.2B.3A: Staging Migration & Storage Preparation Guide

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Staging Project Ref:** `medevquytqjeclzzdxzr` (`ap-southeast-1`, Hosted PostgreSQL `17.12.0.002`)  
**Supabase CLI Verified:** `3.5.0`  
**Phase Status:** Preparation Only (`0` migrations applied remotely; `checkout_enabled = false`)

---

## 1. Original vs. Modified Migration `0010_rls_policies.sql`

### Why Separation Was Required

Lines 377–409 of the original `0010_rls_policies.sql` inserted the 5 buckets into `storage.buckets` and executed:
- `DROP POLICY IF EXISTS public_media_read ON storage.objects;`
- `CREATE POLICY public_media_read ON storage.objects ...`
- `DROP POLICY IF EXISTS admin_storage_all ON storage.objects;`
- `CREATE POLICY admin_storage_all ON storage.objects ...`

On hosted Supabase PostgreSQL (`17.12`), `storage.buckets` and `storage.objects` are managed tables owned by **`supabase_storage_admin`**, whereas CLI migrations run under `postgres` / `cli_login_postgres`. PostgreSQL strictly requires table ownership for `DROP POLICY` / `CREATE POLICY`, so executing those statements inside `supabase db push` raises SQLSTATE `42501: must be owner of table objects` and aborts `0010`.

### Exact Change Made (With Byte-for-Byte Backup)

- **Untouched Backup Preserved:** [supabase/backups/0010_rls_policies.original.sql](file:///C:/webdevelopement/theartist/supabase/backups/0010_rls_policies.original.sql) *(verified identical via SHA-256 hash prior to editing; stored outside `supabase/migrations/` so CLI does not treat it as an active migration)*.
- **Modified Migration:** [supabase/migrations/0010_rls_policies.sql](file:///C:/webdevelopement/theartist/supabase/migrations/0010_rls_policies.sql):
  - **Retained Unchanged (Lines 1–373):** RLS enabled on all 22 `public` tables, `REVOKE ALL ON ALL TABLES IN SCHEMA public`, least-privilege `GRANT` statements, `public.public_studio_settings` view, `public.public_artwork_images` view, and all `public.*` table RLS policies.
  - **Extracted to Manual / Dashboard Owner Setup:** Lines 377–409 (`storage.buckets` and `storage.objects` DDL) removed from `0010` and documented in Sections 2–4 below.

---

## 2. Required Storage Bucket Configuration

Documented strictly from [supabase/config.toml](file:///C:/webdevelopement/theartist/supabase/config.toml) (`[storage] file_size_limit = "15MiB"`), [PHASE_4_SECURITY_PLAN.md](file:///C:/webdevelopement/theartist/PHASE_4_SECURITY_PLAN.md), and the original `0010` SQL:

| Bucket ID / Name | Visibility (`public`) | Allowed Uploader | Verified Size Limit | Verified Allowed MIME Types / Constraints |
|---|---|---|---|---|
| `artwork-originals` | **Private** (`FALSE`) | Admin JWT via `create-upload-url` / Admin Edge Fn | `<= 15 MB` (`15MiB` max in `config.toml`) | `image/jpeg`, `image/png`, `image/webp` (magic-byte verified). **SVG strictly rejected.** |
| `artwork-display` | **Public CDN** (`TRUE`) | Server / Admin Edge Fn only | `<= 2 MB` *(aspect-locked derivative)* | Derived web image formats (JPEG/PNG/WebP — SVG excluded per app security rules) |
| `artwork-thumbnails` | **Public CDN** (`TRUE`) | Server / Admin Edge Fn only | `<= 300 KB` *(aspect-locked grid thumbnail)* | Derived web image formats (JPEG/PNG/WebP — SVG excluded) |
| `journal-media` | **Public CDN** (`TRUE`) | Admin JWT via `create-upload-url` | `<= 5 MB` | `image/jpeg`, `image/png`, `image/webp` |
| `private-documents` | **Private** (`FALSE`) | Admin JWT only | *Not yet specified in Phase 4 docs* *(inherits global `15MiB` ceiling unless narrowed)* | *Not yet specified in Phase 4 docs — keep private admin-only* |

> **Do not invent missing constraints:** Until client requirements specify exact invoice/tax PDF MIME rules for `private-documents`, keep its bucket private (`public = FALSE`) and admin-restricted only.

---

## 3. Exact `storage.objects` Policy Definitions (Verbatim)

When recreating the policies in Supabase Dashboard (which executes under storage-owner privileges), **compare the generated SQL expression character-for-character** against the original [0010_rls_policies.original.sql](file:///C:/webdevelopement/theartist/supabase/backups/0010_rls_policies.original.sql):

### Policy 1 — `public_media_read`
- **Table:** `storage.objects`
- **Allowed Operation:** `SELECT`
- **Target Roles:** `anon, authenticated`
- **USING Expression:**
  ```sql
  bucket_id IN ('artwork-display', 'artwork-thumbnails', 'journal-media')
  ```
- **Complete SQL Equivalent:**
  ```sql
  CREATE POLICY public_media_read ON storage.objects
    FOR SELECT TO anon, authenticated
    USING (bucket_id IN ('artwork-display', 'artwork-thumbnails', 'journal-media'));
  ```

### Policy 2 — `admin_storage_all`
- **Table:** `storage.objects`
- **Allowed Operations:** `ALL` (`SELECT`, `INSERT`, `UPDATE`, `DELETE`)
- **Target Roles:** `authenticated`
- **USING Expression:**
  ```sql
  public.is_artist_admin()
  ```
- **WITH CHECK Expression:**
  ```sql
  public.is_artist_admin()
  ```
- **Complete SQL Equivalent:**
  ```sql
  CREATE POLICY admin_storage_all ON storage.objects
    FOR ALL TO authenticated
    USING (public.is_artist_admin())
    WITH CHECK (public.is_artist_admin());
  ```

---

## 4. Dashboard Storage Setup Instructions

Execute **after** migrations `0001..0012` deploy (so `public.is_artist_admin()` exists when `admin_storage_all` is created):

1. Open Supabase Dashboard for staging project **`medevquytqjeclzzdxzr`**.
2. Go to **Storage → New bucket** and create each bucket with exact ID, visibility, and file size/MIME settings from Section 2:
   - `artwork-originals` → **Public bucket OFF** (`15 MB`, `image/jpeg, image/png, image/webp`)
   - `artwork-display` → **Public bucket ON** (`2 MB`, `image/jpeg, image/png, image/webp`)
   - `artwork-thumbnails` → **Public bucket ON** (`300 KB`, `image/jpeg, image/png, image/webp`)
   - `journal-media` → **Public bucket ON** (`5 MB`, `image/jpeg, image/png, image/webp`)
   - `private-documents` → **Public bucket OFF**
3. Go to **Storage → Policies** (or `storage.objects` policy modal):
   - Use **For full customization** (NOT an overly permissive wizard template such as `bucket_id = '...'` for `INSERT` by all authenticated users!).
   - Create `public_media_read` (`SELECT`, roles `anon` + `authenticated`, `USING: bucket_id IN ('artwork-display', 'artwork-thumbnails', 'journal-media')`).
   - Create `admin_storage_all` (`ALL`, role `authenticated`, `USING: public.is_artist_admin()`, `WITH CHECK: public.is_artist_admin()`).
4. **Verify Resulting SQL:** Inspect the Policy definition preview / `pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'` and confirm BOTH policies match Section 3 verbatim. Never leave any default `Enable read access for all users` policy on `artwork-originals` or `private-documents`.

---

## 5. Authentication Configuration Verification (`config.toml`)

Verified directly against `supabase` CLI **`3.5.0`** generated reference schema:

```toml
[auth]
enabled = true
enable_signup = true

[auth.email]
enabled = true
double_confirm_changes = true
enable_confirmations = true
```

- CLI `3.5.0` documents:
  - `[auth] enable_signup = true`: controls whether **new users can sign up** (`Existing users can still sign in`).
  - `[auth.email] enabled = true`: replaces deprecated `auth.email.enable_signup`; enables the **email provider** for both sign-in and sign-up (`To block new signups only, set enable_signup = false under [auth] instead`).
- Because `[auth]` already preserves `enable_signup = true` and `[auth.email]` now sets `enabled = true`, email authentication and optional customer registration behavior remain **100% equivalent** with zero CLI warnings (`supabase config validate` passes cleanly).
- Note for production: even with customer `enable_signup = true`, admin privileges are strictly gated by `public.admin_users` (`public.is_artist_admin()`), never by registration alone.

---

## 6. Deployment Sequence for Migrations `0001`–`0012` (Next Phase)

1. Confirm linked staging ref: `npx supabase projects list` shows `medevquytqjeclzzdxzr` (`linked: true`).
2. Confirm clean pre-push migration state: `npx supabase migration list --remote` shows `0` remote entries.
3. Push all 12 migrations in order:
   ```powershell
   npx supabase db push --linked
   ```
4. Configure the 5 Storage buckets and 2 `storage.objects` policies in Supabase Dashboard (Section 4).
5. Provision the initial out-of-band staging artist administrator (Section 7).
6. Populate local git-ignored `.env.local` with staging `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` only.

---

## 7. Required Staging Admin Provisioning & Settings Seed

1. Create/invite the staging artist user under **Authentication → Users** (recommended: enable TOTP MFA).
2. Execute in Supabase SQL Editor:
   ```sql
   INSERT INTO public.admin_users (id, role, is_active)
   VALUES ('<STAGING_AUTH_USER_UUID>', 'artist_admin', TRUE)
   ON CONFLICT (id) DO UPDATE SET role = 'artist_admin', is_active = TRUE;

   INSERT INTO public.studio_settings (
     id, studio_name, artist_name, display_artist_name, studio_title,
     tagline, hero_headline, whatsapp_number, location, checkout_enabled
   )
   VALUES (
     1,
     'Sid''s Artverse',
     'Siddhesh Gaonkar',
     'Siddhesh Gaonkar',
     'Siddhesh Gaonkar · Virar, Maharashtra, India',
     'Where imagination becomes art.',
     'Where imagination becomes art.',
     '918793242979',
     'Virar, Maharashtra, India',
     FALSE
   )
   ON CONFLICT (id) DO NOTHING;
   ```

---

## 8. Post-Deployment Verification Checklist

- [ ] `npx supabase migration list --remote` shows `0001` through `0012` identical locally and remotely.
- [ ] All 22 tables in schema `public` have `relrowsecurity = true`.
- [ ] Views `public.public_studio_settings` and `public.public_artwork_images` return `SELECT` for `anon`, while `public_artwork_images` excludes `original_path`.
- [ ] Anonymous requests fail (`42501` / `401`) on `customer_inquiries`, `orders`, `payments`, `inventory`, `audit_logs`, `admin_users`, and `draft` journal rows.
- [ ] Storage `public_media_read` allows public reads ONLY on `'artwork-display'`, `'artwork-thumbnails'`, `'journal-media'`, and denies anonymous reads/writes on `'artwork-originals'` and `'private-documents'`.
- [ ] Storage `admin_storage_all` allows authenticated `is_artist_admin()` management and rejects non-admin users.
- [ ] Calling `reserve_inventory_item`, `release_inventory_reservation`, or `confirm_inventory_sale` from an `anon` or non-service `authenticated` JWT fails with permission denied (`42501`).
- [ ] `signInArtistAdmin()` succeeds for provisioned admin and immediately signs out + rejects non-admin accounts.

---

## 9. Rollback Considerations

- Because staging project `medevquytqjeclzzdxzr` currently has **`0` applied migrations**, if any migration in `0001..0012` fails mid-push:
  - PostgreSQL wraps each migration file in a transaction, so a failing migration leaves partial state only for previously committed earlier files.
  - Inspect `npx supabase migration list --remote` and Supabase Postgres logs before taking corrective action.
  - Never edit an already-committed remote migration in place once applied; resolve via additive fix migrations (or clean staging reset only if explicitly authorized with zero real user data).
- Local `storageService.ts` (`localStorage`) remains untouched as the active default frontend store (`getRepositoryProvider('local')`), preserving full site operation throughout staging verification.
