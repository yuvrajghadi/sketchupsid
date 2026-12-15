# Sid's Artverse — Phase 4.3D.2: Local Supabase Storage Implementation Report

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Target Project Ref (Untouched in This Phase):** `medevquytqjeclzzdxzr`  
**Implementation Mode:** Strictly Local Only (Hosted Storage, DB, Auth, Vercel, Provider, Checkout, and Git Untouched)  
**Completed At:** `2026-12-15` (`23:15+05:30`)  
**Final Status:** **CONDITIONAL PASS** — All local SQL (`0001`–`0014`, tests `01`–`05`), TypeScript (`tsc --noEmit`), Vitest (`79/79`), and Vite build checks pass; live Deno Edge Runtime HTTP entrypoints (`Deno.serve`) and Supabase Storage HTTP enforcement (`file_size_limit`, `allowed_mime_types`, `createSignedUrl`) require a Docker Supabase local stack or authorized staging deployment for end-to-end HTTP verification.

---

## 1. Files Created & Modified

### Created Files
- [supabase/migrations/0014_artwork_storage_setup.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0014_artwork_storage_setup.sql) — Two-bucket configuration (`artwork-public`, `artwork-originals`) and least-privilege `storage.objects` policy (`artwork_public_read`).
- [supabase/tests/05_phase43d2_storage_setup_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/05_phase43d2_storage_setup_tests.sql) — PostgreSQL tests (`STG-001`..`STG-014`) verifying bucket specs, canonical UUID path RLS, zero direct client writes, and `artwork-originals` isolation.
- [supabase/functions/deno.json](file:///c:/webdevelopement/theartist/supabase/functions/deno.json) — Deno import map (`@supabase/supabase-js`).
- [supabase/functions/_shared/storagePolicy.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/storagePolicy.ts) — Magic-byte signature validator, binary image header/EXIF orientation parser, anti-SVG/HTML/executable/ZIP guards, pixel/dimension bounds, and UUID path builder.
- [supabase/functions/_shared/imageProcessor.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/imageProcessor.ts) — Reusable server-side processor (`computeTargetDimensions`, JPEG/PNG/WebP EXIF & metadata stripper, `ImageProcessorAdapter` enforcing WebP derivatives without silent skip).
- [supabase/functions/_shared/adminAuth.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/adminAuth.ts) — JWT + `public.is_artist_admin()` + `public.admin_users` + optional `public.is_artist_admin_aal2()` verifier.
- [supabase/functions/_shared/artworkStorageWorkflow.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/artworkStorageWorkflow.ts) — Compensating-transaction workflows for upload, replace, delete, private signed URLs, and editorial media.
- [supabase/functions/_shared/edgeRuntime.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/edgeRuntime.ts) — Shared Deno CORS allowlist, server-only `SUPABASE_SERVICE_ROLE_KEY` client initialization, and structured JSON error responses.
- [supabase/functions/admin-artwork-media/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/admin-artwork-media/index.ts) — Edge Function entrypoint for `upload`, `replace`, `delete`, and `upload-editorial`.
- [supabase/functions/admin-original-signed-url/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/admin-original-signed-url/index.ts) — Edge Function entrypoint for `180s` private original signed URLs.
- [src/repositories/supabase/supabaseStorageRepository.ts](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseStorageRepository.ts) — Browser-safe Storage adapter implementing `ArtworkStorageAdapter`.
- [src/utils/__tests__/supabaseStorageSecurity.test.ts](file:///c:/webdevelopement/theartist/src/utils/__tests__/supabaseStorageSecurity.test.ts) — `12` Vitest unit & security tests covering binary validation, auth, rollbacks, URL resolution, and private path isolation.

### Modified Files (Additive & Backwards-Compatible)
- [src/types/artwork.ts](file:///c:/webdevelopement/theartist/src/types/artwork.ts#L30-L33) — Added optional `thumbnailUrl?: string` on `Artwork`.
- [src/repositories/interfaces.ts](file:///c:/webdevelopement/theartist/src/repositories/interfaces.ts#L107-L152) — Added `ArtworkStorageAdapter` interface and optional `storage?: ArtworkStorageAdapter` on `RepositoryProvider`.
- [src/repositories/provider.ts](file:///c:/webdevelopement/theartist/src/repositories/provider.ts#L66-L80) — Wired `SupabaseStorageRepository` into `createSupabaseRepositoryProvider()` (`'local'` default unchanged).
- [src/repositories/index.ts](file:///c:/webdevelopement/theartist/src/repositories/index.ts#L28-L31) — Exported `SupabaseStorageRepository` and `PUBLIC_ARTWORK_STORAGE_BUCKET`.
- [src/repositories/supabase/supabaseMappers.ts](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseMappers.ts#L274-L315) — Added optional `resolvePublicUrl` mapper callback populating `imageUrl` and optional `thumbnailUrl`.
- [src/repositories/supabase/supabaseCoreRepositories.ts](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts#L74-L130) — Wired `SupabaseStorageRepository.resolvePublicUrl` into `SupabaseArtworkRepository.hydrateArtworks()`.
- [src/components/gallery/ArtworkCard.tsx](file:///c:/webdevelopement/theartist/src/components/gallery/ArtworkCard.tsx#L75-L80) — Renders `artwork.thumbnailUrl || artwork.imageUrl` in gallery grid cards without altering local/Base64 behavior.

*(Migrations `0001`–`0013` remain completely unmodified.)*

---

## 2. Bucket Definitions

| Bucket ID | Public Read | Size Limit | Allowed MIME Types | Canonical Object Path Patterns |
|---|---|---|---|---|
| `artwork-public` | `TRUE` | `5 MiB` (`5,242,880` B) | `image/jpeg`, `image/png`, `image/webp` | `artworks/<artwork_uuid>/<image_uuid>/thumb.webp`, `artworks/<artwork_uuid>/<image_uuid>/display.webp`, `journal/<entry_uuid>/<image_uuid>/display.webp`, `studio/<image_uuid>/display.webp` |
| `artwork-originals` | `FALSE` | `15 MiB` (`15,728,640` B) | `image/jpeg`, `image/png`, `image/webp` | `originals/<artwork_uuid>/<image_uuid>.<jpg\|png\|webp>` |

No temporary upload bucket was created.

---

## 3. Storage Policy Design (`0014_artwork_storage_setup.sql`)

- **`REVOKE ALL ON storage.buckets, storage.objects FROM PUBLIC, anon, authenticated;`**
- **`GRANT SELECT ON storage.objects TO anon, authenticated;`** (zero `INSERT`, `UPDATE`, or `DELETE` grants for any client role — direct browser uploads/deletes are blocked at both grant and RLS layers).
- **Single `SELECT` Policy (`artwork_public_read`):** Permits `anon` and `authenticated` `SELECT` strictly when `bucket_id = 'artwork-public'` and `name` matches the strict UUID regex for `artworks/.../(thumb|display).webp`, `journal/.../display.webp`, or `studio/.../display.webp`.
- **`artwork-originals`:** Zero public or direct client `SELECT` policies; accessible only via `service_role` inside `admin-original-signed-url`.
- **Hosted Owner Guard:** On hosted Supabase where `storage.objects` is owned by `supabase_storage_admin`, `0014` checks table ownership before running `CREATE POLICY` so `supabase db push` does not abort with `42501`, and documents the exact policy SQL for Dashboard / storage-owner provisioning.

---

## 4. Edge Function Architecture & Authorization Flow

- **Entrypoints:**
  - `admin-artwork-media`: `POST` JSON (`{ action: 'delete', imageId }`) or `multipart/form-data` (`upload`, `replace`, `upload-editorial`).
  - `admin-original-signed-url`: `POST` JSON (`{ imageId, expiresInSeconds }`), capping TTL between `30s` and `300s` (default **`180s`**).
- **Authorization Flow (`verifyArtistAdminRequest` in [adminAuth.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/adminAuth.ts)):**
  1. Require `Authorization: Bearer <jwt>` (`401` if missing/malformed).
  2. Verify JWT via `userClient.auth.getUser()` (`401` if invalid/expired).
  3. Call PostgreSQL `userClient.rpc('is_artist_admin')` (`403` if not `true`).
  4. Cross-check `public.admin_users` via `serviceClient` (`id = user.id`, `is_active = true`, `role = 'artist_admin'`).
  5. When `ADMIN_REQUIRE_AAL2=true`, call `userClient.rpc('is_artist_admin_aal2')` and verify `user.aal === 'aal2'` (`403 MFA_AAL2_REQUIRED`).
  6. Only after all checks succeed does `serviceClient` (`SUPABASE_SERVICE_ROLE_KEY`, read strictly from `Deno.env`) touch Storage or `artwork_images`.

---

## 5. Image Processing & Upload Validation

- **Magic-Byte & Anti-Spoofing Validation ([storagePolicy.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/storagePolicy.ts)):** Inspects binary headers directly (JPEG `FF D8 FF`, PNG `89 50 4E 47`, WebP `RIFF...WEBP`), rejecting SVG, XML, HTML, PE (`MZ`), ELF, `#!` scripts, ZIP containers, MIME spoofing, extension mismatches, traversal characters, dimensions `> 12000 px`, and pixel budgets `> 100 MP`.
- **Image Processor ([imageProcessor.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/imageProcessor.ts)):**
  - Preserves original bytes unmodified for `artwork-originals`.
  - Strips JPEG `APP1`–`APP15`/`COM`, PNG `eXIf`/`tEXt`/`iTXt`/`zTXt`, and WebP `EXIF`/`XMP ` metadata on public derivatives.
  - Parses JPEG EXIF orientation (`0x0112`) and swaps natural dimensions for rotated photos (`5`–`8`).
  - Computes aspect-locked `display` (`<= 1800 px`) and `thumb` (`<= 720 px`) targets without upscaling.
  - Isolates pixel WebP re-encoding behind `ImageProcessorAdapter`: if no Deno WASM encoder is injected and validated pre-encoded WebP derivatives (`display <= 2 MiB`, `thumb <= 300 KB`, aspect-locked) are not supplied, it throws `501 IMAGE_ENCODER_UNAVAILABLE` rather than silently copying unoptimized originals into `artwork-public`.

---

## 6. Database Integration & Compensation Workflow

- **Read Path:** `SupabaseArtworkRepository` reads `public.public_artwork_images` (`SECURITY INVOKER`) and resolves relative paths via `SupabaseStorageRepository.resolvePublicUrl()`, preserving `/artworks/*` local seeds and `data:` URLs while blocking `originals/*` paths from public URL builders.
- **Compensating Consistency ([artworkStorageWorkflow.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/artworkStorageWorkflow.ts)):**
  - **Upload:** Uploads `original`, `display`, and `thumb` (rolling back earlier uploads if a batch upload fails) → inserts `artwork_images` (triggering `trg_sync_public_artwork_image_catalogue`) → if DB insert fails, removes all 3 newly uploaded Storage objects.
  - **Replace:** Uploads new objects under a **new UUID** while keeping previous objects live → updates `artwork_images` (syncing projection) → if DB update fails, removes **new** objects only; if DB update succeeds, deletes superseded old objects and reports any non-fatal `cleanupWarnings` for retry.
  - **Delete:** Deletes `artwork_images` row **first** (immediately clearing `public_artwork_image_catalogue` via trigger) → deletes objects from `artwork-public` and `artwork-originals`.

---

## 7. Verification Results

| Check | Scope & Environment | Result |
|---|---|---|
| **PostgreSQL `16.11` (`0001`–`0013` + `01`–`04`)** | Disposable local PG `16.11` with [00_supabase_local_shim.sql](file:///c:/webdevelopement/theartist/supabase/tests/00_supabase_local_shim.sql) | **PASS** (`01`, `02`, `03`, `04` all passed) |
| **PostgreSQL `16.11` (`0014` + `05`)** | [0014_artwork_storage_setup.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0014_artwork_storage_setup.sql) + [05_phase43d2_storage_setup_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/05_phase43d2_storage_setup_tests.sql) (`STG-001`..`STG-014`) | **PASS** (`PHASE_43D2_STORAGE_SETUP_TESTS_PASSED`) |
| **TypeScript (`npx tsc --noEmit`)** | Strict typecheck across `src/` | **PASS** (`exit 0`) |
| **Vitest (`npm test`)** | `6` test files, `79` tests (including `12` new tests in [supabaseStorageSecurity.test.ts](file:///c:/webdevelopement/theartist/src/utils/__tests__/supabaseStorageSecurity.test.ts) using real binary parsers & strict `adminAuth` checks) | **PASS** (`79/79`) |
| **Production Build (`npm run build`)** | `tsc -b && vite build` (`2810` modules) | **PASS** (`exit 0`) |

---

## 8. Known Limitations & Local/Hosted Prerequisites

### Tests Requiring a Real Local Docker Supabase Stack (or Authorized Staging)
Because `deno` and Docker Desktop (`supabase start`) are not installed on this Windows host:
1. Live `Deno.serve` HTTP execution of `admin-artwork-media` and `admin-original-signed-url` was **not** executed over HTTP locally (only the shared pure-TS auth, validation, image processor, and workflow modules ran under Vitest).
2. Live Supabase Storage server enforcement of `file_size_limit`, `allowed_mime_types`, `createSignedUrl` token expiry, and CDN `Access-Control-Allow-Origin` headers for `Frame3DViewer` (`crossOrigin = 'anonymous'`) requires a real Supabase Storage daemon.
3. Server-side pixel resizing/WebP encoding from raw JPEGs in Deno requires wiring a Deno-compatible WASM encoder (or passing validated client-resized WebP derivatives from Admin UI alongside the raw original).

### Local Setup Instructions (Once Docker Desktop + Deno Are Available)
1. Start local Supabase: `npx supabase start`
2. Apply migrations `0001`–`0014`: `npx supabase db reset`
3. Serve Edge Functions locally: `npx supabase functions serve --env-file supabase/.env.local` (never commit secrets).

### Hosted Deployment Prerequisites (Future Authorized Phase Only)
1. Deploy `0014_artwork_storage_setup.sql` via `supabase db push` and create `artwork_public_read` policy on `storage.objects` under `supabase_storage_admin` (Supabase Dashboard → Storage → Policies) if `0014` logs the owner notice.
2. Deploy `admin-artwork-media` and `admin-original-signed-url` Edge Functions and configure `ALLOWED_ORIGIN` (plus `ADMIN_REQUIRE_AAL2=true` after TOTP MFA enrollment).
3. Obtain artist approval on `15 MiB` archival limit, `image4.jpeg`, and public studio contact fields before seeding.

---

## Final Status

**CONDITIONAL PASS**
