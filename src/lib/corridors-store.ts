import "server-only";

import manifestRaw from "../../public/data/bus-routes/manifest.json";
import shard0Raw from "../../public/data/bus-routes/shard-0.json";
import shard1Raw from "../../public/data/bus-routes/shard-1.json";
import shard2Raw from "../../public/data/bus-routes/shard-2.json";
import shard3Raw from "../../public/data/bus-routes/shard-3.json";
import shard4Raw from "../../public/data/bus-routes/shard-4.json";
import shard5Raw from "../../public/data/bus-routes/shard-5.json";
import shard6Raw from "../../public/data/bus-routes/shard-6.json";
import shard7Raw from "../../public/data/bus-routes/shard-7.json";
import railNetworkRaw from "../../public/data/rail-network.json";
import { hydrateBusNetwork } from "./bus-route-codec";
import type {
  BusCorridorsData,
  BusRouteManifest,
  BusRouteShard,
  RailNetworkData,
} from "./types";

const manifest = manifestRaw as unknown as BusRouteManifest;
const shards = [
  shard0Raw,
  shard1Raw,
  shard2Raw,
  shard3Raw,
  shard4Raw,
  shard5Raw,
  shard6Raw,
  shard7Raw,
] as unknown as BusRouteShard[];
const railNetworkData = railNetworkRaw as RailNetworkData;

let cachedCorridors: BusCorridorsData | null = null;

export function getBusManifest(): BusRouteManifest {
  return manifest;
}

export function getBusCorridorsData(): BusCorridorsData {
  if (!cachedCorridors) {
    cachedCorridors = hydrateBusNetwork(manifest, shards);
  }
  return cachedCorridors;
}

export function getDatasetSummary(): {
  railRoutes: number;
  railStations: number;
  busServices: number;
  busCorridors: number;
  busStops: number;
  probeStops: number;
} {
  return {
    railRoutes: railNetworkData.routes.length,
    railStations: railNetworkData.stations.length,
    busServices: manifest.serviceCount,
    busCorridors: manifest.routeCount,
    busStops: manifest.stopCount,
    probeStops: manifest.probeStops.length,
  };
}
