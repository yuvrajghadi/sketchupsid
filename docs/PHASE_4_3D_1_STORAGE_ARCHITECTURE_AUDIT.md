# Sid's Artverse — Phase 4.3D.1: Supabase Storage Architecture & Security Audit

**Project:** Sid's Artverse (`C:\webdevelopement\theartist\`)  
**Supabase Project Ref:** `medevquytqjeclzzdxzr` (`yuvrajghadi's Project`, `ap-southeast-1`, PostgreSQL `17.12`)  
**Audit Mode:** Strictly Read-Only (Zero Buckets, Policies, Objects, Migrations, or Code Modified)  
**Audit Date:** `2026-12-15` (`23:06+05:30`)  
**Recommendation:** **READY FOR LOCAL IMPLEMENTATION**

---

## 1. Executive Summary

A read-only audit of the hosted staging project (`medevquytqjeclzzdxzr`), PostgreSQL schema (`0001`–`0013`), frontend artwork/framing components, Supabase repositories, and local image assets confirms:

1. **Hosted Storage Baseline:** `0` Storage buckets, `0` Storage objects, and `0` `storage.*` RLS policies exist on `medevquytqjeclzzdxzr` (`auth.users = 0`).
2. **Existing Schema & Security Foundation:** Database migrations `0001`–`0013` already separate private `public.artwork_images` (holding `original_path`, admin-only RLS) from `public.public_artwork_image_catalogue` and the `SECURITY INVOKER` view `public.public_artwork_images` (exposing `display_path` and `thumbnail_path` only for `artworks.is_archived = FALSE`).
3. **Current Asset Bottleneck:** In local mode, admin uploads convert images to Base64 Data URLs in `localStorage` ([imageUtils.ts](file:///c:/webdevelopement/theartist/src/utils/imageUtils.ts#L196-L276)), and [20261206_111834.jpg](file:///c:/webdevelopement/theartist/public/artworks/20261206_111834.jpg) (`5,244,730` bytes / `5694 × 5738 px`) is served unoptimized directly to browsers.
4. **Recommended Storage Architecture:**
   - **Smallest practical bucket layout:** Consolidate into **2 core artwork buckets** (`artwork-public` [public CDN] + `artwork-originals` [private]), or retain the **4–5 named buckets** already referenced in [03_phase41b_security_regression_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/03_phase41b_security_regression_tests.sql) if per-bucket size limits (`300 KB` thumbnails vs `2 MB` display vs `5 MB` journal) and zero test rewrites are preferred. **No temporary upload bucket is required.**
   - **Upload authorization:** Route authenticated admin uploads through an **`is_artist_admin()`-verified Edge Function** (upgradable to `is_artist_admin_aal2()` once MFA is enrolled) so server-side magic-byte checks, EXIF stripping, derivative generation, deterministic UUID paths, and `artwork_images` DB synchronization happen atomically.

---

## 2. Existing Image Architecture

### 2.1 Database Schema (`0003`, `0010`, `0013`)
- **`public.artwork_images`** ([0003_artwork_and_catalogue.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0003_artwork_and_catalogue.sql#L37-L48)):
  - Columns: `id` (UUID PK), `artwork_id` (FK -> `artworks.id`), `original_path`, `display_path`, `thumbnail_path`, `alt_text`, `natural_width`, `natural_height`, `sort_order`, `created_at`.
  - Access: `anon` has **zero privileges**; `authenticated` access gated by `artwork_images_admin_all` (`public.is_artist_admin()`).
- **`public.public_artwork_image_catalogue` & `public.public_artwork_images`** ([0013_security_view_and_policy_hardening.sql](file:///c:/webdevelopement/theartist/supabase/migrations/0013_security_view_and_policy_hardening.sql#L19-L110)):
  - Omits `original_path` completely; keeps `id, artwork_id, display_path, thumbnail_path, alt_text, natural_width, natural_height, sort_order, created_at`.
  - Read-only `SELECT` for `anon, authenticated` where parent `artworks.is_archived = FALSE`, synchronized automatically via `trg_sync_public_artwork_image_catalogue`.
- **Related Media Columns:** `journal_entries.cover_image_path` ([0003](file:///c:/webdevelopement/theartist/supabase/migrations/0003_artwork_and_catalogue.sql#L77)) and `studio_settings.artist_portrait_path` ([0004](file:///c:/webdevelopement/theartist/supabase/migrations/0004_frames_and_settings.sql#L52)).

### 2.2 Frontend Types, Repositories & UI Consumers
- **Domain Model (`Artwork`):** [src/types/artwork.ts](file:///c:/webdevelopement/theartist/src/types/artwork.ts#L18-L39) currently has **only a single `imageUrl: string`** property (`thumbnailUrl` does not exist on `Artwork` yet).
- **Supabase Repository & Mapper:**
  - [SupabaseArtworkRepository.hydrateArtworks](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts#L80-L126) queries `public_artwork_images` (`select('id, artwork_id, display_path, thumbnail_path, ...')`).
  - [mapArtworkRowToDomain](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseMappers.ts#L274-L307) sets `imageUrl: primaryImage?.display_path ?? primaryImage?.thumbnail_path ?? ''` (does not yet transform relative Storage paths via `getPublicUrl()` or pass `thumbnail_path` separately to grid cards).
  - [SupabaseArtworkRepository.create](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseCoreRepositories.ts#L215-L226) inserts `display_path` and `thumbnail_path` into `artwork_images` when `input.imageUrl` is set.
- **Image Rendering Consumers:**
  - [ArtworkImage.tsx](file:///c:/webdevelopement/theartist/src/components/common/ArtworkImage.tsx): Renders `<img>` with `loading={priority ? 'eager' : 'lazy'}`, `object-contain`, and an accessible `"Artwork preview unavailable"` fallback on `onError` or empty `imageUrl`.
  - [ArtworkCard.tsx](file:///c:/webdevelopement/theartist/src/components/gallery/ArtworkCard.tsx): Gallery grid cards render `ArtworkImage` using `artwork.imageUrl`.
  - [ArtworkDetailPage.tsx](file:///c:/webdevelopement/theartist/src/pages/ArtworkDetailPage.tsx) & [ArtworkFramePreview.tsx](file:///c:/webdevelopement/theartist/src/components/framing/ArtworkFramePreview.tsx#L221-L234): Detail view, fullscreen lightbox, and 2D Canvas framing preview draw `artwork.imageUrl` (`<img>` without `crossOrigin`).
  - [Frame3DViewer.tsx](file:///c:/webdevelopement/theartist/src/three/Frame3DViewer.tsx#L163-L174): 3D WebGL viewer sets `img.crossOrigin = 'anonymous'` and appends `?cors=1` for `https://` URLs so WebGL `texImage2D` avoids tainted-canvas errors (requires `Access-Control-Allow-Origin` on Storage responses).
- **Current Admin Upload Flow:** [ArtworkManager.tsx](file:///c:/webdevelopement/theartist/src/components/admin/ArtworkManager.tsx#L106-L125), [JournalManager.tsx](file:///c:/webdevelopement/theartist/src/components/admin/JournalManager.tsx#L97-L116), and [SettingsManager.tsx](file:///c:/webdevelopement/theartist/src/components/admin/SettingsManager.tsx#L21-L33) call `processUploadedArtworkImage(file)` ([imageUtils.ts](file:///c:/webdevelopement/theartist/src/utils/imageUtils.ts#L196-L268)), which resizes in browser `<canvas>` to JPEG Data URLs (`<= 1.1M` chars) for `localStorage`.

### 2.3 Local Image Assets Inspected (`public/artworks/`)
Measured directly from disk (`14` files, `13` active in [seedData.ts](file:///c:/webdevelopement/theartist/src/data/seedData.ts) + unlinked `image4.jpeg`):
- **`20261206_111834.jpg`:** `5,244,730` bytes (`~5.00 MiB` / `5.24 MB`), **`5694 × 5738 px`** (`~32.6 MP`).
- **Remaining `13` JPEGs (`shivaji-maharaj.jpg`, `image4`–`image16`):** `130,521` to `342,690` bytes, dimensions `709 × 841 px` up to `1280 × 1600 px`.

---

## 3. Recommended Bucket Structure

### Evaluation of Proposed Areas

| Area | Recommendation | Reasoning |
|---|---|---|
| **A. Public artwork images** | **Required (`public = true`)** | Serves gallery thumbnails, detail/lightbox images, and 2D/3D framing textures via CDN without signed-URL latency or expiry breaks. |
| **B. Private original artwork files** | **Required (`public = false`)** | Stores untouched master captures (`20261206_111834.jpg`, archival print masters) strictly isolated from `anon` and customers; accessed via short-lived admin signed URLs only. |
| **C. Temporary artwork uploads** | **NOT recommended (omit)** | Unnecessary complexity for a single-artist studio. Draft/pending artworks are already hidden from `anon` and customers when `artworks.is_archived = TRUE` (enforced by `public_artwork_image_catalogue` RLS and `public_artwork_images` view). Avoiding a temp bucket eliminates cross-bucket copy/move orchestration and orphaned-file cleanup cron jobs. |

### Smallest Practical Bucket Structure (vs. Existing Phase 4 Docs)

Because Supabase Storage enforces `file_size_limit` and `allowed_mime_types` **at the bucket level** (not per folder), two clean options exist:

- **Option A — Minimal 2-Bucket Model (Smallest Practical Structure):**
  1. **`artwork-public`** (`public = true`, `file_size_limit = 5 MiB`, `allowed_mime_types = ['image/webp', 'image/jpeg', 'image/png']`):
     - `artworks/<artwork_uuid>/<image_uuid>/thumb.webp`
     - `artworks/<artwork_uuid>/<image_uuid>/display.webp`
     - `journal/<entry_uuid>/<asset_uuid>.webp`
     - `studio/portrait/<asset_uuid>.webp`
     *(Per-variant size caps like `<= 300 KB` for thumbnails and `<= 2 MB` for display are enforced by the upload Edge Function.)*
  2. **`artwork-originals`** (`public = false`, `file_size_limit = 15 MiB` matching [supabase/config.toml](file:///c:/webdevelopement/theartist/supabase/config.toml#L23), `allowed_mime_types = ['image/jpeg', 'image/png', 'image/webp']`):
     - `originals/<artwork_uuid>/<image_uuid>.<ext>`
     - `documents/<doc_uuid>.<ext>` *(only if admin private documents are added later)*

- **Option B — Existing 5-Bucket Layout (Zero Test Rewrite Compatibility):**
  Retain `artwork-display` (`public = true`, `2 MiB`), `artwork-thumbnails` (`public = true`, `300 KB`), `journal-media` (`public = true`, `5 MiB`), `artwork-originals` (`public = false`, `15 MiB`), and `private-documents` (`public = false`) as referenced in [03_phase41b_security_regression_tests.sql](file:///c:/webdevelopement/theartist/supabase/tests/03_phase41b_security_regression_tests.sql#L113-L119) and [PHASE_4_2B_3A_STAGING_MIGRATION_PREPARATION.md](file:///c:/webdevelopement/theartist/docs/PHASE_4_2B_3A_STAGING_MIGRATION_PREPARATION.md#L35-L42).

**Recommendation:** Use **Option A (2 buckets: `artwork-public` + `artwork-originals`)** if minimizing operational surface is prioritized (updating `03_phase41b` in Phase 4.3D.2), **or** keep **Option B (4–5 buckets without any temp bucket)** if preserving zero changes to existing `03_phase41b` tests and Phase 4 docs is preferred. In **neither** option should a temporary upload bucket be created.

---

## 4. Storage RLS Policy Design (`storage.objects`)

On hosted Supabase, `storage.buckets` and `storage.objects` have RLS enabled and are owned by `supabase_storage_admin` (policies must be created via Supabase Dashboard / storage-owner role, not `postgres` CLI migrations).

### Role Access Matrix

| Role | Public Bucket (`artwork-public` / `artwork-display`, `artwork-thumbnails`, `journal-media`) | Private Bucket (`artwork-originals`) |
|---|---|---|
| **`anon`** | `SELECT` only (`bucket_id = ...`); zero writes | **DENY ALL** (`0` rows, zero writes) |
| **`authenticated` (Customer / non-admin)** | `SELECT` only; zero `INSERT`/`UPDATE`/`DELETE` | **DENY ALL** |
| **`authenticated` (Artist Admin)** | `SELECT` direct; writes preferably via `service_role` Edge Function (or direct fallback strictly gated by `public.is_artist_admin()`) | Reads via short-lived signed URL from Edge Function; writes via Edge Function (or `is_artist_admin()` fallback) |
| **`service_role` (Edge Functions)** | Full (`BYPASSRLS`) after JWT + `is_artist_admin()` / `is_artist_admin_aal2()` verification | Full (`BYPASSRLS`) |

### Recommended `storage.objects` Policies (Least-Privilege)

1. **`public_media_read` (`SELECT` for `anon, authenticated`):**
   ```sql
   CREATE POLICY public_media_read ON storage.objects
     FOR SELECT TO anon, authenticated
     USING (bucket_id IN ('artwork-public')); -- or ('artwork-display', 'artwork-thumbnails', 'journal-media')
   ```
2. **If Edge-Function-Only Uploads Are Enforced (Strongest):**
   - Grant **zero** `INSERT`, `UPDATE`, or `DELETE` policies on `storage.objects` to `anon` or `authenticated`. All admin uploads, replacements, and deletions execute through verified Edge Functions using `service_role`.
3. **If Direct Admin Browser Fallback Policies Are Kept:**
   - Gate strictly with `public.is_artist_admin()` (never `owner_id = auth.uid()` alone, never folder-name matching):
     ```sql
     CREATE POLICY admin_storage_all ON storage.objects
       FOR ALL TO authenticated
       USING (public.is_artist_admin())
       WITH CHECK (
         public.is_artist_admin()
         AND name ~ '^(originals|artworks|journal|studio)/[0-9a-f-]{36}/[A-Za-z0-9._/-]+$'
         AND name NOT LIKE '%..%'
       );
     ```
   - Note: `upsert` in Supabase Storage requires `SELECT + INSERT + UPDATE` (`FOR ALL` covers all three; never grant `INSERT` alone for replacements).

### Anti-Patterns Explicitly Avoided
- **Never trust client folder names** (e.g. `storage.foldername(name)[1] = auth.uid()`) as authorization — all admin writes must check `public.is_artist_admin()` server-side.
- **Never authorize via `owner_id` alone** — any registered customer could upload and become `owner_id` if broad `authenticated` `INSERT` existed.
- **Never allow broad `authenticated` `INSERT`/`UPDATE`/`DELETE`** — registered customers must have zero write access to Storage.
- **MFA / AAL2 Enforcement:** Keep `public.is_artist_admin()` usable at `aal1` for initial login/onboarding, and gate destructive Storage replacement/deletion + original-file signed URL issuance in Edge Functions on `public.is_artist_admin_aal2()` once TOTP MFA is enrolled.

---

## 5. Admin Upload Authorization Model: Browser Direct vs. Edge Function

| Criterion | Direct Browser Upload (`supabase.storage.upload`) | Edge Function-Mediated Upload (Recommended) |
|---|---|---|
| **Auth & MFA Check** | RLS checks `is_artist_admin()` | Edge Function verifies JWT, `is_artist_admin()`, and (post-MFA) `is_artist_admin_aal2()` |
| **File Content Validation** | Relies on client `Content-Type` + bucket MIME header | Inspects **actual magic bytes** (blocks disguised SVG/HTML XSS) |
| **Metadata / EXIF Stripping** | Raw camera EXIF/GPS left intact in uploaded file | Strips EXIF/GPS metadata on public derivatives |
| **Path Control** | Client supplies object path | **Server generates UUID path**; zero path-traversal or cross-artwork overwrite risk |
| **DB + Storage Atomicity** | Two uncoordinated calls (risk of orphan files / broken URLs) | Edge Function writes Storage objects + updates `artwork_images` (and rolls back object on DB error) |

**Recommended Model for Sid's Artverse:** **Edge Function-mediated uploads** (e.g., `admin-upload-artwork-image` or `create-upload-url` + server commit/validation) using `service_role` after authenticating the artist admin JWT. For multi-megabyte originals (`<= 15 MiB`), an Edge Function can alternatively issue a single-use server-generated signed upload URL (`createSignedUploadUrl`) to `artwork-originals` at a deterministic `<artwork_id>/<image_id>.<ext>` path, followed by an Edge Function commit step that verifies magic bytes, generates/validates `display` and `thumbnail` derivatives in the public bucket, and inserts the `artwork_images` row.

---

## 6. Public & Private Image Delivery

1. **Public Artwork Delivery:**
   - Store **object paths** (not full hardcoded `https://...supabase.co` URLs) in `artwork_images.display_path` and `artwork_images.thumbnail_path`.
   - Repository mapper resolves relative Storage paths to CDN URLs via `supabase.storage.from(bucket).getPublicUrl(path)` (while preserving `/artworks/...` local paths during transition).
   - Supabase Public Storage CDN serves `Access-Control-Allow-Origin: *`, keeping [Frame3DViewer.tsx](file:///c:/webdevelopement/theartist/src/three/Frame3DViewer.tsx#L170-L173) (`crossOrigin = 'anonymous'`) compatible.
2. **Private Original Delivery:**
   - `artwork_images.original_path` is **never** included in `public_artwork_image_catalogue` or `public_artwork_images`.
   - Admin downloads/previews request an `is_artist_admin()`-authenticated Edge Function which calls `supabase.storage.from('artwork-originals').createSignedUrl(originalPath, 120)` (`60–300` second TTL, `download: true` for archival retrieval).

---

## 7. Database Integration Design

### Metadata vs. Storage Split
- **PostgreSQL (`artwork_images` + synced `public_artwork_image_catalogue`):** `id`, `artwork_id`, `display_path`, `thumbnail_path`, `alt_text`, `natural_width`, `natural_height`, `sort_order`, `created_at` (plus `original_path` strictly in `artwork_images`).
- **Storage Buckets:** Binary raster objects only.

### End-to-End Flow (Upload → Public Display → Replace/Delete)
1. **Create / Upload:** Admin submits artwork + image → Edge Function verifies `is_artist_admin()` (+ `aal2` when enabled), validates size & magic bytes, writes original to `artwork-originals` and aspect-locked WebP derivatives (`display`, `thumb`) to public bucket → inserts `public.artwork_images` row → `trg_sync_public_artwork_image_catalogue` populates `public.public_artwork_image_catalogue` → `public.public_artwork_images` exposes `display_path` + `thumbnail_path` when `artworks.is_archived = FALSE`.
2. **Replace Image:** Upload new objects under a **new `image_uuid`/versioned key** → `UPDATE public.artwork_images` (trigger updates projection immediately) → delete old Storage objects after DB commit succeeds (zero broken intermediate state or CDN stale-cache collisions).
3. **Delete Image:** `DELETE FROM public.artwork_images` (trigger + FK cascade remove `public_artwork_image_catalogue` immediately) → delete Storage objects in public & private buckets.
4. **Missing Storage Object Fallback:** [ArtworkImage.tsx](file:///c:/webdevelopement/theartist/src/components/common/ArtworkImage.tsx#L25-L53) already falls back cleanly on `onError` to `"Artwork preview unavailable"` with preserved aspect ratio, and [Frame3DViewer.tsx](file:///c:/webdevelopement/theartist/src/three/Frame3DViewer.tsx#L217-L220) falls back to `neutralTexture`.

### Repository Gap Identified for Phase 4.2 / 4.3D.2
- [Artwork](file:///c:/webdevelopement/theartist/src/types/artwork.ts#L18-L39) and [mapArtworkRowToDomain](file:///c:/webdevelopement/theartist/src/repositories/supabase/supabaseMappers.ts#L274-L307) currently expose only `imageUrl` (`display_path ?? thumbnail_path`). Adding an optional `thumbnailUrl?: string` on `Artwork` (and resolving Storage paths via `getPublicUrl()`) lets [ArtworkCard.tsx](file:///c:/webdevelopement/theartist/src/components/gallery/ArtworkCard.tsx) load `thumbnailUrl` while [ArtworkDetailPage.tsx](file:///c:/webdevelopement/theartist/src/pages/ArtworkDetailPage.tsx), [ArtworkFramePreview.tsx](file:///c:/webdevelopement/theartist/src/components/framing/ArtworkFramePreview.tsx), and [Frame3DViewer.tsx](file:///c:/webdevelopement/theartist/src/three/Frame3DViewer.tsx) load `display_path`.

---

## 8. Image Optimization Strategy

| Variant | Target Dimensions (Aspect-Locked) | Format & Quality | Target / Max Size | Cache-Control |
|---|---|---|---|---|
| **Thumbnail** (`ArtworkCard`) | Max `720px` longest edge (`2×` grid card density) | WebP (`q=78–82`); JPEG fallback | `40–120 KB` (`<= 300 KB` cap) | `public, max-age=31536000, immutable` |
| **Display / Detail / 2D & 3D** (`display_path`) | Max `1800px` longest edge | WebP (`q=82–86`); JPEG fallback | `150–350 KB` (`<= 2 MB` cap) | `public, max-age=31536000, immutable` |
| **Original Master** (`original_path`) | Untouched native pixels (e.g., `5694 × 5738 px`) | Original JPEG / PNG / WebP | `<= 15 MiB` (per `config.toml`) | Private (`no-store` / signed URL) |

- **Why Pre-Generated Derivatives Beat Supabase Image Transformations Here:** Supabase Image Transformations require a **Pro Plan** (`$25/mo` + transform usage limits) and are unavailable on Free Tier staging. Pre-generating `display` and `thumbnail` derivatives at upload/migration time works identically on Free staging and Pro production, matches `artwork_images` (`display_path`, `thumbnail_path`) natively, and protects mobile users from downloading `5.24 MB` originals (`20261206_111834.jpg`).
- **AVIF Note:** Prefer WebP over AVIF for primary delivery until Three.js / Canvas `drawImage` compatibility across Safari/iOS WebGL targets is explicitly verified.
- **No Cropping:** Preserve exact `natural_width : natural_height` ratio on all derivatives (critical for accurate 2D/3D frame previews).

---

## 9. Upload Validation Requirements

### Technical Recommendations
- **Allowed MIME Types:** `image/jpeg`, `image/png`, `image/webp` ONLY (verified by **magic bytes** `FF D8 FF`, `89 50 4E 47`, `52 49 46 46 ... 57 45 42 50`; reject `image/svg+xml`, HTML, PDFs, and polyglots).
- **Dimension Bounds:** Minimum `100 × 100 px`; maximum `12000 × 12000 px` (`<= 100 MP`) on originals to prevent image-decoder memory exhaustion DoS.
- **Path & Filename Normalization:** Ignore client filenames completely; store as `<prefix>/<artwork_uuid>/<image_uuid>.<ext>` (ASCII lowercase, zero `..`, zero spaces or user strings).
- **Duplicate / Replacement Handling:** Generate a fresh UUID per upload so immutable CDN URLs never serve stale bytes; replace by updating DB pointers first, then deleting superseded objects.

### Decisions Requiring Artist Approval (Cannot Be Invented)
1. Confirm maximum expected file size for future archival masters (`15 MiB` current `config.toml` limit vs higher Pro-tier ceiling if DSLR RAW/large PNG exports exceed `15 MiB`).
2. Confirm disposition of unlinked [public/artworks/image4.jpeg](file:///c:/webdevelopement/theartist/public/artworks/image4.jpeg) (`257 KB`, `1280 × 1600 px`) — archive privately, add to catalogue, or omit.
3. Confirm whether [20261206_111834.jpg](file:///c:/webdevelopement/theartist/public/artworks/20261206_111834.jpg) (`5694 × 5738 px`) is the highest-resolution archival source or if higher-res masters exist offline for `artwork-originals`.

---

## 10. Security Threat Analysis

| Threat | Vector | Mitigation |
|---|---|---|
| **Stored XSS via SVG / HTML Upload** | Uploading `image/svg+xml` with `<script>` to public bucket | Exclude `image/svg+xml` from bucket `allowed_mime_types` + enforce magic-byte header validation in Edge Function |
| **Private Master Exposure** | Leaking `original_path` in public views or making bucket public | `artwork-originals` stays `public = false`; `original_path` omitted from `public_artwork_image_catalogue` and `public_artwork_images` |
| **Client Path Traversal / Overwrite** | Client supplies `../other-art/file.jpg` or overwrites existing URL | Server-generated UUID object paths + immutability (new UUID per upload) |
| **Unauthorized Customer Upload / Delete** | Signed-in customer calls `storage.from(...).upload()` or `.remove()` | Zero write policies for non-admin `authenticated`; `is_artist_admin()` RLS + Edge Function JWT check |
| **Archived Artwork Media Enumeration** | Public guesses path or queries unpublished draft artwork images | Archived artworks (`is_archived = TRUE`) filtered out of `public_artwork_image_catalogue` & `public_artwork_images` |
| **EXIF / Location Leakage** | Raw smartphone photo (`20261206_111834.jpg`) contains GPS/camera EXIF | Strip EXIF metadata when generating public `display` and `thumbnail` derivatives |
| **Tainted 3D WebGL Canvas** | Remote Storage URL blocked by CORS in `Frame3DViewer.tsx` | Supabase public Storage CDN sends CORS headers; verify `crossOrigin = 'anonymous'` with live staging URL in Phase 4.3D.2 |

---

## 11. Testing Strategy

### Local PostgreSQL Tests (SQL Shim)
- `anon` `SELECT` succeeds on public bucket objects and fails/returns `0` rows on `artwork-originals`.
- `authenticated` non-admin `INSERT`/`UPDATE`/`DELETE` on `storage.objects` rejected (`insufficient_privilege`).
- `is_artist_admin()` and `is_artist_admin_aal2()` policy checks.
- `artwork_images` → `public_artwork_image_catalogue` → `public_artwork_images` sync on `INSERT`/`UPDATE`/`DELETE` and `is_archived = TRUE` filtering.

### Hosted Supabase Staging Verification (Required — Cannot Be Mocked Locally)
- Real `supabase_storage_admin` bucket creation & `storage.objects` policy behavior via HTTP Storage API.
- Bucket `file_size_limit` rejection (HTTP `413`) and `allowed_mime_types` / SVG rejection (HTTP `415`/`400`).
- Private `artwork-originals` direct public URL returns `400`/`404`/`403`, while Edge Function `createSignedUrl` returns `200` and expires after TTL.
- Live CORS + `Cache-Control` headers verified in `ArtworkImage`, `ArtworkFramePreview`, and `Frame3DViewer` (`crossOrigin = 'anonymous'`).
- Deleted/missing Storage object triggers `ArtworkImage` fallback cleanly without UI crash.

---

## 12. Required Artist Decisions

1. **Bucket Model Preference:** Approve **2-bucket minimal model** (`artwork-public` + `artwork-originals`, updating `03_phase41b` test IDs) vs **retaining the 4–5 bucket layout** (`artwork-display`, `artwork-thumbnails`, `journal-media`, `artwork-originals`, `private-documents`).
2. **Archival Master Size Cap:** Confirm whether `15 MiB` (`config.toml`) suffices or larger archival files are expected.
3. **Unlinked `image4.jpeg` & Source Masters:** Confirm how to handle `public/artworks/image4.jpeg` and whether higher-res originals exist offline.
4. **Public Contact Approval (Carried from 4.3C.1):** Confirm `whatsapp_number` and `email` before seeding `studio_settings`.

---

## 13. Implementation Plan for Phase 4.3D.2 (When Authorized)

1. **Provision Buckets & Policies (Dashboard / Storage Owner):** Create approved buckets with exact `public`, `file_size_limit`, and `allowed_mime_types` settings and apply `storage.objects` policies (`public_media_read` + `admin_storage_all` or Edge-Function-only write restriction).
2. **Build Edge Function (`admin-upload-artwork-media` / `get-private-original-url`):** Implement JWT + `is_artist_admin()` validation, magic-byte inspection, EXIF stripping, `artwork_images` DB sync, and signed URL generation.
3. **Update Domain & Mapper Support (`Phase 4.2` / `4.3D.2`):** Add optional `thumbnailUrl` to `Artwork`, resolve relative Storage paths via `getPublicUrl()` in `supabaseMappers.ts`, and preserve `/artworks/` local fallback compatibility.
4. **Generate & Upload Seed Derivatives:** Process the `13` active seed images (reducing `20261206_111834.jpg` from `5.24 MB` to `~250 KB` display / `~80 KB` thumb while keeping the `5.24 MB` original in `artwork-originals`).
5. **Verify End-to-End:** Run local SQL tests, Vitest, and hosted staging Storage HTTP/CORS/signed-URL/3D-viewer checks.

---

## 14. Risks & Unresolved Questions

- **Image Processing Runtime in Deno Edge Functions:** Generating WebP/JPEG resizes inside Supabase Edge Functions (`sharp` / WASM image codecs) can hit Edge Function memory/CPU limits on `15 MiB` `5694×5738` inputs; generating derivatives client-side in Admin browser `<canvas>` (or pre-processing in Node script for seed data) while the Edge Function validates magic bytes, file size, and uploads to both buckets is safer against Edge Function OOMs.
- **Hosting Tier Limits:** Free Tier staging does not include Supabase Image Transformations and caps upload payloads; pre-generated derivatives resolve this cleanly.
- **Unresolved:** Exact archival size ceiling (`<= 15 MiB`?) and `image4.jpeg` disposition pending Siddhesh Gaonkar's decision.

---

## Recommendation

**READY FOR LOCAL IMPLEMENTATION**
