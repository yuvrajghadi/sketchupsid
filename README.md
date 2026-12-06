# SKETCH_UP_SID — Artist Portfolio & Custom Framing Studio

A luxury editorial artist portfolio and real-time custom framing studio built with **React**, **TypeScript**, **Vite**, **Tailwind CSS**, **HTML5 Canvas**, and **Three.js (`@react-three/fiber` + `@react-three/drei`)**.

## Key Features

- **Editorial Portfolio (`/`)**: Filterable gallery by medium (`Oil`, `Acrylic`, `Watercolor`, `Mixed Media`, `Prints`) and availability (`Available`, `Sold`, `Print Editions`), with swipe-friendly mobile browsing.
- **Interactive Framing Studio (`/artwork/:slug`)**:
  - **2D Preview**: Real-time HTML5 Canvas renderer preserving exact artwork proportions with 45° mitered corners, wood/gold/ornate/matte textures, bevel shading, 0.25" floater shadow reveals, and procedural canvas fallbacks.
  - **3D Inspection**: Lazy-loaded Three.js viewer displaying frame depth, stretcher bars, floater recess, glazing sheen, and directional lighting.
  - **Room Preview**: Architectural scale interior preview comparing outer framed dimensions against a 7 ft gallery sofa.
  - **Deterministic Pricing Engine (`src/utils/pricing.ts`)**: Real-time INR quotation for frame perimeter, acid-free matboard, and UV glazing.
- **WhatsApp Inquiry & Lead Persistence**: Saves full framing quotations as leads and dispatches formatted WhatsApp inquiries using configured studio settings.
- **Artist Admin Dashboard (`/admin`)**: Local-demo CRUD for artworks (URL or local image upload + print sizes), frame mouldings, customer leads (with CSV/JSON export), and artist profile settings.

## Important Configuration & Production Notes

1. **Artist Settings (`/admin` → Studio Settings)**:
   - **WhatsApp Number**: Intentionally unconfigured by default (`""`). Enter your WhatsApp number with country code (e.g. `9198XXXXXXXX`) in **Admin → Studio Settings** to activate `wa.me` inquiry links.
   - **Biography, Portrait, Email, Instagram & Location**: Neutral studio placeholders are seeded by default; configure your real artist details in **Admin → Studio Settings**.
2. **Persistence Limitation (`localStorage`)**:
   - This demo stores catalog, frames, leads, and settings in browser `localStorage` (`art_gallery_catalog_v1`, `art_gallery_frames_v1`, `art_gallery_leads_v1`, `art_gallery_settings_v1`).
   - `/admin` is a password-free local demo (`Local Demo — Not Protected for Production`).
   - For production deployment, replace the `GalleryRepository` implementation in `src/services/storageService.ts` with Supabase queries + Supabase Auth + Storage buckets.

## Development Commands

```bash
npm install
npm run dev
npm test
npm run build
```
