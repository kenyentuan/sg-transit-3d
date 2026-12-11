import type { ActiveBus, ActiveTrain, ActiveVehicle } from "./types";

export interface ScreenPoint {
  x: number;
  y: number;
}

export type ProjectLngLatFn = (lngLat: [number, number]) => ScreenPoint;

/**
 * Deterministic screen-space proximity picker for moving 3D trains and buses.
 * Tests every carriage of every active train plus every active bus and picks
 * the closest screen hit within `maxRadiusPx`, giving buses a subtle 3px tie-break
 * so surface buses near elevated viaducts remain effortless to click.
 */
export function pickNearestVehicle(
  clickX: number,
  clickY: number,
  trains: ActiveTrain[],
  buses: ActiveBus[],
  project: ProjectLngLatFn,
  maxRadiusPx = 24,
): ActiveVehicle | null {
  let bestVehicle: ActiveVehicle | null = null;
  let bestScore = Infinity;

  for (const train of trains) {
    for (const car of train.cars) {
      const pt = project([car.position[0], car.position[1]]);
      const dist = Math.hypot(pt.x - clickX, pt.y - clickY);
      if (dist <= maxRadiusPx && dist < bestScore) {
        bestScore = dist;
        bestVehicle = train;
      }
    }
  }

  for (const bus of buses) {
    const pt = project([bus.position[0], bus.position[1]]);
    const dist = Math.hypot(pt.x - clickX, pt.y - clickY);
    if (dist <= maxRadiusPx) {
      const biasedScore = dist - 3;
      if (biasedScore < bestScore) {
        bestScore = biasedScore;
        bestVehicle = bus;
      }
    }
  }

  return bestVehicle;
}
