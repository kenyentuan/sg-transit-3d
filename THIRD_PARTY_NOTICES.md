# Third-Party Notices & Data Attribution

Required Notice: Copyright (c) 2026 kenyentuan (https://github.com/kenyentuan/sg-transit-3d)

## Scope of Repository License

The **PolyForm Noncommercial License 1.0.0** in [LICENSE](./LICENSE) applies strictly to the original source code, build/sync scripts, documentation, and original screenshots authored in this repository. It does **not** claim ownership over, or grant any commercial or sublicensing rights to, third-party datasets, basemap tiles, trademarks, or open-source dependencies listed below.

---

## Public Transit & Geospatial Datasets

### Land Transport Authority (LTA) DataMall
- **Used in**: `data/bus-stops.json`, live `/api/buses/live` (`v3/BusArrival`), and rail schedule sync (`GTFSScheduleTrain` / GTFS Realtime).
- **Attribution**: Contains information from the **Land Transport Authority (LTA) DataMall**, accessed under the terms of the [Singapore Open Data Licence v1.0](https://data.gov.sg/open-data-licence) and the [LTA DataMall API Terms of Use](https://datamall.lta.gov.sg).

### Urban Redevelopment Authority (URA) / data.gov.sg
- **Used in**: `public/data/sg-coastline.geojson` (Singapore planning area boundary maquette fallback).
- **Attribution**: Contains information from **data.gov.sg** / **URA Master Plan Planning Area Boundaries**, accessed under the terms of the [Singapore Open Data Licence v1.0](https://data.gov.sg/open-data-licence).

### OpenStreetMap & CARTO Basemaps
- **Used in**: Interactive vector basemap styling (`src/lib/map-styles.ts`) and underlying road/rail geometries.
- **Attribution**: Map data `© OpenStreetMap contributors` under the [Open Database License (ODbL 1.0)](https://opendatacommons.org/licenses/odbl/). Vector basemap tiles served by **CARTO** under CARTO basemap terms for non-commercial use.

### Upstream Community Transit Geometries
- **Rail Geometries** (`public/data/rail-network.json`): Derived from [`cheeaun/sgraildata`](https://github.com/cheeaun/sgraildata) (compiled from OpenStreetMap and LTA public rail data).
- **Bus Route Geometries & Stop Sequences** (`public/data/bus-corridors.json`): Derived from [`data.busrouter.sg`](https://data.busrouter.sg) / [`cheeaun/sgbusdata`](https://github.com/cheeaun/sgbusdata). Underlying copyrights in bus stops, services, and route geometries remain with their respective providers (Land Transport Authority of Singapore, Singapore Land Authority / OneMap, OpenStreetMap contributors, etc.).

---

## Trademarks & Non-Affiliation

`SG Transit 3D` is an independent personal visualization project and is **not** affiliated with, endorsed by, or sponsored by the Land Transport Authority (LTA), SMRT, SBS Transit, Tower Transit Singapore, Go-Ahead Singapore, SLA, or URA. All MRT/LRT line names, station codes, and operator names belong to their respective owners.

---

## Open-Source Software Libraries

- **Next.js** & **React** — MIT License
- **MapLibre GL JS** — BSD-3-Clause License
- **deck.gl** (`@deck.gl/core`, `layers`, `mesh-layers`, `maplibre`, `extensions`) — MIT License
- **Tailwind CSS** — MIT License
- **Lucide Icons** (`lucide-react`) — ISC License
