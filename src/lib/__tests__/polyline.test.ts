import { describe, expect, it } from "vitest";
import {
  bearingDegrees,
  computeCumulativeDistances,
  haversineMeters,
  projectPointOntoPolyline,
  quantizeBbox,
  sampleMultiCarPositions,
  samplePointAtDistance,
} from "../polyline";
import { headingToDeckOrientation } from "../vehicle-meshes";

describe("polyline math", () => {
  it("computes accurate haversine distances and compass bearings in Singapore", () => {
    // Orchard -> Somerset ~ 850m Southeast
    const d = haversineMeters(103.8318, 1.304, 103.839, 1.3005);
    expect(d).toBeGreaterThan(800);
    expect(d).toBeLessThan(950);

    // Due North = 0°, Due East = 90°, Due South = 180°, Due West = 270°
    expect(bearingDegrees(103.8, 1.3, 103.8, 1.31)).toBeCloseTo(0, 1);
    expect(bearingDegrees(103.8, 1.3, 103.81, 1.3)).toBeCloseTo(90, 1);
    expect(bearingDegrees(103.8, 1.31, 103.8, 1.3)).toBeCloseTo(180, 1);
    expect(bearingDegrees(103.81, 1.3, 103.8, 1.3)).toBeCloseTo(270, 1);
  });

  it("maps compass bearings to deck.gl SimpleMeshLayer Euler orientation", () => {
    expect(headingToDeckOrientation(0)).toEqual([0, -0, 0]);
    expect(headingToDeckOrientation(90)).toEqual([0, -90, 0]);
    expect(headingToDeckOrientation(450)).toEqual([0, -90, 0]);
  });

  it("samples coordinates and interpolates z elevation along a 3D polyline", () => {
    const coords: [number, number, number][] = [
      [103.8, 1.3, 14],
      [103.81, 1.3, 14],
      [103.81, 1.31, 0.8],
    ];
    const cum = computeCumulativeDistances(coords);
    expect(cum[0]).toBe(0);
    expect(cum[1]).toBeGreaterThan(1000);

    const midLeg1 = samplePointAtDistance(coords, cum, cum[1] * 0.5);
    expect(midLeg1.lng).toBeCloseTo(103.805, 4);
    expect(midLeg1.z).toBeCloseTo(14, 2);
    expect(midLeg1.headingDeg).toBeCloseTo(90, 1);

    const midLeg2 = samplePointAtDistance(
      coords,
      cum,
      cum[1] + (cum[2] - cum[1]) * 0.5,
    );
    expect(midLeg2.z).toBeCloseTo(7.4, 2);
    expect(midLeg2.headingDeg).toBeCloseTo(0, 1);
  });

  it("projects off-line GPS points onto the nearest road segment accurately", () => {
    const coords: [number, number][] = [
      [103.8, 1.3],
      [103.81, 1.3],
    ];
    const cum = computeCumulativeDistances(coords);
    // Point ~111m North of midpoint (103.805, 1.301)
    const proj = projectPointOntoPolyline(103.805, 1.301, coords, cum);
    expect(proj.snappedLng).toBeCloseTo(103.805, 4);
    expect(proj.snappedLat).toBeCloseTo(1.3, 4);
    expect(proj.perpendicularErrorMeters).toBeGreaterThan(95);
    expect(proj.perpendicularErrorMeters).toBeLessThan(125);
    expect(proj.distanceMeters).toBeCloseTo(cum[1] * 0.5, -1);
  });

  it("places multi-car trains cleanly around track bends", () => {
    const coords: [number, number, number][] = [
      [103.8, 1.3, 14],
      [103.802, 1.3, 14], // ~222m East
      [103.802, 1.302, 14], // ~222m North
    ];
    const cum = computeCumulativeDistances(coords);
    // Lead car 40m past the 90-degree corner, 3 cars spaced 25m apart
    const cars = sampleMultiCarPositions(coords, cum, cum[1] + 40, 3, 25, false);
    expect(cars).toHaveLength(3);
    // Lead car already turned North (heading ~0°)
    expect(cars[0].headingDeg).toBeCloseTo(0, 1);
    // 3rd car is 50m behind lead (10m before corner), still heading East (heading ~90°)
    expect(cars[2].headingDeg).toBeCloseTo(90, 1);

    // Reverse direction places trailing cars ahead in route distance with 180° flipped heading
    const revCars = sampleMultiCarPositions(coords, cum, cum[1] - 10, 3, 25, true);
    expect(revCars[0].headingDeg).toBeCloseTo(270, 1); // Heading West
    expect(revCars[2].headingDeg).toBeCloseTo(180, 1); // Trailing car still on North leg heading South
  });

  it("quantizes bbox outward to a 0.02° grid for edge cache hits", () => {
    expect(quantizeBbox(103.7512, 1.2815, 103.8891, 1.3511, 0.02)).toBe(
      "103.74,1.28,103.90,1.36",
    );
  });
});
