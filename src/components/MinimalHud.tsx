"use client";

import { Bus, Layers, Moon, Sun, TrainFront } from "lucide-react";
import type { ThemeMode } from "@/lib/map-styles";

interface MinimalHudProps {
  theme: ThemeMode;
  is3D: boolean;
  showRail: boolean;
  showBuses: boolean;
  trainCount: number;
  busCount: number;
  busSource: "lta-live" | "demo";
  offlineBasemap: boolean;
  onToggleRail: () => void;
  onToggleBuses: () => void;
  onToggle3D: () => void;
  onToggleTheme: () => void;
}

export function MinimalHud({
  theme,
  is3D,
  showRail,
  showBuses,
  trainCount,
  busCount,
  busSource,
  offlineBasemap,
  onToggleRail,
  onToggleBuses,
  onToggle3D,
  onToggleTheme,
}: MinimalHudProps) {
  const isLive = busSource === "lta-live";

  return (
    <header className="pointer-events-none fixed top-4 left-4 z-20 flex max-w-[calc(100vw-5rem)] flex-col gap-2">
      <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200/80 bg-white/85 px-3.5 py-2 shadow-lg shadow-slate-900/5 backdrop-blur-md dark:border-slate-800/80 dark:bg-slate-950/80 dark:shadow-black/40">
        <div className="flex items-center gap-2 pr-1">
          <span
            className={`inline-block h-2 w-2 rounded-full ${
              isLive
                ? "animate-pulse bg-emerald-500"
                : "bg-amber-500"
            }`}
            title={
              isLive
                ? "Live LTA DataMall Bus GPS + SGT Rail Schedule"
                : "Simulated Corridor Buses + Live SGT Rail Schedule"
            }
          />
          <h1 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            SG Transit 3D
          </h1>
          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-slate-600 dark:bg-slate-800/90 dark:text-slate-300">
            {isLive ? "LTA Live" : "Demo Bus"}
          </span>
        </div>

        <div className="hidden h-4 w-px bg-slate-200 dark:bg-slate-800 sm:block" />

        <div className="flex items-center gap-3 px-1 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
          <span title="Active MRT & LRT trains on tracks">
            <strong className="font-semibold text-slate-900 dark:text-white">
              {trainCount}
            </strong>{" "}
            trains
          </span>
          <span title="Active buses tracked in view">
            <strong className="font-semibold text-slate-900 dark:text-white">
              {busCount}
            </strong>{" "}
            buses
          </span>
        </div>

        <div className="hidden h-4 w-px bg-slate-200 dark:bg-slate-800 sm:block" />

        <nav
          aria-label="Map layer controls"
          className="flex items-center gap-1.5"
        >
          <button
            id="toggle-rail"
            type="button"
            onClick={onToggleRail}
            aria-pressed={showRail}
            className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-medium transition ${
              showRail
                ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
            }`}
          >
            <TrainFront className="h-3.5 w-3.5" />
            <span>MRT/LRT</span>
          </button>

          <button
            id="toggle-buses"
            type="button"
            onClick={onToggleBuses}
            aria-pressed={showBuses}
            className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-medium transition ${
              showBuses
                ? "bg-emerald-600 text-white dark:bg-emerald-500 dark:text-slate-950"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
            }`}
          >
            <Bus className="h-3.5 w-3.5" />
            <span>Buses</span>
          </button>

          <button
            id="toggle-pitch"
            type="button"
            onClick={onToggle3D}
            aria-pressed={is3D}
            title="Switch between 3D tilted maquette and 2D top-down view"
            className="inline-flex items-center gap-1 rounded-xl bg-slate-100 px-2.5 py-1 font-mono text-xs font-medium text-slate-700 transition hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Layers className="h-3.5 w-3.5" />
            <span>{is3D ? "3D" : "2D"}</span>
          </button>

          <button
            id="toggle-theme"
            type="button"
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            className="inline-flex items-center justify-center rounded-xl bg-slate-100 p-1.5 text-slate-700 transition hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {theme === "dark" ? (
              <Sun className="h-3.5 w-3.5" />
            ) : (
              <Moon className="h-3.5 w-3.5" />
            )}
          </button>
        </nav>
      </div>

      {offlineBasemap && (
        <div className="pointer-events-auto w-fit rounded-xl border border-amber-300/60 bg-amber-50/90 px-3 py-1 text-[11px] font-medium text-amber-800 backdrop-blur dark:border-amber-700/60 dark:bg-amber-950/80 dark:text-amber-200">
          Offline maquette basemap active (external map tiles unavailable)
        </div>
      )}
    </header>
  );
}
