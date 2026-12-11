import type { MuralSurface } from "./types";

// Tiny outward nudge so murals sit flush on building facades (depth bias handled by gl.POLYGON_OFFSET_FILL)
export const MURAL_WALL_OFFSET = 0.00015;

export interface RawOsmBuilding {
  id: string;
  name: string;
  height: number;
  polygon: [number, number][]; // [east, north]
}

export interface RawOsmRoad {
  name: string;
  type: string;
  points: [number, number][];
}

export interface WheatonCityRaw {
  name?: string;
  geoid?: string;
  center: [number, number];
  boundary?: [number, number][];
  buildings: RawOsmBuilding[];
  roads: RawOsmRoad[];
}

export interface CityMuralSlot {
  buildingId: string;
  buildingName: string;
  // 4 corners in 3D world space: (x=east, y=up, z=-north)
  // bottom-left, bottom-right, top-left, top-right
  bl: [number, number, number];
  br: [number, number, number];
  tl: [number, number, number];
  tr: [number, number, number];
  center: [number, number, number];
  normal: [number, number, number];
  wallArea: number;
}

export interface CityWallRecord {
  wallId: string;
  buildingId: string;
  buildingName: string;
  x0: number;
  z0: number;
  dx: number;
  dz: number;
  len: number;
  h: number;
  nx: number;
  nz: number;
}

export interface CityRoofRecord {
  roofId: string;
  buildingId: string;
  buildingName: string;
  h: number;
  polyXZ: [number, number][];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface CityPoi {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  topY: number;
  kind: "landmark" | "metro" | "business";
}

export interface CityMeshData {
  // Interleaved [x, y, z, shade, buildingIdx] triangles for building walls & roofs
  solidVerts: Float32Array;
  solidCount: number;
  // Interleaved [x, y, z, buildingIdx] line segments for building roof/corner outlines
  edgeVerts: Float32Array;
  edgeCount: number;
  // Maps OSM buildingId -> numeric buildingIdx used in GPU shaders
  buildingIndexMap: Map<string, number>;
  // [x, y, z] line segments for downtown Wheaton streets
  roadVerts: Float32Array;
  roadCount: number;
  // [x, y, z] line segments for official Wheaton CDP boundary outline
  boundaryVerts: Float32Array;
  boundaryCount: number;
  // [x, y, z] vertical stem lines rising from large landmark rooftops to their POI label
  poiStemVerts: Float32Array;
  poiStemCount: number;
  // Curated large named Wheaton landmark POIs
  pois: CityPoi[];
  // Best exterior facade walls sorted by prominence for ambient auto-placement
  muralSlots: CityMuralSlot[];
  // All exterior walls & rooftops across all 8,911 buildings for exact 3D raycast picking
  allWalls: CityWallRecord[];
  wallById: Map<string, CityWallRecord>;
  allRoofs: CityRoofRecord[];
}

function signedArea2D(poly: [number, number][]): number {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    area += x1 * y2 - x2 * y1;
  }
  return area * 0.5;
}

function pointInTri2D(
  p: [number, number],
  a: [number, number],
  b: [number, number],
  c: [number, number]
): boolean {
  const cross = (
    o: [number, number],
    u: [number, number],
    v: [number, number]
  ) => (u[0] - o[0]) * (v[1] - o[1]) - (u[1] - o[1]) * (v[0] - o[0]);
  const d1 = cross(p, a, b);
  const d2 = cross(p, b, c);
  const d3 = cross(p, c, a);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

// Simple ear-clipping triangulation for CCW 2D building polygons
function triangulateCCW(poly: [number, number][]): [number, number, number][] {
  const n = poly.length;
  if (n < 3) return [];
  if (n === 3) return [[0, 1, 2]];

  const indices = Array.from({ length: n }, (_, i) => i);
  const tris: [number, number, number][] = [];
  let guard = 0;

  while (indices.length > 3 && guard < n * n) {
    guard++;
    let earFound = false;
    for (let i = 0; i < indices.length; i++) {
      const prev = indices[(i - 1 + indices.length) % indices.length];
      const curr = indices[i];
      const next = indices[(i + 1) % indices.length];

      const a = poly[prev];
      const b = poly[curr];
      const c = poly[next];

      const cross =
        (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (cross <= 1e-8) continue; // reflex vertex

      let containsOther = false;
      for (let j = 0; j < indices.length; j++) {
        const idx = indices[j];
        if (idx === prev || idx === curr || idx === next) continue;
        if (pointInTri2D(poly[idx], a, b, c)) {
          containsOther = true;
          break;
        }
      }

      if (!containsOther) {
        tris.push([prev, curr, next]);
        indices.splice(i, 1);
        earFound = true;
        break;
      }
    }
    if (!earFound) break;
  }

  if (indices.length === 3) {
    tris.push([indices[0], indices[1], indices[2]]);
  }
  return tris;
}

export function buildWheatonCityMesh(raw: WheatonCityRaw): CityMeshData {
  const solid: number[] = [];
  const edges: number[] = [];
  const roads: number[] = [];
  const boundary: number[] = [];
  const candidateSlots: CityMuralSlot[] = [];
  const allWalls: CityWallRecord[] = [];
  const allRoofs: CityRoofRecord[] = [];
  const buildingIndexMap = new Map<string, number>();
  const poiCandidates: {
    id: string;
    name: string;
    x: number;
    y: number;
    z: number;
    score: number;
  }[] = [];

  const STREET_ONLY_RE =
    /\b(Road|Street|Drive|Avenue|Lane|Boulevard|Way|Court|Place|Circle|Terrace|Pike|Highway|Parking Garage|Parking)\s*$/i;

  // Normalized sun direction for crisp 3D architectural shading
  const sunLen = Math.hypot(0.55, 0.72, 0.42);
  const sunX = 0.55 / sunLen;
  const sunZ = 0.42 / sunLen;

  let nextBuildingIdx = 0;

  for (const b of raw.buildings) {
    if (!b.polygon || b.polygon.length < 3) continue;

    const bIdx = nextBuildingIdx++;
    buildingIndexMap.set(b.id, bIdx);

    // Ensure CCW in (east, north)
    const poly: [number, number][] =
      signedArea2D(b.polygon) < 0 ? [...b.polygon].reverse() : b.polygon;

    const h = Math.max(0.012, b.height);

    // 1. Rooftop cap (y = h, z = -north)
    const roofTris = triangulateCCW(poly);
    const roofShade = 0.94;
    for (const [i0, i1, i2] of roofTris) {
      const p0 = poly[i0];
      const p1 = poly[i1];
      const p2 = poly[i2];
      solid.push(
        p0[0], h, -p0[1], roofShade, bIdx,
        p1[0], h, -p1[1], roofShade, bIdx,
        p2[0], h, -p2[1], roofShade, bIdx
      );
    }

    // Record rooftop polygon for 3D raycast roof picking
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const polyXZ: [number, number][] = poly.map(([e, n]) => {
      const x = e;
      const z = -n;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      return [x, z];
    });
    if (maxX - minX >= 0.006 && maxZ - minZ >= 0.006) {
      allRoofs.push({
        roofId: `${b.id}:roof`,
        buildingId: b.id,
        buildingName: b.name ? `${b.name} (Roof)` : "Wheaton Rooftop",
        h,
        polyXZ,
        minX,
        maxX,
        minZ,
        maxZ,
      });

      // Collect prominent named buildings for 3D POI callout labels
      const cleanName = (b.name || "").trim();
      if (
        cleanName.length >= 4 &&
        !STREET_ONLY_RE.test(cleanName) &&
        !/^\d+$/.test(cleanName)
      ) {
        const area = Math.abs(signedArea2D(poly));
        const score = area * (0.4 + h * 18);
        if (area >= 0.00035 || h >= 0.045) {
          poiCandidates.push({
            id: b.id,
            name: cleanName,
            x: (minX + maxX) * 0.5,
            y: h,
            z: (minZ + maxZ) * 0.5,
            score,
          });
        }
      }
    }

    // Track best walls on this building for mural placement
    const bWalls: CityMuralSlot[] = [];

    // 2. Extruded walls & roofline edges
    for (let i = 0; i < poly.length; i++) {
      const p0 = poly[i];
      const p1 = poly[(i + 1) % poly.length];

      const x0 = p0[0];
      const z0 = -p0[1];
      const x1 = p1[0];
      const z1 = -p1[1];

      const dx = x1 - x0;
      const dz = z1 - z0;
      const wallLen = Math.hypot(dx, dz);
      if (wallLen < 1e-5) continue;

      // For CCW in (east, north) mapped to (x = east, z = -north):
      // dx = de, dz = -dn, so outward normal (dn, -de) -> (-dz, dx)
      const nx = -dz / wallLen;
      const nz = dx / wallLen;

      const ndotl = Math.max(0, nx * sunX + nz * sunZ);
      const wallShade = 0.36 + 0.46 * ndotl;

      // Wall quad (2 triangles)
      solid.push(
        x0, 0, z0, wallShade, bIdx,
        x1, 0, z1, wallShade, bIdx,
        x1, h, z1, wallShade, bIdx,
        x0, 0, z0, wallShade, bIdx,
        x1, h, z1, wallShade, bIdx,
        x0, h, z0, wallShade, bIdx
      );

      // Rooftop perimeter edge (with buildingIdx for solo-extrusion shader)
      edges.push(x0, h + 0.0006, z0, bIdx, x1, h + 0.0006, z1, bIdx);

      // Record every exterior wall for 3D raycast surface picking
      if (wallLen >= 0.004 && h >= 0.008) {
        allWalls.push({
          wallId: `${b.id}:${i}`,
          buildingId: b.id,
          buildingName: b.name || "Wheaton Building",
          x0,
          z0,
          dx,
          dz,
          len: wallLen,
          h,
          nx,
          nz,
        });
      }

      // Candidate mural wall (prominent exterior facades across Wheaton)
      if (wallLen >= 0.014 && h >= 0.014) {
        // Span the full side of the building with a slight clean inset
        const muralH = h * 0.92;
        const maxMuralW = wallLen * 0.94;
        const padT = 0.03;
        const yBot = h * 0.04;
        const yTop = yBot + muralH;
        const offset = MURAL_WALL_OFFSET; // flush against facade; z-fighting prevented by POLYGON_OFFSET_FILL

        // Map p0 -> left (u=0) and p1 -> right (u=1) so artwork reads left-to-right from street view
        const mxLeft = x0 + dx * padT + nx * offset;
        const mzLeft = z0 + dz * padT + nz * offset;
        const mxRight = x0 + dx * (1 - padT) + nx * offset;
        const mzRight = z0 + dz * (1 - padT) + nz * offset;

        bWalls.push({
          buildingId: b.id,
          buildingName: b.name || "Wheaton, MD",
          bl: [mxLeft, yBot, mzLeft],
          br: [mxRight, yBot, mzRight],
          tl: [mxLeft, yTop, mzLeft],
          tr: [mxRight, yTop, mzRight],
          center: [
            (mxLeft + mxRight) * 0.5,
            (yBot + yTop) * 0.5,
            (mzLeft + mzRight) * 0.5,
          ],
          normal: [nx, 0, nz],
          wallArea: maxMuralW * muralH,
        });
      }
    }

    // Keep top 2 largest facades per building so murals spread across Wheaton
    bWalls.sort((a, bWall) => bWall.wallArea - a.wallArea);
    candidateSlots.push(...bWalls.slice(0, 2));
  }

  // Sort mural slots by facade prominence (largest commercial & landmark walls first)
  candidateSlots.sort((a, b) => b.wallArea - a.wallArea);

  // 3. Wheaton major street network
  for (const r of raw.roads) {
    for (let i = 0; i < r.points.length - 1; i++) {
      const p0 = r.points[i];
      const p1 = r.points[i + 1];
      roads.push(p0[0], 0.0015, -p0[1], p1[0], 0.0015, -p1[1]);
    }
  }

  // 4. Official Wheaton CDP boundary outline
  if (Array.isArray(raw.boundary) && raw.boundary.length > 2) {
    for (let i = 0; i < raw.boundary.length - 1; i++) {
      const p0 = raw.boundary[i];
      const p1 = raw.boundary[i + 1];
      boundary.push(p0[0], 0.004, -p0[1], p1[0], 0.004, -p1[1]);
    }
  }

  // 5. Select spatially separated top landmark POIs & build their 3D vertical stem lines
  poiCandidates.sort((a, b) => b.score - a.score);
  const pois: CityPoi[] = [];
  const poiStems: number[] = [];
  const seenPoiNames = new Set<string>();
  const MIN_POI_SPACING = 0.22;

  for (const cand of poiCandidates) {
    if (pois.length >= 18) break;
    const key = cand.name.toLowerCase();
    if (seenPoiNames.has(key)) continue;
    const tooClose = pois.some(
      (p) => Math.hypot(p.x - cand.x, p.z - cand.z) < MIN_POI_SPACING
    );
    if (tooClose) continue;
    seenPoiNames.add(key);

    const stemH = 0.11 + (pois.length % 3) * 0.028;
    const topY = cand.y + stemH;
    pois.push({
      id: cand.id,
      name: cand.name,
      x: cand.x,
      y: cand.y,
      z: cand.z,
      topY,
      kind: "landmark",
    });
    poiStems.push(cand.x, cand.y, cand.z, cand.x, topY, cand.z);
  }

  const wallById = new Map<string, CityWallRecord>();
  for (const w of allWalls) {
    wallById.set(w.wallId, w);
  }

  return {
    solidVerts: new Float32Array(solid),
    solidCount: solid.length / 5,
    edgeVerts: new Float32Array(edges),
    edgeCount: edges.length / 4,
    buildingIndexMap,
    roadVerts: new Float32Array(roads),
    roadCount: roads.length / 3,
    boundaryVerts: new Float32Array(boundary),
    boundaryCount: boundary.length / 3,
    poiStemVerts: new Float32Array(poiStems),
    poiStemCount: poiStems.length / 3,
    pois,
    muralSlots: candidateSlots.slice(0, 160),
    allWalls,
    wallById,
    allRoofs,
  };
}

function pointInPoly2D(x: number, z: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    const intersect =
      zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function raycastCitySurfaces(
  rayOrigin: [number, number, number],
  rayDir: [number, number, number],
  walls: CityWallRecord[],
  roofs?: CityRoofRecord[]
): MuralSurface | null {
  void roofs;
  const [ox, oy, oz] = rayOrigin;
  const [rx, ry, rz] = rayDir;

  let bestT = Infinity;
  let bestWall: CityWallRecord | null = null;

  // Intersect exterior building walls only (roofs are excluded from mural selection)
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    const denom = rx * w.nx + rz * w.nz;
    if (denom >= -1e-5) continue;

    const t = ((w.x0 - ox) * w.nx + (w.z0 - oz) * w.nz) / denom;
    if (t <= 0.015 || t >= bestT) continue;

    const hy = oy + t * ry;
    if (hy < 0 || hy > w.h) continue;

    const hx = ox + t * rx;
    const hz = oz + t * rz;
    const u = ((hx - w.x0) * w.dx + (hz - w.z0) * w.dz) / (w.len * w.len);
    if (u < 0 || u > 1) continue;

    bestT = t;
    bestWall = w;
  }

  if (!bestWall) return null;

  const w = bestWall;
  const muralH = w.h * 0.92;
  const muralW = w.len * 0.94;
  const padT = 0.03;
  const uLeft = padT;
  const uRight = 1 - padT;

  const yBot = w.h * 0.04;
  const yTop = yBot + muralH;
  const offset = MURAL_WALL_OFFSET;

  const mxLeft = w.x0 + w.dx * uLeft + w.nx * offset;
  const mzLeft = w.z0 + w.dz * uLeft + w.nz * offset;
  const mxRight = w.x0 + w.dx * uRight + w.nx * offset;
  const mzRight = w.z0 + w.dz * uRight + w.nz * offset;

  return {
    wallId: w.wallId,
    buildingId: w.buildingId,
    buildingName: w.buildingName,
    bl: [mxLeft, yBot, mzLeft],
    br: [mxRight, yBot, mzRight],
    tl: [mxLeft, yTop, mzLeft],
    tr: [mxRight, yTop, mzRight],
    center: [
      (mxLeft + mxRight) * 0.5,
      (yBot + yTop) * 0.5,
      (mzLeft + mzRight) * 0.5,
    ],
    normal: [w.nx, 0, w.nz],
    wallArea: muralW * muralH,
  };
}

/**
 * Checks if any other building wall or roof blocks the line of sight from `eye` to `target`.
 */
export function isLineOfSightBlocked(
  eye: [number, number, number],
  target: [number, number, number],
  ignoreBuildingId: string | undefined,
  walls: CityWallRecord[],
  roofs: CityRoofRecord[]
): boolean {
  const dx = target[0] - eye[0];
  const dy = target[1] - eye[1];
  const dz = target[2] - eye[2];
  const maxDist = Math.hypot(dx, dy, dz);
  if (maxDist < 0.01) return false;

  const rx = dx / maxDist;
  const ry = dy / maxDist;
  const rz = dz / maxDist;
  const limitT = maxDist - 0.008;
  const [ox, oy, oz] = eye;

  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    if (ignoreBuildingId && w.buildingId === ignoreBuildingId) continue;
    const denom = rx * w.nx + rz * w.nz;
    if (Math.abs(denom) < 1e-5) continue;
    const t = ((w.x0 - ox) * w.nx + (w.z0 - oz) * w.nz) / denom;
    if (t <= 0.005 || t >= limitT) continue;
    const hy = oy + t * ry;
    if (hy < 0 || hy > w.h) continue;
    const hx = ox + t * rx;
    const hz = oz + t * rz;
    const u = ((hx - w.x0) * w.dx + (hz - w.z0) * w.dz) / (w.len * w.len);
    if (u >= 0 && u <= 1) return true;
  }

  if (Math.abs(ry) > 1e-5) {
    for (let i = 0; i < roofs.length; i++) {
      const r = roofs[i];
      if (ignoreBuildingId && r.buildingId === ignoreBuildingId) continue;
      const t = (r.h - oy) / ry;
      if (t <= 0.005 || t >= limitT) continue;
      const hx = ox + t * rx;
      if (hx < r.minX || hx > r.maxX) continue;
      const hz = oz + t * rz;
      if (hz < r.minZ || hz > r.maxZ) continue;
      if (pointInPoly2D(hx, hz, r.polyXZ)) return true;
    }
  }

  return false;
}

// Exact same projection used to build public/data/wheaton-buildings.json
const WHEATON_BBOX_MIN_LON = -77.10924500041524;
const WHEATON_BBOX_MAX_LON = -77.02342200004111;
const WHEATON_BBOX_MIN_LAT = 39.022013999850216;
const WHEATON_BBOX_MAX_LAT = 39.07741599965623;

export function projectWheatonLonLat(
  lon: number,
  lat: number,
  center: [number, number]
): [number, number] {
  const [centerLon, centerLat] = center;
  const cosLat = Math.cos((centerLat * Math.PI) / 180);
  const metersPerDegLat = 111320;
  const metersPerDegLon = 111320 * cosLat;
  const spanMeters = Math.max(
    (WHEATON_BBOX_MAX_LON - WHEATON_BBOX_MIN_LON) * metersPerDegLon,
    (WHEATON_BBOX_MAX_LAT - WHEATON_BBOX_MIN_LAT) * metersPerDegLat
  );
  const scale = 3.4 / spanMeters;
  const x = (lon - centerLon) * metersPerDegLon * scale;
  const z = -((lat - centerLat) * metersPerDegLat * scale);
  return [x, z];
}
