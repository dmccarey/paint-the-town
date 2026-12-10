export interface WheatonMetroStation {
  name: string;
  lon: number;
  lat: number;
}

export interface WheatonMetroDataset {
  source?: string;
  line: string;
  stations: WheatonMetroStation[];
  track: [number, number][];
}

export interface MetroRailcarSegment {
  source: [number, number, number];
  target: [number, number, number];
  color: [number, number, number, number];
  isLead: boolean;
}

export interface MetroLightPoint {
  position: [number, number, number];
  radius: number;
  color: [number, number, number, number];
}

export interface MetroStepOutput {
  cars: MetroRailcarSegment[];
  lights: MetroLightPoint[];
  stationPulse: Record<string, number>;
}

interface MetroTrainState {
  dir: 1 | -1; // +1 = Northbound (toward Glenmont), -1 = Southbound (toward Wheaton/Forest Glen)
  distM: number;
  speedMps: number;
  dwellTimer: number;
  lastStoppedStationIdx: number;
  boreOffsetM: number; // twin subterranean bores (±9m E/W)
}

interface CompiledStation {
  name: string;
  lon: number;
  lat: number;
  distM: number;
}

const COS_LAT = Math.cos((39.05 * Math.PI) / 180);
const M_PER_DEG_LAT = 111_132;
const M_PER_DEG_LON = 111_320 * COS_LAT;

/**
 * Subterranean WMATA Red Line train simulator running deep beneath Georgia Avenue
 * through Wheaton Station and Glenmont Station:
 *  - 2 articulated 6-car trains operating in twin parallel underground bores (NB & SB)
 *  - Smooth deceleration, brief boarding dwell at Wheaton & Glenmont stations, and re-acceleration
 *  - Metallic-silver illuminated railcar coaches, warm headlights, crimson taillights & tunnel underglow
 */
export class WheatonMetroEngine {
  private readonly lons: Float64Array;
  private readonly lats: Float64Array;
  private readonly cumM: Float32Array;
  private readonly totalM: number;
  private readonly stations: CompiledStation[] = [];
  private readonly trains: MetroTrainState[] = [];

  constructor(dataset: WheatonMetroDataset) {
    const pts = dataset.track;
    const n = pts.length;
    this.lons = new Float64Array(n);
    this.lats = new Float64Array(n);
    this.cumM = new Float32Array(n);

    let acc = 0;
    for (let i = 0; i < n; i++) {
      this.lons[i] = pts[i][0];
      this.lats[i] = pts[i][1];
      if (i > 0) {
        const dxM = (this.lons[i] - this.lons[i - 1]) * M_PER_DEG_LON;
        const dyM = (this.lats[i] - this.lats[i - 1]) * M_PER_DEG_LAT;
        acc += Math.hypot(dxM, dyM);
      }
      this.cumM[i] = acc;
    }
    this.totalM = Math.max(1, acc);

    // Project each station onto the nearest point along the Red Line track
    for (const st of dataset.stations) {
      let bestDistM = 0;
      let bestErr = Infinity;
      for (let i = 0; i < n; i++) {
        const dx = (this.lons[i] - st.lon) * M_PER_DEG_LON;
        const dy = (this.lats[i] - st.lat) * M_PER_DEG_LAT;
        const err = dx * dx + dy * dy;
        if (err < bestErr) {
          bestErr = err;
          bestDistM = this.cumM[i];
        }
      }
      this.stations.push({
        name: st.name,
        lon: st.lon,
        lat: st.lat,
        distM: bestDistM,
      });
    }

    // Seed two opposing 6-car Red Line trains in twin underground bores
    this.trains.push(
      {
        dir: 1,
        distM: this.totalM * 0.14,
        speedMps: 210,
        dwellTimer: 0,
        lastStoppedStationIdx: -1,
        boreOffsetM: 9.5,
      },
      {
        dir: -1,
        distM: this.totalM * 0.84,
        speedMps: 210,
        dwellTimer: 0,
        lastStoppedStationIdx: -1,
        boreOffsetM: -9.5,
      }
    );
  }

  private sampleAt(
    distM: number,
    boreOffsetM: number
  ): { lon: number; lat: number; txM: number; tyM: number } {
    const n = this.cumM.length;
    if (n < 2) return { lon: -77.05, lat: 39.04, txM: 0, tyM: 1 };
    const clamped = Math.max(0, Math.min(this.totalM, distM));

    let lo = 0;
    let hi = n - 2;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.cumM[mid + 1] < clamped) lo = mid + 1;
      else hi = mid;
    }

    const segStart = this.cumM[lo];
    const segLen = Math.max(1e-3, this.cumM[lo + 1] - segStart);
    const f = (clamped - segStart) / segLen;

    const lon0 = this.lons[lo];
    const lat0 = this.lats[lo];
    const lon1 = this.lons[lo + 1];
    const lat1 = this.lats[lo + 1];

    const dxM = (lon1 - lon0) * M_PER_DEG_LON;
    const dyM = (lat1 - lat0) * M_PER_DEG_LAT;
    const invL = 1 / Math.max(1e-3, Math.hypot(dxM, dyM));
    const txM = dxM * invL;
    const tyM = dyM * invL;

    // Perpendicular right vector (tyM, -txM) for parallel twin bores
    const lon = lon0 + (lon1 - lon0) * f + (tyM * boreOffsetM) / M_PER_DEG_LON;
    const lat = lat0 + (lat1 - lat0) * f + (-txM * boreOffsetM) / M_PER_DEG_LAT;
    return { lon, lat, txM, tyM };
  }

  step(dtSec: number, playing: boolean, depthZ = -95): MetroStepOutput {
    const dt = Math.min(0.06, Math.max(0.001, dtSec)) * (playing ? 1.0 : 0.35);
    const cruiseSpeed = 235; // m/s visual pace (~15s end-to-end across Wheaton)
    const carCount = 6;
    const carLenM = 28;
    const carGapM = 5;
    const trainTotalLenM = carCount * (carLenM + carGapM);

    const stationPulse: Record<string, number> = {};
    for (const st of this.stations) stationPulse[st.name] = 0;

    const cars: MetroRailcarSegment[] = [];
    const lights: MetroLightPoint[] = [];

    for (const tr of this.trains) {
      // Check proximity to upcoming station along current direction of travel
      let minStationDist = Infinity;
      let nearestIdx = -1;
      for (let i = 0; i < this.stations.length; i++) {
        const d = (this.stations[i].distM - tr.distM) * tr.dir;
        // Skip Glenmont if departing southbound right from Glenmont, etc.
        if (i === tr.lastStoppedStationIdx) continue;
        if (d >= -25 && d < minStationDist) {
          minStationDist = d;
          nearestIdx = i;
        }
      }

      if (tr.dwellTimer > 0) {
        tr.dwellTimer = Math.max(0, tr.dwellTimer - dt);
        tr.speedMps = 0;
        if (tr.lastStoppedStationIdx >= 0) {
          const stName = this.stations[tr.lastStoppedStationIdx]?.name;
          if (stName) stationPulse[stName] = 1.0;
        }
      } else {
        // Smooth braking into station, then brief boarding stop
        if (nearestIdx >= 0 && minStationDist < 220) {
          if (minStationDist <= 14) {
            tr.distM = this.stations[nearestIdx].distM;
            tr.speedMps = 0;
            tr.dwellTimer = 1.35;
            tr.lastStoppedStationIdx = nearestIdx;
            stationPulse[this.stations[nearestIdx].name] = 1.0;
          } else {
            const targetSpd = Math.max(36, cruiseSpeed * (minStationDist / 220));
            tr.speedMps += (targetSpd - tr.speedMps) * Math.min(1, dt * 6.0);
          }
        } else {
          tr.speedMps += (cruiseSpeed - tr.speedMps) * Math.min(1, dt * 2.4);
        }

        tr.distM += tr.dir * tr.speedMps * dt;

        // Turnaround smoothly past the northern Glenmont terminus or wrap at southern portal
        const pad = trainTotalLenM + 140;
        if (tr.dir === 1 && tr.distM > this.totalM + pad) {
          tr.distM = -pad;
          tr.lastStoppedStationIdx = -1;
        } else if (tr.dir === -1 && tr.distM < -pad) {
          tr.distM = this.totalM + pad;
          tr.lastStoppedStationIdx = -1;
        }
      }

      // Emit 6 articulated railcar segments along the curved subterranean tunnel
      for (let c = 0; c < carCount; c++) {
        const frontD = tr.distM - tr.dir * c * (carLenM + carGapM);
        const backD = frontD - tr.dir * carLenM;
        if (
          Math.max(frontD, backD) < 0 ||
          Math.min(frontD, backD) > this.totalM
        ) {
          continue;
        }

        const pFront = this.sampleAt(frontD, tr.boreOffsetM);
        const pBack = this.sampleAt(backD, tr.boreOffsetM);

        // Soft edge fade at the southern underground portal
        const midD = (frontD + backD) * 0.5;
        const edgeFade =
          Math.min(1, Math.max(0, midD / 110)) *
          Math.min(1, Math.max(0, (this.totalM - midD) / 60));
        if (edgeFade < 0.04) continue;

        const isLead = c === 0;
        const isTail = c === carCount - 1;

        // Signature WMATA silver-warm lit coaches with subtle Red Line stripe warmth
        const r = isLead ? 255 : 244;
        const g = isLead ? 244 : 226;
        const b = isLead ? 228 : 212;
        cars.push({
          source: [pBack.lon, pBack.lat, depthZ + 1.5],
          target: [pFront.lon, pFront.lat, depthZ + 1.5],
          color: [r, g, b, Math.round(240 * edgeFade)],
          isLead,
        });

        // Warm white headlight + sweeping crimson tunnel glow on lead car
        if (isLead) {
          lights.push(
            {
              position: [pFront.lon, pFront.lat, depthZ + 2],
              radius: 58,
              color: [239, 68, 68, Math.round(78 * edgeFade)],
            },
            {
              position: [pFront.lon, pFront.lat, depthZ + 3],
              radius: 18,
              color: [255, 250, 236, Math.round(245 * edgeFade)],
            }
          );
        } else if (isTail) {
          lights.push({
            position: [pBack.lon, pBack.lat, depthZ + 2.5],
            radius: 16,
            color: [255, 72, 72, Math.round(215 * edgeFade)],
          });
        }
      }
    }

    return { cars, lights, stationPulse };
  }
}
