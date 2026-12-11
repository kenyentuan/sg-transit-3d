import { NextRequest, NextResponse } from "next/server";
import { getBusCorridorsData } from "@/lib/corridors-store";
import {
  fetchLiveBusesForStops,
  LtaApiError,
  MAX_PROBE_STOPS_PER_POLL,
} from "@/lib/lta-client";
import { generateMockBusSnapshot } from "@/lib/lta-mock";
import type { LiveBusSnapshot } from "@/lib/types";

function parseBbox(raw: string | null): [number, number, number, number] | null {
  if (!raw) return null;
  const parts = raw.split(",").map((s) => Number.parseFloat(s.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    return null;
  }
  const [west, south, east, north] = parts;
  if (west >= east || south >= north) return null;
  return [west, south, east, north];
}

function parseServices(raw: string | null): Set<string> | undefined {
  if (!raw || !raw.trim()) return undefined;
  const list = raw
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  return list.length > 0 ? new Set(list) : undefined;
}

function parseZoom(raw: string | null): number | null {
  if (!raw) return null;
  const val = Number.parseFloat(raw.trim());
  return Number.isFinite(val) ? val : null;
}

export async function GET(request: NextRequest) {
  // Read request params outside try/catch per Next.js 16 Cache Components rules.
  const searchParams = request.nextUrl.searchParams;
  const bbox = parseBbox(searchParams.get("bbox"));
  const serviceFilter = parseServices(searchParams.get("services"));
  const zoom = parseZoom(searchParams.get("zoom"));

  try {
    const corridors = getBusCorridorsData();
    const apiKey = process.env.LTA_DATAMALL_API_KEY?.trim();
    const forceMock = process.env.LTA_USE_MOCK === "true";

    if (!apiKey || forceMock) {
      const demo = generateMockBusSnapshot(corridors, {
        bbox,
        serviceFilter,
        zoom,
      });
      return NextResponse.json(demo, {
        status: 200,
        headers: {
          "Cache-Control": "public, s-maxage=15, stale-while-revalidate=15",
        },
      });
    }

    // Prioritize matching service probe stops first when serviceFilter is active,
    // then narrow by viewport bbox if inside view.
    let candidates = corridors.probeStops;
    if (serviceFilter && serviceFilter.size > 0) {
      const matching = candidates.filter((p) =>
        p.services.some((s) => serviceFilter.has(s.toUpperCase())),
      );
      if (matching.length > 0) {
        candidates = matching;
      }
    }

    if (bbox) {
      const [west, south, east, north] = bbox;
      const inView = candidates.filter(
        (p) =>
          p.lng >= west && p.lng <= east && p.lat >= south && p.lat <= north,
      );
      if (inView.length > 0) {
        candidates = inView;
      }
    }

    // Spread evenly if more than MAX_PROBE_STOPS_PER_POLL exist in viewport
    const selected =
      candidates.length <= MAX_PROBE_STOPS_PER_POLL
        ? candidates
        : candidates.filter(
            (_, idx) =>
              idx % Math.ceil(candidates.length / MAX_PROBE_STOPS_PER_POLL) === 0,
          ).slice(0, MAX_PROBE_STOPS_PER_POLL);

    try {
      const { polledStops, observations } = await fetchLiveBusesForStops(
        selected,
        {
          maxConcurrency: 6,
          serviceFilter,
        },
      );

      const snapshot: LiveBusSnapshot = {
        fetchedAt: new Date().toISOString(),
        source: "lta-live",
        polledStops,
        buses: observations,
      };

      return NextResponse.json(snapshot, {
        status: 200,
        headers: {
          "Cache-Control": "public, s-maxage=15, stale-while-revalidate=15",
        },
      });
    } catch (error) {
      if (error instanceof LtaApiError && error.code === "AUTH_OR_ENDPOINT") {
        // Fallback safely to demo without ever leaking credentials
        const fallback = generateMockBusSnapshot(corridors, {
          bbox,
          serviceFilter,
          warning:
            "LTA DataMall rejected the server AccountKey; showing simulated corridor buses.",
        });
        return NextResponse.json(fallback, {
          status: 200,
          headers: {
            "Cache-Control": "no-store",
          },
        });
      }
      throw error;
    }
  } catch {
    return NextResponse.json(
      {
        error: "Unexpected error assembling live bus snapshot.",
        code: "INTERNAL_ERROR",
      },
      {
        status: 500,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
}
