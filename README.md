# SG Transit 3D

Minimalist 3D live Singapore transit maquette displaying MRT & LRT tracks (elevated viaducts vs. underground tunnels), muted road networks, and moving 3D trains & buses in real time.

## Architecture & Stack

- **Framework**: Next.js 16 (App Router) + TypeScript + Tailwind CSS v4
- **3D WebGL Map**: MapLibre GL JS v6 + deck.gl 9.4 (`SimpleMeshLayer`, `PathLayer`, `ScatterplotLayer`)
- **Rail Engine**: Synchronized to Singapore Time (`UTC+8`) from `GTFSScheduleTrain` / compiled SGT timetable (`public/data/rail-schedule.json`) along real OSM track geometries (`public/data/rail-network.json`)
- **Bus Engine**: Server-only LTA DataMall `v3/BusArrival` proxy (`/api/buses/live`) with bounded viewport probe polling (`<= 18` stops), road-snapped route projection, and 60fps ETA-paced interpolation (`demo` corridor simulation fallback when `LTA_DATAMALL_API_KEY` is unset)
- **Interactive Controls**: Light & Dark maquette modes, `MRT/LRT` and `Buses` toggles, `2D`/`3D` pitch toggle, click-to-inspect telemetry, and **Follow Camera** ("Ride Along")

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. Without `.env.local`, the app runs in `Demo Bus` mode with full SGT-timed MRT/LRT train motion and simulated road-snapped buses.

To stream live LTA DataMall bus GPS coordinates:

1. Request a free AccountKey from [LTA DataMall](https://datamall.lta.gov.sg).
2. Create `.env.local` (never committed):
   ```env
   LTA_DATAMALL_API_KEY=your_lta_account_key
   LTA_USE_MOCK=false
   ```
3. Optionally refresh datasets from upstream sources:
   ```bash
   npm run sync:rail
   npm run sync:gtfs
   npm run sync:bus-corridors
   ```

## Vercel Deployment (Hobby / Free Tier)

- Serverless Functions are pinned to Singapore (`sin1` in `vercel.json`) to minimize latency to `datamall2.mytransport.sg`.
- Static JSON datasets are imported at build time via `src/lib/corridors-store.ts` (`import "server-only"`) rather than runtime `fs` reads on `public/`.
- Viewport `bbox` queries are quantized to a `0.02°` grid so `/api/buses/live` edge caching (`s-maxage=15`) applies cleanly across slight pans.
- Add `LTA_DATAMALL_API_KEY` in **Vercel Project Settings → Environment Variables** (never prefix with `NEXT_PUBLIC_`) to switch from `Demo Bus` to `LTA Live`.

## Verification

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

## Roadmap

- **Phase 1 (Current)**: Minimalist 3D Light/Dark maquette, all MRT/LRT lines, 32 trunk bus corridors, click-to-inspect telemetry, Follow Camera, and Vercel deployment.
- **Phase 2**: Full ~600-service Singapore bus route polylines + bi-weekly GitHub Actions timetable/route refresh.
- **Phase 3**: Minimum Set-Cover probe collector (~250–400 stops) + Upstash Redis snapshot cache for full-island live bus fleet + live `GTFSRealtimeTrainTripUpdates` disruption overlays.
- **Phase 4**: Direct binary `Float32Array` GPU streaming and zoom-adaptive LOD.
