import fs from "node:fs";
import path from "node:path";
import {
  computeCumulativeDistances,
  haversineMeters,
  projectPointOntoPolyline,
} from "../src/lib/polyline";
import type {
  RailLineCode,
  RailNetworkData,
  RailRoutePath,
  RailStation,
  RailTrackSegment,
  TrackLevel,
} from "../src/lib/types";
import { writeJsonIfChanged } from "./lib/write-if-changed";

const SG_RAIL_GEOJSON_URL =
  "https://raw.githubusercontent.com/cheeaun/sgraildata/master/data/v1/sg-rail.geojson";

const LINE_COLORS: Record<RailLineCode, string> = {
  NSL: "#D42E12",
  EWL: "#009645",
  CGL: "#009645",
  NEL: "#9900AA",
  CCL: "#FA9E0D",
  DTL: "#005EC4",
  TEL: "#9D5B25",
  BPLRT: "#748477",
  SKLRT: "#748477",
  PGLRT: "#748477",
};

const ELEVATION_Z: Record<TrackLevel, number> = {
  elevated: 14,
  surface: 4,
  underground: 0.8,
};

interface GeoJsonFeature {
  type: "Feature";
  properties?: Record<string, unknown>;
  geometry:
    | { type: "Point"; coordinates: [number, number] }
    | { type: "LineString"; coordinates: [number, number][] }
    | { type: "MultiLineString"; coordinates: [number, number][][] }
    | { type: string; coordinates: unknown };
}

interface GeoJsonCollection {
  type: "FeatureCollection";
  features: GeoJsonFeature[];
}

interface RouteDef {
  id: string;
  sourceName: string;
  partIndex: number;
  line: RailLineCode;
  name: string;
  isLoop: boolean;
  carCount: number;
  codePrefix: RegExp;
}

const ROUTE_DEFS: RouteDef[] = [
  {
    id: "NSL",
    sourceName: "North South Line",
    partIndex: 0,
    line: "NSL",
    name: "North–South Line",
    isLoop: false,
    carCount: 6,
    codePrefix: /^NS\d+$/,
  },
  {
    id: "EWL",
    sourceName: "East West Line",
    partIndex: 0,
    line: "EWL",
    name: "East–West Line",
    isLoop: false,
    carCount: 6,
    codePrefix: /^EW\d+$/,
  },
  {
    id: "CGL",
    sourceName: "East West Line",
    partIndex: 1,
    line: "CGL",
    name: "Changi Airport Branch",
    isLoop: false,
    carCount: 6,
    codePrefix: /^(CG\d*|EW4)$/,
  },
  {
    id: "NEL",
    sourceName: "North East Line",
    partIndex: 0,
    line: "NEL",
    name: "North East Line",
    isLoop: false,
    carCount: 6,
    codePrefix: /^NE\d+$/,
  },
  {
    id: "CCL",
    sourceName: "Circle Line",
    partIndex: 0,
    line: "CCL",
    name: "Circle Line",
    isLoop: true,
    carCount: 3,
    codePrefix: /^(CC\d+|CE[12])$/,
  },
  {
    id: "CCLE",
    sourceName: "Circle Line",
    partIndex: 1,
    line: "CCL",
    name: "Circle Line (Dhoby Ghaut Ext.)",
    isLoop: false,
    carCount: 3,
    codePrefix: /^(CC[1-4]|CE[12])$/,
  },
  {
    id: "DTL",
    sourceName: "Downtown Line",
    partIndex: 0,
    line: "DTL",
    name: "Downtown Line",
    isLoop: false,
    carCount: 3,
    codePrefix: /^DT\d+$/,
  },
  {
    id: "TEL",
    sourceName: "Thomson-East Coast Line",
    partIndex: 0,
    line: "TEL",
    name: "Thomson–East Coast Line",
    isLoop: false,
    carCount: 4,
    codePrefix: /^TE\d+$/,
  },
  {
    id: "BPLRT",
    sourceName: "Bukit Panjang LRT",
    partIndex: 0,
    line: "BPLRT",
    name: "Bukit Panjang LRT",
    isLoop: false,
    carCount: 2,
    codePrefix: /^BP\d+$/,
  },
  {
    id: "SKLRT-E",
    sourceName: "Sengkang LRT (East Loop)",
    partIndex: 0,
    line: "SKLRT",
    name: "Sengkang LRT (East Loop)",
    isLoop: true,
    carCount: 1,
    codePrefix: /^(SE\d+|STC)$/,
  },
  {
    id: "SKLRT-W",
    sourceName: "Sengkang LRT (West Loop)",
    partIndex: 0,
    line: "SKLRT",
    name: "Sengkang LRT (West Loop)",
    isLoop: true,
    carCount: 1,
    codePrefix: /^(SW\d+|STC)$/,
  },
  {
    id: "PGLRT-E",
    sourceName: "Punggol LRT (East Loop)",
    partIndex: 0,
    line: "PGLRT",
    name: "Punggol LRT (East Loop)",
    isLoop: true,
    carCount: 1,
    codePrefix: /^(PE\d+|PTC)$/,
  },
  {
    id: "PGLRT-W",
    sourceName: "Punggol LRT (West Loop)",
    partIndex: 0,
    line: "PGLRT",
    name: "Punggol LRT (West Loop)",
    isLoop: true,
    carCount: 1,
    codePrefix: /^(PW\d+|PTC)$/,
  },
];

function densifyAndSmoothCoords(
  coords: [number, number][],
  maxStepMeters = 180,
): [number, number][] {
  if (coords.length < 2) return coords;
  const out: [number, number][] = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const curr = coords[i];
    const dist = haversineMeters(prev[0], prev[1], curr[0], curr[1]);
    if (dist > maxStepMeters) {
      const steps = Math.ceil(dist / maxStepMeters);
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        out.push([
          Number((prev[0] + (curr[0] - prev[0]) * t).toFixed(6)),
          Number((prev[1] + (curr[1] - prev[1]) * t).toFixed(6)),
        ]);
      }
    }
    out.push([Number(curr[0].toFixed(6)), Number(curr[1].toFixed(6))]);
  }
  return out;
}

function getStationDistanceByCode(
  stations: RailStation[],
  code: string,
): number | null {
  const found = stations.find((s) => s.code === code);
  return found ? found.distanceMeters : null;
}

function assignElevationsForRoute(
  routeId: string,
  line: RailLineCode,
  coords2d: [number, number][],
  cumDist2d: number[],
  stations: RailStation[],
): {
  coords3d: [number, number, number][];
  levels: TrackLevel[];
  stationsWithLevel: RailStation[];
} {
  // Helper to evaluate elevation & TrackLevel at a route distance
  const getElevationAtDistance = (
    d: number,
  ): { z: number; level: TrackLevel } => {
    if (
      line === "NEL" ||
      line === "CCL" ||
      line === "DTL" ||
      line === "TEL"
    ) {
      return { z: ELEVATION_Z.underground, level: "underground" };
    }
    if (line === "BPLRT" || line === "SKLRT" || line === "PGLRT") {
      return { z: ELEVATION_Z.elevated, level: "elevated" };
    }

    if (routeId === "NSL") {
      const dBishan = getStationDistanceByCode(stations, "NS17");
      const dBraddell = getStationDistanceByCode(stations, "NS18");
      if (dBishan !== null && dBraddell !== null && dBraddell > dBishan) {
        if (d <= dBishan) return { z: ELEVATION_Z.elevated, level: "elevated" };
        if (d >= dBraddell) {
          return { z: ELEVATION_Z.underground, level: "underground" };
        }
        const t = (d - dBishan) / (dBraddell - dBishan);
        const z =
          ELEVATION_Z.elevated +
          (ELEVATION_Z.underground - ELEVATION_Z.elevated) * t;
        return { z: Number(z.toFixed(2)), level: t < 0.5 ? "elevated" : "underground" };
      }
      return { z: ELEVATION_Z.elevated, level: "elevated" };
    }

    if (routeId === "EWL") {
      // Pasir Ris (EW1) -> Kallang (EW10) elevated -> Lavender (EW11) .. Tiong Bahru (EW17) underground -> Redhill (EW18) .. Tuas Link (EW33) elevated
      const dKallang = getStationDistanceByCode(stations, "EW10");
      const dLavender = getStationDistanceByCode(stations, "EW11");
      const dTiongBahru = getStationDistanceByCode(stations, "EW17");
      const dRedhill = getStationDistanceByCode(stations, "EW18");

      if (
        dKallang !== null &&
        dLavender !== null &&
        dTiongBahru !== null &&
        dRedhill !== null
      ) {
        if (d <= dKallang || d >= dRedhill) {
          return { z: ELEVATION_Z.elevated, level: "elevated" };
        }
        if (d >= dLavender && d <= dTiongBahru) {
          return { z: ELEVATION_Z.underground, level: "underground" };
        }
        if (d > dKallang && d < dLavender) {
          const t = (d - dKallang) / (dLavender - dKallang);
          const z =
            ELEVATION_Z.elevated +
            (ELEVATION_Z.underground - ELEVATION_Z.elevated) * t;
          return { z: Number(z.toFixed(2)), level: t < 0.5 ? "elevated" : "underground" };
        }
        if (d > dTiongBahru && d < dRedhill) {
          const t = (d - dTiongBahru) / (dRedhill - dTiongBahru);
          const z =
            ELEVATION_Z.underground +
            (ELEVATION_Z.elevated - ELEVATION_Z.underground) * t;
          return { z: Number(z.toFixed(2)), level: t < 0.5 ? "underground" : "elevated" };
        }
      }
      return { z: ELEVATION_Z.elevated, level: "elevated" };
    }

    if (routeId === "CGL") {
      const dExpo = getStationDistanceByCode(stations, "CG1");
      const dChangi = getStationDistanceByCode(stations, "CG2");
      if (dExpo !== null && dChangi !== null && dChangi > dExpo) {
        if (d <= dExpo) return { z: ELEVATION_Z.elevated, level: "elevated" };
        const t = Math.min(1, (d - dExpo) / (dChangi - dExpo));
        const z =
          ELEVATION_Z.elevated +
          (ELEVATION_Z.underground - ELEVATION_Z.elevated) * t;
        return { z: Number(z.toFixed(2)), level: t < 0.5 ? "elevated" : "underground" };
      }
      return { z: ELEVATION_Z.elevated, level: "elevated" };
    }

    return { z: ELEVATION_Z.elevated, level: "elevated" };
  };

  const coords3d: [number, number, number][] = [];
  const levels: TrackLevel[] = [];

  for (let i = 0; i < coords2d.length; i++) {
    const { z, level } = getElevationAtDistance(cumDist2d[i]);
    coords3d.push([coords2d[i][0], coords2d[i][1], z]);
    levels.push(level);
  }

  const stationsWithLevel: RailStation[] = stations.map((s) => {
    const { level } = getElevationAtDistance(s.distanceMeters);
    return { ...s, level };
  });

  return { coords3d, levels, stationsWithLevel };
}

function buildSegmentsFromRoute(route: RailRoutePath): RailTrackSegment[] {
  const segments: RailTrackSegment[] = [];
  if (route.coords.length < 2) return segments;

  let currentLevel = route.levels[0];
  let currentCoords: [number, number, number][] = [route.coords[0]];

  for (let i = 1; i < route.coords.length; i++) {
    const pt = route.coords[i];
    const lvl = route.levels[i];
    currentCoords.push(pt);
    if (lvl !== currentLevel) {
      if (currentCoords.length >= 2) {
        segments.push({
          line: route.line,
          level: currentLevel,
          coords: currentCoords,
        });
      }
      currentLevel = lvl;
      currentCoords = [pt];
    }
  }

  if (currentCoords.length >= 2) {
    segments.push({
      line: route.line,
      level: currentLevel,
      coords: currentCoords,
    });
  }

  return segments;
}

async function main() {
  console.log("Fetching Singapore rail GeoJSON from sgraildata...");
  const response = await fetch(SG_RAIL_GEOJSON_URL, {
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch sg-rail.geojson: HTTP ${response.status}`);
  }
  const geo = (await response.json()) as GeoJsonCollection;

  // 1. Collect all station point records
  const rawStations: Array<{
    name: string;
    codes: string[];
    lng: number;
    lat: number;
  }> = [];
  for (const f of geo.features) {
    if (
      f.geometry?.type === "Point" &&
      f.properties?.stop_type === "station" &&
      typeof f.properties?.station_codes === "string" &&
      Array.isArray(f.geometry.coordinates)
    ) {
      const coords = f.geometry.coordinates as [number, number];
      const codes = f.properties.station_codes
        .split(/[\s/,\-]+/)
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      rawStations.push({
        name: String(f.properties.name ?? "Unknown Station"),
        codes,
        lng: Number(coords[0].toFixed(6)),
        lat: Number(coords[1].toFixed(6)),
      });
    }
  }

  // 2. Collect line features by name
  const lineFeaturesByName = new Map<string, GeoJsonFeature>();
  for (const f of geo.features) {
    if (
      (f.geometry?.type === "LineString" ||
        f.geometry?.type === "MultiLineString") &&
      typeof f.properties?.name === "string"
    ) {
      lineFeaturesByName.set(f.properties.name, f);
    }
  }

  const routes: RailRoutePath[] = [];
  const allSegments: RailTrackSegment[] = [];
  const uniqueStationsMap = new Map<string, RailStation>();

  for (const def of ROUTE_DEFS) {
    const feat = lineFeaturesByName.get(def.sourceName);
    if (!feat) {
      console.warn(`Missing line feature for ${def.sourceName}`);
      continue;
    }

    let rawCoords: [number, number][] = [];
    if (feat.geometry.type === "LineString") {
      rawCoords = feat.geometry.coordinates as [number, number][];
    } else if (feat.geometry.type === "MultiLineString") {
      const parts = feat.geometry.coordinates as [number, number][][];
      rawCoords = parts[def.partIndex] ?? [];
    }

    if (rawCoords.length < 2) continue;

    // Ensure consistent density (~180m max step) so portal ramps & curve car placement are smooth
    const coords2d = densifyAndSmoothCoords(rawCoords, 180);
    const cumDist = computeCumulativeDistances(coords2d);

    // Match stations belonging to this route
    const matchedStations: RailStation[] = [];
    for (const rs of rawStations) {
      const matchingCodes = rs.codes.filter((c) => def.codePrefix.test(c));
      if (matchingCodes.length === 0) continue;

      const proj = projectPointOntoPolyline(rs.lng, rs.lat, coords2d, cumDist);
      // Accept stations within 650m of the simplified line geometry
      if (proj.perpendicularErrorMeters <= 650) {
        matchedStations.push({
          code: matchingCodes[0],
          name: rs.name,
          line: def.line,
          lng: rs.lng,
          lat: rs.lat,
          level: "elevated",
          distanceMeters: Math.round(proj.distanceMeters),
          interchange: rs.codes.length > 1,
        });
      }
    }

    // Deduplicate same station code if GeoJSON contains duplicates & sort by distance
    const dedupByCode = new Map<string, RailStation>();
    for (const st of matchedStations) {
      if (!dedupByCode.has(st.code)) {
        dedupByCode.set(st.code, st);
      }
    }
    const sortedStations = [...dedupByCode.values()].sort(
      (a, b) => a.distanceMeters - b.distanceMeters,
    );

    const { coords3d, levels, stationsWithLevel } = assignElevationsForRoute(
      def.id,
      def.line,
      coords2d,
      cumDist,
      sortedStations,
    );

    const route: RailRoutePath = {
      id: def.id,
      line: def.line,
      name: def.name,
      color: LINE_COLORS[def.line],
      isLoop: def.isLoop,
      carCount: def.carCount,
      coords: coords3d,
      cumDist: cumDist.map((d) => Math.round(d * 10) / 10),
      levels,
      stations: stationsWithLevel,
    };

    routes.push(route);
    allSegments.push(...buildSegmentsFromRoute(route));

    for (const st of stationsWithLevel) {
      if (!uniqueStationsMap.has(`${st.code}:${st.name}`)) {
        uniqueStationsMap.set(`${st.code}:${st.name}`, st);
      }
    }
  }

  const output: RailNetworkData = {
    generatedAt: new Date().toISOString(),
    source: "sgraildata/osm",
    routes,
    segments: allSegments,
    stations: [...uniqueStationsMap.values()],
  };

  const outDir = path.resolve(process.cwd(), "public/data");
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, "rail-network.json");
  const changed = writeJsonIfChanged(
    outPath,
    output as unknown as Record<string, unknown>,
    ["generatedAt"],
  );

  const sizeKb = Math.round(fs.statSync(outPath).size / 1024);
  console.log(
    `${changed ? "Wrote" : "Unchanged"} ${outPath} (${sizeKb} KB): ${routes.length} routes, ${allSegments.length} segments, ${output.stations.length} stations.`,
  );
  for (const r of routes) {
    const lenKm = ((r.cumDist[r.cumDist.length - 1] ?? 0) / 1000).toFixed(1);
    console.log(
      `  - ${r.id.padEnd(8)} | ${r.stations.length.toString().padStart(2)} stations | ${lenKm} km`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
