export type RailLineCode =
  | "NSL"
  | "EWL"
  | "CGL"
  | "NEL"
  | "CCL"
  | "DTL"
  | "TEL"
  | "BPLRT"
  | "SKLRT"
  | "PGLRT";

export type TrackLevel = "elevated" | "surface" | "underground";

export interface RailStation {
  code: string;
  name: string;
  line: RailLineCode;
  lng: number;
  lat: number;
  level: TrackLevel;
  distanceMeters: number;
  interchange?: boolean;
}

export interface RailTrackSegment {
  line: RailLineCode;
  level: TrackLevel;
  coords: [number, number, number][];
}

export interface RailRoutePath {
  id: string;
  line: RailLineCode;
  name: string;
  color: string;
  isLoop: boolean;
  carCount: number;
  coords: [number, number, number][];
  cumDist: number[];
  levels: TrackLevel[];
  stations: RailStation[];
}

export interface RailNetworkData {
  generatedAt: string;
  source: string;
  routes: RailRoutePath[];
  segments: RailTrackSegment[];
  stations: RailStation[];
}

export type ServiceDayType = "weekday" | "saturday" | "sunday";

export interface RailTripSchedule {
  tripId: string;
  routeId: string;
  line: RailLineCode;
  direction: 0 | 1;
  originName: string;
  destinationName: string;
  operator: "SMRT" | "SBST";
  /** Departure time in seconds since SGT midnight (used with stopTimeTemplates when stopTimesSec is omitted). */
  departureSec?: number;
  /** Seconds since SGT midnight; values >= 86400 represent post-midnight continuation. */
  stopTimesSec?: number[];
  /** Optional per-trip cumulative distances; defaults to schedule.stopDistanceTemplates[`${routeId}:${direction}`]. */
  stopDistances?: number[];
}

export interface RailScheduleData {
  generatedAt: string;
  source: "lta-gtfs" | "schedule-fallback";
  stopDistanceTemplates?: Record<string, number[]>;
  stopTimeTemplates?: Record<string, number[]>;
  schedules: Record<ServiceDayType, RailTripSchedule[]>;
}

export interface BusStopRecord {
  code: string;
  description: string;
  roadName: string;
  lat: number;
  lng: number;
}

export type BusLoad = "SEA" | "SDA" | "LSD" | "";
export type BusType = "SD" | "DD" | "BD" | "";
export type BusFeature = "WAB" | "";

export type BusServiceCategory =
  | "TRUNK"
  | "FEEDER"
  | "EXPRESS"
  | "CITYDIRECT"
  | "OTHER";

export interface BusCorridorStop {
  code: string;
  name: string;
  lng: number;
  lat: number;
  distanceMeters: number;
  visitNumber?: 1 | 2;
}

export interface BusCorridorRoute {
  id: string;
  serviceNo: string;
  direction: 1 | 2;
  operator: string;
  category?: BusServiceCategory;
  isLoop?: boolean;
  originName: string;
  destinationName: string;
  color: string;
  coords: [number, number][];
  cumDist: number[];
  stops: BusCorridorStop[];
}

export interface BusCorridorProbeStop {
  code: string;
  name: string;
  lng: number;
  lat: number;
  services: string[];
}

export interface BusCorridorsData {
  generatedAt: string;
  source: string;
  routes: BusCorridorRoute[];
  probeStops: BusCorridorProbeStop[];
}

export interface BusServiceSummary {
  serviceNo: string;
  operator: string;
  category: BusServiceCategory;
  isLoop: boolean;
  name: string;
  shard: number;
  routeIds: string[];
}

export interface CompactBusRoute {
  id: string;
  n: string;
  d: 1 | 2;
  op: string;
  cat: BusServiceCategory;
  loop: boolean;
  o: string;
  dst: string;
  c: number[];
  s: string[];
  sd: number[];
  sv?: number[];
}

export interface BusRouteShard {
  shard: number;
  routes: CompactBusRoute[];
}

export interface BusRouteManifest {
  version: 2;
  generatedAt: string;
  source: string;
  shardCount: number;
  serviceCount: number;
  routeCount: number;
  stopCount: number;
  stops: Record<string, [number, number, string]>;
  serviceIndex: BusServiceSummary[];
  probeStops: BusCorridorProbeStop[];
}

export interface LiveBusObservation {
  id: string;
  serviceNo: string;
  direction?: 1 | 2;
  operator: string;
  originCode: string;
  destinationCode: string;
  originName: string;
  destinationName: string;
  probeStopCode: string;
  probeStopName: string;
  estimatedArrival: string;
  lat: number;
  lng: number;
  load: BusLoad;
  type: BusType;
  feature: BusFeature;
  monitored: boolean;
  visitNumber: string;
  source: "lta-live" | "demo";
  routeId?: string;
  distanceMeters?: number;
}

export interface LiveBusSnapshot {
  fetchedAt: string;
  source: "lta-live" | "demo";
  polledStops: number;
  buses: LiveBusObservation[];
  warning?: string;
}

export interface ActiveTrainCar {
  position: [number, number, number];
  headingDeg: number;
  level: TrackLevel;
}

export interface ActiveTrain {
  id: string;
  mode: "train";
  label: string;
  line: RailLineCode;
  routeId: string;
  color: string;
  operator: "SMRT" | "SBST";
  originName: string;
  destinationName: string;
  nextStopName: string;
  etaMinutes: number | null;
  position: [number, number, number];
  headingDeg: number;
  speedKmh: number;
  level: TrackLevel;
  carCount: number;
  cars: ActiveTrainCar[];
  source: "lta-gtfs" | "schedule-fallback";
}

export interface ActiveBus {
  id: string;
  mode: "bus";
  label: string;
  serviceNo: string;
  direction: 1 | 2;
  routeId: string;
  color: string;
  operator: string;
  originName: string;
  destinationName: string;
  nextStopName: string;
  etaMinutes: number | null;
  position: [number, number, number];
  headingDeg: number;
  speedKmh: number;
  atStop?: boolean;
  busType: BusType;
  load: BusLoad;
  feature: BusFeature;
  monitored: boolean;
  source: "lta-live" | "demo";
}

export type ActiveVehicle = ActiveTrain | ActiveBus;

export interface LtaNextBusRaw {
  OriginCode?: string;
  DestinationCode?: string;
  EstimatedArrival?: string;
  Latitude?: string;
  Longitude?: string;
  VisitNumber?: string;
  Load?: string;
  Feature?: string;
  Type?: string;
  Monitored?: number;
}

export interface LtaBusServiceRaw {
  ServiceNo?: string;
  Operator?: string;
  NextBus?: LtaNextBusRaw | null;
  NextBus2?: LtaNextBusRaw | null;
  NextBus3?: LtaNextBusRaw | null;
}

export interface LtaBusArrivalResponse {
  BusStopCode?: string;
  Services?: LtaBusServiceRaw[];
}
