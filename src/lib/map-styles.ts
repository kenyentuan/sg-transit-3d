import type { Map as MapLibreMap, StyleSpecification } from "maplibre-gl";

export type ThemeMode = "light" | "dark";

export const CARTO_LIGHT_STYLE =
  "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";
export const CARTO_DARK_STYLE =
  "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

export const OFFLINE_LIGHT_STYLE: StyleSpecification = {
  version: 8,
  name: "SG Maquette Offline Light",
  sources: {},
  layers: [
    {
      id: "ocean-bg",
      type: "background",
      paint: {
        "background-color": "#e2e8f0",
      },
    },
  ],
};

export const OFFLINE_DARK_STYLE: StyleSpecification = {
  version: 8,
  name: "SG Maquette Offline Dark",
  sources: {},
  layers: [
    {
      id: "ocean-bg",
      type: "background",
      paint: {
        "background-color": "#091018",
      },
    },
  ],
};

export function getMapStyleForMode(
  theme: ThemeMode,
  offline: boolean,
): string | StyleSpecification {
  if (offline) {
    return theme === "dark" ? OFFLINE_DARK_STYLE : OFFLINE_LIGHT_STYLE;
  }
  return theme === "dark" ? CARTO_DARK_STYLE : CARTO_LIGHT_STYLE;
}

/**
 * Strips POI icons, highway shields, house numbers, and noisy clutter from
 * vector styles so Singapore reads as a calm, architectural 3D transit maquette.
 */
export function applyMaquetteStyleFilter(
  map: MapLibreMap,
  theme: ThemeMode,
): void {
  const style = map.getStyle();
  if (!style || !Array.isArray(style.layers)) return;

  for (const layer of style.layers) {
    const id = layer.id.toLowerCase();

    if (layer.type === "symbol") {
      // Keep only subtle major place/town labels; hide POIs, road names, shields, numbers
      const isPlaceLabel =
        id.includes("place") &&
        !id.includes("country") &&
        !id.includes("continent") &&
        !id.includes("ocean");
      if (!isPlaceLabel) {
        map.setLayoutProperty(layer.id, "visibility", "none");
      } else {
        try {
          map.setPaintProperty(
            layer.id,
            "text-opacity",
            theme === "dark" ? 0.42 : 0.48,
          );
          map.setPaintProperty(layer.id, "icon-opacity", 0);
        } catch {
          // Ignore styles without text/icon paint props
        }
      }
      continue;
    }

    // Soften building footprints so elevated rail viaducts and 3D vehicles stay primary
    if (id.includes("building")) {
      try {
        map.setPaintProperty(
          layer.id,
          "fill-opacity",
          theme === "dark" ? 0.25 : 0.35,
        );
      } catch {
        // Ignore non-fill building layers
      }
      continue;
    }

    // Soften minor boundaries/admin clutter
    if (id.includes("boundary") || id.includes("admin")) {
      try {
        map.setPaintProperty(layer.id, "line-opacity", 0.25);
      } catch {
        // Ignore
      }
    }
  }
}
