import { computeCumulativeDistances } from "./polyline";
import type {
  BusCorridorRoute,
  BusCorridorsData,
  BusCorridorStop,
  BusRouteManifest,
  BusRouteShard,
  CompactBusRoute,
} from "./types";

const DEG_TO_RAD = Math.PI / 180;
const EARTH_RADIUS_METERS = 6_371_000;
const SG_REF_LAT_RAD = 1.3521 * DEG_TO_RAD;
const METERS_PER_DEG_LAT = EARTH_RADIUS_METERS * DEG_TO_RAD;
const METERS_PER_DEG_LNG =
  EARTH_RADIUS_METERS * Math.cos(SG_REF_LAT_RAD) * DEG_TO_RAD;

export const OPERATOR_COLORS: Record<string, string> = {
  SBST: "#0EA5E9",
  SMRT: "#10B981",
  TTS: "#14B8A6",
  GAS: "#F59E0B",
};

function perpendicularDistanceMeters(
  p: [number, number],
  a: [number, number],
  b: [number, number],
): number {
  const px = p[0] * METERS_PER_DEG_LNG;
  const py = p[1] * METERS_PER_DEG_LAT;
  const ax = a[0] * METERS_PER_DEG_LNG;
  const ay = a[1] * METERS_PER_DEG_LAT;
  const bx = b[0] * METERS_PER_DEG_LNG;
  const by = b[1] * METERS_PER_DEG_LAT;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq > 1e-6 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
  t = Math.max(0, Math.min(1, t));
  const ex = px - (ax + t * dx);
  const ey = py - (ay + t * dy);
  return Math.hypot(ex, ey);
}

/**
 * Iterative Douglas-Peucker polyline simplification preserving road curves and corners
 * within `epsilonMeters` (default 3.5m) rounded to 5 decimal places (~1.1m precision).
 */
export function simplifyPolylineDP(
  coords: [number, number][],
  epsilonMeters = 3.5,
): [number, number][] {
  if (coords.length <= 2) {
    return coords.map(([lng, lat]) => [
      Number(lng.toFixed(5)),
      Number(lat.toFixed(5)),
    ]);
  }

  const keep = new Uint8Array(coords.length);
  keep[0] = 1;
  keep[coords.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, coords.length - 1]];
  while (stack.length > 0) {
    const next = stack.pop();
    if (!next) break;
    const [start, end] = next;
    let maxDist = -1;
    let maxIdx = -1;

    for (let i = start + 1; i < end; i++) {
      const dist = perpendicularDistanceMeters(
        coords[i],
        coords[start],
        coords[end],
      );
      if (dist > maxDist) {
        maxDist = dist;
        maxIdx = i;
      }
    }

    if (maxDist > epsilonMeters && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out: [number, number][] = [];
  for (let i = 0; i < coords.length; i++) {
    if (keep[i]) {
      out.push([
        Number(coords[i][0].toFixed(5)),
        Number(coords[i][1].toFixed(5)),
      ]);
    }
  }
  return out;
}

/**
 * Encodes coordinates as a flat integer delta stream scaled by 1e5 (~1.1m precision).
 */
export function encodeDeltaCoords(coords: [number, number][]): number[] {
  const flat: number[] = [];
  let prevLng = 0;
  let prevLat = 0;
  for (const [lng, lat] of coords) {
    const iLng = Math.round(lng * 1e5);
    const iLat = Math.round(lat * 1e5);
    flat.push(iLng - prevLng, iLat - prevLat);
    prevLng = iLng;
    prevLat = iLat;
  }
  return flat;
}

/**
 * Decodes a 1e5 delta-encoded flat coordinate stream back to [lng, lat] pairs.
 */
export function decodeDeltaCoords(flat: number[]): [number, number][] {
  const coords: [number, number][] = [];
  let curLng = 0;
  let curLat = 0;
  for (let i = 0; i + 1 < flat.length; i += 2) {
    curLng += flat[i];
    curLat += flat[i + 1];
    coords.push([curLng / 1e5, curLat / 1e5]);
  }
  return coords;
}

export function hydrateCompactRoute(
  compact: CompactBusRoute,
  stopsDict: Record<string, [number, number, string]>,
): BusCorridorRoute {
  const coords = decodeDeltaCoords(compact.c);
  const cumDist = computeCumulativeDistances(coords).map(
    (d) => Math.round(d * 10) / 10,
  );

  const stops: BusCorridorStop[] = [];
  for (let i = 0; i < compact.s.length; i++) {
    const code = compact.s[i];
    const tuple = stopsDict[code];
    if (!tuple) continue;
    const visitRaw = compact.sv?.[i];
    stops.push({
      code,
      name: tuple[2],
      lng: tuple[0],
      lat: tuple[1],
      distanceMeters: compact.sd[i] ?? 0,
      ...(visitRaw === 2 ? { visitNumber: 2 } : visitRaw === 1 ? { visitNumber: 1 } : {}),
    });
  }

  return {
    id: compact.id,
    serviceNo: compact.n,
    direction: compact.d,
    operator: compact.op,
    category: compact.cat,
    isLoop: compact.loop,
    originName: compact.o,
    destinationName: compact.dst,
    color: OPERATOR_COLORS[compact.op] ?? "#14B8A6",
    coords,
    cumDist,
    stops,
  };
}

export function hydrateBusNetwork(
  manifest: BusRouteManifest,
  shards: BusRouteShard[],
): BusCorridorsData {
  const routes: BusCorridorRoute[] = [];
  for (const shard of shards) {
    for (const compact of shard.routes) {
      routes.push(hydrateCompactRoute(compact, manifest.stops));
    }
  }

  return {
    generatedAt: manifest.generatedAt,
    source: manifest.source,
    routes,
    probeStops: manifest.probeStops,
  };
}
