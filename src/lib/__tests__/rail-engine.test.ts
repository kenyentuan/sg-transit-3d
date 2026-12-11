import { describe, expect, it } from "vitest";
import { computeCumulativeDistances } from "../polyline";
import { evaluateActiveTrains, getSgtTimeInfo } from "../rail-engine";
import type { RailNetworkData, RailScheduleData } from "../types";

function makeFixture(): {
  network: RailNetworkData;
  schedule: RailScheduleData;
} {
  const coords: [number, number, number][] = [
    [103.8, 1.3, 14],
    [103.81, 1.3, 14],
    [103.82, 1.3, 0.8],
  ];
  const cumDist = computeCumulativeDistances(coords);

  const network: RailNetworkData = {
    generatedAt: "2026-12-10T00:00:00Z",
    source: "test",
    routes: [
      {
        id: "NSL",
        line: "NSL",
        name: "North-South Line",
        color: "#D42E12",
        isLoop: false,
        carCount: 3,
        coords,
        cumDist,
        levels: ["elevated", "elevated", "underground"],
        stations: [
          {
            code: "NS1",
            name: "Station A",
            line: "NSL",
            lng: 103.8,
            lat: 1.3,
            level: "elevated",
            distanceMeters: 0,
          },
          {
            code: "NS2",
            name: "Station B",
            line: "NSL",
            lng: 103.81,
            lat: 1.3,
            level: "elevated",
            distanceMeters: cumDist[1],
          },
          {
            code: "NS3",
            name: "Station C",
            line: "NSL",
            lng: 103.82,
            lat: 1.3,
            level: "underground",
            distanceMeters: cumDist[2],
          },
        ],
      },
    ],
    segments: [],
    stations: [],
  };

  const schedule: RailScheduleData = {
    generatedAt: "2026-12-10T00:00:00Z",
    source: "schedule-fallback",
    stopDistanceTemplates: {
      "NSL:0": [0, cumDist[1], cumDist[2]],
      "NSL:1": [cumDist[2], cumDist[1], 0],
    },
    stopTimeTemplates: {
      "NSL:0": [0, 100, 200],
      "NSL:1": [0, 100, 200],
    },
    schedules: {
      weekday: [
        {
          tripId: "t-morning",
          routeId: "NSL",
          line: "NSL",
          direction: 0,
          originName: "Station A",
          destinationName: "Station C",
          operator: "SMRT",
          departureSec: 8 * 3600, // 08:00:00 SGT
        },
        {
          tripId: "t-late-night",
          routeId: "NSL",
          line: "NSL",
          direction: 1,
          originName: "Station C",
          destinationName: "Station A",
          operator: "SMRT",
          departureSec: 23 * 3600 + 58 * 60, // 23:58:00 SGT -> ends 00:01:20 SGT next day
        },
      ],
      saturday: [],
      sunday: [],
    },
  };

  return { network, schedule };
}

describe("rail-engine", () => {
  it("converts UTC timestamps cleanly to SGT (UTC+8)", () => {
    // 2026-12-10T00:00:00Z is Thursday 08:00:00 SGT
    const ms = Date.parse("2026-12-10T00:00:00Z");
    const info = getSgtTimeInfo(ms);
    expect(info.dayType).toBe("weekday");
    expect(info.secondsSinceMidnight).toBe(8 * 3600);
  });

  it("holds at station during dwell and cruises between stations with multi-car formation", () => {
    const { network, schedule } = makeFixture();
    // 08:00:05 SGT (dwelling at Station A)
    const dwellMs = Date.parse("2026-12-10T00:00:05Z");
    const dwelling = evaluateActiveTrains(network, schedule, dwellMs, 1);
    expect(dwelling).toHaveLength(1);
    expect(dwelling[0].speedKmh).toBe(0);
    expect(dwelling[0].level).toBe("elevated");
    expect(dwelling[0].cars).toHaveLength(3);

    // 08:02:30 SGT (descending portal ramp toward underground Station C)
    const cruiseMs = Date.parse("2026-12-10T00:02:30Z");
    const cruising = evaluateActiveTrains(network, schedule, cruiseMs, 1);
    expect(cruising).toHaveLength(1);
    expect(cruising[0].speedKmh).toBeGreaterThan(20);
    expect(cruising[0].nextStopName).toBe("Station C");
  });

  it("continues late-night trains seamlessly past midnight SGT", () => {
    const { network, schedule } = makeFixture();
    // Friday 2026-12-11T00:00:30 SGT == 2026-12-10T16:00:30Z
    const afterMidnightMs = Date.parse("2026-12-10T16:00:30Z");
    const active = evaluateActiveTrains(network, schedule, afterMidnightMs, 1);
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe("train:t-late-night");
    expect(active[0].originName).toBe("Station C");
  });
});
