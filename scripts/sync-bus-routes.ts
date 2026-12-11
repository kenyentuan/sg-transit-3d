import fs from "node:fs";
import path from "node:path";
import {
  encodeDeltaCoords,
  simplifyPolylineDP,
} from "../src/lib/bus-route-codec";
import {
  computeCumulativeDistances,
  haversineMeters,
  projectPointOntoPolylineRange,
} from "../src/lib/polyline";
import type {
  BusCorridorProbeStop,
  BusRouteManifest,
  BusRouteShard,
  BusServiceCategory,
  BusServiceSummary,
  BusStopRecord,
  CompactBusRoute,
} from "../src/lib/types";
import { writeJsonIfChanged } from "./lib/write-if-changed";

const BUSROUTER_STOPS_URL = "https://data.busrouter.sg/v1/stops.min.json";
const BUSROUTER_SERVICES_URL = "https://data.busrouter.sg/v1/services.min.json";
const BUSROUTER_ROUTES_URL = "https://data.busrouter.sg/v1/routes.min.geojson";
const BUSROUTER_DM_ROUTES_URL =
  "https://data.busrouter.sg/v1/raw/bus-routes.datamall.json";
const BUSROUTER_RAW_SERVICES_URL =
  "https://data.busrouter.sg/v1/raw/bus-services.json";

const SHARD_COUNT = 8;
const TRUNK_EXEMPT_RE =
  /^(2|7|10|12|14|21|30|36|51|61|65|67|70|80|97|106|133|143|147|154|166|174|190|196|197|857|858|960|966|972|985)$/;
const EXPRESS_RE =
  /(^\d+e$)|(^(502|518|850E|851e|951E|963e|971|972M)$)/i;

interface BusRouterServiceInfo {
  name: string;
  routes: string[][];
}

interface BusRouterGeoFeature {
  type: "Feature";
  properties: { number: string; pattern: number };
  geometry: { type: string; coordinates: [number, number][] };
}

interface DataMallBusRouteRow {
  ServiceNo?: string;
  Operator?: string;
  Direction?: number;
  StopSequence?: number;
  BusStopCode?: string;
  Distance?: number;
}

interface RawServiceMetaRow {
  number?: string | number;
  type?: string;
}

function classifyService(
  serviceNo: string,
  rawType: string | undefined,
  isLoop: boolean,
  totalLengthMeters: number,
): BusServiceCategory {
  if (rawType === "CITYDIRECT") return "CITYDIRECT";
  if (rawType === "PREMIUM" || rawType?.startsWith("SHUTTLE")) return "OTHER";
  if (EXPRESS_RE.test(serviceNo)) return "EXPRESS";
  if (
    isLoop &&
    totalLengthMeters < 10_500 &&
    !TRUNK_EXEMPT_RE.test(serviceNo)
  ) {
    return "FEEDER";
  }
  return "TRUNK";
}

function selectProbeStopsGreedy(
  routes: CompactBusRoute[],
  stopsDict: Record<string, [number, number, string]>,
): BusCorridorProbeStop[] {
  const stopToServices = new Map<string, Set<string>>();
  const candidateCodes = new Set<string>();

  for (const route of routes) {
    const stops = route.s;
    if (stops.length === 0) continue;

    for (const code of stops) {
      const set = stopToServices.get(code) ?? new Set<string>();
      set.add(route.n);
      stopToServices.set(code, set);
    }

    const step = Math.max(6, Math.min(12, Math.floor(stops.length / 3)));
    for (
      let idx = Math.min(2, stops.length - 1);
      idx < stops.length;
      idx += step
    ) {
      candidateCodes.add(stops[idx]);
    }
    if (route.loop && stops.length >= 4) {
      candidateCodes.add(stops[Math.floor(stops.length / 2)]);
    }
  }

  const allServices = new Set<string>(routes.map((r) => r.n));
  const coveredServices = new Set<string>();
  const selected: BusCorridorProbeStop[] = [];
  const selectedCodes = new Set<string>();

  const candidates = [...candidateCodes]
    .map((code) => {
      const tuple = stopsDict[code];
      const services = stopToServices.get(code);
      if (!tuple || !services || services.size === 0) return null;
      return {
        code,
        name: tuple[2],
        lng: tuple[0],
        lat: tuple[1],
        services: [...services],
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  // Stage 1: Greedy set-cover ensuring every service has probe coverage while respecting >= 250m spacing
  while (coveredServices.size < allServices.size) {
    let bestUncovered = 0;
    let bestTotal = 0;
    let bestIdx = -1;
    let bestFallbackIdx = -1;
    let bestFallbackUncovered = 0;

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (selectedCodes.has(c.code)) continue;

      let uncovered = 0;
      for (const s of c.services) {
        if (!coveredServices.has(s)) uncovered++;
      }
      if (uncovered === 0) continue;

      if (
        uncovered > bestFallbackUncovered ||
        (uncovered === bestFallbackUncovered &&
          bestFallbackIdx >= 0 &&
          c.services.length > candidates[bestFallbackIdx].services.length)
      ) {
        bestFallbackUncovered = uncovered;
        bestFallbackIdx = i;
      }

      const tooClose = selected.some(
        (p) => haversineMeters(p.lng, p.lat, c.lng, c.lat) < 250,
      );
      if (tooClose) continue;

      if (
        uncovered > bestUncovered ||
        (uncovered === bestUncovered && c.services.length > bestTotal)
      ) {
        bestUncovered = uncovered;
        bestTotal = c.services.length;
        bestIdx = i;
      }
    }

    const chosenIdx = bestIdx >= 0 ? bestIdx : bestFallbackIdx;
    if (chosenIdx < 0) break;

    const chosen = candidates[chosenIdx];
    selectedCodes.add(chosen.code);
    selected.push({
      code: chosen.code,
      name: chosen.name,
      lng: chosen.lng,
      lat: chosen.lat,
      services: [...chosen.services].sort(),
    });
    for (const s of chosen.services) {
      coveredServices.add(s);
    }
  }

  // Fallback pass for any tiny 2-stop shuttle services not sampled above
  if (coveredServices.size < allServices.size) {
    for (const route of routes) {
      if (coveredServices.has(route.n)) continue;
      for (const code of route.s) {
        const tuple = stopsDict[code];
        const services = stopToServices.get(code);
        if (!tuple || !services) continue;
        if (!selectedCodes.has(code)) {
          selectedCodes.add(code);
          selected.push({
            code,
            name: tuple[2],
            lng: tuple[0],
            lat: tuple[1],
            services: [...services].sort(),
          });
        }
        for (const s of services) coveredServices.add(s);
        if (coveredServices.has(route.n)) break;
      }
    }
  }

  // Stage 2: Top up well-spaced (>= 650m) high-hub stops up to ~400 total for dense viewport picking
  const hubSorted = [...candidates].sort(
    (a, b) => b.services.length - a.services.length,
  );
  for (const c of hubSorted) {
    if (selected.length >= 400) break;
    if (selectedCodes.has(c.code)) continue;
    const tooClose = selected.some(
      (p) => haversineMeters(p.lng, p.lat, c.lng, c.lat) < 650,
    );
    if (tooClose) continue;
    selectedCodes.add(c.code);
    selected.push({
      code: c.code,
      name: c.name,
      lng: c.lng,
      lat: c.lat,
      services: [...c.services].sort(),
    });
  }

  selected.sort((a, b) => b.services.length - a.services.length);
  return selected;
}

async function main() {
  const dataDir = path.resolve(process.cwd(), "data");
  const busRoutesDir = path.resolve(process.cwd(), "public/data/bus-routes");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(busRoutesDir, { recursive: true });

  console.log(
    "Fetching busrouter.sg full Singapore stops, services, polylines, and LTA DataMall route metadata...",
  );
  const [stopsRes, servicesRes, routesGeoRes, dmRoutesRes, rawServicesRes] =
    await Promise.all([
      fetch(BUSROUTER_STOPS_URL, { signal: AbortSignal.timeout(25000) }),
      fetch(BUSROUTER_SERVICES_URL, { signal: AbortSignal.timeout(25000) }),
      fetch(BUSROUTER_ROUTES_URL, { signal: AbortSignal.timeout(35000) }),
      fetch(BUSROUTER_DM_ROUTES_URL, { signal: AbortSignal.timeout(35000) }),
      fetch(BUSROUTER_RAW_SERVICES_URL, { signal: AbortSignal.timeout(25000) }),
    ]);

  if (
    !stopsRes.ok ||
    !servicesRes.ok ||
    !routesGeoRes.ok ||
    !dmRoutesRes.ok ||
    !rawServicesRes.ok
  ) {
    throw new Error("Failed to download upstream busrouter.sg datasets.");
  }

  const stopsRawMap = (await stopsRes.json()) as Record<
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
  const dmRows = (await dmRoutesRes.json()) as DataMallBusRouteRow[];
  const rawServices = (await rawServicesRes.json()) as RawServiceMetaRow[];

  // Build authoritative operator + LTA cumulative stop distance hints
  const operatorByService = new Map<string, string>();
  const ltaSeqGroups = new Map<
    string,
    Array<{ seq: number; code: string; distanceMeters: number }>
  >();

  for (const row of dmRows) {
    const svc = String(row.ServiceNo ?? "").trim();
    if (!svc) continue;
    if (row.Operator && !operatorByService.has(svc)) {
      operatorByService.set(svc, String(row.Operator).trim());
    }
    const dir = Number(row.Direction ?? 1);
    const key = `${svc}:${dir}`;
    const list = ltaSeqGroups.get(key) ?? [];
    list.push({
      seq: Number(row.StopSequence ?? 0),
      code: String(row.BusStopCode ?? "").trim(),
      distanceMeters: Math.round(Number(row.Distance ?? 0) * 1000),
    });
    ltaSeqGroups.set(key, list);
  }
  for (const list of ltaSeqGroups.values()) {
    list.sort((a, b) => a.seq - b.seq);
  }

  const rawTypeByService = new Map<string, string>();
  for (const item of rawServices) {
    if (item.number !== undefined && item.type) {
      rawTypeByService.set(String(item.number).toUpperCase(), item.type);
    }
  }

  // Build normalized stop dictionary
  const stopsDict: Record<string, [number, number, string]> = {};
  const stopRecords: BusStopRecord[] = [];
  for (const [code, [lng, lat, description, roadName]] of Object.entries(
    stopsRawMap,
  )) {
    const rLng = Number(lng.toFixed(5));
    const rLat = Number(lat.toFixed(5));
    stopsDict[code] = [rLng, rLat, description];
    stopRecords.push({
      code,
      description,
      roadName,
      lat: rLat,
      lng: rLng,
    });
  }
  stopRecords.sort((a, b) => a.code.localeCompare(b.code));

  // Index LineString polylines by `${serviceNo}:${pattern}`
  const geoByServicePattern = new Map<string, [number, number][]>();
  for (const feat of routesGeo.features) {
    const num = String(feat.properties?.number ?? "");
    const pattern = Number(feat.properties?.pattern ?? 0);
    if (
      feat.geometry?.type === "LineString" &&
      Array.isArray(feat.geometry.coordinates)
    ) {
      geoByServicePattern.set(`${num}:${pattern}`, feat.geometry.coordinates);
    }
  }

  const collator = new Intl.Collator("en", {
    numeric: true,
    sensitivity: "base",
  });
  const sortedServiceNos = Object.keys(servicesMap).sort((a, b) =>
    collator.compare(a, b),
  );

  const shardBuckets: CompactBusRoute[][] = Array.from(
    { length: SHARD_COUNT },
    () => [],
  );
  const serviceIndex: BusServiceSummary[] = [];
  const allCompactRoutes: CompactBusRoute[] = [];
  const generatedAt = new Date().toISOString();

  let assignedServiceCount = 0;

  for (const serviceNo of sortedServiceNos) {
    const svcInfo = servicesMap[serviceNo];
    if (!svcInfo || !Array.isArray(svcInfo.routes)) continue;

    const shardIdx = assignedServiceCount % SHARD_COUNT;
    const operator = operatorByService.get(serviceNo) ?? "SBST";
    const rawType = rawTypeByService.get(serviceNo.toUpperCase());

    const svcCompactRoutes: CompactBusRoute[] = [];

    for (let pIdx = 0; pIdx < svcInfo.routes.length; pIdx++) {
      const stopCodes = svcInfo.routes[pIdx];
      const rawCoords = geoByServicePattern.get(`${serviceNo}:${pIdx}`);
      if (
        !stopCodes ||
        stopCodes.length < 2 ||
        !rawCoords ||
        rawCoords.length < 2
      ) {
        continue;
      }

      const coords = simplifyPolylineDP(rawCoords, 3.5);
      if (coords.length < 2) continue;

      const cumDist = computeCumulativeDistances(coords);
      const totalLength = cumDist[cumDist.length - 1] ?? 0;
      if (totalLength < 200) continue;

      const validStopCodes = stopCodes.filter((c) => Boolean(stopsDict[c]));
      if (validStopCodes.length < 2) continue;

      const isLoop =
        validStopCodes[0] === validStopCodes[validStopCodes.length - 1] ||
        new Set(validStopCodes).size < validStopCodes.length;

      const direction: 1 | 2 = pIdx === 0 ? 1 : 2;
      const ltaSeq =
        ltaSeqGroups.get(`${serviceNo}:${direction}`) ??
        (pIdx === 0 ? ltaSeqGroups.get(`${serviceNo}:1`) : undefined);

      const seenCounts = new Map<string, number>();
      const visitNumbers: number[] = [];
      const stopDistances: number[] = [];
      let prevDist = 0;
      let ltaCursor = 0;
      let prevLtaDist = 0;
      let hasSecondVisit = false;

      for (let i = 0; i < validStopCodes.length; i++) {
        const code = validStopCodes[i];
        const count = (seenCounts.get(code) ?? 0) + 1;
        seenCounts.set(code, count);
        const visitNum = count >= 2 ? 2 : 1;
        if (visitNum === 2) hasSecondVisit = true;
        visitNumbers.push(visitNum);

        // Estimate distance step along LTA sequence when aligned
        let expectedDelta: number | null = null;
        if (
          ltaSeq &&
          ltaSeq.length === validStopCodes.length &&
          ltaSeq[i]?.code === code
        ) {
          expectedDelta = Math.max(
            0,
            ltaSeq[i].distanceMeters - (i > 0 ? ltaSeq[i - 1].distanceMeters : 0),
          );
        } else if (ltaSeq) {
          for (let k = ltaCursor; k < ltaSeq.length; k++) {
            if (ltaSeq[k].code === code) {
              expectedDelta = Math.max(0, ltaSeq[k].distanceMeters - prevLtaDist);
              prevLtaDist = ltaSeq[k].distanceMeters;
              ltaCursor = k + 1;
              break;
            }
          }
        }

        const [lng, lat] = stopsDict[code];
        let minSearch = Math.max(0, prevDist - 40);
        let maxSearch = totalLength;

        if (isLoop && i === 0) {
          minSearch = 0;
          maxSearch = Math.min(totalLength, Math.max(400, totalLength * 0.25));
          maxSearch = Math.min(maxSearch, 1200);
        } else if (isLoop && i === validStopCodes.length - 1) {
          minSearch = Math.max(prevDist - 40, totalLength * 0.75);
          maxSearch = totalLength;
        } else {
          const windowMeters =
            expectedDelta !== null
              ? Math.max(2500, expectedDelta * 1.8 + 800)
              : 3500;
          maxSearch = Math.min(totalLength, prevDist + windowMeters);
        }

        let proj = projectPointOntoPolylineRange(
          lng,
          lat,
          coords,
          cumDist,
          minSearch,
          maxSearch,
        );
        if (
          proj.perpendicularErrorMeters > 250 &&
          maxSearch < totalLength &&
          !(isLoop && i === 0)
        ) {
          proj = projectPointOntoPolylineRange(
            lng,
            lat,
            coords,
            cumDist,
            Math.max(0, prevDist - 40),
            totalLength,
          );
        }

        const dist = Math.max(prevDist, Math.round(proj.distanceMeters));
        prevDist = dist;
        stopDistances.push(dist);
      }

      const category = classifyService(
        serviceNo,
        rawType,
        isLoop,
        totalLength,
      );
      const originName = stopsDict[validStopCodes[0]][2];
      const destName = stopsDict[validStopCodes[validStopCodes.length - 1]][2];

      const compact: CompactBusRoute = {
        id: `${serviceNo}-d${direction}`,
        n: serviceNo,
        d: direction,
        op: operator,
        cat: category,
        loop: isLoop,
        o: originName,
        dst: destName,
        c: encodeDeltaCoords(coords),
        s: validStopCodes,
        sd: stopDistances,
        ...(hasSecondVisit ? { sv: visitNumbers } : {}),
      };

      svcCompactRoutes.push(compact);
    }

    if (svcCompactRoutes.length === 0) continue;

    assignedServiceCount++;
    shardBuckets[shardIdx].push(...svcCompactRoutes);
    allCompactRoutes.push(...svcCompactRoutes);

    serviceIndex.push({
      serviceNo,
      operator,
      category: svcCompactRoutes[0].cat,
      isLoop: svcCompactRoutes.some((r) => r.loop),
      name: svcInfo.name || `${svcCompactRoutes[0].o} — ${svcCompactRoutes[0].dst}`,
      shard: shardIdx,
      routeIds: svcCompactRoutes.map((r) => r.id),
    });
  }

  const probeStops = selectProbeStopsGreedy(allCompactRoutes, stopsDict);

  let changedCount = 0;
  let totalBytes = 0;

  for (let i = 0; i < SHARD_COUNT; i++) {
    const shardObj: BusRouteShard = {
      shard: i,
      routes: shardBuckets[i],
    };
    const shardPath = path.join(busRoutesDir, `shard-${i}.json`);
    if (writeJsonIfChanged(shardPath, shardObj as unknown as Record<string, unknown>, [])) {
      changedCount++;
    }
    totalBytes += fs.statSync(shardPath).size;
  }

  const manifest: BusRouteManifest = {
    version: 2,
    generatedAt,
    source: "busrouter-sg/osm+lta",
    shardCount: SHARD_COUNT,
    serviceCount: serviceIndex.length,
    routeCount: allCompactRoutes.length,
    stopCount: Object.keys(stopsDict).length,
    stops: stopsDict,
    serviceIndex,
    probeStops,
  };

  const manifestPath = path.join(busRoutesDir, "manifest.json");
  if (
    writeJsonIfChanged(
      manifestPath,
      manifest as unknown as Record<string, unknown>,
      ["generatedAt"],
    )
  ) {
    changedCount++;
  }
  totalBytes += fs.statSync(manifestPath).size;

  const stopsPath = path.join(dataDir, "bus-stops.json");
  if (writeJsonIfChanged(stopsPath, stopRecords, [])) {
    changedCount++;
  }

  const totalKb = Math.round(totalBytes / 1024);
  console.log(
    `Synced ${serviceIndex.length} services, ${allCompactRoutes.length} routes, ${stopRecords.length} stops, ${probeStops.length} probe stops -> public/data/bus-routes/ (${totalKb} KB across manifest + ${SHARD_COUNT} shards; ${changedCount} file(s) updated).`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
