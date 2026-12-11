import fs from "node:fs";
import path from "node:path";
import {
  computeCumulativeDistances,
  haversineMeters,
  projectPointOntoPolyline,
} from "../src/lib/polyline";
import type {
  BusCorridorProbeStop,
  BusCorridorRoute,
  BusCorridorsData,
  BusCorridorStop,
  BusStopRecord,
} from "../src/lib/types";

const BUSROUTER_SERVICES_URL = "https://data.busrouter.sg/v1/services.min.json";
const BUSROUTER_ROUTES_URL = "https://data.busrouter.sg/v1/routes.min.geojson";
const BUSROUTER_STOPS_URL = "https://data.busrouter.sg/v1/stops.min.json";

// Flagship cross-island, heartland, CBD, and airport trunk bus corridors for Phase 1
const PHASE1_SERVICES = [
  "2",
  "7",
  "10",
  "12",
  "14",
  "21",
  "30",
  "36",
  "51",
  "61",
  "65",
  "67",
  "70",
  "80",
  "97",
  "106",
  "133",
  "143",
  "147",
  "154",
  "166",
  "174",
  "190",
  "196",
  "197",
  "502",
  "857",
  "858",
  "960",
  "966",
  "972",
  "985",
];

const CORRIDOR_COLORS: Record<string, string> = {
  SBST: "#0EA5E9",
  SMRT: "#10B981",
  TTS: "#14B8A6",
  GAS: "#F59E0B",
};

interface BusRouterServiceInfo {
  name: string;
  routes: string[][];
}

interface BusRouterGeoFeature {
  type: "Feature";
  properties: { number: string; pattern: number };
  geometry: { type: "LineString"; coordinates: [number, number][] };
}

function simplifyPolyline(
  coords: [number, number][],
  minSpacingMeters = 10,
): [number, number][] {
  if (coords.length <= 2) return coords;
  const out: [number, number][] = [
    [Number(coords[0][0].toFixed(6)), Number(coords[0][1].toFixed(6))],
  ];
  let last = coords[0];
  for (let i = 1; i < coords.length - 1; i++) {
    const pt = coords[i];
    if (haversineMeters(last[0], last[1], pt[0], pt[1]) >= minSpacingMeters) {
      out.push([Number(pt[0].toFixed(6)), Number(pt[1].toFixed(6))]);
      last = pt;
    }
  }
  const end = coords[coords.length - 1];
  out.push([Number(end[0].toFixed(6)), Number(end[1].toFixed(6))]);
  return out;
}

function guessOperator(serviceNo: string): string {
  if (["61", "67", "106", "190", "857", "858", "960", "972", "985"].includes(serviceNo)) {
    return "SMRT";
  }
  if (["36", "502", "966"].includes(serviceNo)) {
    return "GAS";
  }
  return "SBST";
}

function selectProbeStops(routes: BusCorridorRoute[]): BusCorridorProbeStop[] {
  // Sample well-spaced stops (~every 12-16 stops along each route) and greedily rank by service coverage
  const candidateMap = new Map<
    string,
    { code: string; name: string; lng: number; lat: number; services: Set<string> }
  >();

  for (const route of routes) {
    if (route.stops.length === 0) continue;
    const step = Math.max(8, Math.floor(route.stops.length / 4));
    for (let idx = Math.min(4, route.stops.length - 1); idx < route.stops.length; idx += step) {
      const stop = route.stops[idx];
      const existing = candidateMap.get(stop.code) ?? {
        code: stop.code,
        name: stop.name,
        lng: stop.lng,
        lat: stop.lat,
        services: new Set<string>(),
      };
      existing.services.add(route.serviceNo);
      candidateMap.set(stop.code, existing);
    }
  }

  // Merge full service coverage per candidate stop
  const stopToServices = new Map<string, Set<string>>();
  for (const route of routes) {
    for (const s of route.stops) {
      const set = stopToServices.get(s.code) ?? new Set<string>();
      set.add(route.serviceNo);
      stopToServices.set(s.code, set);
    }
  }

  const probes: BusCorridorProbeStop[] = [];
  for (const item of candidateMap.values()) {
    const allSvcs = stopToServices.get(item.code) ?? item.services;
    probes.push({
      code: item.code,
      name: item.name,
      lng: item.lng,
      lat: item.lat,
      services: [...allSvcs].sort(),
    });
  }

  // Sort by highest service coverage and deduplicate probes within 350m of an already chosen probe
  probes.sort((a, b) => b.services.length - a.services.length);
  const selected: BusCorridorProbeStop[] = [];
  for (const p of probes) {
    const tooClose = selected.some(
      (s) => haversineMeters(s.lng, s.lat, p.lng, p.lat) < 350,
    );
    if (!tooClose) {
      selected.push(p);
    }
  }
  return selected;
}

async function main() {
  const dataDir = path.resolve(process.cwd(), "data");
  const publicDataDir = path.resolve(process.cwd(), "public/data");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(publicDataDir, { recursive: true });

  // 1. Copy bus-stops.json from sibling sg-bus-tracker if present
  const siblingStopsPath = path.resolve(
    process.cwd(),
    "../sg-bus-tracker/data/bus-stops.json",
  );
  const localStopsPath = path.join(dataDir, "bus-stops.json");

  let stopsRawMap: Record<string, [number, number, string, string]> = {};
  console.log("Fetching busrouter.sg stops, services, and road-snapped routes...");
  const [stopsRes, servicesRes, routesGeoRes] = await Promise.all([
    fetch(BUSROUTER_STOPS_URL, { signal: AbortSignal.timeout(20000) }),
    fetch(BUSROUTER_SERVICES_URL, { signal: AbortSignal.timeout(20000) }),
    fetch(BUSROUTER_ROUTES_URL, { signal: AbortSignal.timeout(25000) }),
  ]);

  if (!stopsRes.ok || !servicesRes.ok || !routesGeoRes.ok) {
    throw new Error("Failed to download busrouter.sg reference datasets.");
  }

  stopsRawMap = (await stopsRes.json()) as Record<
    string,
    [number, number, string, string]
  >;
  const servicesMap = (await servicesRes.json()) as Record<
    string,
    BusRouterServiceInfo
  >;
  const routesGeo = (await routesGeoRes.json()) as {
    features: BusRouterGeoFeature[];
  };

  if (fs.existsSync(siblingStopsPath)) {
    fs.copyFileSync(siblingStopsPath, localStopsPath);
    console.log(`Copied bus-stops.json from ${siblingStopsPath}`);
  } else {
    const records: BusStopRecord[] = Object.entries(stopsRawMap).map(
      ([code, [lng, lat, description, roadName]]) => ({
        code,
        description,
        roadName,
        lat,
        lng,
      }),
    );
    fs.writeFileSync(localStopsPath, JSON.stringify(records));
    console.log(`Built data/bus-stops.json (${records.length} stops)`);
  }

  // 2. Copy Singapore URA boundary geojson as offline coastline maquette fallback
  const siblingUraGeo = path.resolve(
    process.cwd(),
    "../sg-p2p-explorer/public/geo/ura-planning-areas.geojson",
  );
  const coastlineOut = path.join(publicDataDir, "sg-coastline.geojson");
  if (fs.existsSync(siblingUraGeo)) {
    fs.copyFileSync(siblingUraGeo, coastlineOut);
    console.log(`Copied sg-coastline.geojson from ${siblingUraGeo}`);
  }

  // 3. Build road-snapped BusCorridorRoutes for PHASE1_SERVICES
  const targetSet = new Set(PHASE1_SERVICES);
  const geoByServicePattern = new Map<string, [number, number][]>();
  for (const feat of routesGeo.features) {
    const num = String(feat.properties?.number ?? "");
    if (!targetSet.has(num)) continue;
    const pattern = Number(feat.properties?.pattern ?? 0);
    if (feat.geometry?.type === "LineString") {
      geoByServicePattern.set(`${num}:${pattern}`, feat.geometry.coordinates);
    }
  }

  const routes: BusCorridorRoute[] = [];
  for (const serviceNo of PHASE1_SERVICES) {
    const svcInfo = servicesMap[serviceNo];
    if (!svcInfo || !Array.isArray(svcInfo.routes)) continue;

    for (let pIdx = 0; pIdx < svcInfo.routes.length; pIdx++) {
      const stopCodes = svcInfo.routes[pIdx];
      const rawCoords = geoByServicePattern.get(`${serviceNo}:${pIdx}`);
      if (!stopCodes || stopCodes.length < 2 || !rawCoords || rawCoords.length < 2) {
        continue;
      }

      const coords = simplifyPolyline(rawCoords, 10);
      const cumDist = computeCumulativeDistances(coords);

      const corridorStops: BusCorridorStop[] = [];
      let prevDist = 0;
      for (const code of stopCodes) {
        const stopTuple = stopsRawMap[code];
        if (!stopTuple) continue;
        const [lng, lat, stopName] = stopTuple;
        const proj = projectPointOntoPolyline(lng, lat, coords, cumDist);
        // Keep monotonically non-decreasing distances along loop routes
        const dist =
          proj.distanceMeters >= prevDist - 80
            ? Math.max(prevDist, proj.distanceMeters)
            : proj.distanceMeters;
        prevDist = dist;
        corridorStops.push({
          code,
          name: stopName,
          lng,
          lat,
          distanceMeters: Math.round(dist),
        });
      }

      if (corridorStops.length < 2) continue;

      const operator = guessOperator(serviceNo);
      const direction: 1 | 2 = pIdx === 0 ? 1 : 2;
      routes.push({
        id: `${serviceNo}-d${direction}`,
        serviceNo,
        direction,
        operator,
        originName: corridorStops[0].name,
        destinationName: corridorStops[corridorStops.length - 1].name,
        color: CORRIDOR_COLORS[operator] ?? "#14B8A6",
        coords,
        cumDist: cumDist.map((d) => Math.round(d * 10) / 10),
        stops: corridorStops,
      });
    }
  }

  const probeStops = selectProbeStops(routes);
  const output: BusCorridorsData = {
    generatedAt: new Date().toISOString(),
    source: "busrouter-sg/osm+lta",
    routes,
    probeStops,
  };

  const outPath = path.join(publicDataDir, "bus-corridors.json");
  fs.writeFileSync(outPath, JSON.stringify(output));
  const sizeKb = Math.round(fs.statSync(outPath).size / 1024);
  console.log(
    `Wrote ${outPath} (${sizeKb} KB): ${routes.length} directional bus corridors, ${probeStops.length} probe stops.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
