"use client";

import { useEffect, useMemo, useRef } from "react";
import {
  AttributionControl,
  Map as MapLibreMap,
  NavigationControl,
  setWorkerUrl,
} from "maplibre-gl";
import { MapLibreOverlay } from "@deck.gl/maplibre";
import { PathLayer, GeoJsonLayer, ScatterplotLayer } from "@deck.gl/layers";
import { SimpleMeshLayer } from "@deck.gl/mesh-layers";
import {
  PathStyleExtension,
  type PathStyleExtensionProps,
} from "@deck.gl/extensions";
import { BusMotionTracker } from "@/lib/bus-engine";
import { hydrateBusNetwork } from "@/lib/bus-route-codec";
import {
  applyMaquetteStyleFilter,
  getMapStyleForMode,
  type ThemeMode,
} from "@/lib/map-styles";
import { quantizeBbox } from "@/lib/polyline";
import { evaluateActiveTrains } from "@/lib/rail-engine";
import type {
  ActiveBus,
  ActiveTrain,
  ActiveVehicle,
  BusCorridorRoute,
  BusCorridorsData,
  BusLoad,
  BusRouteManifest,
  BusRouteShard,
  BusServiceSummary,
  LiveBusSnapshot,
  RailNetworkData,
  RailRoutePath,
  RailScheduleData,
  RailStation,
  RailTrackSegment,
} from "@/lib/types";
import {
  computeVehicleScaleMultiplier,
  getBusDimensions,
  getSharedVehicleMesh,
  getTrainCarDimensions,
  headingToDeckOrientation,
} from "@/lib/vehicle-meshes";
import { pickNearestVehicle } from "@/lib/vehicle-picker";

interface TransitMap3DProps {
  theme: ThemeMode;
  is3D: boolean;
  showRail: boolean;
  showBuses: boolean;
  serviceFilter: string | null;
  selectedVehicleId: string | null;
  followVehicleId: string | null;
  offlineBasemap: boolean;
  onOfflineBasemap: () => void;
  onServicesLoaded: (services: BusServiceSummary[]) => void;
  onSelectVehicle: (vehicle: ActiveVehicle | null) => void;
  onStopFollow: () => void;
  onTelemetryUpdate: (stats: {
    trainCount: number;
    busCount: number;
    busSource: "lta-live" | "demo";
    selectedVehicle: ActiveVehicle | null;
  }) => void;
}

interface TrainCarDatum {
  train: ActiveTrain;
  position: [number, number, number];
  headingDeg: number;
  isUnderground: boolean;
  color: [number, number, number, number];
}

interface BusDatum {
  bus: ActiveBus;
  position: [number, number, number];
  headingDeg: number;
  scale: [number, number, number];
  color: [number, number, number, number];
}

const SG_CENTER: [number, number] = [103.8198, 1.3521];
const SG_DEFAULT_ZOOM = 11.7;
const SG_3D_PITCH = 52;
const SG_BEARING = -10;
const SG_MAX_BOUNDS: [[number, number], [number, number]] = [
  [103.54, 1.15],
  [104.14, 1.5],
];

const BUS_POLL_INTERVAL_MS = 25_000;

function hexToRgba(hex: string, alpha = 255): [number, number, number, number] {
  const clean = hex.replace("#", "");
  const r = Number.parseInt(clean.slice(0, 2), 16) || 100;
  const g = Number.parseInt(clean.slice(2, 4), 16) || 116;
  const b = Number.parseInt(clean.slice(4, 6), 16) || 139;
  return [r, g, b, alpha];
}

function getBusColor(
  load: BusLoad,
  isSelected: boolean,
): [number, number, number, number] {
  if (isSelected) return [56, 189, 248, 255];
  if (load === "SEA") return [16, 185, 129, 245];
  if (load === "SDA") return [245, 158, 11, 245];
  if (load === "LSD") return [239, 68, 68, 245];
  return [20, 184, 166, 245];
}

export function TransitMap3D({
  theme,
  is3D,
  showRail,
  showBuses,
  serviceFilter,
  selectedVehicleId,
  followVehicleId,
  offlineBasemap,
  onOfflineBasemap,
  onServicesLoaded,
  onSelectVehicle,
  onStopFollow,
  onTelemetryUpdate,
}: TransitMap3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const overlayRef = useRef<MapLibreOverlay | null>(null);

  const railNetworkRef = useRef<RailNetworkData | null>(null);
  const railScheduleRef = useRef<RailScheduleData | null>(null);
  const busCorridorsRef = useRef<BusCorridorsData | null>(null);
  const busTrackerRef = useRef<BusMotionTracker | null>(null);
  const coastlineGeoRef = useRef<string | null>(null);
  const busSourceRef = useRef<"lta-live" | "demo">("demo");
  const latestTrainsRef = useRef<ActiveTrain[]>([]);
  const latestBusesRef = useRef<ActiveBus[]>([]);
  const pollNowRef = useRef<(() => Promise<void>) | null>(null);

  const propsRef = useRef({
    theme,
    is3D,
    showRail,
    showBuses,
    serviceFilter,
    selectedVehicleId,
    followVehicleId,
    offlineBasemap,
  });

  useEffect(() => {
    propsRef.current = {
      theme,
      is3D,
      showRail,
      showBuses,
      serviceFilter,
      selectedVehicleId,
      followVehicleId,
      offlineBasemap,
    };
  }, [
    theme,
    is3D,
    showRail,
    showBuses,
    serviceFilter,
    selectedVehicleId,
    followVehicleId,
    offlineBasemap,
  ]);

  const callbacksRef = useRef({
    onOfflineBasemap,
    onServicesLoaded,
    onSelectVehicle,
    onStopFollow,
    onTelemetryUpdate,
  });

  useEffect(() => {
    callbacksRef.current = {
      onOfflineBasemap,
      onServicesLoaded,
      onSelectVehicle,
      onStopFollow,
      onTelemetryUpdate,
    };
  }, [
    onOfflineBasemap,
    onServicesLoaded,
    onSelectVehicle,
    onStopFollow,
    onTelemetryUpdate,
  ]);

  const unitMesh = useMemo(() => getSharedVehicleMesh(), []);
  const dashExtension = useMemo(() => new PathStyleExtension({ dash: true }), []);

  // Load static geospatial + timetable + sharded bus route bundles once on mount
  useEffect(() => {
    let active = true;

    async function loadStaticData() {
      const [netRes, schedRes, manRes] = await Promise.all([
        fetch("/data/rail-network.json"),
        fetch("/data/rail-schedule.json"),
        fetch("/data/bus-routes/manifest.json"),
      ]);

      if (!active) return;

      if (netRes.ok) {
        railNetworkRef.current = (await netRes.json()) as RailNetworkData;
      }
      if (schedRes.ok) {
        railScheduleRef.current = (await schedRes.json()) as RailScheduleData;
      }
      if (manRes.ok) {
        const manifest = (await manRes.json()) as BusRouteManifest;
        if (!active) return;
        callbacksRef.current.onServicesLoaded(manifest.serviceIndex);

        const shardResponses = await Promise.all(
          Array.from({ length: manifest.shardCount }, (_, i) =>
            fetch(`/data/bus-routes/shard-${i}.json`).then((r) =>
              r.ok ? (r.json() as Promise<BusRouteShard>) : null,
            ),
          ),
        );
        if (!active) return;

        const shards = shardResponses.filter(
          (s): s is BusRouteShard => s !== null,
        );
        const corridors = hydrateBusNetwork(manifest, shards);
        busCorridorsRef.current = corridors;
        busTrackerRef.current = new BusMotionTracker(corridors);
        void pollNowRef.current?.();
      }
      coastlineGeoRef.current = "/data/sg-coastline.geojson";
    }

    loadStaticData().catch((err) => {
      console.error("Failed to load static transit assets:", err);
    });

    return () => {
      active = false;
    };
  }, []);

  // Mount MapLibre GL + deck.gl overlay + 60fps animation loop
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    setWorkerUrl("/maplibre-gl-worker.mjs");

    const map = new MapLibreMap({
      container: el,
      style: getMapStyleForMode(
        propsRef.current.theme,
        propsRef.current.offlineBasemap,
      ),
      center: SG_CENTER,
      zoom: SG_DEFAULT_ZOOM,
      pitch: propsRef.current.is3D ? SG_3D_PITCH : 0,
      bearing: propsRef.current.is3D ? SG_BEARING : 0,
      maxBounds: SG_MAX_BOUNDS,
      attributionControl: false,
    });

    map.addControl(
      new AttributionControl({ compact: true }),
      "bottom-right",
    );
    map.addControl(
      new NavigationControl({ showCompass: true, visualizePitch: true }),
      "top-right",
    );

    const overlay = new MapLibreOverlay({
      interleaved: false,
      pickingRadius: 14,
      layers: [],
    });
    map.addControl(overlay);

    const resolveVehicleAtPoint = (
      x: number,
      y: number,
      radiusPx: number,
    ): ActiveVehicle | null => {
      try {
        const picked = overlay.pickObject({ x, y, radius: Math.min(16, radiusPx) });
        const obj = picked?.object as Partial<TrainCarDatum & BusDatum> | undefined;
        if (obj?.train) return obj.train;
        if (obj?.bus) return obj.bus;
      } catch {
        // Fallback cleanly to deterministic screen-space picking
      }
      return pickNearestVehicle(
        x,
        y,
        latestTrainsRef.current,
        latestBusesRef.current,
        (lngLat) => map.project(lngLat),
        radiusPx,
      );
    };

    map.on("click", (e) => {
      const hit = resolveVehicleAtPoint(e.point.x, e.point.y, 24);
      callbacksRef.current.onSelectVehicle(hit);
    });

    let lastHoverCheckMs = 0;
    map.on("mousemove", (e) => {
      const now = performance.now();
      if (now - lastHoverCheckMs < 60) return;
      lastHoverCheckMs = now;
      const hit = pickNearestVehicle(
        e.point.x,
        e.point.y,
        latestTrainsRef.current,
        latestBusesRef.current,
        (lngLat) => map.project(lngLat),
        20,
      );
      map.getCanvas().style.cursor = hit ? "pointer" : "";
    });

    map.on("style.load", () => {
      applyMaquetteStyleFilter(map, propsRef.current.theme);
    });

    map.on("dragstart", () => {
      if (propsRef.current.followVehicleId) {
        callbacksRef.current.onStopFollow();
      }
    });

    map.on("error", (ev) => {
      const errObj = ev?.error as { name?: string } | undefined;
      if (errObj?.name === "AbortError") return;
      if (!propsRef.current.offlineBasemap && !map.isStyleLoaded()) {
        callbacksRef.current.onOfflineBasemap();
      }
    });

    mapRef.current = map;
    overlayRef.current = overlay;

    // 60fps WebGL render loop updating deck.gl directly without React state churn
    let rafId = 0;
    let lastTelemetryPushMs = 0;
    let prevFollowId: string | null = null;

    const frame = () => {
      const nowMs = Date.now();
      const {
        theme: curTheme,
        showRail: curShowRail,
        showBuses: curShowBuses,
        serviceFilter: curServiceFilter,
        selectedVehicleId: curSelectedId,
        followVehicleId: curFollowId,
        offlineBasemap: curOffline,
      } = propsRef.current;

      const isDark = curTheme === "dark";
      const zoom = map.getZoom();
      const scaleMult = computeVehicleScaleMultiplier(zoom);

      const railNetwork = railNetworkRef.current;
      const railSchedule = railScheduleRef.current;
      const busCorridors = busCorridorsRef.current;
      const busTracker = busTrackerRef.current;

      const activeTrains =
        curShowRail && railNetwork && railSchedule
          ? evaluateActiveTrains(railNetwork, railSchedule, nowMs, scaleMult)
          : [];

      const activeBuses =
        curShowBuses && busTracker
          ? busTracker.evaluateActiveBuses(nowMs, {
              serviceFilter: curServiceFilter,
            })
          : [];

      latestTrainsRef.current = activeTrains;
      latestBusesRef.current = activeBuses;

      let selectedVehicle: ActiveVehicle | null = null;
      if (curSelectedId) {
        selectedVehicle =
          activeTrains.find((t) => t.id === curSelectedId) ??
          activeBuses.find((b) => b.id === curSelectedId) ??
          null;
      }

      // Smooth Follow Camera
      if (curFollowId) {
        const target =
          activeTrains.find((t) => t.id === curFollowId) ??
          activeBuses.find((b) => b.id === curFollowId) ??
          null;

        if (target) {
          if (prevFollowId !== curFollowId) {
            prevFollowId = curFollowId;
            map.easeTo({
              center: [target.position[0], target.position[1]],
              zoom: Math.max(zoom, 15.1),
              pitch: propsRef.current.is3D ? 58 : 0,
              duration: 650,
            });
          } else {
            const center = map.getCenter();
            const nextLng =
              center.lng + (target.position[0] - center.lng) * 0.14;
            const nextLat =
              center.lat + (target.position[1] - center.lat) * 0.14;
            map.jumpTo({ center: [nextLng, nextLat] });
          }
        }
      } else {
        prevFollowId = null;
      }

      // Build ordered deck.gl layer stack
      const layers = [];

      // 1. Offline Singapore island base (only when CARTO tiles fail/offline)
      if (curOffline && coastlineGeoRef.current) {
        layers.push(
          new GeoJsonLayer({
            id: "sg-offline-land",
            data: coastlineGeoRef.current,
            filled: true,
            stroked: true,
            getFillColor: isDark ? [20, 29, 42, 240] : [248, 250, 252, 245],
            getLineColor: isDark ? [51, 65, 85, 160] : [203, 213, 225, 190],
            lineWidthMinPixels: 1,
            pickable: false,
          }),
        );
      }

      // 2. Filtered bus service route highlight ribbon (when searching 605 services)
      if (curServiceFilter && busCorridors) {
        const targetSvc = curServiceFilter.trim().toUpperCase();
        const matchingRoutes = busCorridors.routes.filter(
          (r) => r.serviceNo.toUpperCase() === targetSvc,
        );
        if (matchingRoutes.length > 0) {
          layers.push(
            new PathLayer<BusCorridorRoute>({
              id: "filtered-bus-service-route",
              data: matchingRoutes,
              getPath: (d) =>
                d.coords.map(
                  (c) => [c[0], c[1], 0.35] as [number, number, number],
                ),
              getColor: (d) =>
                d.direction === 2
                  ? [16, 185, 129, 200]
                  : [14, 165, 233, 200],
              getWidth: 14,
              widthUnits: "meters",
              widthMinPixels: 2.5,
              capRounded: true,
              jointRounded: true,
              pickable: false,
            }),
          );
        }
      }

      // 2b. Selected vehicle route highlight ribbon
      if (selectedVehicle) {
        if (selectedVehicle.mode === "bus" && busCorridors) {
          const route = busCorridors.routes.find(
            (r) => r.id === selectedVehicle.routeId,
          );
          if (route) {
            layers.push(
              new PathLayer<BusCorridorRoute>({
                id: "selected-bus-route",
                data: [route],
                getPath: (d) =>
                  d.coords.map(
                    (c) => [c[0], c[1], 0.4] as [number, number, number],
                  ),
                getColor: [14, 165, 233, 210],
                getWidth: 16,
                widthUnits: "meters",
                widthMinPixels: 3,
                capRounded: true,
                jointRounded: true,
                pickable: false,
              }),
            );
          }
        } else if (selectedVehicle.mode === "train" && railNetwork) {
          const route = railNetwork.routes.find(
            (r) => r.id === selectedVehicle.routeId,
          );
          if (route) {
            layers.push(
              new PathLayer<RailRoutePath>({
                id: "selected-rail-route",
                data: [route],
                getPath: (d) => d.coords,
                getColor: hexToRgba(route.color, 255),
                getWidth: 26,
                widthUnits: "meters",
                widthMinPixels: 4,
                capRounded: true,
                jointRounded: true,
                pickable: false,
              }),
            );
          }
        }
      }

      // 3. Rail infrastructure (underground dashed tunnels vs elevated viaducts + shadows)
      if (curShowRail && railNetwork) {
        const undergroundSegs = railNetwork.segments.filter(
          (s) => s.level === "underground",
        );
        const elevatedSegs = railNetwork.segments.filter(
          (s) => s.level !== "underground",
        );

        const lineColorMap = new Map<string, string>();
        for (const r of railNetwork.routes) {
          lineColorMap.set(r.line, r.color);
        }

        layers.push(
          new PathLayer<RailTrackSegment, PathStyleExtensionProps<RailTrackSegment>>({
            id: "rail-underground",
            data: undergroundSegs,
            getPath: (d) => d.coords,
            getColor: (d) =>
              hexToRgba(
                lineColorMap.get(d.line) ?? "#64748B",
                isDark ? 120 : 105,
              ),
            getWidth: 10,
            widthUnits: "meters",
            widthMinPixels: 1.8,
            getDashArray: [5, 3],
            dashJustified: true,
            extensions: [dashExtension],
            capRounded: true,
            jointRounded: true,
            pickable: false,
          }),
          new PathLayer<RailTrackSegment>({
            id: "rail-elevated-shadow",
            data: elevatedSegs,
            getPath: (d) =>
              d.coords.map((c) => [c[0], c[1], 0.3] as [number, number, number]),
            getColor: isDark ? [2, 6, 14, 150] : [15, 23, 42, 42],
            getWidth: 18,
            widthUnits: "meters",
            widthMinPixels: 2.5,
            capRounded: true,
            jointRounded: true,
            pickable: false,
          }),
          new PathLayer<RailTrackSegment>({
            id: "rail-elevated-viaduct",
            data: elevatedSegs,
            getPath: (d) => d.coords,
            getColor: (d) =>
              hexToRgba(lineColorMap.get(d.line) ?? "#64748B", 235),
            getWidth: 13,
            widthUnits: "meters",
            widthMinPixels: 2.2,
            capRounded: true,
            jointRounded: true,
            pickable: false,
          }),
          new ScatterplotLayer<RailStation>({
            id: "rail-stations",
            data: railNetwork.stations,
            getPosition: (d) => [
              d.lng,
              d.lat,
              d.level === "elevated" ? 14.3 : 1.0,
            ],
            getFillColor: (d) =>
              d.level === "elevated"
                ? isDark
                  ? [248, 250, 252, 235]
                  : [255, 255, 255, 245]
                : isDark
                  ? [226, 232, 240, 145]
                  : [255, 255, 255, 160],
            getLineColor: (d) =>
              hexToRgba(
                lineColorMap.get(d.line) ?? "#64748B",
                d.level === "elevated" ? 245 : 150,
              ),
            getRadius: (d) => (d.interchange ? 34 : 22),
            radiusUnits: "meters",
            radiusMinPixels: 2.2,
            radiusMaxPixels: 6.5,
            stroked: true,
            lineWidthMinPixels: 1.2,
            pickable: false,
          }),
        );
      }

      // 4. 3D MRT & LRT articulated train carriages
      if (curShowRail && activeTrains.length > 0) {
        const mrtCars: TrainCarDatum[] = [];
        const lrtCars: TrainCarDatum[] = [];

        for (const train of activeTrains) {
          const isSelected = train.id === curSelectedId;
          const baseColor = isSelected
            ? ([255, 255, 255, 255] as [number, number, number, number])
            : hexToRgba(train.color, 255);

          const isLrt =
            train.line === "BPLRT" ||
            train.line === "SKLRT" ||
            train.line === "PGLRT";

          for (const car of train.cars) {
            const underground = car.level === "underground";
            const datum: TrainCarDatum = {
              train,
              position: car.position,
              headingDeg: car.headingDeg,
              isUnderground: underground,
              color:
                underground && !isSelected
                  ? [baseColor[0], baseColor[1], baseColor[2], 165]
                  : baseColor,
            };
            if (isLrt) lrtCars.push(datum);
            else mrtCars.push(datum);
          }
        }

        if (mrtCars.length > 0) {
          const mrtScale = getTrainCarDimensions("NSL", scaleMult);
          layers.push(
            new SimpleMeshLayer<TrainCarDatum>({
              id: "mrt-train-cars",
              data: mrtCars,
              mesh: unitMesh,
              getPosition: (d) => d.position,
              getOrientation: (d) => headingToDeckOrientation(d.headingDeg),
              getScale: mrtScale,
              getColor: (d) => d.color,
              material: {
                ambient: 0.55,
                diffuse: 0.65,
                shininess: 32,
              },
              pickable: true,
            }),
          );
        }

        if (lrtCars.length > 0) {
          const lrtScale = getTrainCarDimensions("BPLRT", scaleMult);
          layers.push(
            new SimpleMeshLayer<TrainCarDatum>({
              id: "lrt-train-cars",
              data: lrtCars,
              mesh: unitMesh,
              getPosition: (d) => d.position,
              getOrientation: (d) => headingToDeckOrientation(d.headingDeg),
              getScale: lrtScale,
              getColor: (d) => d.color,
              material: {
                ambient: 0.55,
                diffuse: 0.65,
                shininess: 24,
              },
              pickable: true,
            }),
          );
        }
      }

      // 5. 3D Road-snapped buses (SD, DD, BD)
      if (curShowBuses && activeBuses.length > 0) {
        const busData: BusDatum[] = activeBuses.map((bus) => ({
          bus,
          position: bus.position,
          headingDeg: bus.headingDeg,
          scale: getBusDimensions(bus.busType, scaleMult),
          color: getBusColor(bus.load, bus.id === curSelectedId),
        }));

        layers.push(
          new SimpleMeshLayer<BusDatum>({
            id: "live-buses-3d",
            data: busData,
            mesh: unitMesh,
            getPosition: (d) => d.position,
            getOrientation: (d) => headingToDeckOrientation(d.headingDeg),
            getScale: (d) => d.scale,
            getColor: (d) => d.color,
            material: {
              ambient: 0.58,
              diffuse: 0.62,
              shininess: 28,
            },
            pickable: true,
          }),
        );
      }

      overlay.setProps({ layers });

      // Throttled HUD + inspector telemetry sync (~800ms)
      if (nowMs - lastTelemetryPushMs >= 800) {
        lastTelemetryPushMs = nowMs;
        callbacksRef.current.onTelemetryUpdate({
          trainCount: activeTrains.length,
          busCount: activeBuses.length,
          busSource: busSourceRef.current,
          selectedVehicle,
        });
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    // Periodic viewport-scoped bus polling (>=25s, paused when tab hidden)
    let pollTimer: number | null = null;
    let moveTimer: number | null = null;

    const pollBuses = async () => {
      if (document.visibilityState !== "visible") return;
      if (!propsRef.current.showBuses) return;
      try {
        const b = map.getBounds();
        const zoomInt = Math.floor(map.getZoom());
        const curSvc = propsRef.current.serviceFilter?.trim() || null;
        const params = new URLSearchParams({
          zoom: String(zoomInt),
        });
        if (curSvc) {
          params.set("services", curSvc);
        } else {
          params.set(
            "bbox",
            quantizeBbox(
              b.getWest(),
              b.getSouth(),
              b.getEast(),
              b.getNorth(),
            ),
          );
        }
        const res = await fetch(`/api/buses/live?${params.toString()}`);
        if (!res.ok) return;
        const snapshot = (await res.json()) as LiveBusSnapshot;
        busSourceRef.current = snapshot.source;
        busTrackerRef.current?.ingestSnapshot(snapshot, Date.now());
      } catch {
        // Non-fatal network blip; keep interpolating existing tracked buses
      }
    };

    pollNowRef.current = pollBuses;

    // Wait briefly for sharded bus routes to initialize, then trigger initial poll
    const bootTimer = window.setTimeout(() => {
      void pollBuses();
    }, 350);

    pollTimer = window.setInterval(() => {
      void pollBuses();
    }, BUS_POLL_INTERVAL_MS);

    const handleMoveEnd = () => {
      if (moveTimer !== null) window.clearTimeout(moveTimer);
      moveTimer = window.setTimeout(() => {
        void pollBuses();
      }, 900);
    };
    map.on("moveend", handleMoveEnd);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void pollBuses();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      pollNowRef.current = null;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(bootTimer);
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (moveTimer !== null) window.clearTimeout(moveTimer);
      map.off("moveend", handleMoveEnd);
      document.removeEventListener("visibilitychange", handleVisibility);
      try {
        map.removeControl(overlay);
      } catch {
        // Ignore cleanup errors
      }
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
  }, [dashExtension, unitMesh]);

  // Sync theme & offline basemap changes without remounting MapLibre
  const appliedStyleKeyRef = useRef<string>(`${theme}:${offlineBasemap}`);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const nextKey = `${theme}:${offlineBasemap}`;
    if (appliedStyleKeyRef.current === nextKey) return;
    appliedStyleKeyRef.current = nextKey;
    map.setStyle(getMapStyleForMode(theme, offlineBasemap));
  }, [theme, offlineBasemap]);

  // Sync 2D/3D pitch toggle smoothly
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({
      pitch: is3D ? SG_3D_PITCH : 0,
      bearing: is3D ? SG_BEARING : 0,
      duration: 500,
    });
  }, [is3D]);

  // Poll immediately and fit camera bounds when filtering to a bus service
  useEffect(() => {
    void pollNowRef.current?.();
    const map = mapRef.current;
    const corridors = busCorridorsRef.current;
    if (!map || !corridors || !serviceFilter) return;

    const targetSvc = serviceFilter.trim().toUpperCase();
    const matchingRoutes = corridors.routes.filter(
      (r) => r.serviceNo.toUpperCase() === targetSvc,
    );
    if (matchingRoutes.length === 0) return;

    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    for (const r of matchingRoutes) {
      for (const [lng, lat] of r.coords) {
        if (lng < minLng) minLng = lng;
        if (lat < minLat) minLat = lat;
        if (lng > maxLng) maxLng = lng;
        if (lat > maxLat) maxLat = lat;
      }
    }

    if (Number.isFinite(minLng) && Number.isFinite(maxLng)) {
      map.fitBounds(
        [
          [minLng, minLat],
          [maxLng, maxLat],
        ],
        { padding: 72, maxZoom: 14.8, duration: 700 },
      );
    }
  }, [serviceFilter]);

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full bg-slate-200 dark:bg-[#091018]"
      aria-label="Interactive 3D Singapore transit map"
    />
  );
}
