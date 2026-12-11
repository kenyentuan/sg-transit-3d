const EARTH_RADIUS_METERS = 6_371_000;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
// Singapore sits near 1.35° N; cos(1.35°) ≈ 0.99972
const SG_REF_LAT_RAD = 1.3521 * DEG_TO_RAD;
const METERS_PER_DEG_LAT = EARTH_RADIUS_METERS * DEG_TO_RAD;
const METERS_PER_DEG_LNG =
  EARTH_RADIUS_METERS * Math.cos(SG_REF_LAT_RAD) * DEG_TO_RAD;

export type PolylineCoord = [number, number] | [number, number, number];

export interface SampledPolylinePoint {
  lng: number;
  lat: number;
  z: number;
  headingDeg: number;
  segmentIndex: number;
}

export interface ProjectedPolylinePoint {
  distanceMeters: number;
  perpendicularErrorMeters: number;
  snappedLng: number;
  snappedLat: number;
  snappedZ: number;
  headingDeg: number;
  segmentIndex: number;
}

export function haversineMeters(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number,
): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLng = (lng2 - lng1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG_TO_RAD) *
      Math.cos(lat2 * DEG_TO_RAD) *
      Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Clockwise compass bearing in degrees [0, 360), where 0 = North, 90 = East.
 */
export function bearingDegrees(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number,
): number {
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dLambda = (lng2 - lng1) * DEG_TO_RAD;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  if (Math.abs(x) < 1e-12 && Math.abs(y) < 1e-12) {
    return 0;
  }
  const deg = Math.atan2(y, x) * RAD_TO_DEG;
  return ((deg % 360) + 360) % 360;
}

export function computeCumulativeDistances(coords: PolylineCoord[]): number[] {
  if (coords.length === 0) return [];
  const cum = new Array<number>(coords.length);
  cum[0] = 0;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const curr = coords[i];
    cum[i] = cum[i - 1] + haversineMeters(prev[0], prev[1], curr[0], curr[1]);
  }
  return cum;
}

function getCoordZ(coord: PolylineCoord): number {
  return coord.length >= 3 && typeof coord[2] === "number" ? coord[2] : 0;
}

export function samplePointAtDistance(
  coords: PolylineCoord[],
  cumDist: number[],
  distanceMeters: number,
): SampledPolylinePoint {
  if (coords.length === 0) {
    return { lng: 103.8198, lat: 1.3521, z: 0, headingDeg: 0, segmentIndex: 0 };
  }
  if (coords.length === 1 || cumDist.length <= 1) {
    return {
      lng: coords[0][0],
      lat: coords[0][1],
      z: getCoordZ(coords[0]),
      headingDeg: 0,
      segmentIndex: 0,
    };
  }

  const totalLength = cumDist[cumDist.length - 1];
  const clamped = Math.max(0, Math.min(totalLength, distanceMeters));

  // Binary search for segment containing clamped distance
  let lo = 0;
  let hi = cumDist.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cumDist[mid] <= clamped) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const segStartDist = cumDist[lo];
  const segEndDist = cumDist[lo + 1];
  const segLen = segEndDist - segStartDist;
  const t = segLen > 1e-6 ? (clamped - segStartDist) / segLen : 0;

  const a = coords[lo];
  const b = coords[lo + 1];
  const lng = a[0] + (b[0] - a[0]) * t;
  const lat = a[1] + (b[1] - a[1]) * t;
  const za = getCoordZ(a);
  const zb = getCoordZ(b);
  const z = za + (zb - za) * t;

  let headingDeg = bearingDegrees(a[0], a[1], b[0], b[1]);
  // Handle zero-length duplicate vertex gracefully
  if (segLen <= 1e-6) {
    for (let k = lo + 1; k < coords.length; k++) {
      if (haversineMeters(a[0], a[1], coords[k][0], coords[k][1]) > 0.1) {
        headingDeg = bearingDegrees(a[0], a[1], coords[k][0], coords[k][1]);
        break;
      }
    }
  }

  return {
    lng,
    lat,
    z,
    headingDeg,
    segmentIndex: lo,
  };
}

export function projectPointOntoPolyline(
  lng: number,
  lat: number,
  coords: PolylineCoord[],
  cumDist: number[],
): ProjectedPolylinePoint {
  if (coords.length === 0) {
    return {
      distanceMeters: 0,
      perpendicularErrorMeters: Infinity,
      snappedLng: lng,
      snappedLat: lat,
      snappedZ: 0,
      headingDeg: 0,
      segmentIndex: 0,
    };
  }
  if (coords.length === 1) {
    return {
      distanceMeters: 0,
      perpendicularErrorMeters: haversineMeters(
        lng,
        lat,
        coords[0][0],
        coords[0][1],
      ),
      snappedLng: coords[0][0],
      snappedLat: coords[0][1],
      snappedZ: getCoordZ(coords[0]),
      headingDeg: 0,
      segmentIndex: 0,
    };
  }

  let bestError = Infinity;
  let bestDistance = 0;
  let bestLng = coords[0][0];
  let bestLat = coords[0][1];
  let bestZ = getCoordZ(coords[0]);
  let bestHeading = 0;
  let bestSegment = 0;

  const px = lng * METERS_PER_DEG_LNG;
  const py = lat * METERS_PER_DEG_LAT;

  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const ax = a[0] * METERS_PER_DEG_LNG;
    const ay = a[1] * METERS_PER_DEG_LAT;
    const bx = b[0] * METERS_PER_DEG_LNG;
    const by = b[1] * METERS_PER_DEG_LAT;

    const abx = bx - ax;
    const aby = by - ay;
    const abLenSq = abx * abx + aby * aby;

    let t = 0;
    if (abLenSq > 1e-6) {
      t = ((px - ax) * abx + (py - ay) * aby) / abLenSq;
      t = Math.max(0, Math.min(1, t));
    }

    const snappedLng = a[0] + (b[0] - a[0]) * t;
    const snappedLat = a[1] + (b[1] - a[1]) * t;
    const err = haversineMeters(lng, lat, snappedLng, snappedLat);

    if (err < bestError) {
      bestError = err;
      const segLen = cumDist[i + 1] - cumDist[i];
      bestDistance = cumDist[i] + segLen * t;
      bestLng = snappedLng;
      bestLat = snappedLat;
      const za = getCoordZ(a);
      const zb = getCoordZ(b);
      bestZ = za + (zb - za) * t;
      bestHeading =
        abLenSq > 1e-6 ? bearingDegrees(a[0], a[1], b[0], b[1]) : bestHeading;
      bestSegment = i;
    }
  }

  return {
    distanceMeters: bestDistance,
    perpendicularErrorMeters: bestError,
    snappedLng: bestLng,
    snappedLat: bestLat,
    snappedZ: bestZ,
    headingDeg: bestHeading,
    segmentIndex: bestSegment,
  };
}

/**
 * Projects a GPS coordinate onto segments intersecting [minDistMeters, maxDistMeters],
 * preventing loop return-leg sightings from snapping onto the opposite outbound road.
 */
export function projectPointOntoPolylineRange(
  lng: number,
  lat: number,
  coords: PolylineCoord[],
  cumDist: number[],
  minDistMeters: number,
  maxDistMeters: number,
): ProjectedPolylinePoint {
  if (coords.length <= 1 || cumDist.length <= 1) {
    return projectPointOntoPolyline(lng, lat, coords, cumDist);
  }

  const totalLength = cumDist[cumDist.length - 1] ?? 0;
  const clampedMin = Math.max(0, Math.min(totalLength, minDistMeters));
  const clampedMax = Math.max(clampedMin, Math.min(totalLength, maxDistMeters));

  let bestError = Infinity;
  let bestDistance = clampedMin;
  let bestLng = coords[0][0];
  let bestLat = coords[0][1];
  let bestZ = getCoordZ(coords[0]);
  let bestHeading = 0;
  let bestSegment = 0;
  let matchedAny = false;

  const px = lng * METERS_PER_DEG_LNG;
  const py = lat * METERS_PER_DEG_LAT;

  for (let i = 0; i < coords.length - 1; i++) {
    const segStartDist = cumDist[i];
    const segEndDist = cumDist[i + 1];
    if (segEndDist < clampedMin || segStartDist > clampedMax) {
      continue;
    }

    matchedAny = true;
    const a = coords[i];
    const b = coords[i + 1];
    const ax = a[0] * METERS_PER_DEG_LNG;
    const ay = a[1] * METERS_PER_DEG_LAT;
    const bx = b[0] * METERS_PER_DEG_LNG;
    const by = b[1] * METERS_PER_DEG_LAT;

    const abx = bx - ax;
    const aby = by - ay;
    const abLenSq = abx * abx + aby * aby;
    const segLen = segEndDist - segStartDist;

    let tMin = 0;
    let tMax = 1;
    if (segLen > 1e-6) {
      tMin = Math.max(0, Math.min(1, (clampedMin - segStartDist) / segLen));
      tMax = Math.max(tMin, Math.min(1, (clampedMax - segStartDist) / segLen));
    }

    let t = tMin;
    if (abLenSq > 1e-6) {
      t = ((px - ax) * abx + (py - ay) * aby) / abLenSq;
      t = Math.max(tMin, Math.min(tMax, t));
    }

    const snappedLng = a[0] + (b[0] - a[0]) * t;
    const snappedLat = a[1] + (b[1] - a[1]) * t;
    const err = haversineMeters(lng, lat, snappedLng, snappedLat);

    if (err < bestError) {
      bestError = err;
      bestDistance = segStartDist + segLen * t;
      bestLng = snappedLng;
      bestLat = snappedLat;
      const za = getCoordZ(a);
      const zb = getCoordZ(b);
      bestZ = za + (zb - za) * t;
      bestHeading =
        abLenSq > 1e-6 ? bearingDegrees(a[0], a[1], b[0], b[1]) : bestHeading;
      bestSegment = i;
    }
  }

  if (!matchedAny) {
    const fallback = samplePointAtDistance(coords, cumDist, clampedMin);
    return {
      distanceMeters: clampedMin,
      perpendicularErrorMeters: haversineMeters(lng, lat, fallback.lng, fallback.lat),
      snappedLng: fallback.lng,
      snappedLat: fallback.lat,
      snappedZ: fallback.z,
      headingDeg: fallback.headingDeg,
      segmentIndex: fallback.segmentIndex,
    };
  }

  return {
    distanceMeters: bestDistance,
    perpendicularErrorMeters: bestError,
    snappedLng: bestLng,
    snappedLat: bestLat,
    snappedZ: bestZ,
    headingDeg: bestHeading,
    segmentIndex: bestSegment,
  };
}

/**
 * Signed shortest angular difference from `fromDeg` to `toDeg` in (-180, 180].
 */
export function normalizeAngleDeltaDeg(fromDeg: number, toDeg: number): number {
  let delta = (((toDeg - fromDeg) % 360) + 540) % 360 - 180;
  if (delta <= -180) delta += 360;
  return delta;
}

/**
 * Shortest-arc circular linear interpolation between two compass bearings.
 */
export function lerpAngleDeg(
  fromDeg: number,
  toDeg: number,
  alpha: number,
): number {
  const clampedAlpha = Math.max(0, Math.min(1, alpha));
  const delta = normalizeAngleDeltaDeg(fromDeg, toDeg);
  return (((fromDeg + delta * clampedAlpha) % 360) + 360) % 360;
}

/**
 * Computes a look-ahead chord bearing centered on `distanceMeters` so vehicles
 * anticipate street turns smoothly rather than snapping at sharp polyline vertices.
 */
export function sampleSmoothedHeading(
  coords: PolylineCoord[],
  cumDist: number[],
  distanceMeters: number,
  lookAheadMeters = 12,
): number {
  const totalLength = cumDist[cumDist.length - 1] ?? 0;
  if (coords.length < 2 || totalLength <= 0.5) {
    return 0;
  }
  const safeLookAhead = Math.max(0, lookAheadMeters);
  const dBehind = Math.max(0, distanceMeters - safeLookAhead);
  const dAhead = Math.min(totalLength, distanceMeters + safeLookAhead);
  const pBehind = samplePointAtDistance(coords, cumDist, dBehind);
  const pAhead = samplePointAtDistance(coords, cumDist, dAhead);
  if (haversineMeters(pBehind.lng, pBehind.lat, pAhead.lng, pAhead.lat) > 0.5) {
    return bearingDegrees(pBehind.lng, pBehind.lat, pAhead.lng, pAhead.lat);
  }
  return samplePointAtDistance(coords, cumDist, distanceMeters).headingDeg;
}

/**
 * Samples positions for every carriage of a multi-car train along the track curve.
 * Car 0 is the lead car at `leadDistanceMeters`; trailing cars follow behind
 * (or ahead when `reverseDirection` is true, where trailing cars sit at larger route distance).
 */
export function sampleMultiCarPositions(
  coords: PolylineCoord[],
  cumDist: number[],
  leadDistanceMeters: number,
  carCount: number,
  carSpacingMeters: number,
  reverseDirection = false,
): SampledPolylinePoint[] {
  const count = Math.max(1, carCount);
  const totalLength = cumDist[cumDist.length - 1] ?? 0;
  const sign = reverseDirection ? 1 : -1;
  const cars: SampledPolylinePoint[] = [];

  for (let i = 0; i < count; i++) {
    const rawDist = leadDistanceMeters + sign * i * carSpacingMeters;
    const clampedDist = Math.max(0, Math.min(totalLength, rawDist));
    const sampled = samplePointAtDistance(coords, cumDist, clampedDist);
    cars.push({
      ...sampled,
      headingDeg: reverseDirection
        ? (sampled.headingDeg + 180) % 360
        : sampled.headingDeg,
    });
  }

  return cars;
}

/**
 * Quantizes viewport bounds outward to a fixed coordinate grid (default 0.02° ≈ 2.2 km)
 * so minor map pans reuse cached Edge responses for /api/buses/live.
 */
export function quantizeBbox(
  west: number,
  south: number,
  east: number,
  north: number,
  step = 0.02,
): string {
  const safeStep = step > 0 ? step : 0.02;
  const qWest = Math.floor(west / safeStep) * safeStep;
  const qSouth = Math.floor(south / safeStep) * safeStep;
  const qEast = Math.ceil(east / safeStep) * safeStep;
  const qNorth = Math.ceil(north / safeStep) * safeStep;
  return `${qWest.toFixed(2)},${qSouth.toFixed(2)},${qEast.toFixed(2)},${qNorth.toFixed(2)}`;
}
