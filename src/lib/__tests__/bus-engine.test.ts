import { describe, expect, it } from "vitest";
import { BusMotionTracker, deduplicateBusObservations } from "../bus-engine";
import { computeCumulativeDistances } from "../polyline";
import type { BusCorridorsData, LiveBusObservation, LiveBusSnapshot } from "../types";

function makeCorridors(): BusCorridorsData {
  const coords1: [number, number][] = [
    [103.8, 1.3],
    [103.81, 1.3],
    [103.82, 1.3],
  ];
  const cum1 = computeCumulativeDistances(coords1);
  return {
    generatedAt: "2026-12-10T00:00:00Z",
    source: "test",
    probeStops: [],
    routes: [
      {
        id: "36-d1",
        serviceNo: "36",
        direction: 1,
        operator: "GAS",
        originName: "Changi Airport",
        destinationName: "Orchard",
        color: "#F59E0B",
        coords: coords1,
        cumDist: cum1,
        stops: [
          { code: "95109", name: "Stop 1", lng: 103.8, lat: 1.3, distanceMeters: 0 },
          {
            code: "95119",
            name: "Stop 2",
            lng: 103.81,
            lat: 1.3,
            distanceMeters: Math.round(cum1[1]),
          },
          {
            code: "09048",
            name: "Stop 3",
            lng: 103.82,
            lat: 1.3,
            distanceMeters: Math.round(cum1[2]),
          },
        ],
      },
    ],
  };
}

describe("bus-engine", () => {
  it("deduplicates overlapping probe sightings of the same bus and filters invalid (0,0) coordinates", () => {
    const corridors = makeCorridors();
    const map = new Map([["36", corridors.routes]]);

    const observations: LiveBusObservation[] = [
      {
        id: "obs-a",
        serviceNo: "36",
        direction: 1,
        operator: "GAS",
        originCode: "95109",
        destinationCode: "09048",
        originName: "Changi",
        destinationName: "Orchard",
        probeStopCode: "95119",
        probeStopName: "Stop 2",
        estimatedArrival: "2026-12-10T00:04:00Z",
        lat: 1.3,
        lng: 103.805,
        load: "SEA",
        type: "DD",
        feature: "WAB",
        monitored: true,
        visitNumber: "1",
        source: "lta-live",
      },
      {
        id: "obs-b-duplicate",
        serviceNo: "36",
        direction: 1,
        operator: "GAS",
        originCode: "95109",
        destinationCode: "09048",
        originName: "Changi",
        destinationName: "Orchard",
        probeStopCode: "09048",
        probeStopName: "Stop 3",
        estimatedArrival: "2026-12-10T00:08:00Z",
        lat: 1.3001,
        lng: 103.8052, // ~25m away -> same physical bus!
        load: "SEA",
        type: "DD",
        feature: "WAB",
        monitored: true,
        visitNumber: "1",
        source: "lta-live",
      },
      {
        id: "obs-ghost-zero",
        serviceNo: "36",
        direction: 1,
        operator: "GAS",
        originCode: "95109",
        destinationCode: "09048",
        originName: "Changi",
        destinationName: "Orchard",
        probeStopCode: "95119",
        probeStopName: "Stop 2",
        estimatedArrival: "2026-12-10T00:10:00Z",
        lat: 0,
        lng: 0,
        load: "SEA",
        type: "SD",
        feature: "WAB",
        monitored: false,
        visitNumber: "1",
        source: "lta-live",
      },
    ];

    const deduped = deduplicateBusObservations(observations, map);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].observation.id).toBe("obs-a");
  });

  it("interpolates bus position smoothly forward and preserves identity across polls", () => {
    const corridors = makeCorridors();
    const tracker = new BusMotionTracker(corridors);
    const t0 = Date.parse("2026-12-10T00:00:00Z");

    const snap1: LiveBusSnapshot = {
      fetchedAt: new Date(t0).toISOString(),
      source: "lta-live",
      polledStops: 1,
      buses: [
        {
          id: "bus-1",
          serviceNo: "36",
          direction: 1,
          operator: "GAS",
          originCode: "95109",
          destinationCode: "09048",
          originName: "Changi",
          destinationName: "Orchard",
          probeStopCode: "95119",
          probeStopName: "Stop 2",
          estimatedArrival: new Date(t0 + 120_000).toISOString(),
          lat: 1.3,
          lng: 103.802,
          load: "SDA",
          type: "BD",
          feature: "WAB",
          monitored: true,
          visitNumber: "1",
          source: "lta-live",
        },
      ],
    };

    tracker.ingestSnapshot(snap1, t0);
    const active0 = tracker.evaluateActiveBuses(t0);
    expect(active0).toHaveLength(1);
    expect(active0[0].busType).toBe("BD");

    // 10s later, bus advances smoothly East along corridor
    const active10 = tracker.evaluateActiveBuses(t0 + 10_000);
    expect(active10[0].position[0]).toBeGreaterThan(active0[0].position[0]);

    // Next poll with a slightly different raw LTA slot id near same location keeps stable tracked id
    const snap2: LiveBusSnapshot = {
      ...snap1,
      fetchedAt: new Date(t0 + 25_000).toISOString(),
      buses: [
        {
          ...snap1.buses[0],
          id: "bus-1-resighted",
          lng: 103.804,
          estimatedArrival: new Date(t0 + 95_000).toISOString(),
        },
      ],
    };
    tracker.ingestSnapshot(snap2, t0 + 25_000);
    const active25 = tracker.evaluateActiveBuses(t0 + 25_000);
    expect(active25).toHaveLength(1);
    expect(active25[0].id).toBe("bus-1");
  });
});
