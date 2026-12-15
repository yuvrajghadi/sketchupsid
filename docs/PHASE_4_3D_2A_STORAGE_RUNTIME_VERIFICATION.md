# Phase 4.3D.2A — Storage Runtime & Image Processing Verification Report

**Project:** Sid's Artverse  
**Workspace:** `C:\webdevelopement\theartist\`  
**Hosted Staging Target (Untouched):** `medevquytqjeclzzdxzr` (`ACTIVE_HEALTHY`, PostgreSQL `17.12`, hosted migration history unchanged at `0001`–`0013`)  
**Verification Date:** December 15, 2026  

---

## Executive Summary

Phase 4.3D.2A audited `imageProcessor.ts`, inspected and hardened both Supabase Edge Functions (`admin-artwork-media`, `admin-original-signed-url`) plus shared runtime helpers (`edgeRuntime.ts`, `artworkStorageWorkflow.ts`), verified real artwork JPEG assets alongside PNG/WebP binary contracts, exercised real Web-Standard HTTP `Request`/`Response` and RFC 7578 `multipart/form-data` execution in Vitest, and re-verified local PostgreSQL `16.11` migrations and security tests.

- **Local TypeScript (`npx tsc --noEmit`):** PASS (`exit 0`)
- **Local Vitest (`npm test`):** PASS (`7` test files, `89/89` tests, including `10` new Edge HTTP + real-image tests)
- **Production Build (`npm run build`):** PASS (`2810` modules built in `1.40s`, `exit 0`)
- **Isolated PG `16.11` (`0001`–`0014` + `01`, `02`, `04`, `05`):** PASS (note on superseded `03` below)
- **Docker Desktop & Deno Workstation Availability:** Unavailable locally (`docker` and `deno` are not installed), so live `Deno.serve`, WASM bundling via `static_files`, live Supabase Storage daemon HTTP checks, and signed-URL token expiry remain blocked pending workstation tooling installation.

**Final Recommendation:** **CONDITIONAL PASS**

---

## 1. Workstation Environment Audit (Docker Desktop, Deno & CLI)

Checked workstation binaries without modifying system-level configuration:

| Tool / Binary | Status | Observed Details |
|---|---|---|
| `node` | Present | `v20.19.0` |
| `psql.exe` / PostgreSQL | Present | `C:\Program Files\PostgreSQL\16\bin\psql.exe` (`16.11`) |
| `wsl.exe` | Present | `C:\WINDOWS\system32\wsl.exe` |
| `docker` | **Not installed** | Not found in `PATH` or `C:\Program Files\Docker\Docker\Docker Desktop.exe` |
| `deno` | **Not installed** | Not found in `PATH` or `%USERPROFILE%\.deno\bin\deno.exe` |
| `supabase` CLI | Not installed globally | `npx --no-install supabase --version` failed (`ENOTFOUND registry.npmjs.org` inside offline sandbox; requires `npx` network cache or global install) |

### Workstation Installation Requirements (For User Approval)
Before running a live local Supabase stack and `deno check`/`supabase functions serve`:
1. Install **Docker Desktop for Windows** (with WSL 2 backend enabled using `wsl.exe`).
2. Install **Deno CLI** (e.g., `irm https://deno.land/install.ps1 | iex` in PowerShell, or `winget install DenoLand.Deno`).
3. Ensure `supabase` CLI (`>= 2.7.0`, supporting `static_files` in `config.toml`) is available (via `npx supabase` online or devDependency/binary install).

---

## 2. `imageProcessor.ts` Audit & WASM Encoder Evaluation

### Audit Findings
- Audited [imageProcessor.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/imageProcessor.ts): no pixel decoder/resizer/WebP encoder library is bundled yet.
- `createImageProcessor(encoder?: PixelResizeWebpEncoder)` implements:
  1. Strict binary validation and EXIF orientation parsing (`detectImageMimeFromMagicBytes`, `inspectAndValidateImageBinary`).
  2. Non-upscaling, aspect-ratio-preserving target calculation (`computeTargetDimensions`: `<= 1800 px` display, `<= 720 px` thumb).
  3. Metadata stripping on public derivatives (`stripImageMetadata`: JPEG `APP1`–`APP15`/`COM`, PNG `eXIf`/`tEXt`/`iTXt`/`zTXt`, WebP `EXIF`/`XMP `).
  4. Injected `encoder` path OR validated pre-encoded client/pipeline WebP derivatives (`display <= 2 MiB`, `thumb <= 300 KB`, matching aspect ratio).
  5. Explicit failure (`StorageSecurityError('IMAGE_ENCODER_UNAVAILABLE', ..., 501)`) when neither `encoder` nor `preEncodedDerivatives` is supplied — **no silent bypass or raw copy into `artwork-public`**.

### Supabase Edge Runtime WASM Evaluation
- Evaluated `@imagemagick/magick-wasm` (`npm:@imagemagick/magick-wasm@^0`) vs `@jsquash/webp` / `@jsquash/resize` / `imagescript` / `sharp`:
  - `sharp` requires native libvips (`Node`-only, incompatible with Deno Edge Runtime).
  - `imagescript` lacks native WebP encoding.
  - `@imagemagick/magick-wasm` is Supabase's documented WebAssembly solution supporting JPEG/PNG/WebP decode, EXIF `autoOrient()`, metadata `strip()`, resizing, and `MagickFormat.Webp` output in a single WASM module.
  - However, Supabase Edge Functions require loading `magick.wasm` via `Deno.readFile(...)` plus `[functions.<name>] static_files` in [config.toml](file:///c:/webdevelopement/theartist/supabase/config.toml) and **Docker-backed CLI bundling** (`supabase functions deploy` without `--use-api`).
- **Decision:** Because `deno` and `docker` are unavailable on this workstation, adding an unverified `npm:@imagemagick/magick-wasm` import and `.wasm` static file without executing `deno check` or Supabase Edge Runtime tests would risk unverified runtime cold-start errors. Therefore, the explicit `501 IMAGE_ENCODER_UNAVAILABLE` guard in [admin-artwork-media/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/admin-artwork-media/index.ts) is retained until Deno/Docker are available to verify `magick-wasm` end-to-end.

### Real Image Asset & Codec Validation Tests ([supabaseEdgeRuntime.test.ts](file:///c:/webdevelopement/theartist/src/utils/__tests__/supabaseEdgeRuntime.test.ts))
- `public/artworks/20261206_111834.jpg` (`5,244,730` bytes, `> 5 MiB`): passes `15 MiB` `artwork-originals` validation (`> 2000 px` natural dimensions) and is **rejected** against the `5 MiB` `artwork-public` ceiling (`FILE_TOO_LARGE`, HTTP `413`).
- `public/artworks/shivaji-maharaj.jpg` (`203,852` bytes, `709 × 841 px`): validated cleanly; `stripImageMetadata` preserves JPEG `FF D8` SOI and `FF D9` EOI markers and `709 × 841` natural dimensions; injected `PixelResizeWebpEncoder` preserves original binary verbatim and targets non-upscaled `709 × 841` display and aspect-locked `607 × 720` thumb (`RIFF....WEBP` verified).
- PNG (`1600 × 1200` with `eXIf`/`tEXt`) & WebP (`1200 × 900` with `VP8X` + `EXIF`/`XMP`): metadata chunks stripped cleanly, reduced byte length verified, dimensions preserved.

---

## 3. Edge Function Runtime Inspection & Fixes Applied

Inspected [admin-artwork-media/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/admin-artwork-media/index.ts), [admin-original-signed-url/index.ts](file:///c:/webdevelopement/theartist/supabase/functions/admin-original-signed-url/index.ts), [edgeRuntime.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/edgeRuntime.ts), [adminAuth.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/adminAuth.ts), and [artworkStorageWorkflow.ts](file:///c:/webdevelopement/theartist/supabase/functions/_shared/artworkStorageWorkflow.ts).

### Defects Found & Fixed Locally
1. **Non-testable top-level `Deno.serve` + unguarded `Deno.env.get`:** Extracted Web-Standard exported handlers (`handleAdminArtworkMediaRequest`, `handleAdminOriginalSignedUrlRequest`), guarded `Deno.serve`, and added `readEdgeEnv` in `edgeRuntime.ts` so HTTP handlers run cleanly in both Deno and Vitest without modifying Deno module imports.
2. **Single-origin-only CORS parser (`edgeRuntime.ts`):** Updated `buildCorsHeaders` to support comma-separated `ALLOWED_ORIGIN` entries (e.g., staging + `http://localhost:5173`), echo only exact allowlisted origins with `Vary: Origin`, fall back to the first allowlisted origin when an attacker sends an untrusted `Origin`, and set `Access-Control-Max-Age: 600`.
3. **Malformed JSON returning HTTP `500`:** Added `parseJsonObjectBody` / try-catch JSON guards in both Edge Functions returning `400 INVALID_JSON` on invalid syntax or non-object payloads.
4. **Unsafe `sortOrder` & partial-derivative handling (`admin-artwork-media` & `artworkStorageWorkflow.ts`):** Rejected non-integer/negative `sortOrder` (`NaN`, `-5`) with `400 INVALID_SORT_ORDER` before touching Storage, rejected `File` payloads placed in text form fields (`400 INVALID_FIELD`), and rejected partial `display`-without-`thumbnail` uploads (`400 INCOMPLETE_DERIVATIVES`).
5. **Unsafe `expiresInSeconds` (`admin-original-signed-url` & `artworkStorageWorkflow.ts`):** Rejected non-finite or non-positive TTLs (`-10`, `NaN`, strings) with `400 INVALID_TTL` while preserving `[30, 300]` clamping (`SIGNED_URL_TTL_SECONDS = 180`).

### Verified HTTP & Security Behaviors (`supabaseEdgeRuntime.test.ts`, 10/10 Passed)
- `OPTIONS` CORS preflight, multi-origin matching, untrusted-origin non-reflection, and missing-env `500 SERVER_CONFIG_MISSING`.
- `405 METHOD_NOT_ALLOWED` + `Cache-Control: no-store` on non-`POST` requests.
- `401 MISSING_AUTH_HEADER` / `INVALID_JWT`, `403 FORBIDDEN_NON_ADMIN`, and `403 MFA_AAL2_REQUIRED` (when `requireAal2=true` and `aal='aal1'`).
- RFC 7578 `multipart/form-data` `201` admin artwork upload (`3` bucket objects + `artwork_images` DB record + audit log) and `200` `delete` clearing DB + Storage objects.
- `415 FORBIDDEN_ACTIVE_CONTENT` rejecting SVG spoofed with `image/webp` over HTTP multipart upload.
- `413 FILE_TOO_LARGE` rejecting payloads exceeding `15 MiB`.
- `415 WEBP_DERIVATIVE_REQUIRED` & `200` canonical `journal/<entryId>/<imageId>/display.webp` check on `upload-editorial`.
- Compensating rollback on `replace` DB failure: new Storage objects removed, existing DB row and previous `3` Storage objects intact.
- Signed URL endpoint enforcing `400 INVALID_TTL`, `404 ORIGINAL_NOT_FOUND`, `200` signed URL (`expiresInSeconds` clamped `<= 300`), and `Cache-Control: no-store`.

---

## 4. `Frame3DViewer` CORS & Image Loading Audit

Inspected [Frame3DViewer.tsx](file:///c:/webdevelopement/theartist/src/three/Frame3DViewer.tsx#L162-L173):
- For remote `http(s)://` URLs (`artwork.imageUrl`), `Frame3DViewer` sets `img.crossOrigin = 'anonymous'` and appends `?cors=1` (or `&cors=1` when query parameters exist) to bypass cached non-CORS browser entries safely before drawing into `THREE.CanvasTexture`.
- Existing [ArtworkImage.tsx](file:///c:/webdevelopement/theartist/src/components/common/ArtworkImage.tsx) preserves `onError` fallback and [supabaseStorageRepository.ts](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseStorageRepository.ts) continues rejecting `originals/*` paths from public URL resolution.

---

## 5. Regression Verification Results

| Check | Outcome | Observed Result |
|---|---|---|
| `npx tsc --noEmit` | **PASS** | Exit `0`, zero diagnostics |
| `npm test` (Vitest) | **PASS** | `7` files, `89/89` tests passed (`supabaseEdgeRuntime.test.ts`: `10/10`, `supabaseStorageSecurity.test.ts`: `12/12`, existing `67` tests preserved) |
| `npm run build` | **PASS** | `tsc -b && vite build` transformed `2810` modules cleanly (`exit 0`) |
| PG `16.11` (`0001`–`0014` + `01`, `02`, `04`, `05`) | **PASS** | Clean isolated cluster (`00_supabase_local_shim.sql`): `01`, `02`, `04`, `05` all printed `*_PASSED` |
| PG `16.11` legacy `03_phase41b_security_regression_tests.sql` | **SUPERSEDED (Expected fail)** | Fails `STG-01` post-Phase 4.2B.3A because [0010_rls_policies.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0010_rls_policies.sql#L375-L381) removed direct `storage.objects` DDL under `postgres`, and [0014_artwork_storage_setup.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0014_artwork_storage_setup.sql) consolidated the old 5-bucket layout into `artwork-public` + `artwork-originals` (verified by `05_phase43d2_storage_setup_tests.sql`) |

---

## 6. Remaining Blockers Before Changing to `PASS`

1. **Docker Desktop & Deno Missing Locally:** Live `deno check`, `supabase start`, `supabase functions serve`, real `Deno.serve` HTTP requests against local GoTrue JWTs and Supabase Storage REST/CDN endpoints, real HTTP `413`/`415` bucket enforcement, real signed-URL `180s` expiration, and real Three.js browser `crossOrigin='anonymous'` fetch against live Storage headers could not be executed locally.
2. **Server-Side WASM WebP Encoder Unverified in Edge Runtime:** `@imagemagick/magick-wasm` initialization (`Deno.readFile` + `static_files`) cannot be verified until Docker/Deno are installed; `admin-artwork-media` safely enforces `501 IMAGE_ENCODER_UNAVAILABLE` unless pre-encoded WebP derivatives are provided.

---

## 7. Compliance Check

- Hosted Supabase `medevquytqjeclzzdxzr`: **Untouched** (`0014`, hosted buckets, Edge Functions, Auth users, and Vercel unchanged).
- Migrations `0001`–`0014`: **Unchanged**.
- Frontend default data provider: **Local provider intact**.
- Git working tree: **Clean of commits/pushes**.

**Final Status: CONDITIONAL PASS**
