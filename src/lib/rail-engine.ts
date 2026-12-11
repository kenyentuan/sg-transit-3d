import { sampleMultiCarPositions, samplePointAtDistance } from "./polyline";
import type {
  ActiveTrain,
  ActiveTrainCar,
  RailNetworkData,
  RailRoutePath,
  RailScheduleData,
  RailTripSchedule,
  ServiceDayType,
  TrackLevel,
} from "./types";

const SGT_OFFSET_MS = 8 * 3600 * 1000;

export interface SgtTimeInfo {
  dayType: ServiceDayType;
  prevDayType: ServiceDayType;
  secondsSinceMidnight: number;
}

function dayIndexToServiceDay(utcDay: number): ServiceDayType {
  if (utcDay === 6) return "saturday";
  if (utcDay === 0) return "sunday";
  return "weekday";
}

export function getSgtTimeInfo(nowMs: number): SgtTimeInfo {
  const sgt = new Date(nowMs + SGT_OFFSET_MS);
  const utcDay = sgt.getUTCDay();
  const prevUtcDay = (utcDay + 6) % 7;
  const secondsSinceMidnight =
    sgt.getUTCHours() * 3600 +
    sgt.getUTCMinutes() * 60 +
    sgt.getUTCSeconds() +
    sgt.getUTCMilliseconds() / 1000;

  return {
    dayType: dayIndexToServiceDay(utcDay),
    prevDayType: dayIndexToServiceDay(prevUtcDay),
    secondsSinceMidnight,
  };
}

function resolveStopTimes(
  trip: RailTripSchedule,
  schedule: RailScheduleData,
): number[] | null {
  if (trip.stopTimesSec && trip.stopTimesSec.length >= 2) {
    return trip.stopTimesSec;
  }
  if (typeof trip.departureSec === "number") {
    const tpl = schedule.stopTimeTemplates?.[`${trip.routeId}:${trip.direction}`];
    if (tpl && tpl.length >= 2) {
      const dep = trip.departureSec;
      return tpl.map((offset) => dep + offset);
    }
  }
  return null;
}

function resolveStopDistances(
  trip: RailTripSchedule,
  schedule: RailScheduleData,
): number[] | null {
  if (trip.stopDistances && trip.stopDistances.length >= 2) {
    return trip.stopDistances;
  }
  const tpl = schedule.stopDistanceTemplates?.[`${trip.routeId}:${trip.direction}`];
  return tpl && tpl.length >= 2 ? tpl : null;
}

function easeCruiseFraction(u: number): number {
  const clamped = Math.max(0, Math.min(1, u));
  const smooth = clamped * clamped * (3 - 2 * clamped);
  return 0.45 * clamped + 0.55 * smooth;
}

function levelFromElevation(z: number, route: RailRoutePath): TrackLevel {
  if (z >= 9) return "elevated";
  if (z <= 2.2) return "underground";
  return route.levels[0] ?? "surface";
}

function evaluateTrip(
  trip: RailTripSchedule,
  secOfDay: number,
  route: RailRoutePath,
  schedule: RailScheduleData,
  carSpacingScale: number,
): ActiveTrain | null {
  const stopTimes = resolveStopTimes(trip, schedule);
  const stopDistances = resolveStopDistances(trip, schedule);
  if (!stopTimes || !stopDistances || stopTimes.length !== stopDistances.length) {
    return null;
  }

  const startSec = stopTimes[0];
  const endSec = stopTimes[stopTimes.length - 1];
  if (secOfDay < startSec || secOfDay > endSec) {
    return null;
  }

  // Binary search for current stop segment [idx, idx + 1]
  let lo = 0;
  let hi = stopTimes.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (stopTimes[mid] <= secOfDay) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const t0 = stopTimes[lo];
  const t1 = stopTimes[lo + 1];
  const d0 = stopDistances[lo];
  const d1 = stopDistances[lo + 1];

  const isLrt =
    route.line === "BPLRT" ||
    route.line === "SKLRT" ||
    route.line === "PGLRT";
  const spanSec = Math.max(1, t1 - t0);
  const dwellSec = lo === 0 ? Math.min(14, spanSec * 0.2) : Math.min(isLrt ? 16 : 24, spanSec * 0.28);

  let leadDistance: number;
  let speedKmh = 0;
  let nextStationIdx = lo + 1;

  if (secOfDay <= t0 + dwellSec) {
    // Dwelling cleanly at station `lo`
    leadDistance = d0;
    speedKmh = 0;
    nextStationIdx = lo;
  } else {
    const moveSpan = Math.max(1, t1 - (t0 + dwellSec));
    const u = (secOfDay - (t0 + dwellSec)) / moveSpan;
    const frac = easeCruiseFraction(u);
    leadDistance = d0 + (d1 - d0) * frac;
    const avgMps = Math.abs(d1 - d0) / moveSpan;
    // Derivative of ease function gives plausible instantaneous speed
    const smoothDeriv = 6 * u * (1 - u);
    const speedFactor = 0.45 + 0.55 * smoothDeriv;
    speedKmh = Math.round(avgMps * speedFactor * 3.6);
    nextStationIdx = lo + 1;
  }

  const reverseDirection = d1 < d0;
  const baseSpacing = isLrt ? 12.8 : 21.2;
  const carSpacingMeters = baseSpacing * Math.min(2.2, Math.max(1, carSpacingScale));

  const sampledCars = sampleMultiCarPositions(
    route.coords,
    route.cumDist,
    leadDistance,
    route.carCount,
    carSpacingMeters,
    reverseDirection,
  );

  const lead = sampledCars[0] ?? samplePointAtDistance(route.coords, route.cumDist, leadDistance);
  const zOffset = 0.6;
  const cars: ActiveTrainCar[] = sampledCars.map((c) => ({
    position: [c.lng, c.lat, c.z + zOffset],
    headingDeg: c.headingDeg,
    level: levelFromElevation(c.z, route),
  }));

  // Resolve next station name using trip direction ordering
  const stationIdxInRoute =
    trip.direction === 0
      ? Math.min(route.stations.length - 1, nextStationIdx)
      : Math.max(0, route.stations.length - 1 - nextStationIdx);
  const nextStation = route.stations[stationIdxInRoute];
  const etaSeconds = Math.max(0, stopTimes[nextStationIdx] - secOfDay);
  const etaMinutes = Math.floor(etaSeconds / 60);

  return {
    id: `train:${trip.tripId}`,
    mode: "train",
    label: route.line,
    line: route.line,
    routeId: route.id,
    color: route.color,
    operator: trip.operator,
    originName: trip.originName,
    destinationName: trip.destinationName,
    nextStopName: nextStation?.name ?? trip.destinationName,
    etaMinutes,
    position: [lead.lng, lead.lat, lead.z + zOffset],
    headingDeg: lead.headingDeg,
    speedKmh,
    level: levelFromElevation(lead.z, route),
    carCount: route.carCount,
    cars,
    source: schedule.source,
  };
}

export function evaluateActiveTrains(
  network: RailNetworkData,
  schedule: RailScheduleData,
  nowMs: number,
  carSpacingScale = 1,
): ActiveTrain[] {
  const { dayType, prevDayType, secondsSinceMidnight } = getSgtTimeInfo(nowMs);
  const routesById = new Map<string, RailRoutePath>();
  for (const r of network.routes) {
    routesById.set(r.id, r);
  }

  const active: ActiveTrain[] = [];

  const todayTrips = schedule.schedules[dayType] ?? [];
  for (const trip of todayTrips) {
    const route = routesById.get(trip.routeId);
    if (!route) continue;
    const evaluated = evaluateTrip(
      trip,
      secondsSinceMidnight,
      route,
      schedule,
      carSpacingScale,
    );
    if (evaluated) active.push(evaluated);
  }

  // Handle post-midnight rollover (00:00 - 01:30 SGT) for previous day trips ending >= 86400s
  if (secondsSinceMidnight < 5400) {
    const prevSec = secondsSinceMidnight + 86400;
    const prevTrips = schedule.schedules[prevDayType] ?? [];
    for (const trip of prevTrips) {
      const route = routesById.get(trip.routeId);
      if (!route) continue;
      const evaluated = evaluateTrip(
        trip,
        prevSec,
        route,
        schedule,
        carSpacingScale,
      );
      if (evaluated) active.push(evaluated);
    }
  }

  return active;
}
