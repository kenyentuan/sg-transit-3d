import { describe, expect, it } from "vitest";
import type { ActiveBus, ActiveTrain } from "../types";
import { pickNearestVehicle } from "../vehicle-picker";

function makeTrain(id: string, carCoords: Array<[number, number]>): ActiveTrain {
  return {
    id,
    mode: "train",
    label: "NSL",
    line: "NSL",
    routeId: "NSL",
    color: "#D42E12",
    operator: "SMRT",
    originName: "Jurong East",
    destinationName: "Marina South Pier",
    nextStopName: "Dhoby Ghaut",
    etaMinutes: 1,
    position: [carCoords[0][0], carCoords[0][1], 1.4],
    headingDeg: 90,
    speedKmh: 48,
    level: "underground",
    carCount: carCoords.length,
    cars: carCoords.map(([lng, lat]) => ({
      position: [lng, lat, 1.4],
      headingDeg: 90,
      level: "underground",
    })),
    source: "schedule-fallback",
  };
}

function makeBus(id: string, lng: number, lat: number): ActiveBus {
  return {
    id,
    mode: "bus",
    label: "36",
    serviceNo: "36",
    direction: 1,
    routeId: "36-d1",
    color: "#F59E0B",
    operator: "GAS",
    originName: "Changi Airport",
    destinationName: "Orchard",
    nextStopName: "Dhoby Ghaut",
    etaMinutes: 2,
    position: [lng, lat, 0.25],
    headingDeg: 45,
    speedKmh: 30,
    busType: "DD",
    load: "SEA",
    feature: "WAB",
    monitored: true,
    source: "demo",
  };
}

const identityProject = ([lng, lat]: [number, number]) => ({ x: lng, y: lat });

describe("pickNearestVehicle", () => {
  it("picks a train when clicking any of its trailing carriages", () => {
    const train = makeTrain("train:1", [
      [100, 100],
      [130, 100],
      [160, 100],
    ]);
    const hit = pickNearestVehicle(158, 104, [train], [], identityProject, 24);
    expect(hit?.id).toBe("train:1");
  });

  it("picks a bus within radius and returns null when clicking outside maxRadiusPx", () => {
    const bus = makeBus("bus:36", 300, 300);
    expect(
      pickNearestVehicle(310, 310, [], [bus], identityProject, 24)?.id,
    ).toBe("bus:36");
    expect(
      pickNearestVehicle(340, 340, [], [bus], identityProject, 24),
    ).toBeNull();
  });

  it("prioritizes the closest vehicle and gives surface buses a subtle tie-break", () => {
    const train = makeTrain("train:nsl", [[200, 200]]);
    const bus = makeBus("bus:14", 202, 200);
    const hit = pickNearestVehicle(
      200,
      200,
      [train],
      [bus],
      identityProject,
      24,
    );
    expect(hit?.id).toBe("bus:14");
  });
});
