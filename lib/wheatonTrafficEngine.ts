import { projectWheatonLonLat } from "./cityGeometry";

export interface WheatonRoadSegment {
  name: string;
  tier: "major" | "arterial";
  points: [number, number][];
}

export interface WheatonRoadsDataset {
  source?: string;
  count: number;
  roads: WheatonRoadSegment[];
}

interface CompiledRoad {
  tier: "major" | "arterial";
  xs: Float32Array;
  zs: Float32Array;
  cumM: Float32Array;
  totalM: number;
}

interface TrafficCar {
  roadIdx: number;
  dir: 1 | -1;
  phase: number;
  speedMps: number;
  tailM: number;
  radiusPx: number;
  brightness: number;
  isHeadlight: boolean;
}

export interface TrafficRenderBuffers {
  streakPos: Float32Array; // 2 vertices * 3 floats per car
  streakCol: Float32Array; // 2 vertices * 4 floats per car
  streakVertCount: number;
  ptPos: Float32Array; // 3 floats per car
  ptSize: Float32Array; // 1 float per car
  ptCol: Float32Array; // 4 floats per car
  ptCount: number;
}

const COS_LAT = Math.cos((39.05 * Math.PI) / 180);
const M_PER_DEG_LAT = 111_132;
const M_PER_DEG_LON = 111_320 * COS_LAT;

function deterministicRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Bidirectional 3D aerial traffic light engine adapted from planet-in-motion:
 * ivory-gold headlights & coral-amber taillights gliding along Wheaton's
 * 61 major corridors and arterials with right-hand lane separation and zero-GC buffers.
 */
export class WheatonTrafficEngine {
  private readonly roads: CompiledRoad[] = [];
  private readonly cars: TrafficCar[] = [];
  private readonly count: number;
  private readonly worldPerMeter: number;

  private readonly streakPos: Float32Array;
  private readonly streakCol: Float32Array;
  private readonly ptPos: Float32Array;
  private readonly ptSize: Float32Array;
  private readonly ptCol: Float32Array;
  private simTime = 0;

  constructor(segments: WheatonRoadSegment[], center: [number, number]) {
    // Derive exact world-units-per-meter ratio from our Wheaton projection
    const [xA] = projectWheatonLonLat(center[0], center[1], center);
    const [xB] = projectWheatonLonLat(
      center[0] + 100 / M_PER_DEG_LON,
      center[1],
      center
    );
    this.worldPerMeter = Math.abs(xB - xA) / 100;

    for (const seg of segments) {
      const n = seg.points.length;
      if (n < 2) continue;
      const xs = new Float32Array(n);
      const zs = new Float32Array(n);
      const cumM = new Float32Array(n);
      let acc = 0;
      for (let i = 0; i < n; i++) {
        const [lon, lat] = seg.points[i];
        const [wx, wz] = projectWheatonLonLat(lon, lat, center);
        xs[i] = wx;
        zs[i] = wz;
        if (i > 0) {
          const dxM = (lon - seg.points[i - 1][0]) * M_PER_DEG_LON;
          const dyM = (lat - seg.points[i - 1][1]) * M_PER_DEG_LAT;
          acc += Math.hypot(dxM, dyM);
        }
        cumM[i] = acc;
      }
      if (acc >= 120) {
        this.roads.push({ tier: seg.tier, xs, zs, cumM, totalM: acc });
      }
    }

    const rand = deterministicRand(20240907);
    for (let rIdx = 0; rIdx < this.roads.length; rIdx++) {
      const road = this.roads[rIdx];
      const isMajor = road.tier === "major";
      const spacingM = isMajor ? 280 : 480;
      const countPerDir = Math.max(
        isMajor ? 5 : 2,
        Math.min(isMajor ? 20 : 8, Math.round(road.totalM / spacingM))
      );

      for (const dir of [1, -1] as const) {
        for (let k = 0; k < countPerDir; k++) {
          const phase = ((k + rand() * 0.72) / countPerDir) % 1;
          // Calm, neighborhood-safe speeds (~25–35 mph feel on major corridors, ~15–25 mph on arterials)
          const speedMps = isMajor ? 16 + rand() * 10 : 10 + rand() * 7;
          this.cars.push({
            roadIdx: rIdx,
            dir,
            phase,
            speedMps,
            tailM: isMajor ? 32 + rand() * 20 : 20 + rand() * 14,
            radiusPx: isMajor ? 9 + rand() * 4 : 6.5 + rand() * 3,
            brightness: isMajor ? 0.75 + rand() * 0.25 : 0.52 + rand() * 0.25,
            isHeadlight: dir === 1,
          });
        }
      }
    }

    this.count = this.cars.length;
    this.streakPos = new Float32Array(this.count * 6);
    this.streakCol = new Float32Array(this.count * 8);
    this.ptPos = new Float32Array(this.count * 3);
    this.ptSize = new Float32Array(this.count);
    this.ptCol = new Float32Array(this.count * 4);
  }

  private sample(
    road: CompiledRoad,
    distM: number,
    laneOffsetWorld: number,
    out: { x: number; z: number }
  ): void {
    const { xs, zs, cumM, totalM } = road;
    const n = cumM.length;
    const clamped = Math.max(0, Math.min(totalM, distM));

    let lo = 0;
    let hi = n - 2;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumM[mid + 1] < clamped) lo = mid + 1;
      else hi = mid;
    }

    const segStart = cumM[lo];
    const segLen = Math.max(1e-3, cumM[lo + 1] - segStart);
    const f = (clamped - segStart) / segLen;

    const x0 = xs[lo];
    const z0 = zs[lo];
    const x1 = xs[lo + 1];
    const z1 = zs[lo + 1];

    const dx = x1 - x0;
    const dz = z1 - z0;
    const invL = 1 / Math.max(1e-6, Math.hypot(dx, dz));
    // Perpendicular right-hand vector in (x, z)
    const rx = -dz * invL;
    const rz = dx * invL;

    out.x = x0 + dx * f + rx * laneOffsetWorld;
    out.z = z0 + dz * f + rz * laneOffsetWorld;
  }

  step(dtSec: number, playing: boolean): TrafficRenderBuffers {
    const dt = Math.min(0.06, Math.max(0, dtSec)) * (playing ? 1.0 : 0.35);
    this.simTime += dt;

    const head = { x: 0, z: 0 };
    const tail = { x: 0, z: 0 };
    const yRoad = 0.0042;
    const laneOffset = 5.5 * this.worldPerMeter;

    let vIdx = 0;
    let cIdx = 0;
    let pIdx = 0;
    let pcIdx = 0;
    let activePts = 0;

    for (let i = 0; i < this.count; i++) {
      const c = this.cars[i];
      const road = this.roads[c.roadIdx];
      const pad = c.tailM + 55;
      const span = road.totalM + pad * 2;
      const rawPos = (c.phase * span + this.simTime * c.speedMps) % span;
      const dist = c.dir === 1 ? rawPos - pad : road.totalM + pad - rawPos;

      if (dist < -c.tailM || dist > road.totalM + c.tailM) continue;

      const edgeFade =
        Math.min(1, Math.max(0, dist / 65)) *
        Math.min(1, Math.max(0, (road.totalM - dist) / 65));
      if (edgeFade < 0.04) continue;

      const lane = c.dir * laneOffset;
      this.sample(road, dist, lane, head);
      this.sample(road, dist - c.dir * c.tailM, lane, tail);

      // Ivory-gold headlights vs coral-amber taillights
      const r = c.isHeadlight ? 1.0 : 1.0;
      const g = c.isHeadlight ? 0.93 : 0.42;
      const b = c.isHeadlight ? 0.72 : 0.24;
      const alpha = c.brightness * edgeFade * 0.78;

      // Streak line segment: tail (transparent) -> head (bright)
      this.streakPos[vIdx++] = tail.x;
      this.streakPos[vIdx++] = yRoad;
      this.streakPos[vIdx++] = tail.z;
      this.streakPos[vIdx++] = head.x;
      this.streakPos[vIdx++] = yRoad;
      this.streakPos[vIdx++] = head.z;

      this.streakCol[cIdx++] = r;
      this.streakCol[cIdx++] = g;
      this.streakCol[cIdx++] = b;
      this.streakCol[cIdx++] = 0.0;
      this.streakCol[cIdx++] = r;
      this.streakCol[cIdx++] = g;
      this.streakCol[cIdx++] = b;
      this.streakCol[cIdx++] = alpha;

      // Glowing headlight/taillight core point
      this.ptPos[pIdx++] = head.x;
      this.ptPos[pIdx++] = yRoad + 0.001;
      this.ptPos[pIdx++] = head.z;
      this.ptSize[activePts] = c.radiusPx;
      this.ptCol[pcIdx++] = r;
      this.ptCol[pcIdx++] = g;
      this.ptCol[pcIdx++] = b;
      this.ptCol[pcIdx++] = alpha * 0.95;
      activePts++;
    }

    return {
      streakPos: this.streakPos,
      streakCol: this.streakCol,
      streakVertCount: vIdx / 3,
      ptPos: this.ptPos,
      ptSize: this.ptSize,
      ptCol: this.ptCol,
      ptCount: activePts,
    };
  }
}
