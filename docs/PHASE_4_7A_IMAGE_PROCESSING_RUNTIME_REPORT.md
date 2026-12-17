# Phase 4.7A — Production Image Processing Runtime Report

**Project:** Sid's Artverse  
**Workspace:** `C:\webdevelopement\theartist\`  
**Target Supabase Edge Function:** `supabase/functions/admin-artwork-media/index.ts`  
**Date:** 2026-12-17  

## Executive Verdict

**CONDITIONAL PASS — `501 IMAGE_ENCODER_UNAVAILABLE` Intentionally Preserved Until Live Deno/Edge Verification; Browser Pre-Encoded WebP + Server Validation Architecture Hardened**

> [!IMPORTANT]
> Per Phase 4.7A Sections 1 & 4 and strict safety rules:
> - Workstation check confirms **Deno (`MISSING`)**, **Docker Desktop (`MISSING`)**, and **WSL Linux distribution (`not installed`)** remain unavailable locally, and installing them or deploying Edge Functions was strictly prohibited.
> - Research into **Supabase Edge Runtime** limits (**256 MB isolate RAM**, **2 seconds active CPU time**, **20 MB CLI bundle cap / 5 MB Dashboard build cap**) establishes that bundling an unverified WASM decoder/encoder such as `@imagemagick/magick-wasm` (~15–20 MB `.wasm`, potential 400 MB uncompressed RGBA allocation on 100 MP paintings) without live Deno runtime profiling risks boot errors, OOM crashes, and CPU timeouts.
> - Therefore, the **`501 IMAGE_ENCODER_UNAVAILABLE` fail-closed guard remains actively enforced** for direct unencoded uploads lacking a verified live encoder. No unverified external encoder was bolted into production runtime paths, and the `PixelResizeWebpEncoder` / browser `preEncodedDerivatives` pipeline was strengthened and regression-tested locally.

---

## 1. Encoder Feasibility Research & Compatibility Evidence

### Workstation Tooling Check (`node`, `npm`, `psql`, `deno`, `docker`, `wsl`)
- `node`: `C:\Program Files\nodejs\node.exe` (`v20.19.0`)
- `npm`: `C:\Program Files\nodejs\npm.ps1`
- `psql`: `C:\Program Files\PostgreSQL\16\bin\psql.exe` (`16.11`)
- `deno`: **MISSING**
- `docker`: **MISSING**
- `wsl`: `C:\WINDOWS\system32\wsl.exe` (no installed Linux distribution per Phase 4.3D.2B check)

### Candidate Evaluation for Supabase Edge Runtime (Deno V8 Isolate)

| Candidate | Deno Compatibility | Bundle & WASM Loading | Memory / CPU Implications (256 MB RAM, 2s CPU, 20 MB Bundle) | Format / EXIF / Metadata Support | Assessment |
| --- | --- | --- | --- | --- | --- |
| **Native Node `sharp` (libvips)** | **Incompatible** | Native C++ `.node` binaries forbidden in Edge isolates | N/A | Full | Rejected (Node-only native addons fail in Supabase Edge Runtime) |
| **`imagescript`** | Deno-friendly pure TS/WASM | ~1–2 MB | Lightweight | **No WebP encode output** | Rejected (cannot output required `image/webp` derivatives) |
| **`@jsquash/webp` + `@jsquash/resize`** | Browser/Worker-targeted; partial Deno via manual `.wasm` `ArrayBuffer` init | Multiple `.wasm` files (~1–2 MB total), custom loader wiring required | Must decode raw bitmaps in JS/WASM + resize within 2s CPU; lacks built-in JPEG EXIF auto-orient | WebP only in `@jsquash/webp`; requires separate JPEG/PNG WASM decoders + custom EXIF pixel rotation | Deferred (unverified path/loader behavior without local `deno`) |
| **`@imagemagick/magick-wasm`** | Documented by Supabase (`npm:@imagemagick/magick-wasm@^0` + `Deno.readFile` + `static_files`) | **~15–20 MB uncompressed `magick.wasm`** (~5–7 MB compressed); requires CLI `>= 2.7.0` + Docker bundling; **exceeds 5 MB API deploy cap** | Consumes most of 20 MB CLI bundle limit, adds heavy cold-start WASM init latency, and expands up to `400 MB` RAM for 100 MP rasters -> **high 256 MB OOM / 2s CPU timeout risk on large artwork originals** | Supports JPEG, PNG, WebP, `.autoOrient()`, `.strip()` | Documented server option **only after** live Deno/staging memory & CPU benchmarking on <= 25–40 MP inputs or constrained pre-downsample |
| **Client Browser Canvas (`imageUtils.ts`) + Strict Server Verification (`imageProcessor.ts` Path 2)** | **Production-compatible today** (browser native WebP + zero extra Edge WASM bundle) | **0 KB additional Edge WASM**; tiny `deno.json` footprint | Browser performs hardware-accelerated EXIF-aware decode/resize/WebP off-isolate (`0` Edge RAM/CPU overhead for pixel decode); Edge Function validates untouched original + strips & inspects WebPs in milliseconds | Browser Canvas handles JPEG/PNG/WebP + EXIF orientation automatically and strips metadata on `toBlob('image/webp')`; server verifies `RIFF....WEBP`, dimensions, aspect ratio, and size limits | **Recommended Primary Production Path for Admin UI (`ArtworkManager`, `JournalManager`, `SettingsManager`)** |

---

## 2. Hardening Implemented (Without Weakening the `501` Guard)

1. **JPEG EXIF + Trailing XMP `APP1` Orientation Preservation** — [storagePolicy.ts](file:///C:/webdevelopement/theartist/supabase/functions/_shared/storagePolicy.ts) (`parseExifOrientation`, `parseJpegHeader`):
   - Fixed a defect where a trailing non-EXIF `APP1` segment (e.g., XMP `http://ns.adobe.com/xap/1.0/\0`) after an EXIF `APP1` segment overwrote `orientation` back to `1`. `parseExifOrientation()` now returns `number | null`, updating `orientation` only on valid `Exif\0\0` headers.
2. **WebP Metadata Stripping & Shared Fail-Closed Validation** — [imageProcessor.ts](file:///C:/webdevelopement/theartist/supabase/functions/_shared/imageProcessor.ts):
   - Fixed RIFF header byte 7 shift (`(riffSize >>> 24) & 0xff`), rejected truncated/malformed WebP chunks (`CORRUPT_IMAGE` 400) rather than silently returning corrupt containers, and cleared `VP8X` `EXIF` (`0x08`) and `XMP` (`0x04`) feature flag bits when metadata chunks are stripped.
   - Extracted unified `validateProcessedWebpDerivative()` shared by **both** Path 1 (`PixelResizeWebpEncoder`) and Path 2 (`preEncodedDerivatives`), enforcing `maxBytes` + WebP signature **before** chunk stripping, `mimeType === 'image/webp'`, non-upscaling, max-dimension bounds (`<= 1800px` / `<= 720px`), and `assertAspectLocked(...)`.
   - Wrapped `PixelResizeWebpEncoder` execution so empty outputs (`500 ENCODER_INVALID_OUTPUT`) and unexpected exceptions (`500 IMAGE_ENCODER_FAILED`) fail closed without leaking internal secrets.
   - Retained `501 IMAGE_ENCODER_UNAVAILABLE` strictly when neither a verified `PixelResizeWebpEncoder` nor validated `preEncodedDerivatives` is supplied.
3. **Rollback Cleanup Observability** — [artworkStorageWorkflow.ts](file:///C:/webdevelopement/theartist/supabase/functions/_shared/artworkStorageWorkflow.ts):
   - `uploadBatchWithRollback()` now logs sanitized rollback cleanup warnings (`[artwork-storage] rollback cleanup partial failure`) if Storage removal encounters errors while rolling back partial uploads.

---

## 3. Source & Test Files Changed

- [storagePolicy.ts](file:///C:/webdevelopement/theartist/supabase/functions/_shared/storagePolicy.ts)
- [imageProcessor.ts](file:///C:/webdevelopement/theartist/supabase/functions/_shared/imageProcessor.ts)
- [artworkStorageWorkflow.ts](file:///C:/webdevelopement/theartist/supabase/functions/_shared/artworkStorageWorkflow.ts)
- [phase47aImageProcessingRuntime.test.tsx](file:///C:/webdevelopement/theartist/src/utils/__tests__/phase47aImageProcessingRuntime.test.tsx) (new Phase 4.7A suite: `6` comprehensive tests)
- [PHASE_4_7A_IMAGE_PROCESSING_RUNTIME_REPORT.md](file:///C:/webdevelopement/theartist/docs/PHASE_4_7A_IMAGE_PROCESSING_RUNTIME_REPORT.md) (this report)

---

## 4. Verification Results (Run Locally After Final Edit)

| Check | Command | Exit Code | Exact Result |
| --- | --- | --- | --- |
| TypeScript check | `npx tsc --noEmit` | `0` | Passed (`0` errors) |
| Full Vitest suite | `npm test` (`vitest run`) | `0` | **17 test files passed, 151/151 tests passed** (`0` failed, `0` skipped; includes `6` new tests in `phase47aImageProcessingRuntime.test.tsx` with mocked WASM encoder / Canvas / Storage adapters) |
| Production build | `npm run build` (`tsc -b && vite build`) | `0` | Passed (`2872 modules transformed`, built in `2.22s`) |
| Isolated PostgreSQL `16.11` | `verify_pg16_45f.ps1` | `0` | `PG_VERSION=PostgreSQL 16.11, compiled by Visual C++ build 1944, 64-bit`; `MIGRATIONS_0001_TO_0017_APPLIED`; SQL suites `01`, `02`, `04`, `05`, `06`, `07`, `08`, `09` passed; 4-process guest (`CUSTOMERS=1`, `INQUIRIES=4`), 4-process identical idempotency (`IDEM_RACE_ROWS=1`), and 2-process conflicting idempotency (`CONFLICT_RACE_ROWS=1`) concurrency tests passed; `ALL_45F_PG16_VERIFICATION_PASSED` (legacy suite `03` excluded per baseline policy) |

### Regression Scenarios Covered (`phase47aImageProcessingRuntime.test.tsx` + Existing Suites)
- Valid JPEG (real `public/artworks/shivaji-maharaj.jpg` & `20261206_111834.jpg`), valid PNG, valid WebP.
- Invalid magic bytes (`PE/MZ`, SVG, random binary), spoofed MIME/extension mismatches, truncated JPEG/PNG/WebP containers, corrupt JPEG missing SOF, truncated WebP chunks in `stripImageMetadata`.
- 15 MiB size limit (`413 FILE_TOO_LARGE`), >12,000px dimension rejection (`400 DIMENSIONS_EXCEEDED`), >100 MP decompression bomb rejection (`400 PIXEL_BUDGET_EXCEEDED`).
- EXIF Orientation `6` followed by trailing XMP `APP1` segment swapping natural & target dimensions accurately (`900x1600`, thumb `405x720`).
- Aspect-ratio lock, non-upscaling, thumbnail 300 KB / 720px and display 2 MB / 1800px enforcement, fail-closed `500 IMAGE_ENCODER_FAILED` / `ENCODER_INVALID_OUTPUT`, and retained `501 IMAGE_ENCODER_UNAVAILABLE`.
- Partial Storage upload rollback (original uploaded -> derivative fails -> `objects.size === 0`), DB insert failure rolling back all `3` uploaded objects, replacement DB failure preserving old DB row & old `3` objects, cleanup failure returning `cleanupWarnings` cleanly, and editorial JPEG/PNG rejection (`415`) + client WebP single-derivative encoding.

---

## 5. Known Limitations, Live Status & Next Phase Plan

- **Is `501 IMAGE_ENCODER_UNAVAILABLE` genuinely resolved in production?** **No — intentionally preserved.** Server-side WASM pixel encoding (`Path 1`) is only locally simulated via injected `PixelResizeWebpEncoder` mocks in Vitest; actual Deno/WASM execution (`@imagemagick/magick-wasm`) has **not** been executed because `deno` and `docker` are absent locally.
- **Practical Operational Architecture Today:**
  - Admin browser uploads from `ArtworkManager`, `JournalManager`, and `SettingsManager` encode WebP derivatives client-side in HTML5 Canvas (`Path 2` / `upload-editorial`), completely avoiding the Edge 256 MB / 2s CPU / 20 MB bundle ceiling while server-side Edge Functions validate binary magic bytes, sizes, aspect ratios, and metadata removal.
  - Direct server-only uploads lacking pre-encoded WebP derivatives continue returning `501 IMAGE_ENCODER_UNAVAILABLE` cleanly rather than leaking raw originals publicly.

### Recommended Next Phase (**Phase 4.7B — Authorized Staging Deployment & Live Edge/Browser Runtime Verification**)
1. Obtain explicit user authorization to apply migrations `0014`–`0017`, create `artwork-public` and `artwork-originals` Storage buckets + policy, deploy Edge Functions (`submit-inquiry`, `admin-artwork-media`, `admin-original-signed-url`), configure secrets (`ALLOWED_ORIGIN`, `ADMIN_REQUIRE_AAL2`), create the staging admin account, and seed approved `studio_settings` (`id = 1`).
2. Test end-to-end live browser `<canvas>.toBlob('image/webp')` artwork & editorial uploads against deployed `admin-artwork-media` (`Path 2`) on staging (`medevquytqjeclzzdxzr`).
3. If headless/server-only uploads (without browser Canvas) are later required, run a dedicated staging benchmark with `deno` + `@imagemagick/magick-wasm` (or `@jsquash/*`) on real 5–15 MiB artworks under Supabase Edge 256 MB / 2s CPU limits before deciding whether to remove `501`.
