---
name: vercel-static branch (static Vercel site)
description: How the backend-free Vercel branch differs from main; read before touching forms, pricing routes or redirects there.
---
On branch `vercel-static` the site is plain static files plus ONE function, `api/send.ts` (Resend email). `main` still has the old Python server; the owner asked not to change `main` during the migration.

- Every public form posts JSON to `/api/send` (via js/booking-email.js `submit`). Recipients live only in Vercel env (RESEND_API_KEY, NOTIFY_TO, NOTIFY_FROM, optional NOTIFY_CC) — never hardcode emails in pages.
- Honeypot = any `input[name="website"]` on the page; the function treats website/bk-website/company_website/fax as traps and returns fake success.
- Distance/positioning/hourly availability run in the browser (js/routing.js: Places coords → Nominatim fallback → public OSRM). No server Google calls exist.
- Places browser key is written at build time to /maps-browser-key.json from GOOGLE_MAPS_BROWSER_API_KEY.
- Retired (410) URLs are left out of dist → real 404 (static hosting cannot send 410). Redirect rules still come from netlify.toml through scripts/site_routes.py.

**Why:** owner is moving hosting off Replit to Vercel as a static site (Nov 2026).
**How to apply:** on that branch, don't reintroduce server endpoints; regenerate vercel.json with scripts/gen_vercel.py after redirect changes.
