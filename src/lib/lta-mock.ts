import { samplePointAtDistance } from "./polyline";
import type {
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

export function generateMockBusSnapshot(
  corridors: BusCorridorsData,
  options: {
    nowMs?: number;
    bbox?: [number, number, number, number] | null;
    serviceFilter?: Set<string>;
    warning?: string;
  } = {},
): LiveBusSnapshot {
  const nowMs = options.nowMs ?? Date.now();
  const bbox = options.bbox ?? null;
  const buses: LiveBusObservation[] = [];

  for (const route of corridors.routes) {
    if (
      options.serviceFilter &&
      options.serviceFilter.size > 0 &&
      !options.serviceFilter.has(route.serviceNo)
    ) {
      continue;
    }

    const totalDist = route.cumDist[route.cumDist.length - 1] ?? 0;
    if (totalDist < 500 || route.stops.length < 2) continue;

    // 4-6 buses staggered cleanly along every directional corridor
    const busCount = totalDist > 20_000 ? 6 : totalDist > 11_000 ? 5 : 4;
    const speedMps = 7.4 + (deterministicHash(route.id) % 24) * 0.1; // 26-35 km/h

    for (let i = 0; i < busCount; i++) {
      const seed = deterministicHash(`${route.id}:${i}`);
      const phaseOffset = (totalDist / busCount) * i + (seed % 400);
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
        id: `demo:${route.id}:${i}`,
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
        visitNumber: "1",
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
