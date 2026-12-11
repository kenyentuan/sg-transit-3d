import type { BusType, RailLineCode } from "./types";

export interface ProceduralMeshAttribute {
  value: Float32Array;
  size: number;
}

export interface ProceduralMesh {
  [key: string]: ProceduralMeshAttribute;
  positions: ProceduralMeshAttribute;
  normals: ProceduralMeshAttribute;
  texCoords: ProceduralMeshAttribute;
}

/**
 * Generates a normalized unit chamfered architectural block mesh:
 * - X in [-0.5, 0.5] (width)
 * - Y in [-0.5, 0.5] (length, +Y = forward / North at yaw=0)
 * - Z in [0, 1] (height, resting cleanly at z=0)
 *
 * Uses per-face flat vertices + normals so Phong shading produces crisp
 * architectural maquette facets in SimpleMeshLayer.
 */
export function createVehicleBlockMesh(): ProceduralMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const texCoords: number[] = [];

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    n: [number, number, number],
  ) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    normals.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
    texCoords.push(0, 0, 1, 0, 1, 1);
  };

  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ) => {
    // Compute outward face normal from (b - a) x (c - a)
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const n: [number, number, number] = [nx, ny, nz];
    pushTri(a, b, c, n);
    pushTri(a, c, d, n);
  };

  const hw = 0.5;
  const hl = 0.5;
  const topW = 0.44; // subtle inward roof bevel
  const topL = 0.45; // subtle sloped windshield nose/tail
  const shoulderZ = 0.78;
  const topZ = 1.0;

  // Lower body corners (z = 0)
  const bFL: [number, number, number] = [-hw, hl, 0];
  const bFR: [number, number, number] = [hw, hl, 0];
  const bBR: [number, number, number] = [hw, -hl, 0];
  const bBL: [number, number, number] = [-hw, -hl, 0];

  // Shoulder corners (z = 0.78)
  const mFL: [number, number, number] = [-hw, hl, shoulderZ];
  const mFR: [number, number, number] = [hw, hl, shoulderZ];
  const mBR: [number, number, number] = [hw, -hl, shoulderZ];
  const mBL: [number, number, number] = [-hw, -hl, shoulderZ];

  // Roof corners (z = 1.0)
  const tFL: [number, number, number] = [-topW, topL, topZ];
  const tFR: [number, number, number] = [topW, topL, topZ];
  const tBR: [number, number, number] = [topW, -topL, topZ];
  const tBL: [number, number, number] = [-topW, -topL, topZ];

  // Vertical side walls (CCW looking from outside)
  pushQuad(bFL, mFL, mFR, bFR); // Front (+Y)
  pushQuad(bFR, mFR, mBR, bBR); // Right (+X)
  pushQuad(bBR, mBR, mBL, bBL); // Back (-Y)
  pushQuad(bBL, mBL, mFL, bFL); // Left (-X)

  // Chamfered upper bevels
  pushQuad(mFL, tFL, tFR, mFR); // Front bevel (+Y/+Z)
  pushQuad(mFR, tFR, tBR, mBR); // Right bevel (+X/+Z)
  pushQuad(mBR, tBR, tBL, mBL); // Back bevel (-Y/+Z)
  pushQuad(mBL, tBL, tFL, mFL); // Left bevel (-X/+Z)

  // Roof (+Z)
  pushQuad(tFL, tBL, tBR, tFR);

  // Bottom (-Z)
  pushQuad(bFL, bFR, bBR, bBL);

  return {
    positions: { value: new Float32Array(positions), size: 3 },
    normals: { value: new Float32Array(normals), size: 3 },
    texCoords: { value: new Float32Array(texCoords), size: 2 },
  };
}

let cachedUnitMesh: ProceduralMesh | null = null;

export function getSharedVehicleMesh(): ProceduralMesh {
  if (!cachedUnitMesh) {
    cachedUnitMesh = createVehicleBlockMesh();
  }
  return cachedUnitMesh;
}

/**
 * Converts clockwise compass bearing (0° = North, 90° = East) into deck.gl
 * SimpleMeshLayer Euler orientation [pitch, yaw, roll] in degrees.
 * Verified against @deck.gl/mesh-layers/dist/utils/matrix.js:
 * local +Y points North when yaw=0 and rotates CCW for positive yaw,
 * so yaw = -headingDeg aligns +Y with the compass bearing.
 */
export function headingToDeckOrientation(
  headingDeg: number,
): [number, number, number] {
  const normalized = ((headingDeg % 360) + 360) % 360;
  return [0, -normalized, 0];
}

/**
 * Computes a smooth zoom-adaptive visual multiplier so 3D vehicle blocks stay
 * crisp at island overview zoom (~11.5) and settle to true-to-scale 1.0x at street zoom (>=15.2).
 */
export function computeVehicleScaleMultiplier(zoom: number): number {
  const clamped = Math.max(10.5, Math.min(16.5, zoom));
  const raw = Math.pow(2, (14.6 - clamped) * 0.56);
  return Math.max(1.18, Math.min(5.2, Number(raw.toFixed(3))));
}

export function getBusDimensions(
  busType: BusType,
  scaleMultiplier = 1,
): [number, number, number] {
  let base: [number, number, number];
  if (busType === "DD") {
    base = [2.6, 12.2, 4.6];
  } else if (busType === "BD") {
    base = [2.6, 18.0, 3.2];
  } else {
    base = [2.6, 12.0, 3.2];
  }
  return [
    base[0] * scaleMultiplier,
    base[1] * scaleMultiplier,
    base[2] * scaleMultiplier,
  ];
}

export function getTrainCarDimensions(
  line: RailLineCode,
  scaleMultiplier = 1,
): [number, number, number] {
  const isLrt = line === "BPLRT" || line === "SKLRT" || line === "PGLRT";
  const base: [number, number, number] = isLrt
    ? [2.5, 12.0, 3.4]
    : [3.2, 20.0, 3.9];
  return [
    base[0] * scaleMultiplier,
    base[1] * scaleMultiplier,
    base[2] * scaleMultiplier,
  ];
}
