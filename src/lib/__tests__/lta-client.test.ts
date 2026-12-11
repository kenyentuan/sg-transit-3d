import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  fetchLiveBusesForStops,
  fetchStopBusArrivals,
  LtaApiError,
} from "../lta-client";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("lta-client", () => {
  it("sends exact AccountKey header to v3/BusArrival and preserves bus GPS coordinates", async () => {
    process.env.LTA_DATAMALL_API_KEY = "secret-demo-key-xyz";

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(
        "https://datamall2.mytransport.sg/ltaodataservice/v3/BusArrival?BusStopCode=83139",
      );
      expect(init?.headers).toEqual({
        AccountKey: "secret-demo-key-xyz",
        accept: "application/json",
      });

      return new Response(
        JSON.stringify({
          BusStopCode: "83139",
          Services: [
            {
              ServiceNo: "155",
              Operator: "SBST",
              NextBus: {
                OriginCode: "84009",
                DestinationCode: "52009",
                EstimatedArrival: "2026-12-10T12:08:00+08:00",
                Latitude: "1.3248",
                Longitude: "103.9301",
                Load: "SEA",
                Feature: "WAB",
                Type: "DD",
                Monitored: 1,
                VisitNumber: "1",
              },
              NextBus2: {
                OriginCode: "84009",
                DestinationCode: "52009",
                EstimatedArrival: "2026-12-10T12:18:00+08:00",
                Latitude: "0",
                Longitude: "0",
                Load: "SDA",
                Feature: "WAB",
                Type: "SD",
                Monitored: 0,
                VisitNumber: "1",
              },
              NextBus3: {
                OriginCode: "84009",
                DestinationCode: "52009",
                EstimatedArrival: "2026-12-10T12:28:00+08:00",
                Latitude: "1.3261",
                Longitude: "103.9325",
                Load: "LSD",
                Feature: "WAB",
                Type: "SD",
                Monitored: 1,
                VisitNumber: "2",
              },
            },
          ],
        }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      );
    });

    const buses = await fetchStopBusArrivals("83139", undefined, mockFetch, "Bedok Int");
    // NextBus2 has (0,0) coordinates so only NextBus and NextBus3 with valid GPS are returned
    expect(buses).toHaveLength(2);
    expect(buses[0].lat).toBeCloseTo(1.3248, 4);
    expect(buses[0].lng).toBeCloseTo(103.9301, 4);
    expect(buses[0].type).toBe("DD");
    expect(buses[0].load).toBe("SEA");
    expect(buses[0].probeStopName).toBe("Bedok Int");
    expect(buses[0].direction).toBeUndefined();
    expect(buses[1].visitNumber).toBe("2");
    expect(buses[1].direction).toBeUndefined();
  });

  it("handles empty Services array cleanly without throwing", async () => {
    process.env.LTA_DATAMALL_API_KEY = "secret-demo-key-xyz";
    const mockFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ BusStopCode: "83139", Services: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );

    const buses = await fetchStopBusArrivals("83139", undefined, mockFetch);
    expect(buses).toEqual([]);
  });

  it("maps LTA HTTP 404 / non-JSON responses to AUTH_OR_ENDPOINT without exposing the API key", async () => {
    process.env.LTA_DATAMALL_API_KEY = "super-sensitive-token-999";
    const mockFetch = vi.fn(
      async () =>
        new Response("The requested API was not found", {
          status: 404,
          headers: { "content-type": "text/plain" },
        }),
    );

    await expect(
      fetchStopBusArrivals("83139", undefined, mockFetch),
    ).rejects.toMatchObject({
      name: "LtaApiError",
      code: "AUTH_OR_ENDPOINT",
      statusCode: 502,
    });

    try {
      await fetchStopBusArrivals("83139", undefined, mockFetch);
    } catch (err) {
      expect(err).toBeInstanceOf(LtaApiError);
      expect((err as Error).message).not.toContain("super-sensitive-token-999");
    }
  });

  it("caps batch probe stops to 18 and tolerates transient single-stop upstream errors", async () => {
    process.env.LTA_DATAMALL_API_KEY = "secret-demo-key-xyz";
    const stops = Array.from({ length: 25 }, (_, i) => ({
      code: String(10000 + i),
      name: `Stop ${i}`,
    }));

    let calls = 0;
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      calls += 1;
      if (String(input).includes("10002")) {
        return new Response(JSON.stringify({ message: "Gateway error" }), {
          status: 503,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          BusStopCode: "10000",
          Services: [
            {
              ServiceNo: "36",
              Operator: "GAS",
              NextBus: {
                EstimatedArrival: "2026-12-10T12:08:00+08:00",
                Latitude: "1.3005",
                Longitude: "103.8505",
                Load: "SEA",
                Type: "DD",
                Monitored: 1,
                VisitNumber: "1",
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const res = await fetchLiveBusesForStops(stops, {
      maxConcurrency: 4,
      fetchImpl: mockFetch,
    });

    expect(calls).toBe(18);
    expect(res.polledStops).toBe(17);
    expect(res.observations.length).toBe(17);
  });
});
