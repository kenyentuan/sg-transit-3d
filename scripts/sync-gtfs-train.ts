import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type {
  RailNetworkData,
  RailRoutePath,
  RailScheduleData,
  RailTripSchedule,
  ServiceDayType,
} from "../src/lib/types";
import { writeJsonIfChanged } from "./lib/write-if-changed";

const LTA_GTFS_TRAIN_URL =
  "https://datamall2.mytransport.sg/ltaodataservice/GTFSScheduleTrain";

function parseHhMmSsToSec(raw: string): number {
  const parts = raw.trim().split(":");
  if (parts.length !== 3) return 0;
  return (
    Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2])
  );
}

function getOperatorForLine(line: RailRoutePath["line"]): "SMRT" | "SBST" {
  return line === "NEL" || line === "DTL" || line === "SKLRT" || line === "PGLRT"
    ? "SBST"
    : "SMRT";
}

function getHeadwaySeconds(
  secSinceMidnight: number,
  dayType: ServiceDayType,
  isLrt: boolean,
): number {
  const hour = secSinceMidnight / 3600;
  if (dayType === "weekday") {
    if ((hour >= 7 && hour < 9.5) || (hour >= 17.5 && hour < 20)) {
      return isLrt ? 210 : 180; // 3 - 3.5 min peak headway
    }
    if (hour >= 9.5 && hour < 17.5) {
      return isLrt ? 300 : 300; // 5 min daytime
    }
    return 420; // 7 min early/late
  }
  if (dayType === "saturday") {
    if (hour >= 10 && hour < 21) return isLrt ? 270 : 270;
    return 420;
  }
  // Sunday & Public Holiday
  if (hour >= 10 && hour < 21) return isLrt ? 300 : 330;
  return 450;
}

function buildFallbackSchedules(network: RailNetworkData): RailScheduleData {
  const schedules: Record<ServiceDayType, RailTripSchedule[]> = {
    weekday: [],
    saturday: [],
    sunday: [],
  };
  const stopDistanceTemplates: Record<string, number[]> = {};
  const stopTimeTemplates: Record<string, number[]> = {};

  const dayTypes: ServiceDayType[] = ["weekday", "saturday", "sunday"];

  for (const dayType of dayTypes) {
    const startHour = dayType === "sunday" ? 6 * 3600 : 5.5 * 3600; // 05:30 or 06:00
    const endHour = 23.85 * 3600; // Last departures ~23:51 (reach terminus ~00:45 next day)

    for (const route of network.routes) {
      if (route.stations.length < 2) continue;

      const isLrt =
        route.line === "BPLRT" ||
        route.line === "SKLRT" ||
        route.line === "PGLRT";
      const avgCruiseMps = isLrt ? 8.8 : 13.8; // ~32 km/h LRT, ~50 km/h MRT
      const dwellSec = isLrt ? 18 : 26;
      const operator = getOperatorForLine(route.line);

      const stationsForward = route.stations;
      const stationsReverse = [...route.stations].reverse();

      const directions: Array<{
        dir: 0 | 1;
        stations: typeof stationsForward;
      }> = [
        { dir: 0, stations: stationsForward },
        { dir: 1, stations: stationsReverse },
      ];

      for (const { dir, stations } of directions) {
        // Precompute relative inter-station offsets
        const relStopTimes = [0];
        const stopDistances = [stations[0].distanceMeters];
        let elapsed = 0;

        for (let i = 1; i < stations.length; i++) {
          const segDist = Math.abs(
            stations[i].distanceMeters - stations[i - 1].distanceMeters,
          );
          const travelSec = Math.max(42, Math.round(segDist / avgCruiseMps));
          elapsed += dwellSec + travelSec;
          relStopTimes.push(elapsed);
          stopDistances.push(stations[i].distanceMeters);
        }

        const tplKey = `${route.id}:${dir}`;
        stopDistanceTemplates[tplKey] = stopDistances;
        stopTimeTemplates[tplKey] = relStopTimes;

        // Stagger opposite direction by half a headway so trains don't spawn identically
        let depSec = Math.round(startHour + dir * 110);
        let tripIndex = 0;
        while (depSec <= endHour) {
          schedules[dayType].push({
            tripId: `${route.id}-${dayType[0]}-${dir}-${tripIndex}`,
            routeId: route.id,
            line: route.line,
            direction: dir,
            originName: stations[0].name,
            destinationName: stations[stations.length - 1].name,
            operator,
            departureSec: depSec,
          });
          tripIndex += 1;
          depSec += getHeadwaySeconds(depSec, dayType, isLrt);
        }
      }
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    source: "schedule-fallback",
    stopDistanceTemplates,
    stopTimeTemplates,
    schedules,
  };
}

function parseCsvLines(raw: string): Array<Record<string, string>> {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",");
    const row: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = (cols[j] ?? "").trim().replace(/^"|"$/g, "");
    }
    rows.push(row);
  }
  return rows;
}

async function tryFetchLtaGtfs(
  apiKey: string,
  network: RailNetworkData,
): Promise<RailScheduleData | null> {
  console.log("Requesting GTFSScheduleTrain download link from LTA DataMall...");
  const metaResp = await fetch(LTA_GTFS_TRAIN_URL, {
    headers: {
      AccountKey: apiKey,
      accept: "application/json",
    },
    signal: AbortSignal.timeout(12000),
  });

  if (!metaResp.ok) {
    console.warn(`LTA GTFSScheduleTrain returned HTTP ${metaResp.status}`);
    return null;
  }

  const contentType = metaResp.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json")) {
    console.warn("LTA GTFSScheduleTrain returned non-JSON response");
    return null;
  }

  const metaJson = (await metaResp.json()) as {
    value?: Array<{ Link?: string }>;
    Link?: string;
  };
  const link = metaJson.value?.[0]?.Link ?? metaJson.Link;
  if (!link) {
    console.warn("LTA GTFSScheduleTrain response missing temporary Link");
    return null;
  }

  console.log("Downloading GTFS ZIP from temporary pre-signed URL...");
  const zipResp = await fetch(link, { signal: AbortSignal.timeout(30000) });
  if (!zipResp.ok) {
    console.warn(`GTFS ZIP download failed with HTTP ${zipResp.status}`);
    return null;
  }

  const rawDir = path.resolve(process.cwd(), "data/raw");
  fs.mkdirSync(rawDir, { recursive: true });
  const zipPath = path.join(rawDir, "gtfs-train.zip");
  const buf = Buffer.from(await zipResp.arrayBuffer());
  fs.writeFileSync(zipPath, buf);

  const readZipFile = (name: string): string =>
    execFileSync("unzip", ["-p", zipPath, name], {
      maxBuffer: 64 * 1024 * 1024,
      encoding: "utf8",
    });

  const calendarRows = parseCsvLines(readZipFile("calendar.txt"));
  const routesRows = parseCsvLines(readZipFile("routes.txt"));
  const tripsRows = parseCsvLines(readZipFile("trips.txt"));
  const stopsRows = parseCsvLines(readZipFile("stops.txt"));
  const stopTimesRows = parseCsvLines(readZipFile("stop_times.txt"));

  const serviceDayMap = new Map<string, ServiceDayType>();
  for (const row of calendarRows) {
    if (row.monday === "1") serviceDayMap.set(row.service_id, "weekday");
    else if (row.saturday === "1") serviceDayMap.set(row.service_id, "saturday");
    else if (row.sunday === "1") serviceDayMap.set(row.service_id, "sunday");
  }

  const routeMap = new Map<string, RailRoutePath>();
  for (const r of network.routes) routeMap.set(r.id, r);

  const gtfsRouteCodeMap = new Map<string, string>();
  for (const r of routesRows) {
    const shortName = (r.route_short_name || r.route_id || "").toUpperCase();
    for (const netRoute of network.routes) {
      if (shortName.includes(netRoute.line) || shortName === netRoute.id) {
        gtfsRouteCodeMap.set(r.route_id, netRoute.id);
        break;
      }
    }
  }

  const stopNameMap = new Map<string, string>();
  for (const s of stopsRows) {
    stopNameMap.set(s.stop_id, s.stop_name || s.stop_id);
  }

  const stopTimesByTrip = new Map<
    string,
    Array<{ seq: number; stopId: string; arrSec: number }>
  >();
  for (const st of stopTimesRows) {
    const list = stopTimesByTrip.get(st.trip_id) ?? [];
    list.push({
      seq: Number(st.stop_sequence),
      stopId: st.stop_id,
      arrSec: parseHhMmSsToSec(st.arrival_time || st.departure_time),
    });
    stopTimesByTrip.set(st.trip_id, list);
  }

  const schedules: Record<ServiceDayType, RailTripSchedule[]> = {
    weekday: [],
    saturday: [],
    sunday: [],
  };

  for (const trip of tripsRows) {
    const mappedRouteId = gtfsRouteCodeMap.get(trip.route_id);
    if (!mappedRouteId) continue;
    const netRoute = routeMap.get(mappedRouteId);
    if (!netRoute) continue;

    const dayType = serviceDayMap.get(trip.service_id) ?? "weekday";
    const rawTimes = stopTimesByTrip.get(trip.trip_id);
    if (!rawTimes || rawTimes.length < 2) continue;
    rawTimes.sort((a, b) => a.seq - b.seq);

    const stopTimesSec: number[] = [];
    const stopDistances: number[] = [];

    for (const item of rawTimes) {
      const stName = (stopNameMap.get(item.stopId) ?? "").toLowerCase();
      const matched = netRoute.stations.find(
        (s) =>
          stName.includes(s.name.toLowerCase()) ||
          item.stopId.toUpperCase().includes(s.code),
      );
      if (matched) {
        stopTimesSec.push(item.arrSec);
        stopDistances.push(matched.distanceMeters);
      }
    }

    if (stopTimesSec.length >= 2) {
      const originName = stopNameMap.get(rawTimes[0].stopId) ?? netRoute.stations[0]?.name ?? "";
      const destName =
        stopNameMap.get(rawTimes[rawTimes.length - 1].stopId) ??
        netRoute.stations[netRoute.stations.length - 1]?.name ??
        "";
      schedules[dayType].push({
        tripId: trip.trip_id,
        routeId: netRoute.id,
        line: netRoute.line,
        direction: trip.direction_id === "1" ? 1 : 0,
        originName,
        destinationName: destName,
        operator: getOperatorForLine(netRoute.line),
        stopTimesSec,
        stopDistances,
      });
    }
  }

  if (schedules.weekday.length === 0) {
    console.warn("Parsed GTFS yielded 0 trips; falling back to schedule compiler.");
    return null;
  }

  return {
    generatedAt: new Date().toISOString(),
    source: "lta-gtfs",
    schedules,
  };
}

async function main() {
  const networkPath = path.resolve(process.cwd(), "public/data/rail-network.json");
  if (!fs.existsSync(networkPath)) {
    throw new Error("Missing public/data/rail-network.json. Run npm run sync:rail first.");
  }

  const network = JSON.parse(
    fs.readFileSync(networkPath, "utf8"),
  ) as RailNetworkData;

  const forceFallback = process.argv.includes("--fallback");
  const apiKey = process.env.LTA_DATAMALL_API_KEY?.trim();

  let scheduleData: RailScheduleData | null = null;
  if (apiKey && !forceFallback) {
    try {
      scheduleData = await tryFetchLtaGtfs(apiKey, network);
    } catch (err) {
      console.warn("LTA GTFS sync failed, using deterministic fallback:", err);
    }
  }

  if (!scheduleData) {
    console.log("Compiling deterministic Singapore MRT/LRT schedule from rail-network.json...");
    scheduleData = buildFallbackSchedules(network);
  }

  const outPath = path.resolve(process.cwd(), "public/data/rail-schedule.json");
  const changed = writeJsonIfChanged(
    outPath,
    scheduleData as unknown as Record<string, unknown>,
    ["generatedAt"],
  );

  const sizeKb = Math.round(fs.statSync(outPath).size / 1024);
  console.log(
    `${changed ? "Wrote" : "Unchanged"} ${outPath} (${sizeKb} KB, source=${scheduleData.source}): weekday=${scheduleData.schedules.weekday.length}, sat=${scheduleData.schedules.saturday.length}, sun=${scheduleData.schedules.sunday.length} trips.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
