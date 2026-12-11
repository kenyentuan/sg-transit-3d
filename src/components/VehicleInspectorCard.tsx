"use client";

import {
  ArrowRight,
  Bus,
  Navigation,
  TrainFront,
  X,
} from "lucide-react";
import type { ActiveVehicle, BusLoad, BusType } from "@/lib/types";

interface VehicleInspectorCardProps {
  vehicle: ActiveVehicle | null;
  isFollowing: boolean;
  onToggleFollow: () => void;
  onClose: () => void;
}

function formatEta(minutes: number | null): string {
  if (minutes === null) return "—";
  if (minutes <= 0) return "Arr";
  return `${minutes} min`;
}

function getLoadMeta(load: BusLoad): {
  label: string;
  classes: string;
} {
  if (load === "SEA") {
    return {
      label: "Seats Available",
      classes:
        "bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/30 dark:text-emerald-300",
    };
  }
  if (load === "SDA") {
    return {
      label: "Standing Available",
      classes:
        "bg-amber-500/15 text-amber-700 ring-1 ring-amber-500/30 dark:text-amber-300",
    };
  }
  if (load === "LSD") {
    return {
      label: "Limited Standing",
      classes:
        "bg-rose-500/15 text-rose-700 ring-1 ring-rose-500/30 dark:text-rose-300",
    };
  }
  return {
    label: "Load Unknown",
    classes:
      "bg-slate-500/15 text-slate-600 ring-1 ring-slate-500/20 dark:text-slate-300",
  };
}

function getDeckLabel(type: BusType): string {
  if (type === "DD") return "Double Deck";
  if (type === "BD") return "Bendy (Articulated)";
  return "Single Deck";
}

export function VehicleInspectorCard({
  vehicle,
  isFollowing,
  onToggleFollow,
  onClose,
}: VehicleInspectorCardProps) {
  if (!vehicle) return null;

  const isTrain = vehicle.mode === "train";
  const loadMeta = !isTrain ? getLoadMeta(vehicle.load) : null;

  return (
    <aside
      aria-label="Selected vehicle telemetry"
      className="fixed bottom-4 left-4 z-20 w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-slate-200/85 bg-white/90 p-4 shadow-xl shadow-slate-900/10 backdrop-blur-md dark:border-slate-800/85 dark:bg-slate-950/88 dark:shadow-black/50"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            className="inline-flex min-w-[3rem] items-center justify-center gap-1 rounded-xl px-2.5 py-1 font-mono text-xs font-bold text-white shadow-sm"
            style={{ backgroundColor: vehicle.color }}
          >
            {isTrain ? (
              <TrainFront className="h-3.5 w-3.5" />
            ) : (
              <Bus className="h-3.5 w-3.5" />
            )}
            <span>{vehicle.label}</span>
          </span>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <span>{vehicle.operator}</span>
              <span className="text-slate-400">·</span>
              <span className="font-mono text-[11px] font-medium uppercase text-slate-500 dark:text-slate-400">
                {vehicle.source === "lta-live"
                  ? "Live GPS"
                  : vehicle.source === "lta-gtfs"
                    ? "GTFS Live"
                    : vehicle.mode === "train"
                      ? "SGT Schedule"
                      : "Demo Corridor"}
              </span>
            </div>
            <p className="truncate text-xs text-slate-600 dark:text-slate-400">
              {isTrain
                ? `${vehicle.carCount}-Car ${vehicle.level === "elevated" ? "Viaduct" : "Subway"}`
                : getDeckLabel(vehicle.busType)}
            </p>
          </div>
        </div>

        <button
          id="close-inspector-btn"
          type="button"
          onClick={onClose}
          aria-label="Close vehicle inspector"
          className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3 flex items-center gap-1.5 rounded-xl bg-slate-100/80 px-3 py-2 text-xs text-slate-700 dark:bg-slate-900/80 dark:text-slate-200">
        <span className="truncate font-medium">{vehicle.originName}</span>
        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        <span className="truncate font-semibold">{vehicle.destinationName}</span>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2">
        <div className="col-span-2 rounded-xl border border-slate-200/70 px-2.5 py-2 dark:border-slate-800/80">
          <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
            Next Stop
          </div>
          <div className="mt-0.5 flex items-baseline justify-between gap-2">
            <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
              {vehicle.nextStopName}
            </span>
            <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {formatEta(vehicle.etaMinutes)}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/70 px-2.5 py-2 dark:border-slate-800/80">
          <div className="flex items-center justify-between gap-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
            <span>Speed</span>
            {!isTrain && vehicle.atStop && (
              <span className="rounded bg-emerald-500/15 px-1 py-0.5 text-[9px] font-semibold text-emerald-700 dark:text-emerald-300">
                At Stop
              </span>
            )}
          </div>
          <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {vehicle.speedKmh}{" "}
            <span className="text-[10px] font-normal text-slate-500">km/h</span>
          </div>
        </div>
      </div>

      {loadMeta && (
        <div className="mt-2.5 flex items-center justify-between gap-2">
          <span
            className={`inline-flex items-center rounded-lg px-2 py-0.5 text-[11px] font-medium ${loadMeta.classes}`}
          >
            {loadMeta.label}
          </span>
          {!isTrain && vehicle.feature === "WAB" && (
            <span className="font-mono text-[10px] font-medium uppercase text-slate-500 dark:text-slate-400">
              WAB Accessible
            </span>
          )}
        </div>
      )}

      <button
        id="follow-vehicle-btn"
        type="button"
        onClick={onToggleFollow}
        aria-pressed={isFollowing}
        className={`mt-3 flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition ${
          isFollowing
            ? "bg-sky-600 text-white shadow-sm hover:bg-sky-500 dark:bg-sky-500 dark:text-slate-950"
            : "bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white"
        }`}
      >
        <Navigation className="h-3.5 w-3.5" />
        <span>
          {isFollowing ? "Following (Drag map to exit)" : "Follow Camera"}
        </span>
      </button>
    </aside>
  );
}
