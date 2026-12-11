import { describe, expect, it } from "vitest";
import {
  BusMotionTracker,
  deduplicateBusObservations,
  evaluateStopAwareProgress,
} from "../bus-engine";
import { generateMockBusSnapshot } from "../lta-mock";
import { computeCumulativeDistances } from "../polyline";
import type {
  BusCorridorRoute,
  BusCorridorsData,
  LiveBusObservation,
  LiveBusSnapshot,
} from "../types";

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
        category: "EXPRESS",
        isLoop: false,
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

function makeLoopCorridor(): BusCorridorsData {
  const coords: [number, number][] = [
    [103.8, 1.3], // 0m: Terminal
    [103.812, 1.3], // ~1334m: Outbound end
    [103.812, 1.3008], // ~1423m: Loop turnaround
    [103.8, 1.3006], // ~2757m: Return terminal
  ];
  const cum = computeCumulativeDistances(coords);
  const sharedDist1 = Math.round(cum[1] * 0.5);
  const sharedDist2 = Math.round(cum[2] + (cum[3] - cum[2]) * 0.5);

  const route: BusCorridorRoute = {
    id: "11-d1",
    serviceNo: "11",
    direction: 1,
    operator: "SBST",
    category: "TRUNK",
    isLoop: true,
    originName: "Geylang Ter",
    destinationName: "Geylang Ter",
    color: "#0EA5E9",
    coords,
    cumDist: cum,
    stops: [
      { code: "80009", name: "Geylang Ter", lng: 103.8, lat: 1.3, distanceMeters: 0, visitNumber: 1 },
      { code: "80191", name: "Shared Rd", lng: 103.806, lat: 1.3, distanceMeters: sharedDist1, visitNumber: 1 },
      { code: "80191", name: "Shared Rd", lng: 103.806, lat: 1.3007, distanceMeters: sharedDist2, visitNumber: 2 },
      { code: "80009", name: "Geylang Ter", lng: 103.8, lat: 1.3006, distanceMeters: Math.round(cum[3]), visitNumber: 2 },
    ],
  };

  return {
    generatedAt: "2026-12-10T00:00:00Z",
    source: "test",
    probeStops: [],
    routes: [route],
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

  it("disambiguates loop VisitNumber 1 vs 2 without snapping return buses onto outbound road or collapsing them", () => {
    const loopCorridors = makeLoopCorridor();
    const map = new Map([["11", loopCorridors.routes]]);

    const observations: LiveBusObservation[] = [
      {
        id: "loop-out",
        serviceNo: "11",
        operator: "SBST",
        originCode: "80009",
        destinationCode: "80009",
        originName: "Geylang Ter",
        destinationName: "Geylang Ter",
        probeStopCode: "80191",
        probeStopName: "Shared Rd",
        estimatedArrival: "2026-12-10T00:02:00Z",
        lat: 1.3001,
        lng: 103.804,
        load: "SEA",
        type: "SD",
        feature: "WAB",
        monitored: true,
        visitNumber: "1",
        source: "lta-live",
      },
      {
        id: "loop-return",
        serviceNo: "11",
        operator: "SBST",
        originCode: "80009",
        destinationCode: "80009",
        originName: "Geylang Ter",
        destinationName: "Geylang Ter",
        probeStopCode: "80191",
        probeStopName: "Shared Rd",
        estimatedArrival: "2026-12-10T00:03:00Z",
        lat: 1.3003,
        lng: 103.808,
        load: "SDA",
        type: "DD",
        feature: "WAB",
        monitored: true,
        visitNumber: "2",
        source: "lta-live",
      },
    ];

    const deduped = deduplicateBusObservations(observations, map);
    expect(deduped).toHaveLength(2);
    const outbound = deduped.find((d) => d.observation.id === "loop-out");
    const ret = deduped.find((d) => d.observation.id === "loop-return");
    expect(outbound?.distanceMeters).toBeLessThan(1000);
    expect(ret?.distanceMeters).toBeGreaterThan(1400);
  });

  it("decelerates smoothly into stop bays, dwells at 0 km/h with load scaling, and accelerates cleanly", () => {
    const stops = [
      { code: "A", name: "Start", lng: 103.8, lat: 1.3, distanceMeters: 0 },
      { code: "B", name: "Mid Bay", lng: 103.803, lat: 1.3, distanceMeters: 300 },
      { code: "C", name: "End", lng: 103.806, lat: 1.3, distanceMeters: 600 },
    ];

    // Approach from 260m -> inside 65m approach deceleration zone (300 - 65 = 235m)
    const approaching = evaluateStopAwareProgress({
      startDist: 260,
      elapsedSec: 2,
      cruiseSpeedMps: 10,
      stops,
      totalLength: 600,
      load: "SEA",
      isDemo: true,
    });
    expect(approaching.atStop).toBe(false);
    expect(approaching.speedMps).toBeGreaterThan(0);
    expect(approaching.speedMps).toBeLessThan(10);

    // Reach stop bay and dwell at 0 km/h (LSD dwells longer: 13s vs SEA: 7s)
    const dwelling = evaluateStopAwareProgress({
      startDist: 235,
      elapsedSec: 15, // decel duration = (2*65)/10 = 13s; +2s into dwell
      cruiseSpeedMps: 10,
      stops,
      totalLength: 600,
      load: "SEA",
      isDemo: true,
    });
    expect(dwelling.atStop).toBe(true);
    expect(dwelling.speedMps).toBe(0);
    expect(dwelling.distanceMeters).toBe(300);

    // After SEA 7s dwell completes vs LSD 13s dwell
    const seaAfter21s = evaluateStopAwareProgress({
      startDist: 235,
      elapsedSec: 22, // 13s decel + 7s dwell + 2s accel
      cruiseSpeedMps: 10,
      stops,
      totalLength: 600,
      load: "SEA",
      isDemo: true,
    });
    const lsdAfter21s = evaluateStopAwareProgress({
      startDist: 235,
      elapsedSec: 22, // 13s decel + 9s into 13s dwell -> still at bay
      cruiseSpeedMps: 10,
      stops,
      totalLength: 600,
      load: "LSD",
      isDemo: true,
    });
    expect(seaAfter21s.atStop).toBe(false);
    expect(seaAfter21s.distanceMeters).toBeGreaterThan(300);
    expect(lsdAfter21s.atStop).toBe(true);
    expect(lsdAfter21s.speedMps).toBe(0);
  });

  it("applies frame-to-frame heading damping smoothly across a 90-degree corner", () => {
    const cornerCoords: [number, number][] = [
      [103.8, 1.3],
      [103.802, 1.3], // ~222m East (90 deg)
      [103.802, 1.302], // ~222m North (0 deg)
    ];
    const cum = computeCumulativeDistances(cornerCoords);
    const bendCorridor: BusCorridorsData = {
      generatedAt: "2026-12-10T00:00:00Z",
      source: "test",
      probeStops: [],
      routes: [
        {
          id: "99-d1",
          serviceNo: "99",
          direction: 1,
          operator: "SMRT",
          category: "TRUNK",
          originName: "West",
          destinationName: "North",
          color: "#10B981",
          coords: cornerCoords,
          cumDist: cum,
          stops: [
            { code: "S1", name: "Start", lng: 103.8, lat: 1.3, distanceMeters: 0 },
            { code: "S2", name: "End", lng: 103.802, lat: 1.302, distanceMeters: Math.round(cum[2]) },
          ],
        },
      ],
    };

    const tracker = new BusMotionTracker(bendCorridor);
    const t0 = Date.parse("2026-12-10T00:00:00Z");
    tracker.ingestSnapshot(
      {
        fetchedAt: new Date(t0).toISOString(),
        source: "demo",
        polledStops: 0,
        buses: [
          {
            id: "demo:99-d1:0",
            serviceNo: "99",
            direction: 1,
            operator: "SMRT",
            originCode: "S1",
            destinationCode: "S2",
            originName: "West",
            destinationName: "North",
            probeStopCode: "S2",
            probeStopName: "End",
            estimatedArrival: new Date(t0 + 30_000).toISOString(),
            lat: 1.3,
            lng: 103.8017,
            load: "SEA",
            type: "DD",
            feature: "WAB",
            monitored: true,
            visitNumber: "1",
            source: "demo",
            routeId: "99-d1",
            distanceMeters: Math.round(cum[1] - 30),
          },
        ],
      },
      t0,
    );

    const b0 = tracker.evaluateActiveBuses(t0)[0];
    expect(b0.headingDeg).toBeCloseTo(90, 1);

    // Step across the corner in 150ms frames; verify damped heading passes through smooth mid-angles (15..75 deg)
    const headings: number[] = [];
    for (let ms = 150; ms <= 7500; ms += 150) {
      const bus = tracker.evaluateActiveBuses(t0 + ms)[0];
      headings.push(bus.headingDeg);
    }
    const midBendHeadings = headings.filter((h) => h > 15 && h < 75);
    expect(midBendHeadings.length).toBeGreaterThan(2);
    expect(headings[headings.length - 1]).toBeLessThan(10);
  });

  it("caps overview mock density while surfacing feeders when zoomed or filtering by service", () => {
    const routes: BusCorridorRoute[] = [];
    const baseCoords: [number, number][] = [
      [103.8, 1.3],
      [103.92, 1.3], // >13 km
    ];
    const baseCum = computeCumulativeDistances(baseCoords);

    for (let i = 0; i < 350; i++) {
      const cat = i < 200 ? "TRUNK" : "FEEDER";
      const svc = String(10 + i);
      routes.push({
        id: `${svc}-d1`,
        serviceNo: svc,
        direction: 1,
        operator: "SBST",
        category: cat,
        originName: "Start",
        destinationName: "End",
        color: "#0EA5E9",
        coords: baseCoords,
        cumDist: baseCum,
        stops: [
          { code: `A${i}`, name: "Stop A", lng: 103.8, lat: 1.3, distanceMeters: 0 },
          { code: `B${i}`, name: "Stop B", lng: 103.92, lat: 1.3, distanceMeters: Math.round(baseCum[1]) },
        ],
      });
    }

    const corridors: BusCorridorsData = {
      generatedAt: "2026-12-10T00:00:00Z",
      source: "test",
      probeStops: [],
      routes,
    };

    const overview = generateMockBusSnapshot(corridors, { zoom: 11.7 });
    expect(overview.buses.length).toBeLessThanOrEqual(650);

    const zoomed = generateMockBusSnapshot(corridors, {
      zoom: 14.2,
      bbox: [103.79, 1.29, 103.93, 1.31],
    });
    const zoomedFeeders = zoomed.buses.filter(
      (b) => Number(b.serviceNo) >= 210,
    );
    expect(zoomedFeeders.length).toBeGreaterThan(0);

    const filtered = generateMockBusSnapshot(corridors, {
      zoom: 11.7,
      serviceFilter: new Set(["305"]),
    });
    expect(filtered.buses.length).toBeGreaterThanOrEqual(3);
    expect(filtered.buses.every((b) => b.serviceNo === "305")).toBe(true);
  });
});
