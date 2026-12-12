# PDF Studio

A **free, open-source, client-side PDF editor** that runs completely in your browser. Edit text, redact sensitive areas, highlight, draw, sign, merge, split, crop, and export clean PDFs — with zero file uploads, no watermarks, and no sign-up required.

---

## Features

- **Edit Existing PDF Text** — Click detected text blocks on any page to edit or delete them inline, adjust font size, toggle bold, change text color, or match the page background patch color.
- **Add Text & Freehand Draw** — Place custom text boxes or draw freehand annotations directly onto pages.
- **Highlight** — Drag to highlight regions or select/click existing PDF text directly in Highlight mode.
- **Whiteout & Secure Redaction** — Cover regions with whiteout or black redaction. Redacted pages are automatically flattened on export so underlying hidden text cannot be extracted.
- **Signatures & Image Stamps** — Draw a signature with the built-in pad or insert an image stamp onto any page.
- **Crop Pages** — Interactive 8-handle crop box with live dimensions, **Apply to Current Page**, **Apply to All Pages**, and **Reset Crop**.
- **Page Management & Merge/Split** — Merge additional PDFs, drag-and-drop or move pages up/down, duplicate, rotate 90°, delete pages, and extract custom page ranges (e.g., `1-3, 5, 7-8`) into a separate PDF.
- **Clean Export** — Strips identifying metadata, converts overlays into the output PDF, and downloads directly from memory.
- **Tab-Reload Recovery** — Preserves your workspace across accidental page refreshes using encrypted in-tab storage, and automatically clears when the tab closes.
- **Light, Dark & System Theme** — Crisp white Light theme by default, full Dark mode, and automatic OS `prefers-color-scheme` detection with a taskbar toggle.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd + Z` | Undo (up to 30 steps) |
| `Ctrl/Cmd + Y` or `Ctrl/Cmd + Shift + Z` | Redo |
| `Ctrl/Cmd + S` | Export clean PDF |
| `Delete` / `Backspace` | Delete selected overlay |
| `Esc` | Close modal, deselect item, or return to Select mode |

---

## Privacy & Security

- **100% Client-Side PDF Processing:** PDFs are parsed and edited entirely in local browser memory using `pdfjs-dist` (bundled local Web Worker) and `pdf-lib`. Files are never uploaded to any server.
- **Strict File & Resource Validation:** Verifies `.pdf` extension, MIME type, `%PDF-` magic header, single-file cap (`100 MB`), cumulative merge cap (`200 MB`), and page cap (`250` pages).
- **Content Security Policy & Security Headers:** Enforces CSP in `index.html` and `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Permissions-Policy` in `vercel.json`.
- **Optional Zero-PII Telemetry:** If configured with `/api/log` and Supabase (`supabase/schema.sql`), only coarse event codes (e.g., `pdf_loaded`, `pdf_exported`), page count, device category, and app version are recorded — never IP addresses, filenames, PDF bytes, text, or images.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons
- **PDF Engine:** `pdfjs-dist` (rendering & text extraction) + `pdf-lib` (editing, merging, splitting & export)
- **Optional Logging Backend:** Vercel Serverless Function (`api/log.ts`) + Supabase Postgres (`supabase/schema.sql`)

---

## Local Development

```bash
npm install
npm run dev
```

Available scripts:

- `npm run dev` — Start the Vite development server
- `npm run build` — Type-check (`tsc -b`) and build production assets to `dist/`
- `npm run preview` — Preview the production build locally
- `npm run lint` — Run Oxlint checks
- `npm run deploy` — Build and publish `dist/` to GitHub Pages via `gh-pages`

---

## Deployment

### Option 1: Vercel (Recommended, includes optional `/api/log`)

1. Push this repository to GitHub and import it in [Vercel](https://vercel.com).
2. *(Optional)* To enable anonymous event logging:
   - Run `supabase/schema.sql` in your Supabase SQL Editor.
   - Add server-only environment variables in Vercel Project Settings (never prefix with `VITE_`):
     - `SUPABASE_URL`
     - `SUPABASE_SERVICE_ROLE_KEY`
3. Deploy — static assets and security headers from `vercel.json` are configured automatically.

### Option 2: GitHub Pages (Static-only, no backend logs)

```bash
npm run deploy
```

> Note: GitHub Pages serves static files only, so `/api/log` is not active there while all PDF editing features continue working 100% locally in the browser.

---

## Project Structure

```text
├── api/
│   └── log.ts                  # Hardened zero-PII Vercel logging endpoint
├── supabase/
│   └── schema.sql              # Locked-down app_logs Postgres table + RLS
├── src/
│   ├── components/
│   │   ├── CropOverlay.tsx     # Interactive 8-handle page cropper
│   │   ├── EditorCanvas.tsx    # PDF canvas, inline text editing, draw/highlight/redact
│   │   ├── ErrorBoundary.tsx   # Crash recovery workspace reset UI
│   │   ├── ExtractModal.tsx    # Page-range cut & extract dialog
│   │   ├── SignatureModal.tsx  # Signature pad & image stamp uploader
│   │   ├── ThemeToggle.tsx     # Auto / Light / Dark switcher
│   │   ├── ThumbnailSidebar.tsx# Reorder, duplicate, rotate, delete & select pages
│   │   ├── Toolbar.tsx         # Top studio taskbar
│   │   └── UploadDropzone.tsx  # Drag-and-drop PDF loader with validation
│   ├── hooks/
│   │   ├── useHistory.ts       # Bounded 30-step Undo/Redo stack
│   │   └── useTheme.ts         # Light/Dark/System theme state + listener
│   ├── types/
│   │   └── pdf.ts              # Strict TypeScript interfaces
│   ├── utils/
│   │   ├── pdfExport.ts        # pdf-lib export, redaction flattening & download
│   │   ├── pdfTextExtractor.ts # pdfjs-dist text bounding-box & bg color sampler
│   │   ├── pdfValidation.ts    # File, filename, WinAnsi & page-range validation
│   │   ├── pdfWorker.ts        # Local Vite-bundled PDF.js worker setup
│   │   ├── remoteLogger.ts     # Non-blocking client telemetry helper
│   │   └── tabSessionStore.ts  # Encrypted in-tab reload persistence
│   ├── App.tsx
│   └── main.tsx
├── index.html
├── vercel.json
└── vite.config.ts
```

---

## License

MIT © 2026 [Abijith R A](LICENSE)
