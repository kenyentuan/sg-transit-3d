# AGENTS.md — SG Transit 3D

## 1. Mission & Stack
- Minimalist 3D live Singapore transit maquette showing MRT/LRT tracks (elevated vs. underground), muted road networks, and moving 3D trains & buses in real time.
- Stack: **Next.js 16 (App Router) + TypeScript + Tailwind CSS v4 + MapLibre GL JS v6 + deck.gl 9.4 (`SimpleMeshLayer`, `PathLayer`, `ScatterplotLayer`)**.

## 2. Security & Architectural Boundaries
- `src/lib/lta-client.ts` **MUST** begin with `import "server-only";`.
- `LTA_DATAMALL_API_KEY` **MUST ONLY** be read server-side via `process.env.LTA_DATAMALL_API_KEY`.
- **NEVER** prefix any secret with `NEXT_PUBLIC_`, commit `.env.local`, print keys to logs/stdout, or expose keys in API error responses or client bundles.
- Client components **NEVER** call `datamall2.mytransport.sg` directly; all browser traffic goes through Next.js Route Handlers (`/api/buses/live`, `/api/health`).

## 3. LTA DataMall v6.11 Contracts & Quirks
- **Live Bus Arrivals**: `GET https://datamall2.mytransport.sg/ltaodataservice/v3/BusArrival?BusStopCode=<5-digits>[&ServiceNo=<svc>]`. Never use deprecated `/BusArrivalv2`.
- **Headers**: Exact-case `AccountKey` header + `accept: application/json`. Never pass `AccountKey` in query parameters.
- **Auth Errors Return 404**: Missing or invalid `AccountKey` returns HTTP `404` (`text/plain`) or HTML — **not** `401`. Verify `content-type` includes `application/json` and map `404`/non-JSON to a structured `AUTH_OR_ENDPOINT` error.
- **Empty Services**: `Services: []` is a valid normal response (e.g., after last bus) and must never throw.
- **Bus GPS Coordinates**: Retain `Latitude`/`Longitude`, `EstimatedArrival`, `Load`, `Type`, `Feature`, `VisitNumber`, and `Monitored`; filter out `(0, 0)` coordinates.
- **GTFS Train Endpoints**: `GTFSScheduleTrain`, `GTFSRealtimeTrainTripUpdates`, and `GTFSRealTimeTrainServiceAlerts` return JSON containing a temporary signed `Link` that expires after 15 minutes; download immediately without forwarding `AccountKey` to the pre-signed URL.
- **Polling Etiquette**: Client bus polling runs >= `25s`, pauses when `document.visibilityState !== "visible"`, and caches `/api/buses/live` briefly (`s-maxage=15, stale-while-revalidate=15`).

## 4. Next.js 16, Vercel & MapLibre Rules
- Never export deprecated route segment configs (`dynamic`, `revalidate`) in Route Handlers. Read `request.nextUrl.searchParams` **before** any `try/catch`.
- Never use runtime `fs.readFileSync` / `fs.existsSync` on `public/` inside Route Handlers — Vercel serverless functions do not bundle `public/` onto disk. Statically import chunked `public/data/bus-routes/` (`manifest.json` + `shard-0..7.json`) and `public/data/rail-network.json` in `src/lib/corridors-store.ts` (`import "server-only";`).
- Keep `scripts/sync-*.ts` idempotent via `scripts/lib/write-if-changed.ts` (ignore volatile `generatedAt` timestamps when comparing output) so bi-weekly CI runs never open empty PRs.
- Keep `scripts/copy-maplibre-worker.mjs` wired to `postinstall`, `predev`, and `prebuild`, and set `setWorkerUrl("/maplibre-gl-worker.mjs")` before creating `MapLibreMap`.
- Keep `vercel.json` pinned to `"regions": ["sin1"]` (Singapore) for minimal latency to `datamall2.mytransport.sg`.

## 5. Verification Commands
Before marking any task complete, run and pass all four checks with exit code `0`:
1. `npm run typecheck` (`tsc --noEmit`)
2. `npm run lint` (`eslint`)
3. `npm test` (`vitest run`)
4. `npm run build` (`next build`)

Also check `git status --ignored` to confirm `.env.local` and `data/raw/` remain untracked.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
