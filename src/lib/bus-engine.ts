import {
  projectPointOntoPolyline,
  samplePointAtDistance,
} from "./polyline";
import type {
  ActiveBus,
  BusCorridorRoute,
  BusCorridorsData,
  LiveBusObservation,
  LiveBusSnapshot,
} from "./types";

const MAX_SNAP_ERROR_METERS = 280;
const DEDUP_DISTANCE_METERS = 280;
const MIN_BUS_SPEED_MPS = 2.8; // ~10 km/h crawl
const DEFAULT_BUS_SPEED_MPS = 8.2; // ~30 km/h urban arterial
const MAX_BUS_SPEED_MPS = 16.5; // ~60 km/h expressway

interface TrackedBusState {
  id: string;
  serviceNo: string;
  route: BusCorridorRoute;
  currentDistanceMeters: number;
  targetDistanceMeters: number;
  stopDistanceMeters: number;
  velocityMps: number;
  etaMs: number | null;
  lastUpdateMs: number;
  observation: LiveBusObservation;
}

function getRouteStopIndex(
  route: BusCorridorRoute,
  stopCode: string,
): number {
  return route.stops.findIndex((s) => s.code === stopCode);
}

/**
 * Resolves the best matching BusCorridorRoute and projected route distance
 * for a live bus observation.
 */
export function matchObservationToRoute(
  obs: LiveBusObservation,
  routesByService: Map<string, BusCorridorRoute[]>,
): { route: BusCorridorRoute; distanceMeters: number; probeStopDist: number } | null {
  const candidates = routesByService.get(obs.serviceNo);
  if (!candidates || candidates.length === 0) return null;

  const hasValidGps =
    Number.isFinite(obs.lat) &&
    Number.isFinite(obs.lng) &&
    Math.abs(obs.lat) > 0.1 &&
    Math.abs(obs.lng) > 0.1;

  if (!hasValidGps) {
    // If unmonitored with (0,0) coordinates, only use when routeId is already pre-assigned
    if (obs.routeId && typeof obs.distanceMeters === "number") {
      const exact = candidates.find((r) => r.id === obs.routeId);
      if (exact) {
        return {
          route: exact,
          distanceMeters: obs.distanceMeters,
          probeStopDist: exact.stops[exact.stops.length - 1]?.distanceMeters ?? 0,
        };
      }
    }
    return null;
  }

  let bestScore = Infinity;
  let bestMatch: {
    route: BusCorridorRoute;
    distanceMeters: number;
    probeStopDist: number;
  } | null = null;

  for (const route of candidates) {
    const proj = projectPointOntoPolyline(
      obs.lng,
      obs.lat,
      route.coords,
      route.cumDist,
    );
    if (proj.perpendicularErrorMeters > MAX_SNAP_ERROR_METERS) {
      continue;
    }

    const probeIdx = getRouteStopIndex(route, obs.probeStopCode);
    const probeStopDist =
      probeIdx >= 0
        ? route.stops[probeIdx].distanceMeters
        : route.cumDist[route.cumDist.length - 1] ?? 0;

    let penalty = proj.perpendicularErrorMeters;

    // Direction disambiguation: prefer direction matching destination or approaching probe stop
    if (obs.direction === route.direction) {
      penalty -= 30;
    }
    if (obs.destinationCode) {
      const destCode = route.stops[route.stops.length - 1]?.code;
      if (destCode === obs.destinationCode) {
        penalty -= 60;
      }
    }
    if (probeIdx >= 0) {
      // Bus approaching the probe stop should sit at <= probeStopDist (+small GPS jitter)
      if (proj.distanceMeters <= probeStopDist + 140) {
        penalty -= 45;
      } else {
        penalty += 220;
      }
    }

    if (penalty < bestScore) {
      bestScore = penalty;
      bestMatch = {
        route,
        distanceMeters:
          typeof obs.distanceMeters === "number" && obs.source === "demo"
            ? obs.distanceMeters
            : proj.distanceMeters,
        probeStopDist,
      };
    }
  }

  return bestMatch;
}

/**
 * Deduplicates overlapping live bus sightings reported by multiple probe stops
 * along the same corridor.
 */
export function deduplicateBusObservations(
  observations: LiveBusObservation[],
  routesByService: Map<string, BusCorridorRoute[]>,
): Array<{
  observation: LiveBusObservation;
  route: BusCorridorRoute;
  distanceMeters: number;
  probeStopDist: number;
}> {
  const matched: Array<{
    observation: LiveBusObservation;
    route: BusCorridorRoute;
    distanceMeters: number;
    probeStopDist: number;
  }> = [];

  for (const obs of observations) {
    const match = matchObservationToRoute(obs, routesByService);
    if (!match) continue;
    matched.push({
      observation: {
        ...obs,
        routeId: match.route.id,
        distanceMeters: Math.round(match.distanceMeters),
      },
      route: match.route,
      distanceMeters: match.distanceMeters,
      probeStopDist: match.probeStopDist,
    });
  }

  // Sort by routeId + distance so adjacent sightings cluster cleanly
  matched.sort((a, b) => {
    if (a.route.id !== b.route.id) {
      return a.route.id.localeCompare(b.route.id);
    }
    return a.distanceMeters - b.distanceMeters;
  });

  const deduped: typeof matched = [];
  for (const item of matched) {
    const existingIdx = deduped.findIndex(
      (kept) =>
        kept.route.id === item.route.id &&
        Math.abs(kept.distanceMeters - item.distanceMeters) <= DEDUP_DISTANCE_METERS &&
        kept.observation.originCode === item.observation.originCode &&
        kept.observation.destinationCode === item.observation.destinationCode,
    );

    if (existingIdx < 0) {
      deduped.push(item);
      continue;
    }

    // Prefer monitored sighting, or sighting closer to its probe stop (fresher ETA)
    const kept = deduped[existingIdx];
    const itemRemaining = item.probeStopDist - item.distanceMeters;
    const keptRemaining = kept.probeStopDist - kept.distanceMeters;
    const itemBetter =
      (item.observation.monitored && !kept.observation.monitored) ||
      (item.observation.monitored === kept.observation.monitored &&
        itemRemaining >= 0 &&
        (keptRemaining < 0 || itemRemaining < keptRemaining));

    if (itemBetter) {
      deduped[existingIdx] = item;
    }
  }

  return deduped;
}

export class BusMotionTracker {
  private routesByService = new Map<string, BusCorridorRoute[]>();
  private tracked = new Map<string, TrackedBusState>();
  private nextSeqId = 1;

  constructor(corridors: BusCorridorsData) {
    for (const route of corridors.routes) {
      const list = this.routesByService.get(route.serviceNo) ?? [];
      list.push(route);
      this.routesByService.set(route.serviceNo, list);
    }
  }

  clear(): void {
    this.tracked.clear();
  }

  getTrackedCount(): number {
    return this.tracked.size;
  }

  ingestSnapshot(snapshot: LiveBusSnapshot, nowMs: number = Date.now()): void {
    const deduped = deduplicateBusObservations(
      snapshot.buses,
      this.routesByService,
    );

    const matchedIds = new Set<string>();

    for (const item of deduped) {
      const { observation, route, distanceMeters, probeStopDist } = item;
      const etaMs = observation.estimatedArrival
        ? Date.parse(observation.estimatedArrival)
        : NaN;
      const validEtaMs = Number.isFinite(etaMs) ? etaMs : null;

      // Estimate speed toward probe stop from ETA
      let estSpeed = DEFAULT_BUS_SPEED_MPS;
      const remainingDist = Math.max(0, probeStopDist - distanceMeters);
      if (validEtaMs !== null) {
        const remainingSec = (validEtaMs - nowMs) / 1000;
        if (remainingSec > 8 && remainingDist > 20) {
          estSpeed = Math.max(
            MIN_BUS_SPEED_MPS,
            Math.min(MAX_BUS_SPEED_MPS, remainingDist / remainingSec),
          );
        }
      }

      // Match against an existing tracked bus on the same route (preserve ID for Follow Camera!)
      let existing: TrackedBusState | undefined = this.tracked.get(observation.id);
      if (!existing) {
        let bestDelta = Infinity;
        for (const candidate of this.tracked.values()) {
          if (matchedIds.has(candidate.id) || candidate.route.id !== route.id) {
            continue;
          }
          const delta = distanceMeters - candidate.currentDistanceMeters;
          if (delta >= -180 && delta <= 650 && Math.abs(delta) < bestDelta) {
            bestDelta = Math.abs(delta);
            existing = candidate;
          }
        }
      }

      if (existing) {
        matchedIds.add(existing.id);
        const backwardJump = existing.currentDistanceMeters - distanceMeters;
        // Avoid jarring small backward teleports from LTA GPS jitter unless loop wrap-around (>600m)
        const nextDist =
          backwardJump > 0 && backwardJump < 350
            ? existing.currentDistanceMeters
            : distanceMeters;

        existing.currentDistanceMeters = nextDist;
        existing.targetDistanceMeters = probeStopDist;
        existing.stopDistanceMeters = probeStopDist;
        existing.velocityMps = estSpeed;
        existing.etaMs = validEtaMs;
        existing.lastUpdateMs = nowMs;
        existing.observation = observation;
      } else {
        const stableId = observation.id || `bus:${route.id}:${this.nextSeqId++}`;
        matchedIds.add(stableId);
        this.tracked.set(stableId, {
          id: stableId,
          serviceNo: observation.serviceNo,
          route,
          currentDistanceMeters: distanceMeters,
          targetDistanceMeters: probeStopDist,
          stopDistanceMeters: probeStopDist,
          velocityMps: estSpeed,
          etaMs: validEtaMs,
          lastUpdateMs: nowMs,
          observation,
        });
      }
    }

    // Prune stale buses that haven't been seen in > 90s
    for (const [id, state] of this.tracked.entries()) {
      if (!matchedIds.has(id) && nowMs - state.lastUpdateMs > 90_000) {
        this.tracked.delete(id);
      }
    }
  }

  evaluateActiveBuses(nowMs: number = Date.now()): ActiveBus[] {
    const out: ActiveBus[] = [];

    for (const state of this.tracked.values()) {
      const { route, observation } = state;
      const totalLength = route.cumDist[route.cumDist.length - 1] ?? 0;
      const elapsedSec = Math.max(0, (nowMs - state.lastUpdateMs) / 1000);

      // Advance smoothly along route polyline, gently clamping at terminus or probe stop before ETA
      let advanced = state.currentDistanceMeters + state.velocityMps * elapsedSec;
      const maxBeforeWrap =
        state.stopDistanceMeters > state.currentDistanceMeters
          ? Math.min(totalLength, state.stopDistanceMeters + 150)
          : totalLength;

      if (advanced > totalLength) {
        // Loop/demo continuity or clamp at terminus
        advanced =
          observation.source === "demo"
            ? advanced % Math.max(1, totalLength)
            : totalLength;
      } else if (observation.source === "lta-live" && advanced > maxBeforeWrap) {
        advanced = maxBeforeWrap;
      }

      const sampled = samplePointAtDistance(route.coords, route.cumDist, advanced);

      // Find next stop ahead of current position
      const nextStop =
        route.stops.find((s) => s.distanceMeters > advanced + 15) ??
        route.stops[route.stops.length - 1];

      let etaMinutes: number | null = null;
      if (state.etaMs !== null) {
        const diffMin = Math.floor((state.etaMs - nowMs) / 60_000);
        etaMinutes = Math.max(0, diffMin);
      } else if (nextStop) {
        const distToNext = Math.max(0, nextStop.distanceMeters - advanced);
        etaMinutes = Math.floor(distToNext / Math.max(1, state.velocityMps) / 60);
      }

      if (!Number.isFinite(sampled.lng) || !Number.isFinite(sampled.lat)) {
        continue;
      }

      out.push({
        id: state.id,
        mode: "bus",
        label: state.serviceNo,
        serviceNo: state.serviceNo,
        direction: route.direction,
        routeId: route.id,
        color: route.color,
        operator: observation.operator || route.operator,
        originName: route.originName,
        destinationName: route.destinationName,
        nextStopName: nextStop?.name ?? observation.probeStopName,
        etaMinutes,
        position: [sampled.lng, sampled.lat, 0.25],
        headingDeg: sampled.headingDeg,
        speedKmh: Math.round(state.velocityMps * 3.6),
        busType: observation.type || "SD",
        load: observation.load,
        feature: observation.feature,
        monitored: observation.monitored,
        source: observation.source,
      });
    }

    return out;
  }
}
