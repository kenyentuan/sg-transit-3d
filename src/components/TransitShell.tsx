"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { MinimalHud } from "@/components/MinimalHud";
import { TransitMap3D } from "@/components/TransitMap3D";
import { VehicleInspectorCard } from "@/components/VehicleInspectorCard";
import type { ThemeMode } from "@/lib/map-styles";
import type { ActiveVehicle, BusServiceSummary } from "@/lib/types";

const THEME_STORAGE_KEY = "sg-transit-3d-theme";
const themeListeners = new Set<() => void>();

function subscribeTheme(listener: () => void): () => void {
  themeListeners.add(listener);
  return () => {
    themeListeners.delete(listener);
  };
}

function getThemeSnapshot(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    // Ignore storage errors
  }
  return "dark";
}

function getThemeServerSnapshot(): ThemeMode {
  return "dark";
}

export function TransitShell() {
  const theme = useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getThemeServerSnapshot,
  );

  const [is3D, setIs3D] = useState(true);
  const [showRail, setShowRail] = useState(true);
  const [showBuses, setShowBuses] = useState(true);
  const [offlineBasemap, setOfflineBasemap] = useState(false);

  const [busServices, setBusServices] = useState<BusServiceSummary[]>([]);
  const [serviceFilter, setServiceFilter] = useState<string | null>(null);

  const [selectedVehicle, setSelectedVehicle] = useState<ActiveVehicle | null>(
    null,
  );
  const [followVehicleId, setFollowVehicleId] = useState<string | null>(null);

  const [stats, setStats] = useState<{
    trainCount: number;
    busCount: number;
    busSource: "lta-live" | "demo";
  }>({
    trainCount: 0,
    busCount: 0,
    busSource: "demo",
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  }, [theme]);

  const handleToggleTheme = useCallback(() => {
    const next: ThemeMode = getThemeSnapshot() === "dark" ? "light" : "dark";
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage write errors
    }
    for (const listener of themeListeners) {
      listener();
    }
  }, []);

  const handleToggleRail = useCallback(() => {
    setShowRail((prev) => {
      const next = !prev;
      if (!next && selectedVehicle?.mode === "train") {
        setSelectedVehicle(null);
        setFollowVehicleId(null);
      }
      return next;
    });
  }, [selectedVehicle]);

  const handleToggleBuses = useCallback(() => {
    setShowBuses((prev) => {
      const next = !prev;
      if (!next && selectedVehicle?.mode === "bus") {
        setSelectedVehicle(null);
        setFollowVehicleId(null);
      }
      return next;
    });
  }, [selectedVehicle]);

  const handleSelectServiceFilter = useCallback(
    (nextService: string | null) => {
      const normalized = nextService?.trim() || null;
      setServiceFilter(normalized);
      if (normalized) {
        setShowBuses(true);
        if (
          selectedVehicle?.mode === "bus" &&
          selectedVehicle.serviceNo.toUpperCase() !== normalized.toUpperCase()
        ) {
          setSelectedVehicle(null);
          setFollowVehicleId(null);
        }
      }
    },
    [selectedVehicle],
  );

  const handleSelectVehicle = useCallback(
    (vehicle: ActiveVehicle | null) => {
      setSelectedVehicle(vehicle);
      if (!vehicle) {
        setFollowVehicleId(null);
      } else if (followVehicleId && followVehicleId !== vehicle.id) {
        setFollowVehicleId(vehicle.id);
      }
    },
    [followVehicleId],
  );

  const handleToggleFollow = useCallback(() => {
    if (!selectedVehicle) return;
    setFollowVehicleId((prev) =>
      prev === selectedVehicle.id ? null : selectedVehicle.id,
    );
  }, [selectedVehicle]);

  const handleTelemetryUpdate = useCallback(
    (next: {
      trainCount: number;
      busCount: number;
      busSource: "lta-live" | "demo";
      selectedVehicle: ActiveVehicle | null;
    }) => {
      setStats({
        trainCount: next.trainCount,
        busCount: next.busCount,
        busSource: next.busSource,
      });
      if (next.selectedVehicle) {
        setSelectedVehicle(next.selectedVehicle);
      }
    },
    [],
  );

  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-slate-200 dark:bg-[#091018]">
      <TransitMap3D
        theme={theme}
        is3D={is3D}
        showRail={showRail}
        showBuses={showBuses}
        serviceFilter={serviceFilter}
        selectedVehicleId={selectedVehicle?.id ?? null}
        followVehicleId={followVehicleId}
        offlineBasemap={offlineBasemap}
        onOfflineBasemap={() => setOfflineBasemap(true)}
        onServicesLoaded={setBusServices}
        onSelectVehicle={handleSelectVehicle}
        onStopFollow={() => setFollowVehicleId(null)}
        onTelemetryUpdate={handleTelemetryUpdate}
      />

      <MinimalHud
        theme={theme}
        is3D={is3D}
        showRail={showRail}
        showBuses={showBuses}
        trainCount={stats.trainCount}
        busCount={stats.busCount}
        busSource={stats.busSource}
        offlineBasemap={offlineBasemap}
        busServices={busServices}
        serviceFilter={serviceFilter}
        onSelectServiceFilter={handleSelectServiceFilter}
        onToggleRail={handleToggleRail}
        onToggleBuses={handleToggleBuses}
        onToggle3D={() => setIs3D((prev) => !prev)}
        onToggleTheme={handleToggleTheme}
      />

      <VehicleInspectorCard
        vehicle={selectedVehicle}
        isFollowing={
          Boolean(selectedVehicle) && followVehicleId === selectedVehicle?.id
        }
        onToggleFollow={handleToggleFollow}
        onClose={() => {
          setSelectedVehicle(null);
          setFollowVehicleId(null);
        }}
      />
    </main>
  );
}
