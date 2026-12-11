import { describe, expect, it } from "vitest";
import {
  decodeDeltaCoords,
  encodeDeltaCoords,
  hydrateBusNetwork,
  simplifyPolylineDP,
} from "../bus-route-codec";
import { haversineMeters } from "../polyline";
import type { BusRouteManifest, BusRouteShard } from "../types";

describe("bus-route-codec", () => {
  it("round-trips 1e5 delta-encoded coordinates within ~1.5m accuracy", () => {
    const coords: [number, number][] = [
      [103.83182, 1.30401],
      [103.84519, 1.31277],
      [103.90244, 1.33489],
    ];
    const encoded = encodeDeltaCoords(coords);
    const decoded = decodeDeltaCoords(encoded);
    expect(decoded).toHaveLength(coords.length);

    for (let i = 0; i < coords.length; i++) {
      const errMeters = haversineMeters(
        coords[i][0],
        coords[i][1],
        decoded[i][0],
        decoded[i][1],
      );
      expect(errMeters).toBeLessThanOrEqual(1.5);
    }
  });

  it("compresses collinear points via Douglas-Peucker while preserving 90-degree corners", () => {
    // 4 collinear points along East heading (~330m), sharp 90-deg turn North (~330m)
    const raw: [number, number][] = [
      [103.8, 1.3],
      [103.801, 1.3],
      [103.802, 1.3],
      [103.803, 1.3],
      [103.803, 1.303],
    ];
    const simplified = simplifyPolylineDP(raw, 3.5);
    expect(simplified).toHaveLength(3);
    expect(simplified[0]).toEqual([103.8, 1.3]);
    expect(simplified[1]).toEqual([103.803, 1.3]);
    expect(simplified[2]).toEqual([103.803, 1.303]);
  });

  it("hydrates manifest and shards preserving loop flags, category, cumDist, and stop visitNumber", () => {
    const manifest: BusRouteManifest = {
      version: 2,
      generatedAt: "2026-12-10T00:00:00Z",
      source: "test",
      shardCount: 1,
      serviceCount: 1,
      routeCount: 1,
      stopCount: 2,
      stops: {
        "84009": [103.93, 1.324, "Bedok Int"],
        "84101": [103.935, 1.328, "Bedok Nth"],
      },
      serviceIndex: [
        {
          serviceNo: "222",
          operator: "SBST",
          category: "FEEDER",
          isLoop: true,
          name: "Bedok Int ⟲ Bedok Reservoir",
          shard: 0,
          routeIds: ["222-d1"],
        },
      ],
      probeStops: [
        {
          code: "84101",
          name: "Bedok Nth",
          lng: 103.935,
          lat: 1.328,
          services: ["222"],
        },
      ],
    };

    const shards: BusRouteShard[] = [
      {
        shard: 0,
        routes: [
          {
            id: "222-d1",
            n: "222",
            d: 1,
            op: "SBST",
            cat: "FEEDER",
            loop: true,
            o: "Bedok Int",
            dst: "Bedok Int",
            c: encodeDeltaCoords([
              [103.93, 1.324],
              [103.935, 1.328],
              [103.93, 1.324],
            ]),
            s: ["84009", "84101", "84009"],
            sd: [0, 710, 1420],
            sv: [1, 1, 2],
          },
        ],
      },
    ];

    const data = hydrateBusNetwork(manifest, shards);
    expect(data.routes).toHaveLength(1);
    const route = data.routes[0];
    expect(route.isLoop).toBe(true);
    expect(route.category).toBe("FEEDER");
    expect(route.color).toBe("#0EA5E9");
    expect(route.cumDist).toHaveLength(3);
    expect(route.cumDist[2]).toBeGreaterThan(1200);
    expect(route.stops.map((s) => s.visitNumber)).toEqual([1, 1, 2]);
  });
});
