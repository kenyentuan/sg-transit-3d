import "server-only";

import corridorsRaw from "../../public/data/bus-corridors.json";
import railNetworkRaw from "../../public/data/rail-network.json";
import type { BusCorridorsData, RailNetworkData } from "./types";

const corridorsData = corridorsRaw as BusCorridorsData;
const railNetworkData = railNetworkRaw as RailNetworkData;

export function getBusCorridorsData(): BusCorridorsData {
  return corridorsData;
}

export function getDatasetSummary(): {
  railRoutes: number;
  railStations: number;
  busCorridors: number;
  probeStops: number;
} {
  return {
    railRoutes: railNetworkData.routes.length,
    railStations: railNetworkData.stations.length,
    busCorridors: corridorsData.routes.length,
    probeStops: corridorsData.probeStops.length,
  };
}
