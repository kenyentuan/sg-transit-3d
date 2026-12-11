import fs from "node:fs";
import path from "node:path";

const source = path.resolve(
  process.cwd(),
  "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs",
);
const targetDir = path.resolve(process.cwd(), "public");
const target = path.join(targetDir, "maplibre-gl-worker.mjs");

if (!fs.existsSync(source)) {
  throw new Error(
    `MapLibre worker file not found at ${source}. Ensure maplibre-gl is installed.`,
  );
}

fs.mkdirSync(targetDir, { recursive: true });
fs.copyFileSync(source, target);
