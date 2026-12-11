"use client";

import { useMemo, useRef, useState } from "react";
import { Bus, Layers, Moon, Search, Sun, TrainFront, X } from "lucide-react";
import type { ThemeMode } from "@/lib/map-styles";
import type { BusServiceSummary } from "@/lib/types";

interface MinimalHudProps {
  theme: ThemeMode;
  is3D: boolean;
  showRail: boolean;
  showBuses: boolean;
  trainCount: number;
  busCount: number;
  busSource: "lta-live" | "demo";
  offlineBasemap: boolean;
  busServices: BusServiceSummary[];
  serviceFilter: string | null;
  onSelectServiceFilter: (serviceNo: string | null) => void;
  onToggleRail: () => void;
  onToggleBuses: () => void;
  onToggle3D: () => void;
  onToggleTheme: () => void;
}

const FEATURED_SERVICES = ["190", "36", "80", "11", "972", "2"];

export function MinimalHud({
  theme,
  is3D,
  showRail,
  showBuses,
  trainCount,
  busCount,
  busSource,
  offlineBasemap,
  busServices,
  serviceFilter,
  onSelectServiceFilter,
  onToggleRail,
  onToggleBuses,
  onToggle3D,
  onToggleTheme,
}: MinimalHudProps) {
  const isLive = busSource === "lta-live";
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  const matches = useMemo(() => {
    if (busServices.length === 0) return [];
    const q = query.trim().toUpperCase();
    if (!q) {
      const featured: BusServiceSummary[] = [];
      const seen = new Set<string>();
      for (const no of FEATURED_SERVICES) {
        const hit = busServices.find((s) => s.serviceNo.toUpperCase() === no);
        if (hit && !seen.has(hit.serviceNo)) {
          featured.push(hit);
          seen.add(hit.serviceNo);
        }
      }
      for (const s of busServices) {
        if (featured.length >= 6) break;
        if (!seen.has(s.serviceNo)) {
          featured.push(s);
          seen.add(s.serviceNo);
        }
      }
      return featured.slice(0, 6);
    }

    const exact: BusServiceSummary[] = [];
    const prefix: BusServiceSummary[] = [];
    const substr: BusServiceSummary[] = [];

    for (const s of busServices) {
      const no = s.serviceNo.toUpperCase();
      if (no === q) {
        exact.push(s);
      } else if (no.startsWith(q)) {
        prefix.push(s);
      } else if (no.includes(q) || s.name.toUpperCase().includes(q)) {
        substr.push(s);
      }
    }

    return [...exact, ...prefix, ...substr].slice(0, 6);
  }, [busServices, query]);

  const handleOpenSearch = () => {
    setSearchOpen((prev) => {
      const next = !prev;
      if (next) {
        window.setTimeout(() => inputRef.current?.focus(), 10);
      } else {
        setQuery("");
      }
      return next;
    });
  };

  const handleChooseService = (serviceNo: string) => {
    onSelectServiceFilter(serviceNo);
    setSearchOpen(false);
    setQuery("");
  };

  return (
    <header className="pointer-events-none fixed top-4 left-4 z-20 flex max-w-[calc(100vw-5rem)] flex-col gap-2">
      <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200/80 bg-white/85 px-3.5 py-2 shadow-lg shadow-slate-900/5 backdrop-blur-md dark:border-slate-800/80 dark:bg-slate-950/80 dark:shadow-black/40">
        <div className="flex items-center gap-2 pr-1">
          <span
            className={`inline-block h-2 w-2 rounded-full ${
              isLive ? "animate-pulse bg-emerald-500" : "bg-amber-500"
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
          className="flex flex-wrap items-center gap-1.5"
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
            id="toggle-service-search"
            type="button"
            onClick={handleOpenSearch}
            aria-expanded={searchOpen}
            aria-label="Search Singapore bus services"
            title="Search & filter any of the 605 bus services"
            className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium transition ${
              searchOpen || serviceFilter
                ? "bg-sky-600 text-white dark:bg-sky-500 dark:text-slate-950"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Route</span>
          </button>

          {serviceFilter && (
            <button
              id="clear-service-filter"
              type="button"
              onClick={() => onSelectServiceFilter(null)}
              aria-label={`Clear filter for bus ${serviceFilter}`}
              title="Clear bus service filter"
              className="inline-flex items-center gap-1 rounded-xl border border-sky-500/40 bg-sky-500/15 px-2 py-1 font-mono text-xs font-semibold text-sky-700 transition hover:bg-sky-500/25 dark:text-sky-300"
            >
              <span>Bus {serviceFilter}</span>
              <X className="h-3 w-3" />
            </button>
          )}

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

      {searchOpen && (
        <div className="pointer-events-auto w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-slate-200/85 bg-white/95 p-2 shadow-xl shadow-slate-900/10 backdrop-blur-md dark:border-slate-800/85 dark:bg-slate-950/92 dark:shadow-black/50">
          <div className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/90 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-900/80">
            <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <input
              id="bus-service-search"
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  if (query) {
                    setQuery("");
                  } else {
                    setSearchOpen(false);
                  }
                } else if (e.key === "Enter" && matches.length > 0) {
                  e.preventDefault();
                  handleChooseService(matches[0].serviceNo);
                }
              }}
              aria-label="Filter bus service"
              placeholder={`Bus e.g. 190 (${busServices.length || 605} services)`}
              className="w-full bg-transparent text-xs font-medium text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search query"
                className="rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {matches.length > 0 ? (
            <ul
              role="listbox"
              aria-label="Matching bus services"
              className="mt-1.5 flex max-h-56 flex-col gap-0.5 overflow-y-auto"
            >
              {matches.map((svc) => (
                <li key={svc.serviceNo}>
                  <button
                    type="button"
                    onClick={() => handleChooseService(svc.serviceNo)}
                    className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition hover:bg-slate-100 dark:hover:bg-slate-800/80"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="inline-flex min-w-[2.75rem] items-center justify-center rounded-lg bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white dark:bg-slate-100 dark:text-slate-950">
                        {svc.serviceNo}
                      </span>
                      <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                        {svc.name}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] uppercase text-slate-400">
                      {svc.operator}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-2.5 py-2 text-xs text-slate-500 dark:text-slate-400">
              No matching Singapore bus service found.
            </p>
          )}
        </div>
      )}

      {offlineBasemap && (
        <div className="pointer-events-auto w-fit rounded-xl border border-amber-300/60 bg-amber-50/90 px-3 py-1 text-[11px] font-medium text-amber-800 backdrop-blur dark:border-amber-700/60 dark:bg-amber-950/80 dark:text-amber-200">
          Offline maquette basemap active (external map tiles unavailable)
        </div>
      )}
    </header>
  );
}
