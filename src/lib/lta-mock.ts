import { samplePointAtDistance } from "./polyline";
import type {
  BusCorridorRoute,
  BusCorridorsData,
  BusLoad,
  BusType,
  LiveBusObservation,
  LiveBusSnapshot,
} from "./types";

const LOADS: BusLoad[] = ["SEA", "SEA", "SDA", "SEA", "LSD", "SDA"];
const TYPES: BusType[] = ["DD", "SD", "DD", "SD", "BD", "DD"];

function deterministicHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function getSlotCountForRoute(
  route: BusCorridorRoute,
  mode: "filtered" | "overview" | "zoomed",
): number {
  const totalDist = route.cumDist[route.cumDist.length - 1] ?? 0;
  if (mode === "filtered") {
    return totalDist > 20_000 ? 5 : totalDist > 11_000 ? 4 : 3;
  }
  if (mode === "zoomed") {
    if (route.category === "FEEDER") return 3;
    return totalDist > 20_000 ? 4 : totalDist > 10_000 ? 3 : 2;
  }
  // Overview tier
  if (route.category === "FEEDER" || route.category === "OTHER") return 1;
  return totalDist > 20_000 ? 3 : totalDist > 10_000 ? 2 : 1;
}

export function generateMockBusSnapshot(
  corridors: BusCorridorsData,
  options: {
    nowMs?: number;
    bbox?: [number, number, number, number] | null;
    serviceFilter?: Set<string>;
    zoom?: number | null;
    maxBuses?: number;
    warning?: string;
  } = {},
): LiveBusSnapshot {
  const nowMs = options.nowMs ?? Date.now();
  const bbox = options.bbox ?? null;
  const serviceFilterUpper = options.serviceFilter
    ? new Set([...options.serviceFilter].map((s) => s.trim().toUpperCase()))
    : null;
  const hasFilter = Boolean(serviceFilterUpper && serviceFilterUpper.size > 0);
  const zoom = options.zoom ?? 11.7;
  const mode: "filtered" | "overview" | "zoomed" = hasFilter
    ? "filtered"
    : zoom >= 13
      ? "zoomed"
      : "overview";
  const cap =
    options.maxBuses ?? (mode === "overview" ? 650 : mode === "zoomed" ? 900 : 650);

  // Filter eligible routes cleanly
  const candidateRoutes: BusCorridorRoute[] = [];
  for (const route of corridors.routes) {
    if (hasFilter && serviceFilterUpper) {
      if (!serviceFilterUpper.has(route.serviceNo.toUpperCase())) {
        continue;
      }
    }
    const totalDist = route.cumDist[route.cumDist.length - 1] ?? 0;
    if (totalDist < 500 || route.stops.length < 2) continue;
    candidateRoutes.push(route);
  }

  // Order routes by priority: Tier 1 (TRUNK + EXPRESS) before Tier 2 (FEEDER + CITYDIRECT + OTHER) when zoomed out
  const orderedRoutes =
    mode === "overview"
      ? [
          ...candidateRoutes.filter(
            (r) => !r.category || r.category === "TRUNK" || r.category === "EXPRESS",
          ),
          ...candidateRoutes.filter(
            (r) =>
              r.category &&
              r.category !== "TRUNK" &&
              r.category !== "EXPRESS",
          ),
        ]
      : candidateRoutes;

  // Allocate buses round-robin by slot index so island-wide / viewport coverage stays even
  const maxSlots = mode === "filtered" ? 5 : mode === "zoomed" ? 4 : 3;
  const buses: LiveBusObservation[] = [];

  for (let slot = 0; slot < maxSlots && buses.length < cap; slot++) {
    for (const route of orderedRoutes) {
      if (buses.length >= cap) break;

      const routeSlots = getSlotCountForRoute(route, mode);
      if (slot >= routeSlots) continue;

      const totalDist = route.cumDist[route.cumDist.length - 1] ?? 0;
      const speedMps = 7.4 + (deterministicHash(route.id) % 24) * 0.1; // 26-35 km/h
      const seed = deterministicHash(`${route.id}:${slot}`);
      const phaseOffset = (totalDist / routeSlots) * slot + (seed % 400);
      const distanceMeters =
        (phaseOffset + (nowMs / 1000) * speedMps) % totalDist;

      const sampled = samplePointAtDistance(
        route.coords,
        route.cumDist,
        distanceMeters,
      );

      if (bbox) {
        const [west, south, east, north] = bbox;
        if (
          sampled.lng < west ||
          sampled.lng > east ||
          sampled.lat < south ||
          sampled.lat > north
        ) {
          continue;
        }
      }

      const nextStop =
        route.stops.find((s) => s.distanceMeters > distanceMeters + 25) ??
        route.stops[route.stops.length - 1];
      const remainingMeters = Math.max(
        10,
        nextStop.distanceMeters - distanceMeters,
      );
      const etaMs = nowMs + Math.round((remainingMeters / speedMps) * 1000);

      buses.push({
        id: `demo:${route.id}:${slot}`,
        serviceNo: route.serviceNo,
        direction: route.direction,
        operator: route.operator,
        originCode: route.stops[0].code,
        destinationCode: route.stops[route.stops.length - 1].code,
        originName: route.originName,
        destinationName: route.destinationName,
        probeStopCode: nextStop.code,
        probeStopName: nextStop.name,
        estimatedArrival: new Date(etaMs).toISOString(),
        lat: Number(sampled.lat.toFixed(6)),
        lng: Number(sampled.lng.toFixed(6)),
        load: LOADS[seed % LOADS.length],
        type: TYPES[seed % TYPES.length],
        feature: "WAB",
        monitored: true,
        visitNumber: String(nextStop.visitNumber ?? 1),
        source: "demo",
        routeId: route.id,
        distanceMeters: Math.round(distanceMeters),
      });
    }
  }

  return {
    fetchedAt: new Date(nowMs).toISOString(),
    source: "demo",
    polledStops: corridors.probeStops.length,
    buses,
    ...(options.warning ? { warning: options.warning } : {}),
  };
}
