import {
  lerpAngleDeg,
  projectPointOntoPolyline,
  projectPointOntoPolylineRange,
  samplePointAtDistance,
  sampleSmoothedHeading,
} from "./polyline";
import type {
  ActiveBus,
  BusCorridorRoute,
  BusCorridorsData,
  BusCorridorStop,
  BusLoad,
  LiveBusObservation,
  LiveBusSnapshot,
} from "./types";

const MAX_SNAP_ERROR_METERS = 280;
const DEDUP_DISTANCE_METERS = 280;
const MIN_BUS_SPEED_MPS = 2.8; // ~10 km/h crawl
const DEFAULT_BUS_SPEED_MPS = 8.2; // ~30 km/h urban arterial
const MAX_BUS_SPEED_MPS = 16.5; // ~60 km/h expressway
const STOP_ZONE_METERS = 65;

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
  lastEvalMs: number;
  smoothedHeadingDeg: number | null;
  observation: LiveBusObservation;
}

export interface StopAwareProgressParams {
  startDist: number;
  elapsedSec: number;
  cruiseSpeedMps: number;
  stops: BusCorridorStop[];
  totalLength: number;
  load: BusLoad;
  isDemo: boolean;
  liveTargetDist?: number;
  etaRemainingSec?: number | null;
}

export function getStopDwellSeconds(load: BusLoad): number {
  if (load === "LSD") return 13;
  if (load === "SDA") return 10;
  if (load === "SEA") return 7;
  return 8;
}

function advanceAlongLinearLeg(
  legStart: number,
  legEnd: number,
  curDist: number,
  timeLeft: number,
  cruiseSpeedMps: number,
  dwellSec: number,
  includeInitialAccel: boolean,
  includeTerminalDwell: boolean,
): { dist: number; timeLeft: number; speedMps: number; atStop: boolean } {
  const gap = legEnd - legStart;
  if (gap <= 1) {
    if (includeTerminalDwell && timeLeft <= dwellSec) {
      return { dist: legEnd, timeLeft: 0, speedMps: 0, atStop: true };
    }
    return {
      dist: legEnd,
      timeLeft: Math.max(0, timeLeft - (includeTerminalDwell ? dwellSec : 0)),
      speedMps: 0,
      atStop: includeTerminalDwell,
    };
  }

  const accelZone = includeInitialAccel
    ? Math.min(STOP_ZONE_METERS, gap * 0.4)
    : 0;
  const decelZone = Math.min(STOP_ZONE_METERS, gap * 0.4);
  const cruiseStart = legStart + accelZone;
  const decelStart = legEnd - decelZone;

  let pos = Math.max(legStart, Math.min(legEnd, curDist));
  let remTime = timeLeft;

  // 1. Departure acceleration zone (ease-in: d = zone * u^2, speed = v * u)
  if (accelZone > 1e-3 && pos < cruiseStart) {
    const accelDuration = (2 * accelZone) / cruiseSpeedMps;
    const progressInAccel = Math.max(0, Math.min(1, (pos - legStart) / accelZone));
    const uStart = Math.sqrt(progressInAccel);
    const tElapsedInAccel = uStart * accelDuration;
    const remAccelTime = Math.max(0, accelDuration - tElapsedInAccel);

    if (remTime <= remAccelTime) {
      const u = Math.min(1, (tElapsedInAccel + remTime) / accelDuration);
      return {
        dist: legStart + accelZone * u * u,
        timeLeft: 0,
        speedMps: cruiseSpeedMps * u,
        atStop: false,
      };
    }
    remTime -= remAccelTime;
    pos = cruiseStart;
  }

  // 2. Cruise segment at constant cruiseSpeedMps
  if (pos < decelStart) {
    const cruiseDist = decelStart - pos;
    const cruiseTime = cruiseDist / cruiseSpeedMps;
    if (remTime <= cruiseTime) {
      return {
        dist: pos + cruiseSpeedMps * remTime,
        timeLeft: 0,
        speedMps: cruiseSpeedMps,
        atStop: false,
      };
    }
    remTime -= cruiseTime;
    pos = decelStart;
  }

  // 3. Approach deceleration zone (ease-out: d = zone * (1 - (1 - u)^2), speed = v * (1 - u))
  if (decelZone > 1e-3 && pos <= legEnd) {
    const decelDuration = (2 * decelZone) / cruiseSpeedMps;
    const progressInDecel = Math.max(0, Math.min(1, (pos - decelStart) / decelZone));
    const uStart = 1 - Math.sqrt(Math.max(0, 1 - progressInDecel));
    const tElapsedInDecel = uStart * decelDuration;
    const remDecelTime = Math.max(0, decelDuration - tElapsedInDecel);

    if (remTime <= remDecelTime) {
      const u = Math.min(1, (tElapsedInDecel + remTime) / decelDuration);
      return {
        dist: decelStart + decelZone * (1 - (1 - u) ** 2),
        timeLeft: 0,
        speedMps: cruiseSpeedMps * (1 - u),
        atStop: false,
      };
    }
    remTime -= remDecelTime;
    pos = legEnd;
  }

  // 4. Stop-bay dwell
  if (includeTerminalDwell) {
    if (remTime <= dwellSec) {
      return {
        dist: legEnd,
        timeLeft: 0,
        speedMps: 0,
        atStop: true,
      };
    }
    remTime -= dwellSec;
  }

  return {
    dist: legEnd,
    timeLeft: remTime,
    speedMps: 0,
    atStop: includeTerminalDwell,
  };
}

/**
 * Integrates smooth cruise, stop-bay deceleration (65m approach), load-weighted
 * stop-bay dwell (0 km/h), and smooth departure acceleration along a route polyline.
 */
export function evaluateStopAwareProgress(
  params: StopAwareProgressParams,
): { distanceMeters: number; speedMps: number; atStop: boolean } {
  const {
    startDist,
    elapsedSec,
    cruiseSpeedMps,
    stops,
    totalLength,
    load,
    isDemo,
    liveTargetDist,
    etaRemainingSec,
  } = params;

  if (totalLength <= 1 || cruiseSpeedMps <= 0.1) {
    return {
      distanceMeters: Math.max(0, Math.min(totalLength, startDist)),
      speedMps: 0,
      atStop: false,
    };
  }

  const clampedStart = Math.max(0, Math.min(totalLength, startDist));
  const dwellSec = getStopDwellSeconds(load);
  const safeElapsed = Math.max(0, elapsedSec);

  if (safeElapsed === 0) {
    const nearStop = stops.some((s) => Math.abs(s.distanceMeters - clampedStart) <= 3);
    return {
      distanceMeters: clampedStart,
      speedMps: nearStop ? 0 : cruiseSpeedMps,
      atStop: nearStop,
    };
  }

  // Live LTA target cap: ease cleanly into probe stop bay without overshooting
  const liveBayCap =
    !isDemo && typeof liveTargetDist === "number" && liveTargetDist >= clampedStart - 4
      ? Math.min(totalLength, liveTargetDist)
      : totalLength;

  if (!isDemo && etaRemainingSec !== null && etaRemainingSec !== undefined && etaRemainingSec <= 0 && liveBayCap - clampedStart <= 12) {
    return {
      distanceMeters: liveBayCap,
      speedMps: 0,
      atStop: true,
    };
  }

  let curDist = clampedStart;
  let timeLeft = safeElapsed;

  // Walk stop-by-stop (bounded iterations for O(N) safety)
  const maxPasses = isDemo ? 3 : 1;
  for (let pass = 0; pass < maxPasses && timeLeft > 0; pass++) {
    const upcomingStops = stops.filter(
      (s) => s.distanceMeters > curDist + 1 && s.distanceMeters <= liveBayCap,
    );

    // Find preceding stop distance to size departure acceleration zone properly
    let prevAnchor = 0;
    for (let i = stops.length - 1; i >= 0; i--) {
      if (stops[i].distanceMeters <= curDist + 1) {
        prevAnchor = stops[i].distanceMeters;
        break;
      }
    }
    let hasLeftStop = stops.some((s) => Math.abs(s.distanceMeters - curDist) <= 1.5);

    for (const stop of upcomingStops) {
      const step = advanceAlongLinearLeg(
        prevAnchor,
        stop.distanceMeters,
        curDist,
        timeLeft,
        cruiseSpeedMps,
        dwellSec,
        hasLeftStop,
        true,
      );
      if (step.timeLeft <= 0) {
        return {
          distanceMeters: step.dist,
          speedMps: step.speedMps,
          atStop: step.atStop,
        };
      }
      curDist = step.dist;
      timeLeft = step.timeLeft;
      prevAnchor = stop.distanceMeters;
      hasLeftStop = true;
    }

    // Finish tail from last stop up to liveBayCap / totalLength
    if (curDist < liveBayCap - 1) {
      const tailStep = advanceAlongLinearLeg(
        prevAnchor,
        liveBayCap,
        curDist,
        timeLeft,
        cruiseSpeedMps,
        dwellSec,
        hasLeftStop,
        !isDemo && liveBayCap < totalLength,
      );
      if (tailStep.timeLeft <= 0 || !isDemo) {
        return {
          distanceMeters: tailStep.dist,
          speedMps: !isDemo && tailStep.dist >= liveBayCap - 1 ? 0 : tailStep.speedMps,
          atStop: !isDemo && tailStep.dist >= liveBayCap - 1 ? true : tailStep.atStop,
        };
      }
      curDist = 0;
      timeLeft = tailStep.timeLeft;
    } else if (isDemo) {
      curDist = 0;
    } else {
      return {
        distanceMeters: liveBayCap,
        speedMps: 0,
        atStop: true,
      };
    }
  }

  return {
    distanceMeters: isDemo ? curDist % totalLength : Math.min(liveBayCap, curDist),
    speedMps: cruiseSpeedMps,
    atStop: false,
  };
}

/**
 * Resolves the best stop occurrence along a route, using LTA `visitNumber` ("1" vs "2")
 * so return legs of loop routes select the second-visit index cleanly.
 */
export function findProbeStopOccurrence(
  route: BusCorridorRoute,
  stopCode: string,
  visitNumber?: string,
): number {
  const targetVisit: 1 | 2 = visitNumber === "2" ? 2 : 1;
  const exactVisitIdx = route.stops.findIndex(
    (s) => s.code === stopCode && (s.visitNumber ?? 1) === targetVisit,
  );
  if (exactVisitIdx >= 0) return exactVisitIdx;
  return route.stops.findIndex((s) => s.code === stopCode);
}

/**
 * Resolves the best matching BusCorridorRoute and projected route distance
 * for a live bus observation, using windowed projection on loop return legs.
 */
export function matchObservationToRoute(
  obs: LiveBusObservation,
  routesByService: Map<string, BusCorridorRoute[]>,
): { route: BusCorridorRoute; distanceMeters: number; probeStopDist: number } | null {
  const candidates =
    routesByService.get(obs.serviceNo) ??
    routesByService.get(obs.serviceNo.toUpperCase());
  if (!candidates || candidates.length === 0) return null;

  const hasValidGps =
    Number.isFinite(obs.lat) &&
    Number.isFinite(obs.lng) &&
    Math.abs(obs.lat) > 0.1 &&
    Math.abs(obs.lng) > 0.1;

  if (!hasValidGps) {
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
    const totalLength = route.cumDist[route.cumDist.length - 1] ?? 0;
    const probeIdx = findProbeStopOccurrence(
      route,
      obs.probeStopCode,
      obs.visitNumber,
    );
    const probeStopDist =
      probeIdx >= 0 ? route.stops[probeIdx].distanceMeters : totalLength;
    const targetVisit: 1 | 2 = obs.visitNumber === "2" ? 2 : 1;

    // On matched probe stops (especially loop return legs), project within approaching window first
    let proj = (() => {
      if (probeIdx < 0) {
        return projectPointOntoPolyline(obs.lng, obs.lat, route.coords, route.cumDist);
      }
      let prevSameDist = -1;
      for (let i = probeIdx - 1; i >= 0; i--) {
        if (route.stops[i].code === obs.probeStopCode) {
          prevSameDist = route.stops[i].distanceMeters;
          break;
        }
      }
      let nextSameDist = Infinity;
      for (let i = probeIdx + 1; i < route.stops.length; i++) {
        if (route.stops[i].code === obs.probeStopCode) {
          nextSameDist = route.stops[i].distanceMeters;
          break;
        }
      }

      const loopFloor =
        prevSameDist >= 0
          ? (prevSameDist + probeStopDist) * 0.5
          : route.isLoop && targetVisit === 2
            ? totalLength * 0.45
            : 0;
      const minWindow = Math.max(loopFloor, probeStopDist - 6500);
      const loopCeil =
        nextSameDist < Infinity
          ? (probeStopDist + nextSameDist) * 0.5
          : totalLength;
      const maxWindow = Math.min(totalLength, loopCeil, probeStopDist + 180);

      return projectPointOntoPolylineRange(
        obs.lng,
        obs.lat,
        route.coords,
        route.cumDist,
        minWindow,
        Math.max(minWindow, maxWindow),
      );
    })();

    if (probeIdx >= 0 && proj.perpendicularErrorMeters > MAX_SNAP_ERROR_METERS) {
      const globalProj = projectPointOntoPolyline(
        obs.lng,
        obs.lat,
        route.coords,
        route.cumDist,
      );
      if (globalProj.perpendicularErrorMeters < proj.perpendicularErrorMeters) {
        proj = globalProj;
      }
    }

    if (proj.perpendicularErrorMeters > MAX_SNAP_ERROR_METERS) {
      continue;
    }

    let penalty = proj.perpendicularErrorMeters;

    if (obs.direction !== undefined && obs.direction === route.direction) {
      penalty -= 30;
    }
    if (obs.destinationCode) {
      const destCode = route.stops[route.stops.length - 1]?.code;
      if (destCode === obs.destinationCode) {
        penalty -= 60;
      }
    }
    if (obs.originCode) {
      const originCode = route.stops[0]?.code;
      if (originCode === obs.originCode) {
        penalty -= 25;
      }
    }
    if (probeIdx >= 0) {
      const expectedVisit: 1 | 2 = obs.visitNumber === "2" ? 2 : 1;
      if ((route.stops[probeIdx].visitNumber ?? 1) === expectedVisit) {
        penalty -= 40;
      }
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
 * along the same corridor while keeping outbound vs return loop buses distinct.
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

  matched.sort((a, b) => {
    if (a.route.id !== b.route.id) {
      return a.route.id.localeCompare(b.route.id);
    }
    return a.distanceMeters - b.distanceMeters;
  });

  const deduped: typeof matched = [];
  for (const item of matched) {
    const itemVisit = item.observation.visitNumber || "1";
    const existingIdx = deduped.findIndex((kept) => {
      if (kept.route.id !== item.route.id) return false;
      if (kept.route.isLoop) {
        const keptVisit = kept.observation.visitNumber || "1";
        if (keptVisit !== itemVisit) return false;
      }
      return (
        Math.abs(kept.distanceMeters - item.distanceMeters) <=
          DEDUP_DISTANCE_METERS &&
        kept.observation.originCode === item.observation.originCode &&
        kept.observation.destinationCode === item.observation.destinationCode
      );
    });

    if (existingIdx < 0) {
      deduped.push(item);
      continue;
    }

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

      const upper = route.serviceNo.toUpperCase();
      if (upper !== route.serviceNo) {
        const upperList = this.routesByService.get(upper) ?? [];
        upperList.push(route);
        this.routesByService.set(upper, upperList);
      }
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

      let existing: TrackedBusState | undefined = this.tracked.get(observation.id);
      if (!existing) {
        let bestDelta = Infinity;
        for (const candidate of this.tracked.values()) {
          if (matchedIds.has(candidate.id) || candidate.route.id !== route.id) {
            continue;
          }
          if (
            route.isLoop &&
            (candidate.observation.visitNumber || "1") !==
              (observation.visitNumber || "1")
          ) {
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
        existing.lastEvalMs = nowMs;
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
          lastEvalMs: nowMs,
          smoothedHeadingDeg: null,
          observation,
        });
      }
    }

    // Prune stale buses not re-sighted within 90s
    for (const [id, state] of this.tracked.entries()) {
      if (!matchedIds.has(id) && nowMs - state.lastUpdateMs > 90_000) {
        this.tracked.delete(id);
      }
    }
  }

  evaluateActiveBuses(
    nowMs: number = Date.now(),
    options?: { serviceFilter?: string | null },
  ): ActiveBus[] {
    const out: ActiveBus[] = [];
    const normalizedFilter = options?.serviceFilter?.trim().toUpperCase() || null;

    for (const state of this.tracked.values()) {
      if (normalizedFilter && state.serviceNo.toUpperCase() !== normalizedFilter) {
        continue;
      }

      const { route, observation } = state;
      const totalLength = route.cumDist[route.cumDist.length - 1] ?? 0;
      const elapsedSec = Math.max(0, (nowMs - state.lastUpdateMs) / 1000);
      const etaRemainingSec =
        state.etaMs !== null ? (state.etaMs - nowMs) / 1000 : null;

      const progress = evaluateStopAwareProgress({
        startDist: state.currentDistanceMeters,
        elapsedSec,
        cruiseSpeedMps: state.velocityMps,
        stops: route.stops,
        totalLength,
        load: observation.load,
        isDemo: observation.source === "demo",
        liveTargetDist: state.stopDistanceMeters,
        etaRemainingSec,
      });

      const sampled = samplePointAtDistance(
        route.coords,
        route.cumDist,
        progress.distanceMeters,
      );

      if (!Number.isFinite(sampled.lng) || !Number.isFinite(sampled.lat)) {
        continue;
      }

      const targetHeading = sampleSmoothedHeading(
        route.coords,
        route.cumDist,
        progress.distanceMeters,
        12,
      );

      const dtSec = Math.max(0, (nowMs - state.lastEvalMs) / 1000);
      if (state.smoothedHeadingDeg === null || dtSec === 0) {
        state.smoothedHeadingDeg =
          state.smoothedHeadingDeg ?? targetHeading;
      } else {
        const clampedDt = Math.max(0.016, Math.min(0.5, dtSec));
        const alpha = 1 - Math.exp(-clampedDt * 7.5);
        state.smoothedHeadingDeg = lerpAngleDeg(
          state.smoothedHeadingDeg,
          targetHeading,
          alpha,
        );
      }
      state.lastEvalMs = nowMs;

      const nextStop =
        route.stops.find((s) => s.distanceMeters > progress.distanceMeters + 15) ??
        route.stops[route.stops.length - 1];

      let etaMinutes: number | null = null;
      if (state.etaMs !== null) {
        const diffMin = Math.floor((state.etaMs - nowMs) / 60_000);
        etaMinutes = Math.max(0, diffMin);
      } else if (nextStop) {
        const distToNext = Math.max(
          0,
          nextStop.distanceMeters - progress.distanceMeters,
        );
        etaMinutes = Math.floor(distToNext / Math.max(1, state.velocityMps) / 60);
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
        headingDeg: state.smoothedHeadingDeg,
        speedKmh: Math.round(progress.speedMps * 3.6),
        atStop: progress.atStop,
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
