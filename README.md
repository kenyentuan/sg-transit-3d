# SG Transit 3D

[![Live Demo](https://img.shields.io/badge/Live%20Demo-sg--transit--3d.vercel.app-0ea5e9?style=flat-square)](https://sg-transit-3d.vercel.app)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-f59e0b?style=flat-square)](./LICENSE)

Minimalist 3D live Singapore transit maquette displaying MRT & LRT tracks (elevated viaducts vs. underground tunnels), muted road networks, and moving 3D trains & buses in real time.

> **Non-Commercial Project Only** — This repository is licensed under the **[PolyForm Noncommercial License 1.0.0](./LICENSE)**. Personal learning, research, and hobby use are welcome; **commercial, business, or for-profit use is strictly prohibited** without prior written permission. See [License & Non-Commercial Terms](#license--non-commercial-terms) and [Data Sources & Disclaimers](#data-sources-attribution--disclaimers) below.

---

## Screenshots

![SG Transit 3D — Dark Mode 3D Maquette Overview](docs/screenshots/dark-overview.png)

| Light Mode — Elevated Viaducts vs. Underground Tunnels | Click-to-Inspect Telemetry & Follow Camera ("Ride Along") |
| :---: | :---: |
| ![SG Transit 3D Light Mode Maquette](docs/screenshots/light-maquette.png) | ![SG Transit 3D Follow Camera and Inspector](docs/screenshots/follow-inspector.png) |

---

## Architecture & Stack

- **Framework**: Next.js 16 (App Router) + TypeScript + Tailwind CSS v4
- **3D WebGL Map**: MapLibre GL JS v6 + deck.gl 9.4 (`SimpleMeshLayer`, `PathLayer`, `ScatterplotLayer`, `GeoJsonLayer`)
- **Rail Engine**: Synchronized to Singapore Time (`UTC+8`) from `GTFSScheduleTrain` / compiled SGT timetable (`public/data/rail-schedule.json`) along real OSM track geometries (`public/data/rail-network.json`)
- **Bus Engine**: Server-only LTA DataMall `v3/BusArrival` proxy (`/api/buses/live`) covering **all ~605 Singapore bus services (~802 directional routes, 5,210 stops)** stored in compact delta-encoded shards (`public/data/bus-routes/`), with loop `VisitNumber` disambiguation, stop-bay deceleration/dwell curves, turn heading smoothing, viewport-adaptive `Demo Bus` fallback, and collapsible HUD service filter
- **Interactive Controls**: Light & Dark maquette modes, `MRT/LRT` and `Buses` toggles, **605-service search & highlight pill**, `2D`/`3D` pitch toggle, click-to-inspect telemetry, and **Follow Camera** ("Ride Along")

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. Without `.env.local`, the app runs in `Demo Bus` mode with full SGT-timed MRT/LRT train motion and simulated road-snapped buses across Singapore.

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
   npm run sync:bus-routes
   ```

## Vercel Deployment (Hobby / Free Tier)

- Serverless Functions are pinned to Singapore (`sin1` in `vercel.json`) to minimize latency to `datamall2.mytransport.sg`.
- Static JSON datasets (`rail-network.json` + chunked `bus-routes/manifest.json` & `shard-0..7.json`) are imported at build time via `src/lib/corridors-store.ts` (`import "server-only"`) rather than runtime `fs` reads on `public/`.
- Viewport `bbox` queries are quantized to a `0.02°` grid (alongside quantized `zoom`) so `/api/buses/live` edge caching (`s-maxage=15`) applies cleanly across slight pans.
- Bi-weekly GitHub Actions (`.github/workflows/sync-transit-data.yml`) keeps rail and bus route datasets up to date automatically via Pull Request when upstream routes change.
- Add `LTA_DATAMALL_API_KEY` in **Vercel Project Settings → Environment Variables** (never prefix with `NEXT_PUBLIC_`) to switch from `Demo Bus` to `LTA Live`.

## Verification

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

## Roadmap

- **Phase 1**: Minimalist 3D Light/Dark maquette, all MRT/LRT lines, 32 trunk bus corridors, click-to-inspect telemetry, Follow Camera, and Vercel deployment.
- **Phase 2 (Current)**: Full ~605-service Singapore bus route polylines (`public/data/bus-routes/`), loop `VisitNumber` disambiguation, stop-bay deceleration/dwell curves, turn heading smoothing, collapsible HUD bus service filter, and bi-weekly GitHub Actions PR dataset refresh.
- **Phase 3**: Minimum Set-Cover probe collector (~250–400 stops) + Upstash Redis snapshot cache for full-island live bus fleet + live `GTFSRealtimeTrainTripUpdates` disruption overlays.
- **Phase 4**: Direct binary `Float32Array` GPU streaming and zoom-adaptive LOD.

---

## License & Non-Commercial Terms

> Required Notice: Copyright (c) 2026 kenyentuan (https://github.com/kenyentuan/sg-transit-3d)

This repository's original source code, build/sync scripts, documentation, and original screenshots are licensed under the **[PolyForm Noncommercial License 1.0.0](./LICENSE)** (`PolyForm-Noncommercial-1.0.0`).

- **Permitted**: Personal use, hobby projects, learning, academic study, and non-commercial research/experimentation — provided you retain the license text and required copyright notice above.
- **Prohibited**: Any **commercial or business use** — including selling, licensing, hosting as a paid or ad-supported service, embedding inside commercial software/products, or using in commercial business operations — without prior written permission from the author.
- **Scope**: The `PolyForm-Noncommercial-1.0.0` license applies **strictly to original code, documentation, and screenshots authored in this repository** and does **not** grant rights to, or assert copyright over, third-party transit data, maps, or open-source libraries.

## Data Sources, Attribution & Disclaimers

Full attribution details and library licenses are listed in **[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)**.

- **LTA DataMall**: Contains information from the **Land Transport Authority (LTA) DataMall**, accessed under the terms of the [Singapore Open Data Licence v1.0](https://data.gov.sg/open-data-licence) and LTA DataMall API Terms of Use.
- **URA / data.gov.sg**: Singapore planning area boundary geometry (`public/data/sg-coastline.geojson`) accessed under the [Singapore Open Data Licence v1.0](https://data.gov.sg/open-data-licence).
- **OpenStreetMap & CARTO**: Map data `© OpenStreetMap contributors` ([ODbL 1.0](https://opendatacommons.org/licenses/odbl/)); vector basemap tiles provided by **CARTO** for non-commercial use.
- **Upstream Transit Geometries**: Rail and bus route geometry pipelines build on open community datasets [`cheeaun/sgraildata`](https://github.com/cheeaun/sgraildata) and [`data.busrouter.sg`](https://data.busrouter.sg) / [`cheeaun/sgbusdata`](https://github.com/cheeaun/sgbusdata). Copyrights in underlying geographic and transit datasets remain with their respective rights holders (LTA, SLA / OneMap, OpenStreetMap contributors, etc.).
- **No Affiliation**: This is an independent personal project and is **not affiliated with, endorsed by, or sponsored by** the Land Transport Authority (LTA), SMRT, SBS Transit, Tower Transit Singapore, Go-Ahead Singapore, SLA, or URA.
- **Informational & Visualization Only ("AS IS")**: MRT/LRT train positions are estimated from timetables synchronized to SGT (`UTC+8`), and bus positions may be delayed, interpolated, or simulated (`Demo Bus` mode). All software and visualizations are provided **"AS IS" without warranty of any kind**; do not rely on this project for real-world commuting, timing-critical navigation, or commercial operations.
- **Trademarks**: All MRT/LRT line names, station codes, and transit operator names remain trademarks and property of their respective owners and are used solely for identification.
