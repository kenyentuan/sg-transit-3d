import "server-only";

import type {
  BusFeature,
  BusLoad,
  BusType,
  LiveBusObservation,
  LtaBusArrivalResponse,
  LtaNextBusRaw,
} from "./types";

const LTA_BUS_ARRIVAL_V3_URL =
  "https://datamall2.mytransport.sg/ltaodataservice/v3/BusArrival";
const REQUEST_TIMEOUT_MS = 8000;
const BUS_STOP_CODE_RE = /^\d{5}$/;
export const MAX_PROBE_STOPS_PER_POLL = 18;

export type LtaApiErrorCode =
  | "INVALID_STOP_CODE"
  | "MISSING_API_KEY"
  | "AUTH_OR_ENDPOINT"
  | "UPSTREAM_ERROR"
  | "TIMEOUT";

export class LtaApiError extends Error {
  readonly code: LtaApiErrorCode;
  readonly statusCode: number;

  constructor(code: LtaApiErrorCode, statusCode: number, message: string) {
    super(message);
    this.name = "LtaApiError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function isValidBusStopCode(code: string): boolean {
  return BUS_STOP_CODE_RE.test(code.trim());
}

function normalizeLoad(load?: string): BusLoad {
  if (load === "SEA" || load === "SDA" || load === "LSD") {
    return load;
  }
  return "";
}

function normalizeType(type?: string): BusType {
  if (type === "SD" || type === "DD" || type === "BD") {
    return type;
  }
  return "";
}

function normalizeFeature(feature?: string): BusFeature {
  return feature === "WAB" ? "WAB" : "";
}

function parseCoordinate(raw?: string): number {
  const num = Number.parseFloat((raw ?? "").trim());
  return Number.isFinite(num) ? num : 0;
}

function extractBusObservation(
  stopCode: string,
  stopName: string,
  serviceNo: string,
  operator: string,
  slotIndex: 1 | 2 | 3,
  raw?: LtaNextBusRaw | null,
): LiveBusObservation | null {
  if (!raw || !raw.EstimatedArrival || !raw.EstimatedArrival.trim()) {
    return null;
  }

  const lat = parseCoordinate(raw.Latitude);
  const lng = parseCoordinate(raw.Longitude);
  // Skip unmonitored ghost coordinates at (0, 0) for spatial map placement
  if (Math.abs(lat) < 0.1 || Math.abs(lng) < 0.1) {
    return null;
  }

  const originCode = String(raw.OriginCode || "").trim();
  const destinationCode = String(raw.DestinationCode || "").trim();
  const visitNumber = String(raw.VisitNumber || "1").trim() || "1";
  const roundedCoordKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;

  return {
    id: `lta:${serviceNo}:${originCode}:${destinationCode}:${roundedCoordKey}:${slotIndex}`,
    serviceNo,
    direction: visitNumber === "2" ? 2 : 1,
    operator,
    originCode,
    destinationCode,
    originName: originCode || "Origin",
    destinationName: destinationCode || "Destination",
    probeStopCode: stopCode,
    probeStopName: stopName || `Stop ${stopCode}`,
    estimatedArrival: raw.EstimatedArrival.trim(),
    lat,
    lng,
    load: normalizeLoad(raw.Load),
    type: normalizeType(raw.Type),
    feature: normalizeFeature(raw.Feature),
    monitored: raw.Monitored === 0 ? false : true,
    visitNumber,
    source: "lta-live",
  };
}

export function normalizeStopBusObservations(
  raw: LtaBusArrivalResponse,
  stopName = "",
  serviceFilter?: Set<string>,
): LiveBusObservation[] {
  const stopCode = String(raw.BusStopCode || "").trim();
  const servicesRaw = Array.isArray(raw.Services) ? raw.Services : [];
  const observations: LiveBusObservation[] = [];

  for (const svc of servicesRaw) {
    const serviceNo = String(svc.ServiceNo || "").trim();
    if (!serviceNo) continue;
    if (serviceFilter && serviceFilter.size > 0 && !serviceFilter.has(serviceNo)) {
      continue;
    }

    const operator = String(svc.Operator || "").trim();
    const candidates: Array<[1 | 2 | 3, LtaNextBusRaw | null | undefined]> = [
      [1, svc.NextBus],
      [2, svc.NextBus2],
      [3, svc.NextBus3],
    ];

    for (const [slotIdx, nextBus] of candidates) {
      const obs = extractBusObservation(
        stopCode,
        stopName,
        serviceNo,
        operator,
        slotIdx,
        nextBus,
      );
      if (obs) {
        observations.push(obs);
      }
    }
  }

  return observations;
}

export async function fetchStopBusArrivals(
  rawStopCode: string,
  serviceNo?: string,
  fetchImpl: typeof fetch = fetch,
  stopName = "",
): Promise<LiveBusObservation[]> {
  const stopCode = rawStopCode.trim();
  if (!isValidBusStopCode(stopCode)) {
    throw new LtaApiError(
      "INVALID_STOP_CODE",
      400,
      "Bus stop code must be exactly 5 digits.",
    );
  }

  const apiKey = process.env.LTA_DATAMALL_API_KEY?.trim();
  if (!apiKey) {
    throw new LtaApiError(
      "MISSING_API_KEY",
      503,
      "LTA_DATAMALL_API_KEY is not configured on the server.",
    );
  }

  const url = new URL(LTA_BUS_ARRIVAL_V3_URL);
  url.searchParams.set("BusStopCode", stopCode);
  if (serviceNo && serviceNo.trim()) {
    url.searchParams.set("ServiceNo", serviceNo.trim());
  }

  let response: Response;
  try {
    response = await fetchImpl(url.toString(), {
      method: "GET",
      headers: {
        AccountKey: apiKey,
        accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const isTimeout =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    throw new LtaApiError(
      isTimeout ? "TIMEOUT" : "UPSTREAM_ERROR",
      502,
      isTimeout
        ? "LTA DataMall request timed out."
        : "Unable to reach LTA DataMall service.",
    );
  }

  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";

  // LTA DataMall returns HTTP 404 text/plain or HTML when AccountKey is missing/invalid.
  if (response.status === 404 || !contentType.includes("application/json")) {
    throw new LtaApiError(
      "AUTH_OR_ENDPOINT",
      502,
      "LTA DataMall rejected the request (verify AccountKey and v3 endpoint).",
    );
  }

  if (!response.ok) {
    throw new LtaApiError(
      "UPSTREAM_ERROR",
      502,
      `LTA DataMall returned HTTP ${response.status}.`,
    );
  }

  const payload = (await response.json()) as LtaBusArrivalResponse;
  return normalizeStopBusObservations(payload, stopName);
}

export async function fetchLiveBusesForStops(
  stops: Array<{ code: string; name?: string }>,
  options: {
    maxConcurrency?: number;
    serviceFilter?: Set<string>;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<{
  polledStops: number;
  observations: LiveBusObservation[];
  authFailed: boolean;
}> {
  const maxConcurrency = Math.max(1, Math.min(8, options.maxConcurrency ?? 6));
  const fetchImpl = options.fetchImpl ?? fetch;
  const capped = stops.slice(0, MAX_PROBE_STOPS_PER_POLL);
  const observations: LiveBusObservation[] = [];

  let cursor = 0;
  let authFailed = false;
  let polledStops = 0;

  async function worker(): Promise<void> {
    while (cursor < capped.length && !authFailed) {
      const idx = cursor++;
      const stop = capped[idx];
      try {
        const rows = await fetchStopBusArrivals(
          stop.code,
          undefined,
          fetchImpl,
          stop.name ?? "",
        );
        polledStops += 1;
        for (const r of rows) {
          if (
            options.serviceFilter &&
            options.serviceFilter.size > 0 &&
            !options.serviceFilter.has(r.serviceNo)
          ) {
            continue;
          }
          observations.push(r);
        }
      } catch (err) {
        if (
          err instanceof LtaApiError &&
          (err.code === "AUTH_OR_ENDPOINT" || err.code === "MISSING_API_KEY")
        ) {
          authFailed = true;
          throw err;
        }
        // Single-stop timeout or transient upstream failure does not abort other probe stops
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(maxConcurrency, capped.length) },
    () => worker(),
  );
  await Promise.all(workers);

  return {
    polledStops,
    observations,
    authFailed,
  };
}
