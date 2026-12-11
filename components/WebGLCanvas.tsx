"use client";

import React, { useEffect, useRef, useState } from "react";
import type {
  AnimationStyle,
  BackdropTheme,
  BuildingOption,
  Doodle,
  FilterMode,
  LayoutMode,
  MouseMode,
  MuralSurface,
} from "@/lib/types";
import {
  buildWheatonCityMesh,
  isLineOfSightBlocked,
  MURAL_WALL_OFFSET,
  projectWheatonLonLat,
  raycastCitySurfaces,
  type CityMeshData,
  type CityPoi,
  type WheatonCityRaw,
} from "@/lib/cityGeometry";
import {
  WheatonMetroEngine,
  type WheatonMetroDataset,
} from "@/lib/wheatonMetroEngine";
import {
  WheatonTrafficEngine,
  type WheatonRoadsDataset,
} from "@/lib/wheatonTrafficEngine";
import { corsImageUrl } from "@/lib/imageUrl";

interface WebGLCanvasProps {
  doodles: Doodle[];
  paused: boolean;
  globalSpeed: number;
  backdropTheme: BackdropTheme;
  mouseMode: MouseMode;
  layoutMode: LayoutMode;
  filterMode: FilterMode;
  whiteFlashUntil: number;
  pitch3D: number; // degrees 0..55
  cloudsEnabled: boolean;
  cloudBoost?: boolean;
  poisEnabled: boolean;
  selectedDoodleId: string | null;
  nudgeSignal: { id: string; seq: number } | null;
  focusDoodleSignal: { id: string; seq: number; soloExtrude?: boolean } | null;
  fireworksSignal: { id: string; color: string; seq: number } | null;
  cityNavSignal: {
    action: "zoomIn" | "zoomOut" | "reset";
    seq: number;
  } | null;
  pickingBuilding: boolean;
  suppressAutoRotate: boolean;
  tourActive?: boolean;
  scenicSpot?: { x: number; z: number; dist: number; elevDeg: number } | null;
  selectedSurface: MuralSurface | null;
  onSelectDoodle: (doodle: Doodle | null) => void;
  onHoverDoodle?: (doodle: Doodle | null) => void;
  onPickSurface: (surface: MuralSurface) => void;
  onBuildingsLoaded: (buildings: BuildingOption[]) => void;
}

interface SpriteEntity {
  doodle: Doodle;
  texture: WebGLTexture | null;
  ready: boolean;
  loading: boolean;
  lastUsedFrame: number;
  retryCount?: number;
  nextRetryAt?: number;
  // Physics state in CSS pixels
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseSize: number;
  phase: number;
  orbitRadiusX: number;
  orbitRadiusY: number;
  orbitCenterX: number;
  orbitCenterY: number;
  orbitAngle: number;
  rotation: number;
  flipX: number;
  squash: number; // positive = squash X / stretch Y, decays to 0
  spawnTime: number;
  hoverAmount: number;
  boostAmount: number;
  // Quilt tile state (smoothed)
  tileX: number;
  tileY: number;
  tileW: number;
  tileH: number;
  renderSize: number;
  tileBounceX: number;
  tileBounceY: number;
  tileBounceVx: number;
  tileBounceVy: number;
  // Projected screen position when in 3D cylinder mode (for hit testing)
  cylScreenX: number;
  cylScreenY: number;
  cylScreenR: number;
  cylDepth: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  r: number;
  g: number;
  b: number;
}

interface FireworkSpark {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  r: number;
  g: number;
  b: number;
}

interface PendingFireworkBurst {
  doodleId: string;
  accentHex: string;
  triggerAtSec: number;
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  paletteIndex: number;
}

const ANIM_MODE_INDEX: Record<AnimationStyle, number> = {
  float: 0,
  swim: 1,
  bounce: 2,
  orbit: 3,
  dance: 4,
  wiggle: 5,
};

const THEME_INDEX: Record<BackdropTheme, number> = {
  midnight: 0,
  paper: 1,
  cosmic: 2,
  black: 3,
};

const FILTER_INDEX: Record<FilterMode, number> = {
  none: 0,
  white: 1,
  neon: 2,
  rainbow: 3,
  mono: 4,
  invert: 5,
};

const PERSPECTIVE_K = 0.48;

function unprojectPitchPoint(
  screenX: number,
  screenY: number,
  width: number,
  height: number,
  pitchRad: number
): { x: number; y: number; inside: boolean } {
  if (Math.abs(pitchRad) < 0.001) {
    return { x: screenX, y: screenY, inside: true };
  }
  const sx = (screenX / width) * 2 - 1;
  const sy = 1 - (screenY / height) * 2;
  const c = Math.cos(pitchRad);
  const sn = Math.sin(pitchRad);
  const s = 1 - pitchRad * 0.14;
  const denom = c * s + sy * sn * PERSPECTIVE_K;
  if (Math.abs(denom) < 0.001) {
    return { x: -9999, y: -9999, inside: false };
  }
  const py = sy / denom;
  const w = 1 - py * sn * PERSPECTIVE_K;
  const px = (sx * w) / s;
  const inside = Math.abs(px) <= 1 && Math.abs(py) <= 1;
  return {
    x: (px * 0.5 + 0.5) * width,
    y: (0.5 - py * 0.5) * height,
    inside,
  };
}

// ---------------- SHADERS ----------------

const BG_VERTEX_SHADER = `
  attribute vec2 a_pos;
  varying vec2 v_uv;
  void main() {
    v_uv = a_pos * 0.5 + 0.5;
    gl_Position = vec4(a_pos, 0.0, 1.0);
  }
`;

const BG_FRAGMENT_SHADER = `
  precision mediump float;
  varying vec2 v_uv;
  uniform float u_time;
  uniform vec2 u_resolution;
  uniform vec2 u_mouse;
  uniform float u_theme;
  uniform vec2 u_gridDims;
  uniform float u_gridAlpha;
  uniform float u_pitch;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  void main() {
    vec2 uv = v_uv;
    float aspect = u_resolution.x / max(u_resolution.y, 1.0);
    vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
    vec2 m = (u_mouse - 0.5) * vec2(aspect, 1.0);
    float mouseDist = length(p - m);

    float wave1 = sin(p.x * 2.4 + u_time * 0.25) * cos(p.y * 2.1 - u_time * 0.18);
    float wave2 = sin((p.x - p.y) * 3.0 - u_time * 0.22);

    vec3 col = vec3(0.0);

    if (u_theme < 0.5) {
      // Midnight Gallery
      vec3 baseA = vec3(0.045, 0.06, 0.12);
      vec3 baseB = vec3(0.08, 0.11, 0.22);
      vec3 aurora1 = vec3(0.11, 0.32, 0.48);
      vec3 aurora2 = vec3(0.28, 0.14, 0.42);
      col = mix(baseA, baseB, uv.y);
      col += aurora1 * smoothstep(-0.2, 0.95, wave1) * 0.22;
      col += aurora2 * smoothstep(0.0, 1.0, wave2) * 0.18;
      // Subtle dot grid
      vec2 grid = fract(uv * vec2(aspect * 24.0, 24.0)) - 0.5;
      float dotMask = smoothstep(0.08, 0.03, length(grid));
      col += vec3(0.25, 0.42, 0.65) * dotMask * 0.06;
      // Mouse soft light
      col += vec3(0.18, 0.45, 0.72) * exp(-mouseDist * 3.8) * 0.16;
    } else if (u_theme < 1.5) {
      // Warm Paper Studio
      vec3 paperA = vec3(0.975, 0.962, 0.935);
      vec3 paperB = vec3(0.945, 0.925, 0.895);
      col = mix(paperA, paperB, uv.y);
      col += vec3(0.025, 0.015, -0.01) * wave1;
      col += vec3(-0.01, 0.015, 0.025) * wave2;
      // Subtle paper grain
      float grain = (hash(floor(uv * u_resolution * 0.5)) - 0.5) * 0.022;
      col += grain;
      // Subtle sketchbook grid
      vec2 grid = fract(uv * vec2(aspect * 28.0, 28.0)) - 0.5;
      float dotMask = smoothstep(0.07, 0.02, length(grid));
      col -= vec3(0.06, 0.05, 0.04) * dotMask * 0.45;
      col -= vec3(0.02, 0.03, 0.05) * exp(-mouseDist * 4.5) * 0.25;
    } else if (u_theme < 2.5) {
      // Cosmic Nebula
      vec3 deep = vec3(0.03, 0.02, 0.08);
      vec3 nebA = vec3(0.36, 0.09, 0.45);
      vec3 nebB = vec3(0.07, 0.36, 0.52);
      col = deep;
      col += nebA * smoothstep(-0.1, 1.0, wave1) * 0.32;
      col += nebB * smoothstep(-0.2, 1.0, wave2) * 0.28;
      // Twinkling stars
      vec2 cell = floor(uv * vec2(aspect * 42.0, 42.0));
      vec2 f = fract(uv * vec2(aspect * 42.0, 42.0)) - 0.5;
      float h = hash(cell);
      if (h > 0.93) {
        float twinkle = 0.55 + 0.45 * sin(u_time * (2.0 + h * 4.0) + h * 30.0);
        float star = smoothstep(0.14, 0.01, length(f)) * twinkle;
        col += vec3(0.95, 0.97, 1.0) * star * 0.8;
      }
      col += vec3(0.45, 0.25, 0.78) * exp(-mouseDist * 3.5) * 0.2;
    } else {
      // Pure Black
      col = vec3(0.0);
    }

    if (u_gridAlpha > 0.001 && u_gridDims.x > 0.5 && u_gridDims.y > 0.5) {
      // Exact inverse 3D pitch homography so the faint grid matches 3D-pitched doodles 1:1
      vec2 screenNdc = uv * 2.0 - 1.0;
      float c = cos(u_pitch);
      float sn = sin(u_pitch);
      float s = 1.0 - u_pitch * 0.14;
      float denom = c * s + screenNdc.y * sn * 0.48;
      float py = screenNdc.y / max(abs(denom), 0.001) * sign(denom);
      float w = 1.0 - py * sn * 0.48;
      float px = screenNdc.x * w / s;

      if (abs(px) <= 1.001 && abs(py) <= 1.001 && w > 0.05) {
        vec2 planeUv = vec2(px * 0.5 + 0.5, py * 0.5 + 0.5);
        vec2 cellSizePx = u_resolution / u_gridDims;
        vec2 planePx = planeUv * u_resolution;
        vec2 cellLocal = mod(planePx, cellSizePx);
        float distX = min(cellLocal.x, cellSizePx.x - cellLocal.x);
        float distY = min(cellLocal.y, cellSizePx.y - cellLocal.y);
        float thickness = mix(1.0, 1.5, clamp(u_pitch, 0.0, 1.0));
        float lineMask = max(
          1.0 - smoothstep(0.0, thickness, distX),
          1.0 - smoothstep(0.0, thickness, distY)
        );
        // Subtle outer plane border when pitched in 3D
        float outerBorder = max(
          smoothstep(0.992, 1.0, abs(px)),
          smoothstep(0.992, 1.0, abs(py))
        ) * smoothstep(0.02, 0.2, u_pitch);
        lineMask = max(lineMask, outerBorder * 1.4);

        vec3 lineCol = (u_theme > 0.5 && u_theme < 1.5)
          ? vec3(0.2, 0.18, 0.16)
          : vec3(0.85, 0.92, 1.0);
        float depthFade = mix(1.0, clamp(1.15 - py * 0.35, 0.45, 1.2), smoothstep(0.0, 0.6, u_pitch));
        float lineStrength = (u_theme > 0.5 && u_theme < 1.5) ? 0.12 : 0.14;
        col = mix(col, lineCol, clamp(lineMask * lineStrength * depthFade * u_gridAlpha, 0.0, 0.45));
      }
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

const PARTICLE_VERTEX_SHADER = `
  attribute vec2 a_pos;
  attribute float a_size;
  attribute vec4 a_color;
  uniform vec2 u_resolution;
  uniform float u_dpr;
  uniform float u_pitch;
  varying vec4 v_color;

  void main() {
    vec2 ndc = vec2(
      (a_pos.x / u_resolution.x) * 2.0 - 1.0,
      1.0 - (a_pos.y / u_resolution.y) * 2.0
    );
    float c = cos(u_pitch);
    float sn = sin(u_pitch);
    float s = 1.0 - u_pitch * 0.14;
    float w = 1.0 - ndc.y * sn * 0.48;
    gl_Position = vec4(ndc.x * s, ndc.y * c * s, ndc.y * sn * 0.1, w);
    gl_PointSize = (a_size * u_dpr) / max(w, 0.45);
    v_color = a_color;
  }
`;

const PARTICLE_FRAGMENT_SHADER = `
  precision mediump float;
  varying vec4 v_color;

  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float dist = length(d);
    if (dist > 0.5) discard;
    float alpha = smoothstep(0.5, 0.05, dist) * v_color.a;
    gl_FragColor = vec4(v_color.rgb, alpha);
  }
`;

const SPRITE_VERTEX_SHADER = `
  attribute vec2 a_quad; // -0.5..0.5
  uniform vec2 u_resolution;
  uniform vec2 u_center;
  uniform vec2 u_size;
  uniform float u_rotation;
  uniform float u_flipX;
  uniform float u_pitch;
  varying vec2 v_uv;

  void main() {
    vec2 local = a_quad * u_size;
    float c = cos(u_rotation);
    float s = sin(u_rotation);
    vec2 rotated = vec2(
      local.x * c - local.y * s,
      local.x * s + local.y * c
    );
    vec2 world = u_center + rotated;
    vec2 ndc = vec2(
      (world.x / u_resolution.x) * 2.0 - 1.0,
      1.0 - (world.y / u_resolution.y) * 2.0
    );
    float cp = cos(u_pitch);
    float sp = sin(u_pitch);
    float sc = 1.0 - u_pitch * 0.14;
    float w = 1.0 - ndc.y * sp * 0.48;
    gl_Position = vec4(ndc.x * sc, ndc.y * cp * sc, ndc.y * sp * 0.1, w);
    float u = u_flipX < 0.0 ? (0.5 - a_quad.x) : (a_quad.x + 0.5);
    v_uv = vec2(u, a_quad.y + 0.5);
  }
`;

const SPRITE_FRAGMENT_SHADER = `
  precision mediump float;
  varying vec2 v_uv;
  uniform sampler2D u_tex;
  uniform float u_time;
  uniform float u_phase;
  uniform float u_animMode;
  uniform float u_highlight; // hover + selected
  uniform float u_spawnGlow;
  uniform vec3 u_accent;
  uniform float u_filterMode;
  uniform float u_whiteFlash;
  uniform float u_alphaScale;

  vec3 hueShift(vec3 col, float shift) {
    const vec3 k = vec3(0.57735, 0.57735, 0.57735);
    float cosAngle = cos(shift);
    return col * cosAngle + cross(k, col) * sin(shift) + k * dot(k, col) * (1.0 - cosAngle);
  }

  void main() {
    vec2 uv = v_uv;

    // GPU UV deformations by animation style
    if (abs(u_animMode - 1.0) < 0.2) {
      // Swim: fluid sine wave undulation across the sprite
      float wave = sin(uv.x * 7.5 - u_time * 5.2 + u_phase) * 0.032;
      uv.y += wave;
    } else if (abs(u_animMode - 5.0) < 0.2) {
      // Boil / Wiggle: classic hand-drawn frame-boil (8fps stepped distortion)
      float stepT = floor(u_time * 8.0 + u_phase * 5.0);
      uv.x += sin(uv.y * 16.0 + stepT * 2.7) * 0.012;
      uv.y += cos(uv.x * 16.0 - stepT * 3.1) * 0.012;
    } else if (abs(u_animMode - 4.0) < 0.2) {
      // Dance: slight groovy shear
      float beat = sin(u_time * 4.5 + u_phase);
      uv.x += (uv.y - 0.5) * beat * 0.055;
    }

    // Clamp UV border cleanly so deformed edges never wrap
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      discard;
    }

    vec4 texel = texture2D(u_tex, uv);

    // Soft halo ring when hovered, selected, or freshly spawned
    vec2 centered = v_uv - 0.5;
    float radial = length(centered);
    float ring = smoothstep(0.49, 0.42, radial) * smoothstep(0.28, 0.44, radial);
    float glowAmt = clamp(u_highlight * 0.55 + u_spawnGlow * 0.85, 0.0, 1.0);

    vec3 glowColor = u_accent * ring * glowAmt;
    float glowAlpha = ring * glowAmt * 0.45;

    // Slight brighten on highlight
    vec3 spriteRgb = texel.rgb + u_accent * (u_highlight * 0.14 + u_spawnGlow * 0.25);

    // Real-time GPU visual filters
    if (abs(u_filterMode - 1.0) < 0.2) {
      // Pure White silhouette
      spriteRgb = vec3(1.0);
    } else if (abs(u_filterMode - 2.0) < 0.2) {
      // Neon Glow boost
      float luma = dot(spriteRgb, vec3(0.299, 0.587, 0.114));
      vec3 sat = mix(vec3(luma), spriteRgb, 1.85);
      spriteRgb = clamp(sat * 1.28 + u_accent * 0.18, 0.0, 1.0);
    } else if (abs(u_filterMode - 3.0) < 0.2) {
      // Rainbow animated hue cycle
      spriteRgb = clamp(hueShift(spriteRgb, u_time * 1.4 + u_phase), 0.0, 1.0);
    } else if (abs(u_filterMode - 4.0) < 0.2) {
      // Noir high-contrast monochrome
      float g = dot(spriteRgb, vec3(0.299, 0.587, 0.114));
      float contrast = smoothstep(0.12, 0.88, g);
      spriteRgb = vec3(contrast);
    } else if (abs(u_filterMode - 5.0) < 0.2) {
      // Invert pop-art
      spriteRgb = 1.0 - clamp(spriteRgb, 0.0, 1.0);
    }

    // Timed Whiteout flash override (smoothly blends all doodles to pure white)
    spriteRgb = mix(spriteRgb, vec3(1.0), clamp(u_whiteFlash, 0.0, 1.0));
    glowColor = mix(glowColor, vec3(1.0) * ring * glowAmt, clamp(u_whiteFlash, 0.0, 1.0));

    vec3 finalRgb = mix(glowColor, spriteRgb, texel.a);
    float finalAlpha = clamp(texel.a + glowAlpha * (1.0 - texel.a), 0.0, 1.0) * u_alphaScale;

    if (finalAlpha < 0.01) discard;
    gl_FragColor = vec4(finalRgb, finalAlpha);
  }
`;

const CYL_SPRITE_VERTEX_SHADER = `
  attribute vec2 a_quad; // -0.5..0.5 subdivided mesh
  uniform vec2 u_resolution;
  uniform float u_radius;
  uniform float u_thetaCenter;
  uniform float u_thetaSpan;
  uniform float u_yCenter;
  uniform float u_ySpan;
  uniform float u_rotation;
  uniform float u_flipX;
  uniform float u_pitch;
  varying vec2 v_uv;

  void main() {
    float c = cos(u_rotation);
    float s = sin(u_rotation);
    vec2 rot = vec2(
      a_quad.x * c - a_quad.y * s,
      a_quad.x * s + a_quad.y * c
    );

    float theta = u_thetaCenter + rot.x * u_thetaSpan;
    float y0 = u_yCenter - rot.y * u_ySpan;
    float x0 = u_radius * sin(theta);
    float z0 = u_radius * cos(theta);

    float cp = cos(u_pitch);
    float sp = sin(u_pitch);
    float y1 = y0 * cp - z0 * sp;
    float z1 = y0 * sp + z0 * cp;

    float aspect = u_resolution.x / max(u_resolution.y, 1.0);
    float camDist = 3.15;
    float fovScale = 1.95;
    float camZ = max(0.35, camDist - z1);

    float ndcX = (x0 * fovScale) / (camZ * aspect);
    float ndcY = (y1 * fovScale) / camZ;
    gl_Position = vec4(ndcX, ndcY, -z1 * 0.1, 1.0);

    float u = u_flipX < 0.0 ? (0.5 - a_quad.x) : (a_quad.x + 0.5);
    v_uv = vec2(u, a_quad.y + 0.5);
  }
`;

const CYL_LINE_VERTEX_SHADER = `
  attribute vec2 a_cyl; // (theta, y)
  uniform vec2 u_resolution;
  uniform float u_radius;
  uniform float u_spin;
  uniform float u_pitch;
  varying float v_depth;

  void main() {
    float theta = a_cyl.x + u_spin;
    float y0 = a_cyl.y;
    float x0 = u_radius * sin(theta);
    float z0 = u_radius * cos(theta);

    float cp = cos(u_pitch);
    float sp = sin(u_pitch);
    float y1 = y0 * cp - z0 * sp;
    float z1 = y0 * sp + z0 * cp;

    float aspect = u_resolution.x / max(u_resolution.y, 1.0);
    float camDist = 3.15;
    float fovScale = 1.95;
    float camZ = max(0.35, camDist - z1);

    float ndcX = (x0 * fovScale) / (camZ * aspect);
    float ndcY = (y1 * fovScale) / camZ;
    gl_Position = vec4(ndcX, ndcY, -z1 * 0.1, 1.0);

    v_depth = clamp((z1 / max(u_radius, 0.001)) * 0.5 + 0.5, 0.0, 1.0);
  }
`;

const CYL_LINE_FRAGMENT_SHADER = `
  precision mediump float;
  varying float v_depth;
  uniform vec3 u_color;
  uniform float u_alpha;

  void main() {
    float fade = mix(0.28, 1.0, v_depth);
    gl_FragColor = vec4(u_color, u_alpha * fade);
  }
`;

const CITY_SOLID_VERTEX_SHADER = `
  attribute vec3 a_pos;
  attribute float a_shade;
  attribute float a_bIdx;
  uniform mat4 u_mvp;
  uniform float u_soloIdx;
  uniform float u_otherScale;
  varying float v_shade;
  varying float v_height;

  void main() {
    float isSolo = step(abs(a_bIdx - u_soloIdx), 0.5);
    float yScale = mix(u_otherScale, 1.0, isSolo);
    vec3 pos = vec3(a_pos.x, a_pos.y * yScale, a_pos.z);
    gl_Position = u_mvp * vec4(pos, 1.0);
    v_shade = mix(a_shade * 0.72, a_shade, mix(u_otherScale, 1.0, isSolo));
    v_height = pos.y;
  }
`;

const CITY_EDGE_VERTEX_SHADER = `
  attribute vec3 a_pos;
  attribute float a_bIdx;
  uniform mat4 u_mvp;
  uniform float u_soloIdx;
  uniform float u_otherScale;

  void main() {
    float isSolo = step(abs(a_bIdx - u_soloIdx), 0.5);
    float yScale = mix(u_otherScale, 1.0, isSolo);
    vec3 pos = vec3(a_pos.x, a_pos.y * yScale, a_pos.z);
    gl_Position = u_mvp * vec4(pos, 1.0);
  }
`;

const CITY_SOLID_FRAGMENT_SHADER = `
  precision mediump float;
  varying float v_shade;
  varying float v_height;
  uniform vec3 u_baseColor;
  uniform vec3 u_roofColor;

  void main() {
    vec3 col = mix(u_baseColor, u_roofColor, clamp(v_height * 4.5, 0.0, 1.0));
    gl_FragColor = vec4(col * v_shade, 1.0);
  }
`;

const CITY_LINE_VERTEX_SHADER = `
  attribute vec3 a_pos;
  uniform mat4 u_mvp;

  void main() {
    gl_Position = u_mvp * vec4(a_pos, 1.0);
  }
`;

const CITY_LINE_FRAGMENT_SHADER = `
  precision mediump float;
  uniform vec4 u_color;

  void main() {
    gl_FragColor = u_color;
  }
`;

const CITY_COLOR_LINE_VERTEX_SHADER = `
  attribute vec3 a_pos;
  attribute vec4 a_color;
  uniform mat4 u_mvp;
  varying vec4 v_color;

  void main() {
    gl_Position = u_mvp * vec4(a_pos, 1.0);
    v_color = a_color;
  }
`;

const CITY_COLOR_LINE_FRAGMENT_SHADER = `
  precision mediump float;
  varying vec4 v_color;

  void main() {
    gl_FragColor = v_color;
  }
`;

const CITY_MURAL_VERTEX_SHADER = `
  attribute vec3 a_pos;
  attribute vec2 a_uv;
  uniform mat4 u_mvp;
  varying vec2 v_uv;

  void main() {
    gl_Position = u_mvp * vec4(a_pos, 1.0);
    v_uv = a_uv;
  }
`;

const CITY_POINT_VERTEX_SHADER = `
  attribute vec3 a_pos;
  attribute float a_size;
  attribute vec4 a_color;
  uniform mat4 u_mvp;
  uniform float u_dpr;
  varying vec4 v_color;

  void main() {
    vec4 clip = u_mvp * vec4(a_pos, 1.0);
    gl_Position = clip;
    gl_PointSize = clamp((a_size * u_dpr) / max(clip.w, 0.25), 2.0, 96.0);
    v_color = a_color;
  }
`;

const CITY_POINT_FRAGMENT_SHADER = `
  precision mediump float;
  varying vec4 v_color;

  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float dist = length(d);
    if (dist > 0.5) discard;
    float glow = smoothstep(0.5, 0.0, dist);
    gl_FragColor = vec4(v_color.rgb, v_color.a * glow * glow);
  }
`;

// Ambient multi-octave domain-warped FBM cumulus cloud deck (adapted from planet-in-motion)
const CLOUD_VERTEX_SHADER = `
  attribute vec2 a_pos;
  varying vec2 v_ndc;
  void main() {
    v_ndc = a_pos;
    gl_Position = vec4(a_pos, 0.0, 1.0);
  }
`;

const CLOUD_FRAGMENT_SHADER = `
  precision mediump float;
  varying vec2 v_ndc;
  uniform vec2 u_resolution;
  uniform float u_time;
  uniform float u_density;
  uniform float u_bearing;
  uniform float u_theme;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.31, 311.73));
    p += dot(p, p + 41.27);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 5; i++) {
      v += a * noise2(p);
      p = rot * p * 2.02;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    if (u_density <= 0.004) discard;

    float aspect = u_resolution.x / max(1.0, u_resolution.y);
    vec2 p = vec2(v_ndc.x * aspect, v_ndc.y);

    // Rotate cloud field smoothly with camera bearing
    float cs = cos(-u_bearing);
    float sn = sin(-u_bearing);
    vec2 rp = mat2(cs, sn, -sn, cs) * p;

    vec2 drift = vec2(-u_time * 0.032, u_time * 0.011);
    vec2 cUv1 = rp * 1.38 + drift * 0.65 + vec2(u_time * 0.014, -u_time * 0.007);
    vec2 cUv2 = rp * 2.65 + drift * 1.15 + vec2(-u_time * 0.022, u_time * 0.012);

    float c1 = fbm(cUv1);
    float c2 = fbm(cUv2 + c1 * 0.56);
    float rawCloud = c1 * 0.60 + c2 * 0.50;

    float cloudMask = smoothstep(0.45, 0.84, rawCloud);
    float wisp = smoothstep(0.36, 0.80, fbm(rp * 1.9 - drift * 0.4 + vec2(3.7, 1.9)));
    float totalCloud = clamp(cloudMask * 0.86 + wisp * 0.22, 0.0, 1.0);

    vec3 cShadow;
    vec3 cMid;
    vec3 cTop;

    if (u_theme > 0.5 && u_theme < 1.5) {
      // Paper / daytime sunlit cumulus
      cShadow = vec3(0.42, 0.48, 0.56);
      cMid = vec3(0.76, 0.82, 0.88);
      cTop = vec3(0.98, 0.99, 1.0);
    } else if (u_theme >= 2.5) {
      // Pure Black subtle silver-slate mist
      cShadow = vec3(0.05, 0.06, 0.08);
      cMid = vec3(0.18, 0.21, 0.26);
      cTop = vec3(0.46, 0.52, 0.60);
    } else {
      // Midnight / Cosmic moonlit cumulus with soft cool rim
      cShadow = vec3(0.03, 0.06, 0.14);
      cMid = vec3(0.14, 0.24, 0.40);
      cTop = vec3(0.48, 0.64, 0.84);
    }

    vec3 cloudCol = mix(cShadow, cMid, smoothstep(0.24, 0.62, c2));
    cloudCol = mix(cloudCol, cTop, smoothstep(0.54, 0.86, c1 * 0.52 + c2 * 0.58));

    // Keep center slightly more open during interactive browsing, fuller when cloud density is boosted
    float radial = smoothstep(0.18, 1.25, length(v_ndc * vec2(0.85, 0.95)));
    float centerOpen = mix(0.52, 0.88, clamp((u_density - 0.8) * 1.4, 0.0, 1.0));
    float frameLift = mix(centerOpen, 1.12, radial);
    float alpha = clamp(totalCloud * u_density * 0.48 * frameLift, 0.0, 0.74);

    if (alpha < 0.004) discard;
    gl_FragColor = vec4(cloudCol, alpha);
  }
`;

// ---------------- HELPERS ----------------

interface QuiltLayout {
  cols: number;
  rows: number;
  cellW: number;
  cellH: number;
}

function computeQuiltLayout(
  count: number,
  width: number,
  height: number
): QuiltLayout {
  const n = Math.max(1, count);
  const targetAspect = width / Math.max(1, height);

  let bestCols = 1;
  let bestRows = n;
  let bestScore = Infinity;

  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cellAspect = (width / cols) / (height / rows);
    // Prefer cells closest to 1:1 square while penalizing excessive empty cells
    const aspectPenalty = Math.abs(Math.log(Math.max(0.01, cellAspect)));
    const emptyPenalty = ((cols * rows - n) / n) * 0.35;
    const score = aspectPenalty + emptyPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestCols = cols;
      bestRows = rows;
    }
  }

  // Avoid unused variable warning while keeping intent clear
  void targetAspect;

  return {
    cols: bestCols,
    rows: bestRows,
    cellW: width / bestCols,
    cellH: height / bestRows,
  };
}

function buildSubdividedQuad(segX: number, segY: number): Float32Array {
  const verts: number[] = [];
  for (let iy = 0; iy < segY; iy++) {
    const y0 = -0.5 + iy / segY;
    const y1 = -0.5 + (iy + 1) / segY;
    for (let ix = 0; ix < segX; ix++) {
      const x0 = -0.5 + ix / segX;
      const x1 = -0.5 + (ix + 1) / segX;
      verts.push(x0, y0, x1, y0, x0, y1, x0, y1, x1, y0, x1, y1);
    }
  }
  return new Float32Array(verts);
}

interface CylinderLayout {
  cols: number;
  rows: number;
  radius: number;
  height: number;
  cellArc: number;
  cellH: number;
}

function computeCylinderLayout(count: number): CylinderLayout {
  const n = Math.max(1, count);
  let rows = 1;
  let cols = Math.max(4, n);

  if (n > 5 && n <= 12) {
    rows = 2;
    cols = Math.max(4, Math.ceil(n / 2));
  } else if (n > 12) {
    rows = Math.max(2, Math.round(Math.sqrt(n / 2.8)));
    cols = Math.max(5, Math.ceil(n / rows));
  }

  const radius = 1.08;
  const cellArc = (Math.PI * 2) / cols;
  const idealCellH = radius * cellArc * 0.92;
  const totalH = Math.min(1.75, Math.max(0.85, rows * idealCellH));
  const cellH = totalH / rows;

  return { cols, rows, radius, height: totalH, cellArc, cellH };
}

function buildCylinderGridLines(layout: CylinderLayout): Float32Array {
  const pts: number[] = [];
  const halfH = layout.height / 2;
  const ringSegs = 64;

  // Horizontal latitude rings
  for (let r = 0; r <= layout.rows; r++) {
    const y = halfH - r * layout.cellH;
    for (let s = 0; s < ringSegs; s++) {
      const a0 = (s / ringSegs) * Math.PI * 2;
      const a1 = ((s + 1) / ringSegs) * Math.PI * 2;
      pts.push(a0, y, a1, y);
    }
  }

  // Vertical longitude lines
  for (let c = 0; c < layout.cols; c++) {
    const theta = c * layout.cellArc;
    pts.push(theta, -halfH, theta, halfH);
  }

  return new Float32Array(pts);
}

function projectCylinderCenter(
  theta: number,
  y0: number,
  radius: number,
  pitchRad: number,
  width: number,
  height: number
): { sx: number; sy: number; z1: number; camZ: number } {
  const x0 = radius * Math.sin(theta);
  const z0 = radius * Math.cos(theta);
  const cp = Math.cos(pitchRad);
  const sp = Math.sin(pitchRad);
  const y1 = y0 * cp - z0 * sp;
  const z1 = y0 * sp + z0 * cp;
  const aspect = width / Math.max(1, height);
  const camDist = 3.15;
  const fovScale = 1.95;
  const camZ = Math.max(0.35, camDist - z1);
  const ndcX = (x0 * fovScale) / (camZ * aspect);
  const ndcY = (y1 * fovScale) / camZ;
  return {
    sx: (ndcX * 0.5 + 0.5) * width,
    sy: (0.5 - ndcY * 0.5) * height,
    z1,
    camZ,
  };
}

function buildCityMvp(
  yaw: number,
  elevRad: number,
  dist: number,
  aspect: number,
  targetX = 0,
  targetY = 0.06,
  targetZ = 0
): Float32Array {
  // Camera position orbiting (targetX, targetY, targetZ)
  const eyeX = targetX + Math.sin(yaw) * Math.cos(elevRad) * dist;
  const eyeY = targetY + Math.sin(elevRad) * dist;
  const eyeZ = targetZ + Math.cos(yaw) * Math.cos(elevRad) * dist;

  // Forward (from eye to target)
  let fx = targetX - eyeX;
  let fy = targetY - eyeY;
  let fz = targetZ - eyeZ;
  const fLen = Math.hypot(fx, fy, fz) || 1;
  fx /= fLen;
  fy /= fLen;
  fz /= fLen;

  // Right = normalize(cross(forward, up(0,1,0)))
  let rx = -fz;
  const ry = 0;
  let rz = fx;
  const rLen = Math.hypot(rx, rz) || 1;
  rx /= rLen;
  rz /= rLen;

  // True Up = cross(right, forward)
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  // Perspective matrix (44 deg vertical FOV)
  const fov = (44 * Math.PI) / 180;
  const f = 1 / Math.tan(fov / 2);
  const near = 0.008;
  const far = 24.0;
  const nf = 1 / (near - far);

  // View matrix (column-major)
  const v0 = rx, v4 = ry, v8 = rz, v12 = -(rx * eyeX + ry * eyeY + rz * eyeZ);
  const v1 = ux, v5 = uy, v9 = uz, v13 = -(ux * eyeX + uy * eyeY + uz * eyeZ);
  const v2 = -fx, v6 = -fy, v10 = -fz, v14 = fx * eyeX + fy * eyeY + fz * eyeZ;

  // Multiply P * V (column-major)
  const p0 = f / Math.max(0.1, aspect);
  const p5 = f;
  const p10 = (far + near) * nf;
  const p14 = 2 * far * near * nf;

  return new Float32Array([
    p0 * v0, p5 * v1, p10 * v2, -v2,
    p0 * v4, p5 * v5, p10 * v6, -v6,
    p0 * v8, p5 * v9, p10 * v10, -v10,
    p0 * v12, p5 * v13, p10 * v14 + p14, -v14,
  ]);
}

function shortestAngleDelta(from: number, to: number): number {
  const diff = to - from;
  return Math.atan2(Math.sin(diff), Math.cos(diff));
}

function getCityCameraRay(
  screenX: number,
  screenY: number,
  width: number,
  height: number,
  cam: {
    yaw: number;
    elevRad: number;
    dist: number;
    targetX: number;
    targetY: number;
    targetZ: number;
  }
): { origin: [number, number, number]; dir: [number, number, number] } {
  const eyeX = cam.targetX + Math.sin(cam.yaw) * Math.cos(cam.elevRad) * cam.dist;
  const eyeY = cam.targetY + Math.sin(cam.elevRad) * cam.dist;
  const eyeZ = cam.targetZ + Math.cos(cam.yaw) * Math.cos(cam.elevRad) * cam.dist;

  let fx = cam.targetX - eyeX;
  let fy = cam.targetY - eyeY;
  let fz = cam.targetZ - eyeZ;
  const fLen = Math.hypot(fx, fy, fz) || 1;
  fx /= fLen;
  fy /= fLen;
  fz /= fLen;

  let rx = -fz;
  const ry = 0;
  let rz = fx;
  const rLen = Math.hypot(rx, rz) || 1;
  rx /= rLen;
  rz /= rLen;

  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  const aspect = width / Math.max(1, height);
  const tanHalfFov = Math.tan((44 * Math.PI) / 360);
  const ndcX = (screenX / width) * 2 - 1;
  const ndcY = 1 - (screenY / height) * 2;

  let dx = fx + rx * (ndcX * aspect * tanHalfFov) + ux * (ndcY * tanHalfFov);
  let dy = fy + ry * (ndcX * aspect * tanHalfFov) + uy * (ndcY * tanHalfFov);
  let dz = fz + rz * (ndcX * aspect * tanHalfFov) + uz * (ndcY * tanHalfFov);
  const dLen = Math.hypot(dx, dy, dz) || 1;
  dx /= dLen;
  dy /= dLen;
  dz /= dLen;

  return {
    origin: [eyeX, eyeY, eyeZ],
    dir: [dx, dy, dz],
  };
}

function projectWorldPoint(
  m: Float32Array,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number
): { sx: number; sy: number; depth: number; visible: boolean } {
  const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
  const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
  const cz = m[2] * x + m[6] * y + m[10] * z + m[14];
  const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (cw <= 0.05) {
    return { sx: -9999, sy: -9999, depth: 999, visible: false };
  }
  const ndcX = cx / cw;
  const ndcY = cy / cw;
  const ndcZ = cz / cw;
  return {
    sx: (ndcX * 0.5 + 0.5) * width,
    sy: (0.5 - ndcY * 0.5) * height,
    depth: ndcZ,
    visible: ndcX >= -1.1 && ndcX <= 1.1 && ndcY >= -1.1 && ndcY <= 1.1 && ndcZ >= -1 && ndcZ <= 1,
  };
}

const MAX_TEX_DIM = 512;
const MAX_RESIDENT_TEXTURES = 120;
const MAX_CONCURRENT_TEX_LOADS = 10;

function downsampleImageForWebGL(img: HTMLImageElement): TexImageSource {
  const nw = img.naturalWidth || img.width;
  const nh = img.naturalHeight || img.height;
  if (nw <= MAX_TEX_DIM && nh <= MAX_TEX_DIM) {
    return img;
  }
  const scale = MAX_TEX_DIM / Math.max(nw, nh);
  const w = Math.max(1, Math.round(nw * scale));
  const h = Math.max(1, Math.round(nh * scale));
  const off = document.createElement("canvas");
  off.width = w;
  off.height = h;
  const ctx = off.getContext("2d");
  if (!ctx) return img;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, w, h);
  return off;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) / 255;
    const g = parseInt(clean[1] + clean[1], 16) / 255;
    const b = parseInt(clean[2] + clean[2], 16) / 255;
    return [r, g, b];
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    return [r, g, b];
  }
  return [0.22, 0.74, 0.97];
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error("Shader compile error:", gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(
  gl: WebGLRenderingContext,
  vsSource: string,
  fsSource: string
): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  if (!vs || !fs) return null;
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error("Program link error:", gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return program;
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

export default function WebGLCanvas({
  doodles,
  paused,
  globalSpeed,
  backdropTheme,
  mouseMode,
  layoutMode,
  filterMode,
  whiteFlashUntil,
  pitch3D,
  cloudsEnabled,
  cloudBoost = false,
  poisEnabled,
  selectedDoodleId,
  nudgeSignal,
  focusDoodleSignal,
  fireworksSignal,
  cityNavSignal,
  pickingBuilding,
  suppressAutoRotate,
  tourActive = false,
  scenicSpot = null,
  selectedSurface,
  onSelectDoodle,
  onHoverDoodle,
  onPickSurface,
  onBuildingsLoaded,
}: WebGLCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const entitiesRef = useRef<Map<string, SpriteEntity>>(new Map());
  const particlesRef = useRef<Particle[]>([]);
  const glRef = useRef<WebGLRenderingContext | null>(null);
  const inFlightTexLoadsRef = useRef<number>(0);
  const residentTexCountRef = useRef<number>(0);
  const frameCounterRef = useRef<number>(0);
  const sizeRef = useRef({ width: 1200, height: 800, dpr: 1 });
  const mouseRef = useRef({ x: -9999, y: -9999, active: false });
  const hoveredIdRef = useRef<string | null>(null);
  const currentPitchRadRef = useRef(0);
  const cityMeshRef = useRef<CityMeshData | null>(null);
  const cityCenterRef = useRef<[number, number]>([
    -77.06633350022818, 39.04971499975322,
  ]);
  const metroRef = useRef<{
    engine: WheatonMetroEngine;
    trackVerts: Float32Array;
    trackCount: number;
    stations: { name: string; x: number; z: number }[];
  } | null>(null);
  const trafficRef = useRef<WheatonTrafficEngine | null>(null);
  const cityLoadingRef = useRef(false);
  const cityCameraRef = useRef({
    yaw: 0.55,
    elevRad: (24 * Math.PI) / 180,
    dist: 0.82,
    targetX: 0.56,
    targetY: 0.03,
    targetZ: 0.485,
    dragMode: "none" as "none" | "pan" | "orbit" | "pinch",
    lastX: 0,
    lastY: 0,
    dragMoved: false,
    userMovedCamera: false,
    lastUserInteractSec: 0,
    // Kinetic pan inertia (Mapbox-style smooth glide on release)
    velX: 0,
    velZ: 0,
    // Smooth double-tap zoom target
    zoomAnimUntilSec: 0,
    zoomAnimDist: 2.05,
    zoomAnimTargetX: 0,
    zoomAnimTargetZ: 0,
    // Cinematic focus-on-building state
    focusDoodleId: null as string | null,
    focusStartSec: 0,
    focusUntilSec: 0,
    // Temporary solo-extrusion spotlight when clicking a submission card
    soloDoodleId: null as string | null,
    soloUntilSec: 0,
    // Cached unobstructed (yaw, elevRad) for current focusDoodleId
    focusResolvedId: null as string | null,
    focusBaseYaw: 0,
    focusElevRad: (14 * Math.PI) / 180,
  });
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(
    new Map()
  );
  const pinchRef = useRef<{
    dist: number;
    angle: number;
    midX: number;
    midY: number;
    twistUnlocked: boolean;
    accumAngle: number;
  } | null>(null);
  const lastTapRef = useRef<{ timeMs: number; x: number; y: number } | null>(
    null
  );
  const cityHitsRef = useRef<
    { doodle: Doodle; sx: number; sy: number; r: number; depth: number }[]
  >([]);
  const hoveredSurfaceRef = useRef<MuralSurface | null>(null);
  const fireworksRef = useRef<FireworkSpark[]>([]);
  const pendingBurstsRef = useRef<PendingFireworkBurst[]>([]);
  const keysRef = useRef<Set<string>>(new Set());
  const shiftKeyRef = useRef(false);
  const [cityPois, setCityPois] = useState<CityPoi[]>([]);
  const poiListRef = useRef<CityPoi[]>([]);
  const poiElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const bizStemDataRef = useRef<{ verts: Float32Array; count: number } | null>(
    null
  );

  // Latest props in refs so the RAF loop never restarts unnecessarily
  const propsRef = useRef({
    paused,
    globalSpeed,
    backdropTheme,
    mouseMode,
    layoutMode,
    filterMode,
    whiteFlashUntil,
    pitch3D,
    cloudsEnabled,
    cloudBoost,
    poisEnabled,
    selectedDoodleId,
    pickingBuilding,
    suppressAutoRotate,
    tourActive,
    scenicSpot,
    selectedSurface,
    onSelectDoodle,
    onHoverDoodle,
    onPickSurface,
    onBuildingsLoaded,
  });

  useEffect(() => {
    propsRef.current = {
      paused,
      globalSpeed,
      backdropTheme,
      mouseMode,
      layoutMode,
      filterMode,
      whiteFlashUntil,
      pitch3D,
      cloudsEnabled,
      cloudBoost,
      poisEnabled,
      selectedDoodleId,
      pickingBuilding,
      suppressAutoRotate,
      tourActive,
      scenicSpot,
      selectedSurface,
      onSelectDoodle,
      onHoverDoodle,
      onPickSurface,
      onBuildingsLoaded,
    };
  }, [
    paused,
    globalSpeed,
    backdropTheme,
    mouseMode,
    layoutMode,
    filterMode,
    whiteFlashUntil,
    pitch3D,
    cloudsEnabled,
    cloudBoost,
    poisEnabled,
    selectedDoodleId,
    pickingBuilding,
    suppressAutoRotate,
    tourActive,
    scenicSpot,
    selectedSurface,
    onSelectDoodle,
    onHoverDoodle,
    onPickSurface,
    onBuildingsLoaded,
  ]);

  const spawnBurst = (x: number, y: number, hexColor: string, count = 28) => {
    const [r, g, b] = hexToRgb(hexColor);
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.35;
      const speed = 55 + Math.random() * 170;
      particlesRef.current.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0,
        maxLife: 0.65 + Math.random() * 0.55,
        size: 5 + Math.random() * 9,
        r: Math.min(1, r + Math.random() * 0.25),
        g: Math.min(1, g + Math.random() * 0.25),
        b: Math.min(1, b + Math.random() * 0.25),
      });
    }
  };

  // Lazy-load Downtown Wheaton, MD building footprints when City mode is selected
  useEffect(() => {
    if (layoutMode !== "city" || cityMeshRef.current || cityLoadingRef.current) {
      return;
    }
    cityLoadingRef.current = true;
    Promise.all([
      fetch("/data/wheaton-buildings.json").then((res) => {
        if (!res.ok) throw new Error("Failed to load Wheaton buildings");
        return res.json() as Promise<WheatonCityRaw>;
      }),
      fetch("/data/wheaton-metro.json")
        .then((res) =>
          res.ok ? (res.json() as Promise<WheatonMetroDataset>) : null
        )
        .catch(() => null),
      fetch("/data/wheaton-businesses.json")
        .then((res) =>
          res.ok
            ? (res.json() as Promise<{
                businesses?: {
                  id: string;
                  name: string;
                  category: string;
                  x: number;
                  z: number;
                }[];
              }>)
            : null
        )
        .catch(() => null),
      fetch("/data/wheaton-roads.json")
        .then((res) =>
          res.ok ? (res.json() as Promise<WheatonRoadsDataset>) : null
        )
        .catch(() => null),
    ])
      .then(([raw, metroData, bizData, roadsData]) => {
        cityCenterRef.current = raw.center;
        const mesh = buildWheatonCityMesh(raw);
        cityMeshRef.current = mesh;

        if (roadsData && Array.isArray(roadsData.roads) && roadsData.roads.length > 0) {
          trafficRef.current = new WheatonTrafficEngine(
            roadsData.roads,
            raw.center
          );
        }

        if (metroData && Array.isArray(metroData.track) && metroData.track.length >= 2) {
          const trackPts: number[] = [];
          const trackY = -0.045; // deep subterranean Red Line tunnel beneath Georgia Ave
          for (let i = 0; i < metroData.track.length - 1; i++) {
            const [x0, z0] = projectWheatonLonLat(
              metroData.track[i][0],
              metroData.track[i][1],
              raw.center
            );
            const [x1, z1] = projectWheatonLonLat(
              metroData.track[i + 1][0],
              metroData.track[i + 1][1],
              raw.center
            );
            trackPts.push(x0, trackY, z0, x1, trackY, z1);
          }
          const stations = (metroData.stations || []).map((st) => {
            const [x, z] = projectWheatonLonLat(st.lon, st.lat, raw.center);
            // Vertical escalator shaft connecting deep underground platform to street level
            trackPts.push(x, trackY, z, x, 0.012, z);
            return { name: st.name, x, z };
          });
          metroRef.current = {
            engine: new WheatonMetroEngine(metroData),
            trackVerts: new Float32Array(trackPts),
            trackCount: trackPts.length / 3,
            stations,
          };

          // Add Metro stations as POIs with tall vertical stems rising from street entrance
          const extraStems: number[] = [];
          const combinedPois: CityPoi[] = [...mesh.pois];
          for (const st of stations) {
            const topY = 0.16;
            combinedPois.push({
              id: `metro-${st.name}`,
              name: `${st.name} Metro`,
              x: st.x,
              y: 0.012,
              z: st.z,
              topY,
              kind: "metro",
            });
            extraStems.push(st.x, 0.012, st.z, st.x, topY, st.z);
          }
          const mergedStems = new Float32Array(
            mesh.poiStemVerts.length + extraStems.length
          );
          mergedStems.set(mesh.poiStemVerts, 0);
          mergedStems.set(extraStems, mesh.poiStemVerts.length);
          mesh.poiStemVerts = mergedStems;
          mesh.poiStemCount = mergedStems.length / 3;
          mesh.pois = combinedPois;
        }

        // Add local Wheaton businesses with warm amber 3D vertical stem lines
        if (bizData && Array.isArray(bizData.businesses) && bizData.businesses.length > 0) {
          const bizStems: number[] = [];
          const bizPois: CityPoi[] = [];
          for (let i = 0; i < bizData.businesses.length; i++) {
            const b = bizData.businesses[i];
            const baseY = 0.022;
            const topY = baseY + 0.068 + (i % 3) * 0.018;
            bizPois.push({
              id: b.id,
              name: b.name,
              x: b.x,
              y: baseY,
              z: b.z,
              topY,
              kind: "business",
            });
            bizStems.push(b.x, baseY, b.z, b.x, topY, b.z);
          }
          bizStemDataRef.current = {
            verts: new Float32Array(bizStems),
            count: bizStems.length / 3,
          };
          // Order: Metro first, then major Landmarks, then Local Businesses (collision culling prioritizes cleanly!)
          const metroPois = mesh.pois.filter((p) => p.kind === "metro");
          const landmarkPois = mesh.pois.filter((p) => p.kind === "landmark");
          mesh.pois = [...metroPois, ...landmarkPois, ...bizPois];
        }

        poiListRef.current = mesh.pois;
        setCityPois(mesh.pois);

        // Build deduplicated list of mural-ready Wheaton buildings for the picker dropdown
        const seen = new Map<string, number>();
        const options: BuildingOption[] = [];
        const nameCounts = new Map<string, number>();
        for (const slot of mesh.muralSlots) {
          if (seen.has(slot.buildingId)) continue;
          seen.set(slot.buildingId, 1);
          const baseName = slot.buildingName || "Wheaton Building";
          const count = (nameCounts.get(baseName) ?? 0) + 1;
          nameCounts.set(baseName, count);
          options.push({
            id: slot.buildingId,
            name: count === 1 ? baseName : `${baseName} #${count}`,
          });
        }
        propsRef.current.onBuildingsLoaded(options);
      })
      .catch((err) => {
        console.error("Could not load Downtown Wheaton footprints:", err);
      })
      .finally(() => {
        cityLoadingRef.current = false;
      });
  }, [layoutMode]);

  // Handle focus-on-building zoom signal (triggered after submitting or spotlighting a mural)
  useEffect(() => {
    if (!focusDoodleSignal) return;
    const nowSec = performance.now() / 1000;
    cityCameraRef.current.focusDoodleId = focusDoodleSignal.id;
    cityCameraRef.current.focusResolvedId = null;
    cityCameraRef.current.focusStartSec = nowSec;
    cityCameraRef.current.focusUntilSec = nowSec + 6.5;
    cityCameraRef.current.soloDoodleId = focusDoodleSignal.soloExtrude
      ? focusDoodleSignal.id
      : null;
    cityCameraRef.current.soloUntilSec = focusDoodleSignal.soloExtrude
      ? nowSec + 5.5
      : 0;
    cityCameraRef.current.userMovedCamera = false;
  }, [focusDoodleSignal]);

  // Queue 3 staggered celebratory 3D firework bursts above the target building
  useEffect(() => {
    if (!fireworksSignal) return;
    const nowSec = performance.now() / 1000;
    pendingBurstsRef.current.push(
      {
        doodleId: fireworksSignal.id,
        accentHex: fireworksSignal.color || "#38bdf8",
        triggerAtSec: nowSec + 0.05,
        offsetX: 0,
        offsetY: 0.11,
        offsetZ: 0,
        paletteIndex: 0,
      },
      {
        doodleId: fireworksSignal.id,
        accentHex: fireworksSignal.color || "#facc15",
        triggerAtSec: nowSec + 0.55,
        offsetX: 0.055,
        offsetY: 0.15,
        offsetZ: -0.04,
        paletteIndex: 1,
      },
      {
        doodleId: fireworksSignal.id,
        accentHex: fireworksSignal.color || "#f472b6",
        triggerAtSec: nowSec + 1.05,
        offsetX: -0.05,
        offsetY: 0.13,
        offsetZ: 0.045,
        paletteIndex: 2,
      }
    );
  }, [fireworksSignal]);

  // Handle floating map navigation buttons (+, -, Reset)
  useEffect(() => {
    if (!cityNavSignal) return;
    const cam = cityCameraRef.current;
    cam.focusDoodleId = null;
    cam.focusUntilSec = 0;
    cam.lastUserInteractSec = performance.now() / 1000;
    if (cityNavSignal.action === "zoomIn") {
      cam.dist = Math.max(0.16, cam.dist * 0.72);
      cam.userMovedCamera = true;
    } else if (cityNavSignal.action === "zoomOut") {
      cam.dist = Math.min(5.6, cam.dist * 1.38);
      cam.userMovedCamera = true;
    } else if (cityNavSignal.action === "reset") {
      cam.targetX = 0.56;
      cam.targetY = 0.03;
      cam.targetZ = 0.485;
      cam.dist = 0.82;
      cam.elevRad = (24 * Math.PI) / 180;
      cam.userMovedCamera = false;
    }
  }, [cityNavSignal]);

  // Handle nudge / boost signal from UI
  useEffect(() => {
    if (!nudgeSignal) return;
    const entity = entitiesRef.current.get(nudgeSignal.id);
    if (!entity) return;
    const angle = Math.random() * Math.PI * 2;
    entity.vx += Math.cos(angle) * 240;
    entity.vy += Math.sin(angle) * 240;
    entity.squash = 0.38;
    entity.boostAmount = 1.0;
    spawnBurst(entity.x, entity.y, entity.doodle.accentColor, 34);
  }, [nudgeSignal]);

  // Sync doodles list with WebGL textures & sprite entities
  useEffect(() => {
    const gl = glRef.current;
    const map = entitiesRef.current;
    const incomingIds = new Set(doodles.map((d) => d.id));
    const { width, height } = sizeRef.current;

    // Remove deleted doodles & free their WebGL textures
    for (const [id, entity] of map.entries()) {
      if (!incomingIds.has(id)) {
        if (gl && entity.texture) {
          gl.deleteTexture(entity.texture);
          residentTexCountRef.current = Math.max(
            0,
            residentTexCountRef.current - 1
          );
        }
        map.delete(id);
      }
    }

    // Add new doodles (textures are loaded lazily on demand when visible in frustum)
    const nowSec = performance.now() / 1000;
    for (const doodle of doodles) {
      if (map.has(doodle.id)) {
        const existing = map.get(doodle.id)!;
        existing.doodle = doodle;
        continue;
      }

      const startX =
        doodle.x !== undefined
          ? Math.max(90, Math.min(width - 90, doodle.x * width))
          : 120 + Math.random() * Math.max(200, width - 240);
      const startY =
        doodle.y !== undefined
          ? Math.max(110, Math.min(height - 90, doodle.y * height))
          : 130 + Math.random() * Math.max(200, height - 260);

      const angle = Math.random() * Math.PI * 2;
      const baseVel =
        doodle.animation === "bounce"
          ? 125
          : doodle.animation === "swim"
          ? 85
          : 32;

      const entity: SpriteEntity = {
        doodle,
        texture: null,
        ready: false,
        loading: false,
        lastUsedFrame: 0,
        x: startX,
        y: startY,
        vx:
          doodle.animation === "swim"
            ? (Math.random() > 0.5 ? 1 : -1) * baseVel
            : Math.cos(angle) * baseVel,
        vy:
          doodle.animation === "swim"
            ? (Math.random() - 0.5) * 18
            : Math.sin(angle) * baseVel,
        baseSize: 136,
        phase: Math.random() * Math.PI * 2,
        orbitRadiusX: 90 + Math.random() * Math.min(220, width * 0.22),
        orbitRadiusY: 65 + Math.random() * Math.min(160, height * 0.2),
        orbitCenterX: width * (0.3 + Math.random() * 0.4),
        orbitCenterY: height * (0.32 + Math.random() * 0.36),
        orbitAngle: Math.random() * Math.PI * 2,
        rotation: 0,
        flipX: 1,
        squash: 0,
        spawnTime: nowSec,
        hoverAmount: 0,
        boostAmount: 0,
        tileX: startX,
        tileY: startY,
        tileW: 160,
        tileH: 160,
        renderSize: 136 * doodle.scale,
        tileBounceX: 0,
        tileBounceY: 0,
        tileBounceVx: (Math.random() > 0.5 ? 1 : -1) * (0.42 + Math.random() * 0.28),
        tileBounceVy: (Math.random() > 0.5 ? 1 : -1) * (0.36 + Math.random() * 0.28),
        cylScreenX: startX,
        cylScreenY: startY,
        cylScreenR: 60,
        cylDepth: 0,
      };

      map.set(doodle.id, entity);
      spawnBurst(startX, startY, doodle.accentColor, 26);
    }
  }, [doodles]);

  // Main WebGL initialization & render loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl =
      canvas.getContext("webgl", {
        alpha: false,
        antialias: true,
        depth: true,
        premultipliedAlpha: false,
      }) ||
      (canvas.getContext("experimental-webgl") as WebGLRenderingContext | null);

    if (!gl) {
      console.error("WebGL is not supported in this browser.");
      return;
    }

    glRef.current = gl;

    const bgProgram = createProgram(gl, BG_VERTEX_SHADER, BG_FRAGMENT_SHADER);
    const particleProgram = createProgram(
      gl,
      PARTICLE_VERTEX_SHADER,
      PARTICLE_FRAGMENT_SHADER
    );
    const spriteProgram = createProgram(
      gl,
      SPRITE_VERTEX_SHADER,
      SPRITE_FRAGMENT_SHADER
    );
    const cylSpriteProgram = createProgram(
      gl,
      CYL_SPRITE_VERTEX_SHADER,
      SPRITE_FRAGMENT_SHADER
    );
    const cylLineProgram = createProgram(
      gl,
      CYL_LINE_VERTEX_SHADER,
      CYL_LINE_FRAGMENT_SHADER
    );
    const citySolidProgram = createProgram(
      gl,
      CITY_SOLID_VERTEX_SHADER,
      CITY_SOLID_FRAGMENT_SHADER
    );
    const cityEdgeProgram = createProgram(
      gl,
      CITY_EDGE_VERTEX_SHADER,
      CITY_LINE_FRAGMENT_SHADER
    );
    const cityLineProgram = createProgram(
      gl,
      CITY_LINE_VERTEX_SHADER,
      CITY_LINE_FRAGMENT_SHADER
    );
    const cityColorLineProgram = createProgram(
      gl,
      CITY_COLOR_LINE_VERTEX_SHADER,
      CITY_COLOR_LINE_FRAGMENT_SHADER
    );
    const cityMuralProgram = createProgram(
      gl,
      CITY_MURAL_VERTEX_SHADER,
      SPRITE_FRAGMENT_SHADER
    );
    const cityPointProgram = createProgram(
      gl,
      CITY_POINT_VERTEX_SHADER,
      CITY_POINT_FRAGMENT_SHADER
    );
    const cloudProgram = createProgram(
      gl,
      CLOUD_VERTEX_SHADER,
      CLOUD_FRAGMENT_SHADER
    );

    if (
      !bgProgram ||
      !particleProgram ||
      !spriteProgram ||
      !cylSpriteProgram ||
      !cylLineProgram ||
      !citySolidProgram ||
      !cityEdgeProgram ||
      !cityLineProgram ||
      !cityColorLineProgram ||
      !cityMuralProgram ||
      !cityPointProgram ||
      !cloudProgram
    )
      return;

    // Fullscreen quad buffer (-1..1)
    const bgBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, bgBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    // Sprite quad buffer (-0.5..0.5)
    const spriteBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5,
      ]),
      gl.STATIC_DRAW
    );

    // Subdivided mesh buffer for curved 3D cylinder doodles (10x2 segments)
    const cylMeshVerts = buildSubdividedQuad(10, 2);
    const cylMeshVertexCount = cylMeshVerts.length / 2;
    const cylMeshBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cylMeshBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, cylMeshVerts, gl.STATIC_DRAW);

    // Dynamic line buffer for faint 3D cylinder grid wireframe
    const cylLineBuffer = gl.createBuffer();
    let cachedCylCols = -1;
    let cachedCylRows = -1;
    let cylLineVertexCount = 0;

    // 3D Downtown Wheaton City buffers (populated lazily when JSON arrives)
    const citySolidBuffer = gl.createBuffer();
    const cityEdgeBuffer = gl.createBuffer();
    const cityRoadBuffer = gl.createBuffer();
    const cityBoundaryBuffer = gl.createBuffer();
    const cityPoiStemBuffer = gl.createBuffer();
    const cityBizStemBuffer = gl.createBuffer();
    const cityMuralBuffer = gl.createBuffer();
    const metroTrackBuffer = gl.createBuffer();
    const metroCarBuffer = gl.createBuffer();
    const metroPointPosBuffer = gl.createBuffer();
    const metroPointSizeBuffer = gl.createBuffer();
    const metroPointColorBuffer = gl.createBuffer();
    const trafficStreakPosBuffer = gl.createBuffer();
    const trafficStreakColBuffer = gl.createBuffer();
    let cityUploaded = false;
    let metroUploaded = false;
    let bizUploaded = false;

    // Particle dynamic buffers
    const particlePosBuffer = gl.createBuffer();
    const particleSizeBuffer = gl.createBuffer();
    const particleColorBuffer = gl.createBuffer();

    // Attribute & uniform locations
    const bgLoc = {
      pos: gl.getAttribLocation(bgProgram, "a_pos"),
      time: gl.getUniformLocation(bgProgram, "u_time"),
      resolution: gl.getUniformLocation(bgProgram, "u_resolution"),
      mouse: gl.getUniformLocation(bgProgram, "u_mouse"),
      theme: gl.getUniformLocation(bgProgram, "u_theme"),
      gridDims: gl.getUniformLocation(bgProgram, "u_gridDims"),
      gridAlpha: gl.getUniformLocation(bgProgram, "u_gridAlpha"),
      pitch: gl.getUniformLocation(bgProgram, "u_pitch"),
    };

    const partLoc = {
      pos: gl.getAttribLocation(particleProgram, "a_pos"),
      size: gl.getAttribLocation(particleProgram, "a_size"),
      color: gl.getAttribLocation(particleProgram, "a_color"),
      resolution: gl.getUniformLocation(particleProgram, "u_resolution"),
      dpr: gl.getUniformLocation(particleProgram, "u_dpr"),
      pitch: gl.getUniformLocation(particleProgram, "u_pitch"),
    };

    const sprLoc = {
      quad: gl.getAttribLocation(spriteProgram, "a_quad"),
      resolution: gl.getUniformLocation(spriteProgram, "u_resolution"),
      center: gl.getUniformLocation(spriteProgram, "u_center"),
      size: gl.getUniformLocation(spriteProgram, "u_size"),
      rotation: gl.getUniformLocation(spriteProgram, "u_rotation"),
      flipX: gl.getUniformLocation(spriteProgram, "u_flipX"),
      pitch: gl.getUniformLocation(spriteProgram, "u_pitch"),
      tex: gl.getUniformLocation(spriteProgram, "u_tex"),
      time: gl.getUniformLocation(spriteProgram, "u_time"),
      phase: gl.getUniformLocation(spriteProgram, "u_phase"),
      animMode: gl.getUniformLocation(spriteProgram, "u_animMode"),
      highlight: gl.getUniformLocation(spriteProgram, "u_highlight"),
      spawnGlow: gl.getUniformLocation(spriteProgram, "u_spawnGlow"),
      accent: gl.getUniformLocation(spriteProgram, "u_accent"),
      filterMode: gl.getUniformLocation(spriteProgram, "u_filterMode"),
      whiteFlash: gl.getUniformLocation(spriteProgram, "u_whiteFlash"),
      alphaScale: gl.getUniformLocation(spriteProgram, "u_alphaScale"),
    };

    const cylSprLoc = {
      quad: gl.getAttribLocation(cylSpriteProgram, "a_quad"),
      resolution: gl.getUniformLocation(cylSpriteProgram, "u_resolution"),
      radius: gl.getUniformLocation(cylSpriteProgram, "u_radius"),
      thetaCenter: gl.getUniformLocation(cylSpriteProgram, "u_thetaCenter"),
      thetaSpan: gl.getUniformLocation(cylSpriteProgram, "u_thetaSpan"),
      yCenter: gl.getUniformLocation(cylSpriteProgram, "u_yCenter"),
      ySpan: gl.getUniformLocation(cylSpriteProgram, "u_ySpan"),
      rotation: gl.getUniformLocation(cylSpriteProgram, "u_rotation"),
      flipX: gl.getUniformLocation(cylSpriteProgram, "u_flipX"),
      pitch: gl.getUniformLocation(cylSpriteProgram, "u_pitch"),
      tex: gl.getUniformLocation(cylSpriteProgram, "u_tex"),
      time: gl.getUniformLocation(cylSpriteProgram, "u_time"),
      phase: gl.getUniformLocation(cylSpriteProgram, "u_phase"),
      animMode: gl.getUniformLocation(cylSpriteProgram, "u_animMode"),
      highlight: gl.getUniformLocation(cylSpriteProgram, "u_highlight"),
      spawnGlow: gl.getUniformLocation(cylSpriteProgram, "u_spawnGlow"),
      accent: gl.getUniformLocation(cylSpriteProgram, "u_accent"),
      filterMode: gl.getUniformLocation(cylSpriteProgram, "u_filterMode"),
      whiteFlash: gl.getUniformLocation(cylSpriteProgram, "u_whiteFlash"),
      alphaScale: gl.getUniformLocation(cylSpriteProgram, "u_alphaScale"),
    };

    const cylLineLoc = {
      cyl: gl.getAttribLocation(cylLineProgram, "a_cyl"),
      resolution: gl.getUniformLocation(cylLineProgram, "u_resolution"),
      radius: gl.getUniformLocation(cylLineProgram, "u_radius"),
      spin: gl.getUniformLocation(cylLineProgram, "u_spin"),
      pitch: gl.getUniformLocation(cylLineProgram, "u_pitch"),
      color: gl.getUniformLocation(cylLineProgram, "u_color"),
      alpha: gl.getUniformLocation(cylLineProgram, "u_alpha"),
    };

    const citySolidLoc = {
      pos: gl.getAttribLocation(citySolidProgram, "a_pos"),
      shade: gl.getAttribLocation(citySolidProgram, "a_shade"),
      bIdx: gl.getAttribLocation(citySolidProgram, "a_bIdx"),
      mvp: gl.getUniformLocation(citySolidProgram, "u_mvp"),
      soloIdx: gl.getUniformLocation(citySolidProgram, "u_soloIdx"),
      otherScale: gl.getUniformLocation(citySolidProgram, "u_otherScale"),
      baseColor: gl.getUniformLocation(citySolidProgram, "u_baseColor"),
      roofColor: gl.getUniformLocation(citySolidProgram, "u_roofColor"),
    };

    const cityEdgeLoc = {
      pos: gl.getAttribLocation(cityEdgeProgram, "a_pos"),
      bIdx: gl.getAttribLocation(cityEdgeProgram, "a_bIdx"),
      mvp: gl.getUniformLocation(cityEdgeProgram, "u_mvp"),
      soloIdx: gl.getUniformLocation(cityEdgeProgram, "u_soloIdx"),
      otherScale: gl.getUniformLocation(cityEdgeProgram, "u_otherScale"),
      color: gl.getUniformLocation(cityEdgeProgram, "u_color"),
    };

    const cityLineLoc = {
      pos: gl.getAttribLocation(cityLineProgram, "a_pos"),
      mvp: gl.getUniformLocation(cityLineProgram, "u_mvp"),
      color: gl.getUniformLocation(cityLineProgram, "u_color"),
    };

    const cityColorLineLoc = {
      pos: gl.getAttribLocation(cityColorLineProgram, "a_pos"),
      color: gl.getAttribLocation(cityColorLineProgram, "a_color"),
      mvp: gl.getUniformLocation(cityColorLineProgram, "u_mvp"),
    };

    const cityMuralLoc = {
      pos: gl.getAttribLocation(cityMuralProgram, "a_pos"),
      uv: gl.getAttribLocation(cityMuralProgram, "a_uv"),
      mvp: gl.getUniformLocation(cityMuralProgram, "u_mvp"),
      tex: gl.getUniformLocation(cityMuralProgram, "u_tex"),
      time: gl.getUniformLocation(cityMuralProgram, "u_time"),
      phase: gl.getUniformLocation(cityMuralProgram, "u_phase"),
      animMode: gl.getUniformLocation(cityMuralProgram, "u_animMode"),
      highlight: gl.getUniformLocation(cityMuralProgram, "u_highlight"),
      spawnGlow: gl.getUniformLocation(cityMuralProgram, "u_spawnGlow"),
      accent: gl.getUniformLocation(cityMuralProgram, "u_accent"),
      filterMode: gl.getUniformLocation(cityMuralProgram, "u_filterMode"),
      whiteFlash: gl.getUniformLocation(cityMuralProgram, "u_whiteFlash"),
      alphaScale: gl.getUniformLocation(cityMuralProgram, "u_alphaScale"),
    };

    const cityPointLoc = {
      pos: gl.getAttribLocation(cityPointProgram, "a_pos"),
      size: gl.getAttribLocation(cityPointProgram, "a_size"),
      color: gl.getAttribLocation(cityPointProgram, "a_color"),
      mvp: gl.getUniformLocation(cityPointProgram, "u_mvp"),
      dpr: gl.getUniformLocation(cityPointProgram, "u_dpr"),
    };

    const cloudLoc = {
      pos: gl.getAttribLocation(cloudProgram, "a_pos"),
      resolution: gl.getUniformLocation(cloudProgram, "u_resolution"),
      time: gl.getUniformLocation(cloudProgram, "u_time"),
      density: gl.getUniformLocation(cloudProgram, "u_density"),
      bearing: gl.getUniformLocation(cloudProgram, "u_bearing"),
      theme: gl.getUniformLocation(cloudProgram, "u_theme"),
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = canvas.clientWidth || window.innerWidth;
      const height = canvas.clientHeight || window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      sizeRef.current = { width, height, dpr };
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    resize();
    window.addEventListener("resize", resize);

    const isEditableTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target.isContentEditable
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (propsRef.current.layoutMode !== "city") return;
      if (isEditableTarget(e.target)) return;
      if (
        e.key === "ArrowUp" ||
        e.key === "ArrowDown" ||
        e.key === "ArrowLeft" ||
        e.key === "ArrowRight" ||
        e.key === "+" ||
        e.key === "=" ||
        e.key === "-"
      ) {
        e.preventDefault();
        keysRef.current.add(e.key);
        shiftKeyRef.current = e.shiftKey;
      } else if (e.key === "Shift") {
        shiftKeyRef.current = true;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.key);
      if (e.key === "Shift") {
        shiftKeyRef.current = false;
      }
    };

    const onBlur = () => {
      keysRef.current.clear();
      shiftKeyRef.current = false;
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);

    // Seed ambient drifting particles
    if (particlesRef.current.length === 0) {
      const { width, height } = sizeRef.current;
      for (let i = 0; i < 42; i++) {
        particlesRef.current.push({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 14,
          vy: -6 - Math.random() * 14,
          life: Math.random() * 4,
          maxLife: 4 + Math.random() * 4,
          size: 2.5 + Math.random() * 4,
          r: 0.65,
          g: 0.85,
          b: 1.0,
        });
      }
    }

    // Lazy on-demand texture loader with 512px downscaling & LRU VRAM budgeting
    const evictLruTexturesIfNeeded = () => {
      if (residentTexCountRef.current <= MAX_RESIDENT_TEXTURES) return;
      const loaded: SpriteEntity[] = [];
      for (const ent of entitiesRef.current.values()) {
        if (ent.ready && ent.texture) loaded.push(ent);
      }
      if (loaded.length <= MAX_RESIDENT_TEXTURES) {
        residentTexCountRef.current = loaded.length;
        return;
      }
      loaded.sort((a, b) => a.lastUsedFrame - b.lastUsedFrame);
      const toEvict = loaded.length - MAX_RESIDENT_TEXTURES;
      for (let i = 0; i < toEvict; i++) {
        const victim = loaded[i];
        if (victim.texture) {
          gl.deleteTexture(victim.texture);
          victim.texture = null;
          victim.ready = false;
        }
      }
      residentTexCountRef.current = MAX_RESIDENT_TEXTURES;
    };

    const ensureEntityTexture = (entity: SpriteEntity | undefined) => {
      if (!entity) return;
      entity.lastUsedFrame = frameCounterRef.current;
      if (entity.ready && entity.texture) return;
      if (entity.loading) return;
      const nowMs = performance.now();
      if (entity.nextRetryAt && nowMs < entity.nextRetryAt) return;
      if (inFlightTexLoadsRef.current >= MAX_CONCURRENT_TEX_LOADS) return;

      entity.loading = true;
      inFlightTexLoadsRef.current += 1;
      const targetId = entity.doodle.id;
      const retries = entity.retryCount ?? 0;
      const baseUrl = corsImageUrl(entity.doodle.imageDataUrl);
      const srcUrl =
        retries > 0 && /^https?:\/\//i.test(baseUrl)
          ? `${baseUrl}&r=${retries}`
          : baseUrl;

      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        inFlightTexLoadsRef.current = Math.max(
          0,
          inFlightTexLoadsRef.current - 1
        );
        const currentGl = glRef.current;
        const currentEntity = entitiesRef.current.get(targetId);
        if (!currentEntity) return;
        currentEntity.loading = false;
        currentEntity.retryCount = 0;
        currentEntity.nextRetryAt = 0;
        if (!currentGl || currentEntity.texture) return;

        const source = downsampleImageForWebGL(img);
        const tex = currentGl.createTexture();
        if (!tex) return;
        currentGl.bindTexture(currentGl.TEXTURE_2D, tex);
        currentGl.texParameteri(
          currentGl.TEXTURE_2D,
          currentGl.TEXTURE_WRAP_S,
          currentGl.CLAMP_TO_EDGE
        );
        currentGl.texParameteri(
          currentGl.TEXTURE_2D,
          currentGl.TEXTURE_WRAP_T,
          currentGl.CLAMP_TO_EDGE
        );
        currentGl.texParameteri(
          currentGl.TEXTURE_2D,
          currentGl.TEXTURE_MIN_FILTER,
          currentGl.LINEAR
        );
        currentGl.texParameteri(
          currentGl.TEXTURE_2D,
          currentGl.TEXTURE_MAG_FILTER,
          currentGl.LINEAR
        );
        currentGl.texImage2D(
          currentGl.TEXTURE_2D,
          0,
          currentGl.RGBA,
          currentGl.RGBA,
          currentGl.UNSIGNED_BYTE,
          source
        );
        currentEntity.texture = tex;
        currentEntity.ready = true;
        currentEntity.lastUsedFrame = frameCounterRef.current;
        residentTexCountRef.current += 1;
        evictLruTexturesIfNeeded();
      };
      img.onerror = () => {
        inFlightTexLoadsRef.current = Math.max(
          0,
          inFlightTexLoadsRef.current - 1
        );
        const currentEntity = entitiesRef.current.get(targetId);
        if (currentEntity) {
          currentEntity.loading = false;
          const nextRetries = (currentEntity.retryCount ?? 0) + 1;
          currentEntity.retryCount = nextRetries;
          // Retry quickly once with ?cors=1 to bypass poisoned no-cors cache, then back off exponentially
          const delayMs =
            nextRetries === 1
              ? 150
              : Math.min(30_000, 1000 * Math.pow(2, nextRetries - 1));
          currentEntity.nextRetryAt = performance.now() + delayMs;
        }
      };
      img.src = srcUrl;
    };

    let rafId = 0;
    let lastTs = performance.now();
    let simTime = 0;
    let cylSpin = 0;
    let gridBlend = propsRef.current.layoutMode === "quilt" ? 1 : 0;
    let currentPitch = (propsRef.current.pitch3D * Math.PI) / 180;
    let currentWhiteFlash = 0;
    let currentCloudDensity = propsRef.current.cloudsEnabled ? 0.72 : 0;
    let otherBuildingsScale = 1.0;

    const frame = (ts: number) => {
      rafId = requestAnimationFrame(frame);
      frameCounterRef.current += 1;
      const rawDt = Math.max(0, Math.min(0.05, (ts - lastTs) / 1000));
      lastTs = ts;

      const {
        paused: isPaused,
        globalSpeed: gSpeed,
        backdropTheme: theme,
        mouseMode: mMode,
        layoutMode: lMode,
        filterMode: fMode,
        whiteFlashUntil: wFlashUntil,
        pitch3D: targetPitchDeg,
        cloudsEnabled: cEnabled,
        cloudBoost: cBoost,
        selectedDoodleId: selId,
      } = propsRef.current;

      const dt = isPaused ? 0 : rawDt * gSpeed;
      simTime += dt;
      cylSpin += dt * 0.42;
      const nowSec = ts / 1000;
      const { width, height, dpr } = sizeRef.current;

      const entityList = Array.from(entitiesRef.current.values());
      const quilt = computeQuiltLayout(entityList.length, width, height);
      const targetGrid = lMode === "quilt" ? 1 : 0;
      gridBlend += (targetGrid - gridBlend) * Math.min(1, rawDt * 8.5);

      const targetPitchRad = (targetPitchDeg * Math.PI) / 180;
      currentPitch += (targetPitchRad - currentPitch) * Math.min(1, rawDt * 6.5);
      currentPitchRadRef.current = currentPitch;

      const targetWhite = Date.now() < wFlashUntil ? 1 : 0;
      currentWhiteFlash +=
        (targetWhite - currentWhiteFlash) *
        Math.min(1, rawDt * (targetWhite > 0.5 ? 10.0 : 4.5));

      const targetCloud = !cEnabled
        ? 0
        : cBoost
        ? 1.45
        : lMode === "city"
        ? 0.78
        : 0.42;
      currentCloudDensity +=
        (targetCloud - currentCloudDensity) * Math.min(1, rawDt * 2.2);

      // ---------- 1. RENDER AMBIENT BACKDROP ----------
      gl.disable(gl.BLEND);
      gl.useProgram(bgProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER, bgBuffer);
      gl.enableVertexAttribArray(bgLoc.pos);
      gl.vertexAttribPointer(bgLoc.pos, 2, gl.FLOAT, false, 0, 0);

      gl.uniform1f(bgLoc.time, simTime);
      gl.uniform2f(bgLoc.resolution, width, height);
      gl.uniform2f(
        bgLoc.mouse,
        mouseRef.current.active ? mouseRef.current.x / width : 0.5,
        mouseRef.current.active ? 1.0 - mouseRef.current.y / height : 0.5
      );
      gl.uniform1f(bgLoc.theme, THEME_INDEX[theme]);
      gl.uniform2f(bgLoc.gridDims, quilt.cols, quilt.rows);
      gl.uniform1f(bgLoc.gridAlpha, gridBlend);
      gl.uniform1f(bgLoc.pitch, currentPitch);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      // ---------- 2. UPDATE & RENDER PARTICLES ----------
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      const particles = particlesRef.current;
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life += rawDt;
        if (p.life >= p.maxLife) {
          if (particles.length <= 45) {
            // Recycle as gentle ambient mote
            p.x = Math.random() * width;
            p.y = height + 10;
            p.vx = (Math.random() - 0.5) * 16;
            p.vy = -8 - Math.random() * 16;
            p.life = 0;
            p.maxLife = 5 + Math.random() * 5;
            p.size = 2 + Math.random() * 3.5;
            if (theme === "paper") {
              p.r = 0.55;
              p.g = 0.45;
              p.b = 0.35;
            } else {
              p.r = 0.65;
              p.g = 0.85;
              p.b = 1.0;
            }
          } else {
            particles.splice(i, 1);
            continue;
          }
        }
        p.x += p.vx * rawDt;
        p.y += p.vy * rawDt;
        p.vx *= 0.985;
        p.vy *= 0.985;
      }

      if (particles.length > 0) {
        const posArr = new Float32Array(particles.length * 2);
        const sizeArr = new Float32Array(particles.length);
        const colArr = new Float32Array(particles.length * 4);

        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          const progress = p.life / p.maxLife;
          const fade = Math.sin(progress * Math.PI);
          posArr[i * 2] = p.x;
          posArr[i * 2 + 1] = p.y;
          sizeArr[i] = p.size * (0.7 + 0.5 * fade);
          colArr[i * 4] = p.r;
          colArr[i * 4 + 1] = p.g;
          colArr[i * 4 + 2] = p.b;
          colArr[i * 4 + 3] = fade * 0.72;
        }

        gl.useProgram(particleProgram);
        gl.uniform2f(partLoc.resolution, width, height);
        gl.uniform1f(partLoc.dpr, dpr);
        gl.uniform1f(partLoc.pitch, currentPitch);

        gl.bindBuffer(gl.ARRAY_BUFFER, particlePosBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, posArr, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(partLoc.pos);
        gl.vertexAttribPointer(partLoc.pos, 2, gl.FLOAT, false, 0, 0);

        gl.bindBuffer(gl.ARRAY_BUFFER, particleSizeBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, sizeArr, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(partLoc.size);
        gl.vertexAttribPointer(partLoc.size, 1, gl.FLOAT, false, 0, 0);

        gl.bindBuffer(gl.ARRAY_BUFFER, particleColorBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, colArr, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(partLoc.color);
        gl.vertexAttribPointer(partLoc.color, 4, gl.FLOAT, false, 0, 0);

        gl.drawArrays(gl.POINTS, 0, particles.length);
      }

      // ---------- 2.5. UPDATE DYNAMIC 100%x100% GRID TARGETS ----------
      const lerpFactor = Math.min(1, rawDt * 7.5);

      for (let idx = 0; idx < entityList.length; idx++) {
        const entity = entityList[idx];
        const col = idx % quilt.cols;
        const row = Math.floor(idx / quilt.cols);
        const targetTileX = col * quilt.cellW + quilt.cellW / 2;
        const targetTileY = row * quilt.cellH + quilt.cellH / 2;

        // Smoothly glide cells whenever the grid dynamically resizes
        if (Math.hypot(entity.tileX - targetTileX, entity.tileY - targetTileY) > 600) {
          entity.tileX = targetTileX;
          entity.tileY = targetTileY;
          entity.tileW = quilt.cellW;
          entity.tileH = quilt.cellH;
        } else {
          entity.tileX += (targetTileX - entity.tileX) * lerpFactor;
          entity.tileY += (targetTileY - entity.tileY) * lerpFactor;
          entity.tileW += (quilt.cellW - entity.tileW) * lerpFactor;
          entity.tileH += (quilt.cellH - entity.tileH) * lerpFactor;
        }
      }

      // ---------- 3. UPDATE & RENDER DOODLE SPRITES ----------
      let topHovered: string | null = null;

      if (lMode === "city") {
        const city = cityMeshRef.current;
        if (city && !cityUploaded) {
          gl.bindBuffer(gl.ARRAY_BUFFER, citySolidBuffer);
          gl.bufferData(gl.ARRAY_BUFFER, city.solidVerts, gl.STATIC_DRAW);
          gl.bindBuffer(gl.ARRAY_BUFFER, cityEdgeBuffer);
          gl.bufferData(gl.ARRAY_BUFFER, city.edgeVerts, gl.STATIC_DRAW);
          gl.bindBuffer(gl.ARRAY_BUFFER, cityRoadBuffer);
          gl.bufferData(gl.ARRAY_BUFFER, city.roadVerts, gl.STATIC_DRAW);
          gl.bindBuffer(gl.ARRAY_BUFFER, cityBoundaryBuffer);
          gl.bufferData(gl.ARRAY_BUFFER, city.boundaryVerts, gl.STATIC_DRAW);
          gl.bindBuffer(gl.ARRAY_BUFFER, cityPoiStemBuffer);
          gl.bufferData(gl.ARRAY_BUFFER, city.poiStemVerts, gl.STATIC_DRAW);
          cityUploaded = true;
        }

        if (city && cityUploaded) {
          const cam = cityCameraRef.current;

          // Smooth 60fps keyboard navigation (Arrow keys to pan, Shift+Arrows to orbit/tilt, +/- to zoom)
          const keys = keysRef.current;
          if (keys.size > 0) {
            const up = keys.has("ArrowUp");
            const down = keys.has("ArrowDown");
            const left = keys.has("ArrowLeft");
            const right = keys.has("ArrowRight");
            const zoomIn = keys.has("+") || keys.has("=");
            const zoomOut = keys.has("-");

            if (up || down || left || right || zoomIn || zoomOut) {
              cam.focusDoodleId = null;
              cam.focusUntilSec = 0;
              cam.userMovedCamera = true;
              cam.lastUserInteractSec = nowSec;

              if (shiftKeyRef.current) {
                if (left) cam.yaw += rawDt * 1.4;
                if (right) cam.yaw -= rawDt * 1.4;
                if (up) {
                  cam.elevRad = Math.min(
                    (82 * Math.PI) / 180,
                    cam.elevRad + rawDt * 1.1
                  );
                }
                if (down) {
                  cam.elevRad = Math.max(
                    (10 * Math.PI) / 180,
                    cam.elevRad - rawDt * 1.1
                  );
                }
              } else {
                const moveSpeed = cam.dist * 0.72 * rawDt;
                const cosY = Math.cos(cam.yaw);
                const sinY = Math.sin(cam.yaw);
                let moveForward = 0;
                let moveRight = 0;
                if (up) moveForward += 1;
                if (down) moveForward -= 1;
                if (right) moveRight += 1;
                if (left) moveRight -= 1;
                if (moveForward !== 0 || moveRight !== 0) {
                  cam.targetX = Math.max(
                    -2.2,
                    Math.min(
                      2.2,
                      cam.targetX +
                        (moveRight * cosY - moveForward * sinY) * moveSpeed
                    )
                  );
                  cam.targetZ = Math.max(
                    -2.2,
                    Math.min(
                      2.2,
                      cam.targetZ +
                        (-moveRight * sinY - moveForward * cosY) * moveSpeed
                    )
                  );
                }
              }

              if (zoomIn) {
                cam.dist = Math.max(0.16, cam.dist * Math.exp(-rawDt * 1.5));
              }
              if (zoomOut) {
                cam.dist = Math.min(5.6, cam.dist * Math.exp(rawDt * 1.5));
              }
            }
          }

          const isFocusing =
            cam.focusDoodleId !== null && nowSec < cam.focusUntilSec;

          // Build unified mural assignments FIRST so camera focus, highlight, rendering, and fireworks
          // all target the exact same building surface 100% of the time!
          type RenderSlot = {
            buildingId: string;
            bl: [number, number, number];
            br: [number, number, number];
            tl: [number, number, number];
            tr: [number, number, number];
            center: [number, number, number];
            normal: [number, number, number];
            wallArea: number;
          };

          const surfaceGroups = new Map<
            string,
            { surface: MuralSurface; entities: SpriteEntity[] }
          >();
          const pinnedByBuilding = new Map<string, SpriteEntity[]>();
          const unassignedEntities: SpriteEntity[] = [];

          for (const ent of entityList) {
            if (ent.doodle.surface) {
              // Skip rooftop murals for now (walls only)
              if (
                ent.doodle.surface.normal[1] > 0.5 ||
                ent.doodle.surface.wallId.endsWith(":roof")
              ) {
                continue;
              }
              const wId = ent.doodle.surface.wallId;
              const existing = surfaceGroups.get(wId);
              if (existing) {
                existing.entities.push(ent);
              } else {
                // Pull previously saved surfaces (which used a larger 0.0025 offset) flush to the wall
                let surface = ent.doodle.surface;
                const wall = city.wallById.get(wId);
                if (wall) {
                  const distFromWall =
                    (surface.center[0] - wall.x0) * wall.nx +
                    (surface.center[2] - wall.z0) * wall.nz;
                  const pull = distFromWall - MURAL_WALL_OFFSET;
                  if (pull > 0.00005) {
                    const dx = wall.nx * pull;
                    const dz = wall.nz * pull;
                    const shift = (
                      p: [number, number, number]
                    ): [number, number, number] => [p[0] - dx, p[1], p[2] - dz];
                    surface = {
                      ...surface,
                      bl: shift(surface.bl),
                      br: shift(surface.br),
                      tl: shift(surface.tl),
                      tr: shift(surface.tr),
                      center: shift(surface.center),
                    };
                  }
                }
                surfaceGroups.set(wId, {
                  surface,
                  entities: [ent],
                });
              }
            } else if (ent.doodle.buildingId) {
              const arr = pinnedByBuilding.get(ent.doodle.buildingId) ?? [];
              arr.push(ent);
              pinnedByBuilding.set(ent.doodle.buildingId, arr);
            } else {
              unassignedEntities.push(ent);
            }
          }

          const CYCLE_SECONDS = 4.5;
          const pickFromGroup = (
            group: SpriteEntity[]
          ): { entity: SpriteEntity; cycleAlpha: number } => {
            const focusedPinned =
              isFocusing && cam.focusDoodleId
                ? group.find((p) => p.doodle.id === cam.focusDoodleId)
                : undefined;
            if (focusedPinned) {
              return { entity: focusedPinned, cycleAlpha: 1.0 };
            }
            if (group.length === 1) {
              return { entity: group[0], cycleAlpha: 1.0 };
            }
            const cyclePos = Math.max(0, simTime) / CYCLE_SECONDS;
            const cycleIdx =
              ((Math.floor(cyclePos) % group.length) + group.length) %
              group.length;
            const frac = cyclePos - Math.floor(cyclePos);
            const fadeIn = Math.min(1, frac / 0.12);
            const fadeOut = Math.min(1, (1 - frac) / 0.12);
            return {
              entity: group[cycleIdx],
              cycleAlpha: Math.max(0.15, Math.min(fadeIn, fadeOut)),
            };
          };

          const muralJobs: {
            slot: RenderSlot;
            entity: SpriteEntity;
            cycleAlpha: number;
          }[] = [];
          const doodlePrimarySlot = new Map<string, RenderSlot>();

          // A) Exact raycast-picked surfaces
          const pickedWallBuildingIds = new Set<string>();
          for (const { surface, entities } of surfaceGroups.values()) {
            pickedWallBuildingIds.add(surface.buildingId);
            const chosen = pickFromGroup(entities);
            muralJobs.push({
              slot: surface,
              entity: chosen.entity,
              cycleAlpha: chosen.cycleAlpha,
            });
            for (const ent of entities) {
              if (!doodlePrimarySlot.has(ent.doodle.id)) {
                doodlePrimarySlot.set(ent.doodle.id, surface);
              }
            }
          }

          // B) Building-ID pinned facades & 1-to-1 auto-placement for unassigned doodles (no cloning)
          if (entityList.length > 0 && city.muralSlots.length > 0) {
            let autoCounter = 0;
            for (let mIdx = 0; mIdx < city.muralSlots.length; mIdx++) {
              const slot = city.muralSlots[mIdx];
              if (pickedWallBuildingIds.has(slot.buildingId)) continue;
              const pinned = pinnedByBuilding.get(slot.buildingId);
              if (pinned && pinned.length > 0) {
                const chosen = pickFromGroup(pinned);
                muralJobs.push({
                  slot,
                  entity: chosen.entity,
                  cycleAlpha: chosen.cycleAlpha,
                });
                for (const ent of pinned) {
                  if (!doodlePrimarySlot.has(ent.doodle.id)) {
                    doodlePrimarySlot.set(ent.doodle.id, slot);
                  }
                }
              } else if (autoCounter < unassignedEntities.length) {
                const ent = unassignedEntities[autoCounter];
                muralJobs.push({
                  slot,
                  entity: ent,
                  cycleAlpha: 1.0,
                });
                if (!doodlePrimarySlot.has(ent.doodle.id)) {
                  doodlePrimarySlot.set(ent.doodle.id, slot);
                }
                autoCounter++;
              }
            }
          }

          const focusedSlot =
            isFocusing && cam.focusDoodleId
              ? doodlePrimarySlot.get(cam.focusDoodleId) ?? null
              : null;

          // Default overview camera targets (centered on Downtown Wheaton)
          const overviewElevRad = ((24 + (targetPitchDeg / 55) * 42) * Math.PI) / 180;
          let desiredTargetX = 0.56;
          let desiredTargetY = 0.04;
          let desiredTargetZ = 0.485;
          let desiredElevRad = overviewElevRad;

          // Resolve the exact building surface for the focused doodle
          if (isFocusing && focusedSlot) {
            const slot = focusedSlot;
            desiredTargetX = slot.center[0];
            desiredTargetY = slot.center[1];
            desiredTargetZ = slot.center[2];

            const isRoof = slot.normal[1] > 0.5;
            const focusElapsed = nowSec - cam.focusStartSec;

            // Compute exact perspective distance so the mural fills ~55-65% of the screen
            const muralW = Math.hypot(
              slot.br[0] - slot.bl[0],
              slot.br[1] - slot.bl[1],
              slot.br[2] - slot.bl[2]
            );
            const muralH = Math.hypot(
              slot.tl[0] - slot.bl[0],
              slot.tl[1] - slot.bl[1],
              slot.tl[2] - slot.bl[2]
            );
            const vpAspect = width / Math.max(1, height);
            const distForH = muralH * 2.25;
            const distForW = muralW / Math.max(0.35, 0.52 * vpAspect);
            const desiredDist = Math.max(
              0.055,
              Math.min(0.55, Math.max(distForH, distForW) * 1.15)
            );

            // Pick an unobstructed camera angle once per focused mural so neighboring buildings never block it
            if (cam.focusResolvedId !== cam.focusDoodleId) {
              const baseWallYaw = isRoof
                ? cam.yaw
                : Math.atan2(slot.normal[0], slot.normal[2]);

              // Ordered from most cinematic front-on street view to progressively higher/angled clear views
              const candidates: [number, number][] = isRoof
                ? [
                    [0, 68],
                    [0.6, 72],
                    [-0.6, 72],
                    [0, 80],
                  ]
                : [
                    [0.06, 14],
                    [-0.06, 14],
                    [0.32, 16],
                    [-0.32, 16],
                    [0.58, 20],
                    [-0.58, 20],
                    [0.08, 28],
                    [0.38, 30],
                    [-0.38, 30],
                    [0.08, 42],
                    [0.42, 44],
                    [-0.42, 44],
                    [0.08, 58],
                    [0.08, 72],
                  ];

              let chosenYaw = baseWallYaw + (isRoof ? 0 : 0.06);
              let chosenElev = ((isRoof ? 68 : 14) * Math.PI) / 180;

              for (const [yawOff, elevDeg] of candidates) {
                const testYaw = baseWallYaw + yawOff;
                const testElev = (elevDeg * Math.PI) / 180;
                const eye: [number, number, number] = [
                  slot.center[0] +
                    Math.sin(testYaw) * Math.cos(testElev) * desiredDist,
                  slot.center[1] + Math.sin(testElev) * desiredDist,
                  slot.center[2] +
                    Math.cos(testYaw) * Math.cos(testElev) * desiredDist,
                ];
                if (
                  !isLineOfSightBlocked(
                    eye,
                    slot.center,
                    slot.buildingId,
                    city.allWalls,
                    city.allRoofs
                  )
                ) {
                  chosenYaw = testYaw;
                  chosenElev = testElev;
                  break;
                }
              }

              cam.focusResolvedId = cam.focusDoodleId;
              cam.focusBaseYaw = chosenYaw;
              cam.focusElevRad = chosenElev;
            }

            const droneDrift = isRoof ? 0 : Math.sin(focusElapsed * 0.65) * 0.08;
            const desiredYaw = isRoof
              ? cam.yaw + rawDt * 0.2
              : cam.focusBaseYaw + droneDrift;
            desiredElevRad = cam.focusElevRad;

            const camLerp = Math.min(1, rawDt * 4.2);
            cam.yaw += shortestAngleDelta(cam.yaw, desiredYaw) * camLerp;
            cam.dist += (desiredDist - cam.dist) * camLerp;
            cam.elevRad += (desiredElevRad - cam.elevRad) * camLerp;
            cam.targetX += (desiredTargetX - cam.targetX) * camLerp;
            cam.targetY += (desiredTargetY - cam.targetY) * camLerp;
            cam.targetZ += (desiredTargetZ - cam.targetZ) * camLerp;
          } else if (!isFocusing) {
            if (cam.focusDoodleId !== null && nowSec >= cam.focusUntilSec) {
              cam.focusDoodleId = null;
            }
            const isDragging = cam.dragMode !== "none";
            const userInteracting =
              isDragging ||
              propsRef.current.pickingBuilding ||
              propsRef.current.suppressAutoRotate ||
              nowSec - cam.lastUserInteractSec < 4.5;

            // Smooth Mapbox-style kinetic pan inertia after finger/mouse release
            if (!isDragging && (Math.abs(cam.velX) > 1e-4 || Math.abs(cam.velZ) > 1e-4)) {
              cam.targetX = Math.max(-2.2, Math.min(2.2, cam.targetX + cam.velX * rawDt));
              cam.targetZ = Math.max(-2.2, Math.min(2.2, cam.targetZ + cam.velZ * rawDt));
              const friction = Math.pow(0.018, rawDt);
              cam.velX *= friction;
              cam.velZ *= friction;
            }

            // Smooth Mapbox-style double-tap zoom-in ease
            if (!isDragging && nowSec < cam.zoomAnimUntilSec) {
              const zLerp = Math.min(1, rawDt * 9.0);
              cam.dist += (cam.zoomAnimDist - cam.dist) * zLerp;
              cam.targetX += (cam.zoomAnimTargetX - cam.targetX) * zLerp;
              cam.targetZ += (cam.zoomAnimTargetZ - cam.targetZ) * zLerp;
            }

            if (!userInteracting) {
              cam.yaw += dt * 0.14;
            }
            const activeScenic = propsRef.current.scenicSpot;
            if (activeScenic && !userInteracting) {
              // Smoothly glide into scenic low-zoom neighborhood orbit
              const scenicLerp = Math.min(1, rawDt * 1.45);
              cam.targetX += (activeScenic.x - cam.targetX) * scenicLerp;
              cam.targetY += (0.04 - cam.targetY) * scenicLerp;
              cam.targetZ += (activeScenic.z - cam.targetZ) * scenicLerp;
              cam.dist += (activeScenic.dist - cam.dist) * scenicLerp;
              const scenicElev = (activeScenic.elevDeg * Math.PI) / 180;
              cam.elevRad += (scenicElev - cam.elevRad) * scenicLerp;
            } else if (!cam.userMovedCamera && !isDragging) {
              // Only snap back to origin after an auto-focus showcase ends — never fight manual panning!
              const returnLerp = Math.min(1, rawDt * 2.6);
              cam.elevRad += (desiredElevRad - cam.elevRad) * returnLerp;
              cam.targetX += (desiredTargetX - cam.targetX) * returnLerp;
              cam.targetY += (desiredTargetY - cam.targetY) * returnLerp;
              cam.targetZ += (desiredTargetZ - cam.targetZ) * returnLerp;
              if (
                cam.dist < 0.72 &&
                cam.focusUntilSec > 0 &&
                nowSec - cam.focusUntilSec < 3.5
              ) {
                cam.dist += (0.82 - cam.dist) * returnLerp;
              }
            }
          }

          const aspect = width / Math.max(1, height);
          const mvp = buildCityMvp(
            cam.yaw,
            cam.elevRad,
            cam.dist,
            aspect,
            cam.targetX,
            cam.targetY,
            cam.targetZ
          );

          gl.enable(gl.DEPTH_TEST);
          gl.depthFunc(gl.LEQUAL);
          gl.depthMask(true);
          gl.clear(gl.DEPTH_BUFFER_BIT);

          // 3A. Wheaton major road network & official Wheaton CDP boundary
          if (city.roadCount > 0) {
            gl.useProgram(cityLineProgram);
            gl.bindBuffer(gl.ARRAY_BUFFER, cityRoadBuffer);
            gl.enableVertexAttribArray(cityLineLoc.pos);
            gl.vertexAttribPointer(cityLineLoc.pos, 3, gl.FLOAT, false, 0, 0);
            gl.uniformMatrix4fv(cityLineLoc.mvp, false, mvp);
            if (theme === "paper") {
              gl.uniform4f(cityLineLoc.color, 0.35, 0.32, 0.28, 0.3);
            } else {
              gl.uniform4f(cityLineLoc.color, 0.35, 0.65, 0.95, 0.26);
            }
            gl.drawArrays(gl.LINES, 0, city.roadCount);
          }

          if (city.boundaryCount > 0) {
            gl.useProgram(cityLineProgram);
            gl.bindBuffer(gl.ARRAY_BUFFER, cityBoundaryBuffer);
            gl.enableVertexAttribArray(cityLineLoc.pos);
            gl.vertexAttribPointer(cityLineLoc.pos, 3, gl.FLOAT, false, 0, 0);
            gl.uniformMatrix4fv(cityLineLoc.mvp, false, mvp);
            if (theme === "paper") {
              gl.uniform4f(cityLineLoc.color, 0.15, 0.45, 0.65, 0.65);
            } else {
              gl.uniform4f(cityLineLoc.color, 0.22, 0.78, 0.98, 0.65);
            }
            gl.drawArrays(gl.LINES, 0, city.boundaryCount);
          }

          // 3A-2. Animated WMATA Red Line Metro (from planet-in-motion Wheaton vis)
          const metro = metroRef.current;
          if (metro) {
            if (!metroUploaded) {
              gl.bindBuffer(gl.ARRAY_BUFFER, metroTrackBuffer);
              gl.bufferData(gl.ARRAY_BUFFER, metro.trackVerts, gl.STATIC_DRAW);
              metroUploaded = true;
            }

            // Glowing WMATA Red Line track running beneath Georgia Avenue
            gl.useProgram(cityLineProgram);
            gl.bindBuffer(gl.ARRAY_BUFFER, metroTrackBuffer);
            gl.enableVertexAttribArray(cityLineLoc.pos);
            gl.vertexAttribPointer(cityLineLoc.pos, 3, gl.FLOAT, false, 0, 0);
            gl.uniformMatrix4fv(cityLineLoc.mvp, false, mvp);
            gl.uniform4f(cityLineLoc.color, 0.94, 0.27, 0.27, 0.72);
            gl.drawArrays(gl.LINES, 0, metro.trackCount);

            // Step the 2 opposing 6-car articulated Red Line trains
            const metroFrame = metro.engine.step(rawDt * gSpeed, !isPaused);
            const center = cityCenterRef.current;

            // Render articulated railcar coaches as bright metallic-silver 3D ribbons underground
            if (metroFrame.cars.length > 0) {
              const carVerts: number[] = [];
              const carY = -0.043;
              const halfWidth = 0.0014;
              for (const car of metroFrame.cars) {
                const [x0, z0] = projectWheatonLonLat(
                  car.source[0],
                  car.source[1],
                  center
                );
                const [x1, z1] = projectWheatonLonLat(
                  car.target[0],
                  car.target[1],
                  center
                );
                const dx = x1 - x0;
                const dz = z1 - z0;
                const len = Math.hypot(dx, dz);
                if (len < 1e-6) continue;
                const px = (-dz / len) * halfWidth;
                const pz = (dx / len) * halfWidth;

                carVerts.push(
                  x0 - px, carY, z0 - pz,
                  x0 + px, carY, z0 + pz,
                  x1 + px, carY, z1 + pz,
                  x0 - px, carY, z0 - pz,
                  x1 + px, carY, z1 + pz,
                  x1 - px, carY, z1 - pz
                );
              }
              if (carVerts.length > 0) {
                gl.useProgram(cityLineProgram);
                gl.bindBuffer(gl.ARRAY_BUFFER, metroCarBuffer);
                gl.bufferData(
                  gl.ARRAY_BUFFER,
                  new Float32Array(carVerts),
                  gl.DYNAMIC_DRAW
                );
                gl.enableVertexAttribArray(cityLineLoc.pos);
                gl.vertexAttribPointer(cityLineLoc.pos, 3, gl.FLOAT, false, 0, 0);
                gl.uniformMatrix4fv(cityLineLoc.mvp, false, mvp);
                gl.uniform4f(cityLineLoc.color, 0.99, 0.95, 0.89, 0.96);
                gl.drawArrays(gl.TRIANGLES, 0, carVerts.length / 3);
              }
            }

            // Render headlights, taillights, tunnel underglow, & pulsing Wheaton/Glenmont stations
            const ptPos: number[] = [];
            const ptSize: number[] = [];
            const ptCol: number[] = [];

            for (const lt of metroFrame.lights) {
              const [lx, lz] = projectWheatonLonLat(
                lt.position[0],
                lt.position[1],
                center
              );
              ptPos.push(lx, -0.041, lz);
              ptSize.push(lt.radius * 0.55);
              ptCol.push(
                lt.color[0] / 255,
                lt.color[1] / 255,
                lt.color[2] / 255,
                lt.color[3] / 255
              );
            }

            for (const st of metro.stations) {
              const pulse = metroFrame.stationPulse[st.name] ?? 0;
              const breathe = 0.5 + 0.5 * Math.sin(simTime * 3.0);
              // Underground platform crimson glow
              ptPos.push(st.x, -0.043, st.z);
              ptSize.push(26 + pulse * 24 + breathe * 6);
              ptCol.push(0.94, 0.27, 0.27, 0.6 + pulse * 0.35);
              // Street-level station entrance beacon
              ptPos.push(st.x, 0.012, st.z);
              ptSize.push(11 + pulse * 6);
              ptCol.push(1.0, 0.96, 0.92, 0.92);
            }

            if (ptSize.length > 0) {
              gl.depthMask(false);
              gl.useProgram(cityPointProgram);
              gl.uniformMatrix4fv(cityPointLoc.mvp, false, mvp);
              gl.uniform1f(cityPointLoc.dpr, dpr);

              gl.bindBuffer(gl.ARRAY_BUFFER, metroPointPosBuffer);
              gl.bufferData(
                gl.ARRAY_BUFFER,
                new Float32Array(ptPos),
                gl.DYNAMIC_DRAW
              );
              gl.enableVertexAttribArray(cityPointLoc.pos);
              gl.vertexAttribPointer(cityPointLoc.pos, 3, gl.FLOAT, false, 0, 0);

              gl.bindBuffer(gl.ARRAY_BUFFER, metroPointSizeBuffer);
              gl.bufferData(
                gl.ARRAY_BUFFER,
                new Float32Array(ptSize),
                gl.DYNAMIC_DRAW
              );
              gl.enableVertexAttribArray(cityPointLoc.size);
              gl.vertexAttribPointer(cityPointLoc.size, 1, gl.FLOAT, false, 0, 0);

              gl.bindBuffer(gl.ARRAY_BUFFER, metroPointColorBuffer);
              gl.bufferData(
                gl.ARRAY_BUFFER,
                new Float32Array(ptCol),
                gl.DYNAMIC_DRAW
              );
              gl.enableVertexAttribArray(cityPointLoc.color);
              gl.vertexAttribPointer(cityPointLoc.color, 4, gl.FLOAT, false, 0, 0);

              gl.drawArrays(gl.POINTS, 0, ptSize.length);
              gl.depthMask(true);
            }
          }

          // 3A-3. Animated Wheaton Road Traffic (ivory-gold headlights & coral-amber taillights)
          const traffic = trafficRef.current;
          if (traffic) {
            const tf = traffic.step(rawDt * gSpeed, !isPaused);
            gl.depthMask(false);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE);

            if (tf.streakVertCount > 0) {
              gl.useProgram(cityColorLineProgram);
              gl.uniformMatrix4fv(cityColorLineLoc.mvp, false, mvp);

              gl.bindBuffer(gl.ARRAY_BUFFER, trafficStreakPosBuffer);
              gl.bufferData(
                gl.ARRAY_BUFFER,
                tf.streakPos.subarray(0, tf.streakVertCount * 3),
                gl.DYNAMIC_DRAW
              );
              gl.enableVertexAttribArray(cityColorLineLoc.pos);
              gl.vertexAttribPointer(
                cityColorLineLoc.pos,
                3,
                gl.FLOAT,
                false,
                0,
                0
              );

              gl.bindBuffer(gl.ARRAY_BUFFER, trafficStreakColBuffer);
              gl.bufferData(
                gl.ARRAY_BUFFER,
                tf.streakCol.subarray(0, tf.streakVertCount * 4),
                gl.DYNAMIC_DRAW
              );
              gl.enableVertexAttribArray(cityColorLineLoc.color);
              gl.vertexAttribPointer(
                cityColorLineLoc.color,
                4,
                gl.FLOAT,
                false,
                0,
                0
              );

              gl.drawArrays(gl.LINES, 0, tf.streakVertCount);
            }

            if (tf.ptCount > 0) {
              gl.useProgram(cityPointProgram);
              gl.uniformMatrix4fv(cityPointLoc.mvp, false, mvp);
              gl.uniform1f(cityPointLoc.dpr, dpr);

              gl.bindBuffer(gl.ARRAY_BUFFER, metroPointPosBuffer);
              gl.bufferData(
                gl.ARRAY_BUFFER,
                tf.ptPos.subarray(0, tf.ptCount * 3),
                gl.DYNAMIC_DRAW
              );
              gl.enableVertexAttribArray(cityPointLoc.pos);
              gl.vertexAttribPointer(cityPointLoc.pos, 3, gl.FLOAT, false, 0, 0);

              gl.bindBuffer(gl.ARRAY_BUFFER, metroPointSizeBuffer);
              gl.bufferData(
                gl.ARRAY_BUFFER,
                tf.ptSize.subarray(0, tf.ptCount),
                gl.DYNAMIC_DRAW
              );
              gl.enableVertexAttribArray(cityPointLoc.size);
              gl.vertexAttribPointer(cityPointLoc.size, 1, gl.FLOAT, false, 0, 0);

              gl.bindBuffer(gl.ARRAY_BUFFER, metroPointColorBuffer);
              gl.bufferData(
                gl.ARRAY_BUFFER,
                tf.ptCol.subarray(0, tf.ptCount * 4),
                gl.DYNAMIC_DRAW
              );
              gl.enableVertexAttribArray(cityPointLoc.color);
              gl.vertexAttribPointer(
                cityPointLoc.color,
                4,
                gl.FLOAT,
                false,
                0,
                0
              );

              gl.drawArrays(gl.POINTS, 0, tf.ptCount);
            }

            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            gl.depthMask(true);
          }

          // Solo-extrusion state during idle tour OR for a few seconds after clicking a submission:
          // flatten all other buildings smoothly to ground footprints so the mural is unobstructed
          const soloSlot =
            propsRef.current.tourActive && focusedSlot
              ? focusedSlot
              : cam.soloDoodleId && nowSec < cam.soloUntilSec
                ? doodlePrimarySlot.get(cam.soloDoodleId) ?? null
                : null;
          const soloBuildingIdx = soloSlot
            ? city.buildingIndexMap.get(soloSlot.buildingId) ?? -1
            : -1;
          const targetOtherScale = soloBuildingIdx >= 0 ? 0.02 : 1.0;
          otherBuildingsScale +=
            (targetOtherScale - otherBuildingsScale) * Math.min(1, rawDt * 4.8);

          // 3B. Extruded 3D Downtown Wheaton buildings
          gl.useProgram(citySolidProgram);
          gl.bindBuffer(gl.ARRAY_BUFFER, citySolidBuffer);
          gl.enableVertexAttribArray(citySolidLoc.pos);
          gl.vertexAttribPointer(citySolidLoc.pos, 3, gl.FLOAT, false, 20, 0);
          gl.enableVertexAttribArray(citySolidLoc.shade);
          gl.vertexAttribPointer(citySolidLoc.shade, 1, gl.FLOAT, false, 20, 12);
          gl.enableVertexAttribArray(citySolidLoc.bIdx);
          gl.vertexAttribPointer(citySolidLoc.bIdx, 1, gl.FLOAT, false, 20, 16);
          gl.uniformMatrix4fv(citySolidLoc.mvp, false, mvp);
          gl.uniform1f(citySolidLoc.soloIdx, soloBuildingIdx);
          gl.uniform1f(citySolidLoc.otherScale, otherBuildingsScale);
          if (theme === "paper") {
            gl.uniform3f(citySolidLoc.baseColor, 0.84, 0.81, 0.77);
            gl.uniform3f(citySolidLoc.roofColor, 0.93, 0.91, 0.88);
          } else if (theme === "black") {
            gl.uniform3f(citySolidLoc.baseColor, 0.08, 0.09, 0.11);
            gl.uniform3f(citySolidLoc.roofColor, 0.15, 0.16, 0.19);
          } else {
            gl.uniform3f(citySolidLoc.baseColor, 0.11, 0.15, 0.25);
            gl.uniform3f(citySolidLoc.roofColor, 0.19, 0.26, 0.42);
          }
          gl.drawArrays(gl.TRIANGLES, 0, city.solidCount);

          // 3C. Architectural building roofline outlines (flatten in sync with solo-tour mode)
          if (city.edgeCount > 0) {
            gl.useProgram(cityEdgeProgram);
            gl.bindBuffer(gl.ARRAY_BUFFER, cityEdgeBuffer);
            gl.enableVertexAttribArray(cityEdgeLoc.pos);
            gl.vertexAttribPointer(cityEdgeLoc.pos, 3, gl.FLOAT, false, 16, 0);
            gl.enableVertexAttribArray(cityEdgeLoc.bIdx);
            gl.vertexAttribPointer(cityEdgeLoc.bIdx, 1, gl.FLOAT, false, 16, 12);
            gl.uniformMatrix4fv(cityEdgeLoc.mvp, false, mvp);
            gl.uniform1f(cityEdgeLoc.soloIdx, soloBuildingIdx);
            gl.uniform1f(cityEdgeLoc.otherScale, otherBuildingsScale);
            if (theme === "paper") {
              gl.uniform4f(cityEdgeLoc.color, 0.25, 0.22, 0.2, 0.22);
            } else {
              gl.uniform4f(cityEdgeLoc.color, 0.55, 0.78, 1.0, 0.24);
            }
            gl.drawArrays(gl.LINES, 0, city.edgeCount);
          }

          // 3C-2. Vertical 3D POI stem lines rising from large landmark rooftops & local businesses
          // Automatically hidden during solo-building Tour / submission spotlight for a clean stage
          const showPois =
            propsRef.current.poisEnabled &&
            !propsRef.current.tourActive &&
            soloBuildingIdx < 0;
          if (showPois && city.poiStemCount > 0) {
            gl.useProgram(cityLineProgram);
            gl.bindBuffer(gl.ARRAY_BUFFER, cityPoiStemBuffer);
            gl.enableVertexAttribArray(cityLineLoc.pos);
            gl.vertexAttribPointer(cityLineLoc.pos, 3, gl.FLOAT, false, 0, 0);
            gl.uniformMatrix4fv(cityLineLoc.mvp, false, mvp);
            if (theme === "paper") {
              gl.uniform4f(cityLineLoc.color, 0.12, 0.14, 0.18, 0.55);
            } else {
              gl.uniform4f(cityLineLoc.color, 0.72, 0.88, 1.0, 0.58);
            }
            gl.drawArrays(gl.LINES, 0, city.poiStemCount);
          }

          const bizStems = bizStemDataRef.current;
          if (showPois && bizStems && bizStems.count > 0) {
            if (!bizUploaded) {
              gl.bindBuffer(gl.ARRAY_BUFFER, cityBizStemBuffer);
              gl.bufferData(gl.ARRAY_BUFFER, bizStems.verts, gl.STATIC_DRAW);
              bizUploaded = true;
            }
            gl.useProgram(cityLineProgram);
            gl.bindBuffer(gl.ARRAY_BUFFER, cityBizStemBuffer);
            gl.enableVertexAttribArray(cityLineLoc.pos);
            gl.vertexAttribPointer(cityLineLoc.pos, 3, gl.FLOAT, false, 0, 0);
            gl.uniformMatrix4fv(cityLineLoc.mvp, false, mvp);
            if (theme === "paper") {
              gl.uniform4f(cityLineLoc.color, 0.72, 0.42, 0.05, 0.55);
            } else {
              gl.uniform4f(cityLineLoc.color, 0.98, 0.76, 0.28, 0.52);
            }
            gl.drawArrays(gl.LINES, 0, bizStems.count);
          }

          // Update projected HTML POI callout pills directly (zero React re-renders per frame)
          if (poiListRef.current.length > 0) {
            const placedBoxes: { x: number; y: number; w: number; h: number }[] = [];
            for (const poi of poiListRef.current) {
              const el = poiElsRef.current.get(poi.id);
              if (!el) continue;
              if (!showPois) {
                el.style.opacity = "0";
                continue;
              }
              const proj = projectWorldPoint(
                mvp,
                poi.x,
                poi.topY,
                poi.z,
                width,
                height
              );
              const inBounds =
                proj.visible &&
                proj.sx > 36 &&
                proj.sx < width - 36 &&
                proj.sy > 72 &&
                proj.sy < height - 52;
              if (!inBounds) {
                el.style.opacity = "0";
                continue;
              }
              // Simple screen-space collision culling so labels never overlap
              const estW = Math.min(180, poi.name.length * 6.4 + 26);
              const estH = 22;
              const overlaps = placedBoxes.some(
                (b) =>
                  Math.abs(b.x - proj.sx) < (b.w + estW) * 0.52 &&
                  Math.abs(b.y - proj.sy) < (b.h + estH) * 0.55
              );
              if (overlaps) {
                el.style.opacity = "0";
                continue;
              }
              placedBoxes.push({ x: proj.sx, y: proj.sy, w: estW, h: estH });
              el.style.transform = `translate3d(${proj.sx.toFixed(1)}px, ${proj.sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
              el.style.opacity = "1";
            }
          }

          // 3D. Render Animated Doodle Murals on Real Wheaton Building Surfaces
          const hits: {
            doodle: Doodle;
            sx: number;
            sy: number;
            r: number;
            depth: number;
          }[] = [];
          const isPicking = propsRef.current.pickingBuilding;

          if (muralJobs.length > 0) {
            // Camera eye for backface & distance culling so off-screen/far murals don't burn VRAM or draw calls
            const camEyeX =
              cam.targetX + Math.sin(cam.yaw) * Math.cos(cam.elevRad) * cam.dist;
            const camEyeY = cam.targetY + Math.sin(cam.elevRad) * cam.dist;
            const camEyeZ =
              cam.targetZ + Math.cos(cam.yaw) * Math.cos(cam.elevRad) * cam.dist;

            // Filter to visible, front-facing murals and sort nearest-first so closest murals get texture priority
            const visibleJobs: {
              job: (typeof muralJobs)[number];
              proj: { sx: number; sy: number; depth: number; visible: boolean };
              dist3d: number;
              jIdx: number;
            }[] = [];

            for (let jIdx = 0; jIdx < muralJobs.length; jIdx++) {
              const job = muralJobs[jIdx];
              const { slot } = job;
              if (
                soloBuildingIdx >= 0 &&
                soloSlot &&
                slot.buildingId !== soloSlot.buildingId
              ) {
                continue;
              }
              const toEyeX = camEyeX - slot.center[0];
              const toEyeY = camEyeY - slot.center[1];
              const toEyeZ = camEyeZ - slot.center[2];
              const dist3d = Math.hypot(toEyeX, toEyeY, toEyeZ);

              // Backface cull: skip walls facing completely away from the camera
              const dotN =
                (toEyeX * slot.normal[0] +
                  toEyeY * slot.normal[1] +
                  toEyeZ * slot.normal[2]) /
                Math.max(1e-4, dist3d);
              if (dotN < -0.15) continue;

              const proj = projectWorldPoint(
                mvp,
                slot.center[0],
                slot.center[1],
                slot.center[2],
                width,
                height
              );
              // Frustum cull (always keep focused spotlight slot)
              if (!proj.visible && slot !== focusedSlot) continue;

              visibleJobs.push({ job, proj, dist3d, jIdx });
            }

            // Nearest murals get priority for texture loading & stay within the LRU budget
            visibleJobs.sort((a, b) => a.dist3d - b.dist3d);
            const drawLimit = Math.min(visibleJobs.length, MAX_RESIDENT_TEXTURES);

            gl.depthMask(false); // keep depth test ON so buildings occlude murals, don't write transparent depth
            gl.enable(gl.POLYGON_OFFSET_FILL);
            gl.polygonOffset(-2.0, -4.0);
            gl.useProgram(cityMuralProgram);
            gl.bindBuffer(gl.ARRAY_BUFFER, cityMuralBuffer);
            gl.uniformMatrix4fv(cityMuralLoc.mvp, false, mvp);
            gl.uniform1f(cityMuralLoc.filterMode, FILTER_INDEX[fMode]);
            gl.uniform1f(cityMuralLoc.whiteFlash, currentWhiteFlash);

            const rawMx = mouseRef.current.x;
            const rawMy = mouseRef.current.y;

            for (let vIdx = 0; vIdx < drawLimit; vIdx++) {
              const { job, proj, jIdx } = visibleJobs[vIdx];
              const { slot, entity, cycleAlpha } = job;
              ensureEntityTexture(entity);
              if (!entity.ready || !entity.texture) continue;

              const d = entity.doodle;
              const t = simTime * d.speed;
              const age = Math.max(0, nowSec - entity.spawnTime);
              const spawnGlow = age < 1.2 ? 1.0 - age / 1.2 : 0.0;

              const hitR = Math.max(
                18,
                Math.min(64, Math.sqrt(slot.wallArea) * height * 0.55)
              );

              if (proj.visible) {
                hits.push({
                  doodle: d,
                  sx: proj.sx,
                  sy: proj.sy,
                  r: hitR,
                  depth: proj.depth,
                });
                if (
                  !isPicking &&
                  !topHovered &&
                  mouseRef.current.active &&
                  Math.hypot(proj.sx - rawMx, proj.sy - rawMy) <= hitR
                ) {
                  topHovered = d.id;
                }
              }

              const isPrimarySelected =
                selId === d.id && doodlePrimarySlot.get(d.id) === slot;
              const isHov =
                !isPicking &&
                (slot === focusedSlot ||
                  isPrimarySelected ||
                  topHovered === d.id);
              const highlight = isHov ? 1.0 : 0.0;

              // Subtle breathing/pop scale on the wall mural
              const pulse =
                d.animation === "dance"
                  ? 1.0 + Math.sin(t * 4.5 + entity.phase) * 0.06
                  : 1.0;

              const lerpPt = (
                p: [number, number, number]
              ): [number, number, number] => [
                slot.center[0] + (p[0] - slot.center[0]) * pulse,
                slot.center[1] + (p[1] - slot.center[1]) * pulse,
                slot.center[2] + (p[2] - slot.center[2]) * pulse,
              ];

              let bl = lerpPt(slot.bl);
              let br = lerpPt(slot.br);
              let tl = lerpPt(slot.tl);
              let tr = lerpPt(slot.tr);

              // Ensure mural always reads left-to-right from street view (also fixes previously saved S3 surfaces):
              // Facing the wall along -normal with up=(0,1,0), viewer-right is (-normal) x up = (nz, 0, -nx).
              const rightDot =
                (br[0] - bl[0]) * slot.normal[2] +
                (br[2] - bl[2]) * -slot.normal[0];
              if (rightDot < 0) {
                const tmpB = bl;
                bl = br;
                br = tmpB;
                const tmpT = tl;
                tl = tr;
                tr = tmpT;
              }

              // Interleaved [x, y, z, u, v] for 2 triangles (v=0 at top, v=1 at bottom)
              const quad = new Float32Array([
                bl[0], bl[1], bl[2], 0, 1,
                br[0], br[1], br[2], 1, 1,
                tr[0], tr[1], tr[2], 1, 0,
                bl[0], bl[1], bl[2], 0, 1,
                tr[0], tr[1], tr[2], 1, 0,
                tl[0], tl[1], tl[2], 0, 0,
              ]);

              gl.bufferData(gl.ARRAY_BUFFER, quad, gl.DYNAMIC_DRAW);
              gl.enableVertexAttribArray(cityMuralLoc.pos);
              gl.vertexAttribPointer(cityMuralLoc.pos, 3, gl.FLOAT, false, 20, 0);
              gl.enableVertexAttribArray(cityMuralLoc.uv);
              gl.vertexAttribPointer(cityMuralLoc.uv, 2, gl.FLOAT, false, 20, 12);

              const [ar, ag, ab] = hexToRgb(d.accentColor);
              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, entity.texture);
              gl.uniform1i(cityMuralLoc.tex, 0);
              gl.uniform1f(cityMuralLoc.time, t);
              gl.uniform1f(cityMuralLoc.phase, entity.phase + jIdx * 0.7);
              gl.uniform1f(cityMuralLoc.animMode, ANIM_MODE_INDEX[d.animation]);
              gl.uniform1f(cityMuralLoc.highlight, highlight);
              gl.uniform1f(
                cityMuralLoc.spawnGlow,
                Math.max(spawnGlow, entity.boostAmount * 0.7)
              );
              gl.uniform3f(cityMuralLoc.accent, ar, ag, ab);
              gl.uniform1f(cityMuralLoc.alphaScale, cycleAlpha);

              gl.drawArrays(gl.TRIANGLES, 0, 6);
            }

            gl.disable(gl.POLYGON_OFFSET_FILL);
            gl.depthMask(true);
          }

          // 3E. Glowing surface highlight (Pick Surface hover, selected surface, OR newly submitted spotlight!)
          const previewSurface = isPicking
            ? hoveredSurfaceRef.current
            : propsRef.current.selectedSurface ?? focusedSlot;
          if (previewSurface) {
            if (isPicking && hoveredSurfaceRef.current) {
              topHovered = hoveredSurfaceRef.current.wallId;
            }
            const [nx, ny, nz] = previewSurface.normal;
            const bump = 0.00012;
            const addN = (p: [number, number, number]) => [
              p[0] + nx * bump,
              p[1] + ny * bump,
              p[2] + nz * bump,
            ];
            const bl = addN(previewSurface.bl);
            const br = addN(previewSurface.br);
            const tl = addN(previewSurface.tl);
            const tr = addN(previewSurface.tr);

            gl.depthMask(false);
            gl.enable(gl.POLYGON_OFFSET_FILL);
            gl.polygonOffset(-3.0, -6.0);
            gl.useProgram(cityLineProgram);
            gl.uniformMatrix4fv(cityLineLoc.mvp, false, mvp);
            gl.bindBuffer(gl.ARRAY_BUFFER, cityMuralBuffer);

            const isSpotlight = !isPicking && previewSurface === focusedSlot;
            // Translucent fill only when picking/previewing a surface (keep spotlight mural crisp!)
            if (!isSpotlight) {
              const fillVerts = new Float32Array([
                ...bl, ...br, ...tr,
                ...bl, ...tr, ...tl,
              ]);
              gl.bufferData(gl.ARRAY_BUFFER, fillVerts, gl.DYNAMIC_DRAW);
              gl.enableVertexAttribArray(cityLineLoc.pos);
              gl.vertexAttribPointer(cityLineLoc.pos, 3, gl.FLOAT, false, 0, 0);
              gl.uniform4f(
                cityLineLoc.color,
                0.22,
                0.78,
                0.98,
                isPicking ? 0.55 : 0.25
              );
              gl.drawArrays(gl.TRIANGLES, 0, 6);
            }

            // Crisp glowing border around the wall/roof surface
            const borderVerts = new Float32Array([
              ...bl, ...br,
              ...br, ...tr,
              ...tr, ...tl,
              ...tl, ...bl,
            ]);
            gl.bufferData(gl.ARRAY_BUFFER, borderVerts, gl.DYNAMIC_DRAW);
            gl.enableVertexAttribArray(cityLineLoc.pos);
            gl.vertexAttribPointer(cityLineLoc.pos, 3, gl.FLOAT, false, 0, 0);
            if (isSpotlight) {
              const pulse = 0.7 + 0.3 * Math.sin(nowSec * 6.0);
              gl.uniform4f(cityLineLoc.color, 1.0, 0.88, 0.32, pulse);
            } else {
              gl.uniform4f(cityLineLoc.color, 0.55, 0.92, 1.0, 0.95);
            }
            gl.drawArrays(gl.LINES, 0, 8);
            gl.disable(gl.POLYGON_OFFSET_FILL);
            gl.depthMask(true);
          }

          // 3F. 3D Celebratory Fireworks above newly submitted murals (visible across all devices)
          const pending = pendingBurstsRef.current;
          const burstColors: [number, number, number][] = [
            [1.0, 0.84, 0.25], // gold
            [0.25, 0.82, 1.0], // cyan
            [1.0, 0.42, 0.72], // pink
            [0.65, 0.45, 1.0], // violet
            [0.35, 0.95, 0.65], // mint
          ];
          for (let i = pending.length - 1; i >= 0; i--) {
            const job = pending[i];
            if (nowSec < job.triggerAtSec) continue;
            const slot = doodlePrimarySlot.get(job.doodleId);
            // If doodle hasn't synced yet, wait briefly (up to 4s) before discarding
            if (!slot) {
              if (nowSec - job.triggerAtSec > 4.0) pending.splice(i, 1);
              continue;
            }

            const bx = slot.center[0] + job.offsetX;
              const by = slot.center[1] + job.offsetY;
              const bz = slot.center[2] + job.offsetZ;
              const [ar, ag, ab] = hexToRgb(job.accentHex);
              const alt = burstColors[job.paletteIndex % burstColors.length];
              const sparkCount = 64;
              for (let s = 0; s < sparkCount; s++) {
                // Spherical Fibonacci-ish burst distribution
                const u = Math.random() * 2 - 1;
                const phi = Math.random() * Math.PI * 2;
                const sinTheta = Math.sqrt(Math.max(0, 1 - u * u));
                const speed = 0.09 + Math.random() * 0.18;
                const useAccent = s % 3 === 0;
                const useWhite = s % 7 === 0;
                fireworksRef.current.push({
                  x: bx,
                  y: by,
                  z: bz,
                  vx: sinTheta * Math.cos(phi) * speed,
                  vy: u * speed * 0.85 + 0.06,
                  vz: sinTheta * Math.sin(phi) * speed,
                  life: 0,
                  maxLife: 1.15 + Math.random() * 0.85,
                  size: 14 + Math.random() * 14,
                  r: useWhite ? 1.0 : useAccent ? ar : alt[0],
                  g: useWhite ? 0.98 : useAccent ? ag : alt[1],
                  b: useWhite ? 0.92 : useAccent ? ab : alt[2],
                });
              }
            pending.splice(i, 1);
          }

          const sparks = fireworksRef.current;
          if (sparks.length > 0) {
            const fwPos: number[] = [];
            const fwSize: number[] = [];
            const fwCol: number[] = [];

            for (let i = sparks.length - 1; i >= 0; i--) {
              const sp = sparks[i];
              sp.life += rawDt;
              if (sp.life >= sp.maxLife) {
                sparks.splice(i, 1);
                continue;
              }
              sp.x += sp.vx * rawDt;
              sp.y += sp.vy * rawDt;
              sp.z += sp.vz * rawDt;
              sp.vy -= 0.22 * rawDt; // gentle gravity arc
              const drag = Math.pow(0.28, rawDt);
              sp.vx *= drag;
              sp.vz *= drag;

              const progress = sp.life / sp.maxLife;
              const twinkle =
                progress > 0.55
                  ? 0.55 + 0.45 * Math.sin(sp.life * 32 + i)
                  : 1.0;
              const alpha = Math.pow(1 - progress, 1.35) * twinkle;

              fwPos.push(sp.x, sp.y, sp.z);
              fwSize.push(sp.size * (1.0 - progress * 0.45));
              fwCol.push(sp.r, sp.g, sp.b, alpha);
            }

            if (fwSize.length > 0) {
              gl.depthMask(false);
              gl.blendFunc(gl.SRC_ALPHA, gl.ONE); // additive glow for brilliant fireworks
              gl.useProgram(cityPointProgram);
              gl.uniformMatrix4fv(cityPointLoc.mvp, false, mvp);
              gl.uniform1f(cityPointLoc.dpr, dpr);

              gl.bindBuffer(gl.ARRAY_BUFFER, metroPointPosBuffer);
              gl.bufferData(
                gl.ARRAY_BUFFER,
                new Float32Array(fwPos),
                gl.DYNAMIC_DRAW
              );
              gl.enableVertexAttribArray(cityPointLoc.pos);
              gl.vertexAttribPointer(cityPointLoc.pos, 3, gl.FLOAT, false, 0, 0);

              gl.bindBuffer(gl.ARRAY_BUFFER, metroPointSizeBuffer);
              gl.bufferData(
                gl.ARRAY_BUFFER,
                new Float32Array(fwSize),
                gl.DYNAMIC_DRAW
              );
              gl.enableVertexAttribArray(cityPointLoc.size);
              gl.vertexAttribPointer(cityPointLoc.size, 1, gl.FLOAT, false, 0, 0);

              gl.bindBuffer(gl.ARRAY_BUFFER, metroPointColorBuffer);
              gl.bufferData(
                gl.ARRAY_BUFFER,
                new Float32Array(fwCol),
                gl.DYNAMIC_DRAW
              );
              gl.enableVertexAttribArray(cityPointLoc.color);
              gl.vertexAttribPointer(cityPointLoc.color, 4, gl.FLOAT, false, 0, 0);

              gl.drawArrays(gl.POINTS, 0, fwSize.length);
              gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
              gl.depthMask(true);
            }
          }

          cityHitsRef.current = hits;
          gl.disable(gl.DEPTH_TEST);
        }
      } else if (lMode === "cylinder") {
        const cyl = computeCylinderLayout(entityList.length);
        const halfH = cyl.height / 2;

        // Rebuild cylinder wireframe buffer whenever grid dimensions change
        if (cyl.cols !== cachedCylCols || cyl.rows !== cachedCylRows) {
          const lineVerts = buildCylinderGridLines(cyl);
          cylLineVertexCount = lineVerts.length / 2;
          gl.bindBuffer(gl.ARRAY_BUFFER, cylLineBuffer);
          gl.bufferData(gl.ARRAY_BUFFER, lineVerts, gl.STATIC_DRAW);
          cachedCylCols = cyl.cols;
          cachedCylRows = cyl.rows;
        }

        // Draw faint 3D cylinder wireframe grid
        if (cylLineVertexCount > 0) {
          gl.useProgram(cylLineProgram);
          gl.bindBuffer(gl.ARRAY_BUFFER, cylLineBuffer);
          gl.enableVertexAttribArray(cylLineLoc.cyl);
          gl.vertexAttribPointer(cylLineLoc.cyl, 2, gl.FLOAT, false, 0, 0);
          gl.uniform2f(cylLineLoc.resolution, width, height);
          gl.uniform1f(cylLineLoc.radius, cyl.radius);
          gl.uniform1f(cylLineLoc.spin, cylSpin);
          gl.uniform1f(cylLineLoc.pitch, currentPitch);
          if (theme === "paper") {
            gl.uniform3f(cylLineLoc.color, 0.2, 0.18, 0.16);
            gl.uniform1f(cylLineLoc.alpha, 0.18);
          } else {
            gl.uniform3f(cylLineLoc.color, 0.85, 0.92, 1.0);
            gl.uniform1f(cylLineLoc.alpha, 0.18);
          }
          gl.drawArrays(gl.LINES, 0, cylLineVertexCount);
        }

        // Compute each doodle's animated 3D cylinder pose and depth-sort back-to-front
        const rawMx = mouseRef.current.x;
        const rawMy = mouseRef.current.y;
        const drawItems: {
          entity: SpriteEntity;
          theta: number;
          yCenter: number;
          thetaSpan: number;
          ySpan: number;
          z1: number;
          t: number;
        }[] = [];

        for (let idx = 0; idx < entityList.length; idx++) {
          const entity = entityList[idx];
          const d = entity.doodle;
          const localSpeed = d.speed;
          const t = simTime * localSpeed;
          const col = idx % cyl.cols;
          const row = Math.floor(idx / cyl.cols);

          let theta = cylSpin + (col + 0.5) * cyl.cellArc;
          let yCenter = halfH - (row + 0.5) * cyl.cellH;
          const arcRange = cyl.cellArc * 0.14;
          const yRange = cyl.cellH * 0.14;

          if (dt > 0) {
            switch (d.animation) {
              case "float":
                theta += Math.sin(t * 1.2 + entity.phase) * arcRange;
                yCenter += Math.cos(t * 1.6 + entity.phase) * yRange;
                entity.rotation = Math.sin(t * 1.3 + entity.phase) * 0.14;
                entity.flipX = 1;
                break;
              case "swim": {
                const wave = Math.sin(t * 1.5 + entity.phase);
                const dir = Math.cos(t * 1.5 + entity.phase);
                theta += wave * arcRange * 1.2;
                yCenter += Math.sin(t * 2.8 + entity.phase) * yRange * 0.6;
                entity.flipX = dir >= 0 ? 1 : -1;
                entity.rotation = Math.sin(t * 2.4 + entity.phase) * 0.1 * entity.flipX;
                break;
              }
              case "bounce":
                entity.tileBounceX += entity.tileBounceVx * dt * localSpeed;
                entity.tileBounceY += entity.tileBounceVy * dt * localSpeed;
                if (Math.abs(entity.tileBounceX) > 1) {
                  entity.tileBounceX = Math.sign(entity.tileBounceX);
                  entity.tileBounceVx *= -1;
                  entity.squash = 0.22;
                }
                if (Math.abs(entity.tileBounceY) > 1) {
                  entity.tileBounceY = Math.sign(entity.tileBounceY);
                  entity.tileBounceVy *= -1;
                  entity.squash = -0.22;
                }
                theta += entity.tileBounceX * arcRange;
                yCenter += entity.tileBounceY * yRange;
                entity.rotation += entity.tileBounceVx * 0.5 * dt;
                entity.flipX = 1;
                break;
              case "orbit":
                entity.orbitAngle += 1.25 * dt * localSpeed;
                theta += Math.cos(entity.orbitAngle) * arcRange;
                yCenter += Math.sin(entity.orbitAngle) * yRange;
                entity.rotation = Math.sin(entity.orbitAngle) * 0.24;
                entity.flipX = 1;
                break;
              case "dance":
                theta += Math.sin(t * 2.2 + entity.phase) * arcRange * 0.6;
                yCenter += Math.abs(Math.sin(t * 4.2 + entity.phase)) * yRange - yRange * 0.3;
                entity.rotation = Math.sin(t * 3.2 + entity.phase) * 0.22;
                entity.flipX = 1;
                break;
              case "wiggle":
                entity.rotation = Math.sin(Math.floor(t * 7.0) + entity.phase) * 0.08;
                entity.flipX = 1;
                break;
            }
            if (entity.boostAmount > 0.01) {
              entity.boostAmount = Math.max(0, entity.boostAmount - dt * 1.4);
            }
            entity.squash *= Math.pow(0.03, dt);
          }

          const proj = projectCylinderCenter(
            theta,
            yCenter,
            cyl.radius,
            currentPitch,
            width,
            height
          );
          const approxScreenR =
            ((cyl.cellH * 0.44 * 1.95) / proj.camZ) * (height * 0.5);
          entity.cylScreenX = proj.sx;
          entity.cylScreenY = proj.sy;
          entity.cylScreenR = approxScreenR;
          entity.cylDepth = proj.z1;

          const scaleFactor = Math.min(1.08, Math.max(0.84, d.scale * 0.92));
          const dancePulse =
            d.animation === "dance"
              ? 1.0 + Math.sin(t * 4.5 + entity.phase) * 0.075
              : 1.0;
          const age = Math.max(0, nowSec - entity.spawnTime);
          const popScale = age < 0.7 ? easeOutBack(age / 0.7) : 1.0;
          const hoverScale = 1.0 + entity.hoverAmount * 0.12;
          const combined = scaleFactor * dancePulse * popScale * hoverScale;

          drawItems.push({
            entity,
            theta,
            yCenter,
            thetaSpan: cyl.cellArc * 0.78 * combined * (1 - entity.squash),
            ySpan: cyl.cellH * 0.78 * combined * (1 + entity.squash),
            z1: proj.z1,
            t,
          });
        }

        // Painter's algorithm: farthest back first, closest front last
        drawItems.sort((a, b) => a.z1 - b.z1);

        gl.useProgram(cylSpriteProgram);
        gl.bindBuffer(gl.ARRAY_BUFFER, cylMeshBuffer);
        gl.enableVertexAttribArray(cylSprLoc.quad);
        gl.vertexAttribPointer(cylSprLoc.quad, 2, gl.FLOAT, false, 0, 0);
        gl.uniform2f(cylSprLoc.resolution, width, height);
        gl.uniform1f(cylSprLoc.radius, cyl.radius);
        gl.uniform1f(cylSprLoc.pitch, currentPitch);
        gl.uniform1f(cylSprLoc.filterMode, FILTER_INDEX[fMode]);
        gl.uniform1f(cylSprLoc.whiteFlash, currentWhiteFlash);

        for (const item of drawItems) {
          const { entity, theta, yCenter, thetaSpan, ySpan, z1, t } = item;
          const d = entity.doodle;
          const isFront = z1 > -0.15;
          const isHovered =
            mouseRef.current.active &&
            isFront &&
            Math.hypot(entity.cylScreenX - rawMx, entity.cylScreenY - rawMy) <=
              entity.cylScreenR;
          if (isHovered) {
            topHovered = d.id;
          }
          const isSelected = selId === d.id;
          const targetHover = isHovered || isSelected ? 1 : 0;
          entity.hoverAmount += (targetHover - entity.hoverAmount) * 0.16;

          ensureEntityTexture(entity);
          if (!entity.ready || !entity.texture) continue;

          const age = Math.max(0, nowSec - entity.spawnTime);
          const spawnGlow = age < 1.2 ? 1.0 - age / 1.2 : 0.0;
          const [ar, ag, ab] = hexToRgb(d.accentColor);
          const depthNorm = Math.max(
            0,
            Math.min(1, (z1 / cyl.radius) * 0.5 + 0.5)
          );
          const alphaScale = 0.25 + 0.75 * Math.pow(depthNorm, 0.85);

          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, entity.texture);
          gl.uniform1i(cylSprLoc.tex, 0);
          gl.uniform1f(cylSprLoc.thetaCenter, theta);
          gl.uniform1f(cylSprLoc.thetaSpan, thetaSpan);
          gl.uniform1f(cylSprLoc.yCenter, yCenter);
          gl.uniform1f(cylSprLoc.ySpan, ySpan);
          gl.uniform1f(cylSprLoc.rotation, entity.rotation);
          gl.uniform1f(cylSprLoc.flipX, entity.flipX);
          gl.uniform1f(cylSprLoc.time, t);
          gl.uniform1f(cylSprLoc.phase, entity.phase);
          gl.uniform1f(cylSprLoc.animMode, ANIM_MODE_INDEX[d.animation]);
          gl.uniform1f(cylSprLoc.highlight, entity.hoverAmount);
          gl.uniform1f(
            cylSprLoc.spawnGlow,
            Math.max(spawnGlow, entity.boostAmount * 0.7)
          );
          gl.uniform3f(cylSprLoc.accent, ar, ag, ab);
          gl.uniform1f(cylSprLoc.alphaScale, alphaScale);

          gl.drawArrays(gl.TRIANGLES, 0, cylMeshVertexCount);
        }
      } else {
      gl.useProgram(spriteProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuffer);
      gl.enableVertexAttribArray(sprLoc.quad);
      gl.vertexAttribPointer(sprLoc.quad, 2, gl.FLOAT, false, 0, 0);
      gl.uniform2f(sprLoc.resolution, width, height);
      gl.uniform1f(sprLoc.pitch, currentPitch);
      gl.uniform1f(sprLoc.filterMode, FILTER_INDEX[fMode]);
      gl.uniform1f(sprLoc.whiteFlash, currentWhiteFlash);
      gl.uniform1f(sprLoc.alphaScale, 1.0);

      const unprojMouse = mouseRef.current.active
        ? unprojectPitchPoint(
            mouseRef.current.x,
            mouseRef.current.y,
            width,
            height,
            currentPitch
          )
        : { x: -9999, y: -9999, inside: false };
      const mx = unprojMouse.x;
      const my = unprojMouse.y;

      const marginTop = 88;
      const margin = 68;

      for (const entity of entityList) {
        const d = entity.doodle;
        const localSpeed = d.speed;
        const t = simTime * localSpeed;

        const minCell = Math.min(entity.tileW, entity.tileH);
        const targetSize =
          lMode === "quilt"
            ? minCell * 0.78 * Math.min(1.1, Math.max(0.85, d.scale * 0.92))
            : entity.baseSize * d.scale;
        entity.renderSize += (targetSize - entity.renderSize) * lerpFactor;
        const size = entity.renderSize;
        const half = size * 0.44;

        // Motion physics
        if (lMode === "quilt") {
          // Keep each doodle animated inside its own grid cell
          const rangeX = Math.max(8, (entity.tileW - size) * 0.36);
          const rangeY = Math.max(8, (entity.tileH - size) * 0.36);
          let targetX = entity.tileX;
          let targetY = entity.tileY;

          if (dt > 0) {
            switch (d.animation) {
              case "float": {
                targetX += Math.sin(t * 1.15 + entity.phase) * rangeX * 0.75;
                targetY += Math.cos(t * 1.65 + entity.phase) * rangeY * 0.85;
                entity.rotation = Math.sin(t * 1.3 + entity.phase) * 0.14;
                entity.flipX = 1;
                break;
              }
              case "swim": {
                const swimWave = Math.sin(t * 1.45 + entity.phase);
                const swimDir = Math.cos(t * 1.45 + entity.phase);
                targetX += swimWave * rangeX;
                targetY += Math.sin(t * 2.9 + entity.phase) * rangeY * 0.45;
                entity.flipX = swimDir >= 0 ? 1 : -1;
                entity.rotation =
                  Math.sin(t * 2.4 + entity.phase) * 0.1 * entity.flipX;
                break;
              }
              case "bounce": {
                entity.tileBounceX += entity.tileBounceVx * dt * localSpeed;
                entity.tileBounceY += entity.tileBounceVy * dt * localSpeed;
                if (entity.tileBounceX > 1) {
                  entity.tileBounceX = 1;
                  entity.tileBounceVx = -Math.abs(entity.tileBounceVx);
                  entity.squash = 0.24;
                } else if (entity.tileBounceX < -1) {
                  entity.tileBounceX = -1;
                  entity.tileBounceVx = Math.abs(entity.tileBounceVx);
                  entity.squash = 0.24;
                }
                if (entity.tileBounceY > 1) {
                  entity.tileBounceY = 1;
                  entity.tileBounceVy = -Math.abs(entity.tileBounceVy);
                  entity.squash = -0.24;
                } else if (entity.tileBounceY < -1) {
                  entity.tileBounceY = -1;
                  entity.tileBounceVy = Math.abs(entity.tileBounceVy);
                  entity.squash = -0.24;
                }
                targetX += entity.tileBounceX * rangeX;
                targetY += entity.tileBounceY * rangeY;
                entity.rotation += entity.tileBounceVx * 0.55 * dt;
                entity.flipX = 1;
                break;
              }
              case "orbit": {
                entity.orbitAngle += 1.25 * dt * localSpeed;
                targetX += Math.cos(entity.orbitAngle) * rangeX * 0.9;
                targetY += Math.sin(entity.orbitAngle) * rangeY * 0.9;
                entity.rotation = Math.sin(entity.orbitAngle) * 0.25;
                entity.flipX = 1;
                break;
              }
              case "dance": {
                targetX += Math.sin(t * 2.2 + entity.phase) * rangeX * 0.55;
                targetY += Math.abs(Math.sin(t * 4.2 + entity.phase)) * -rangeY * 0.65 + rangeY * 0.25;
                entity.rotation = Math.sin(t * 3.2 + entity.phase) * 0.22;
                entity.flipX = 1;
                break;
              }
              case "wiggle": {
                targetX += Math.sin(t * 1.1 + entity.phase) * rangeX * 0.35;
                targetY += Math.cos(t * 1.3 + entity.phase) * rangeY * 0.35;
                entity.rotation =
                  Math.sin(Math.floor(t * 7.0) + entity.phase) * 0.08;
                entity.flipX = 1;
                break;
              }
            }

            // Subtle mouse lean inside the cell
            if (mouseRef.current.active && mMode !== "none") {
              const dx = entity.tileX - mx;
              const dy = entity.tileY - my;
              const dist = Math.hypot(dx, dy);
              const radius = minCell * 1.1;
              if (dist > 4 && dist < radius) {
                const push = 1 - dist / radius;
                const dir = mMode === "repel" ? 1 : -1;
                targetX += (dx / dist) * push * rangeX * 0.7 * dir;
                targetY += (dy / dist) * push * rangeY * 0.7 * dir;
              }
            }

            if (entity.boostAmount > 0.01) {
              entity.boostAmount = Math.max(0, entity.boostAmount - dt * 1.4);
            }
            entity.squash *= Math.pow(0.03, dt);
          }

          entity.x += (targetX - entity.x) * Math.min(1, rawDt * 8.5);
          entity.y += (targetY - entity.y) * Math.min(1, rawDt * 8.5);
        } else if (dt > 0) {
          switch (d.animation) {
            case "float": {
              entity.x += entity.vx * dt * localSpeed;
              entity.y +=
                (entity.vy + Math.sin(t * 1.9 + entity.phase) * 28) *
                dt *
                localSpeed;
              entity.rotation = Math.sin(t * 1.3 + entity.phase) * 0.14;
              // Soft boundary wrap
              if (entity.x < -half) entity.x = width + half;
              if (entity.x > width + half) entity.x = -half;
              if (entity.y < marginTop) {
                entity.y = marginTop;
                entity.vy = Math.abs(entity.vy);
              }
              if (entity.y > height - margin) {
                entity.y = height - margin;
                entity.vy = -Math.abs(entity.vy);
              }
              break;
            }
            case "swim": {
              entity.x += entity.vx * dt * localSpeed;
              entity.y += Math.sin(t * 2.4 + entity.phase) * 42 * dt;
              entity.flipX = entity.vx >= 0 ? 1 : -1;
              entity.rotation =
                Math.sin(t * 2.4 + entity.phase) * 0.1 * entity.flipX;
              if (entity.x < margin) {
                entity.x = margin;
                entity.vx = Math.abs(entity.vx);
              } else if (entity.x > width - margin) {
                entity.x = width - margin;
                entity.vx = -Math.abs(entity.vx);
              }
              entity.y = Math.max(
                marginTop,
                Math.min(height - margin, entity.y)
              );
              break;
            }
            case "bounce": {
              entity.x += entity.vx * dt * localSpeed;
              entity.y += entity.vy * dt * localSpeed;
              entity.rotation += entity.vx * 0.002 * dt;
              if (entity.x < margin) {
                entity.x = margin;
                entity.vx = Math.abs(entity.vx);
                entity.squash = 0.28;
              } else if (entity.x > width - margin) {
                entity.x = width - margin;
                entity.vx = -Math.abs(entity.vx);
                entity.squash = 0.28;
              }
              if (entity.y < marginTop) {
                entity.y = marginTop;
                entity.vy = Math.abs(entity.vy);
                entity.squash = -0.28;
              } else if (entity.y > height - margin) {
                entity.y = height - margin;
                entity.vy = -Math.abs(entity.vy);
                entity.squash = -0.28;
              }
              break;
            }
            case "orbit": {
              entity.orbitAngle += 0.65 * dt * localSpeed;
              const targetX =
                entity.orbitCenterX +
                Math.cos(entity.orbitAngle) * entity.orbitRadiusX;
              const targetY =
                entity.orbitCenterY +
                Math.sin(entity.orbitAngle) * entity.orbitRadiusY;
              const dx = targetX - entity.x;
              const dy = targetY - entity.y;
              entity.x += dx * Math.min(1, dt * 3.5);
              entity.y += dy * Math.min(1, dt * 3.5);
              entity.rotation = Math.sin(entity.orbitAngle) * 0.25;
              break;
            }
            case "dance": {
              entity.x += entity.vx * 0.35 * dt * localSpeed;
              entity.y += Math.sin(t * 4.2 + entity.phase) * 32 * dt;
              entity.rotation = Math.sin(t * 3.2 + entity.phase) * 0.22;
              if (entity.x < margin || entity.x > width - margin) {
                entity.vx *= -1;
              }
              entity.y = Math.max(
                marginTop,
                Math.min(height - margin, entity.y)
              );
              break;
            }
            case "wiggle": {
              entity.x += entity.vx * 0.45 * dt * localSpeed;
              entity.y += entity.vy * 0.45 * dt * localSpeed;
              entity.rotation =
                Math.sin(Math.floor(t * 7.0) + entity.phase) * 0.08;
              if (entity.x < margin || entity.x > width - margin) {
                entity.vx *= -1;
              }
              if (entity.y < marginTop || entity.y > height - margin) {
                entity.vy *= -1;
              }
              break;
            }
          }

          // Mouse field interaction (repel / attract)
          if (mouseRef.current.active && mMode !== "none") {
            const dx = entity.x - mx;
            const dy = entity.y - my;
            const dist = Math.hypot(dx, dy);
            const radius = 210;
            if (dist > 4 && dist < radius) {
              const strength = (1 - dist / radius) * 260 * dt;
              const dir = mMode === "repel" ? 1 : -1;
              entity.x += (dx / dist) * strength * dir;
              entity.y += (dy / dist) * strength * dir;
            }
          }

          // Gentle velocity damping if boosted
          if (entity.boostAmount > 0.01) {
            entity.vx *= Math.pow(0.45, dt);
            entity.vy *= Math.pow(0.45, dt);
            entity.boostAmount = Math.max(0, entity.boostAmount - dt * 1.4);
          }

          // Decay squash & stretch
          entity.squash *= Math.pow(0.03, dt);
        }

        // Hover hit-test (whole cell in Quilt mode, sprite radius in Freeform)
        const isHovered =
          mouseRef.current.active &&
          (lMode === "quilt"
            ? Math.abs(mx - entity.tileX) <= entity.tileW * 0.5 &&
              Math.abs(my - entity.tileY) <= entity.tileH * 0.5
            : Math.hypot(entity.x - mx, entity.y - my) < half);
        if (isHovered) {
          topHovered = d.id;
        }
        const isSelected = selId === d.id;
        const targetHover = isHovered || isSelected ? 1 : 0;
        entity.hoverAmount += (targetHover - entity.hoverAmount) * 0.16;

        ensureEntityTexture(entity);
        if (!entity.ready || !entity.texture) continue;

        // Entrance pop-in
        const age = Math.max(0, nowSec - entity.spawnTime);
        const popScale = age < 0.7 ? easeOutBack(age / 0.7) : 1.0;
        const spawnGlow = age < 1.2 ? 1.0 - age / 1.2 : 0.0;

        // Dance pulse
        const dancePulse =
          d.animation === "dance"
            ? 1.0 + Math.sin(t * 4.5 + entity.phase) * 0.075
            : 1.0;

        const hoverScale = 1.0 + entity.hoverAmount * 0.12;
        const finalW =
          size * popScale * dancePulse * hoverScale * (1 - entity.squash);
        const finalH =
          size * popScale * dancePulse * hoverScale * (1 + entity.squash);

        const [ar, ag, ab] = hexToRgb(d.accentColor);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, entity.texture);
        gl.uniform1i(sprLoc.tex, 0);
        gl.uniform2f(sprLoc.center, entity.x, entity.y);
        gl.uniform2f(sprLoc.size, finalW, finalH);
        gl.uniform1f(sprLoc.rotation, entity.rotation);
        gl.uniform1f(sprLoc.flipX, entity.flipX);
        gl.uniform1f(sprLoc.time, t);
        gl.uniform1f(sprLoc.phase, entity.phase);
        gl.uniform1f(sprLoc.animMode, ANIM_MODE_INDEX[d.animation]);
        gl.uniform1f(sprLoc.highlight, entity.hoverAmount);
        gl.uniform1f(
          sprLoc.spawnGlow,
          Math.max(spawnGlow, entity.boostAmount * 0.7)
        );
        gl.uniform3f(sprLoc.accent, ar, ag, ab);

        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      }

      // ---------- 4. AMBIENT DRIFTING CUMULUS CLOUD OVERLAY ----------
      if (currentCloudDensity > 0.005) {
        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(cloudProgram);
        gl.bindBuffer(gl.ARRAY_BUFFER, bgBuffer);
        gl.enableVertexAttribArray(cloudLoc.pos);
        gl.vertexAttribPointer(cloudLoc.pos, 2, gl.FLOAT, false, 0, 0);
        gl.uniform2f(cloudLoc.resolution, width, height);
        gl.uniform1f(cloudLoc.time, simTime);
        gl.uniform1f(cloudLoc.density, currentCloudDensity);
        gl.uniform1f(
          cloudLoc.bearing,
          lMode === "city" ? cityCameraRef.current.yaw : 0
        );
        gl.uniform1f(cloudLoc.theme, THEME_INDEX[theme]);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      if (topHovered !== hoveredIdRef.current) {
        hoveredIdRef.current = topHovered;
        const hoveredDoodle = topHovered
          ? entitiesRef.current.get(topHovered)?.doodle ?? null
          : null;
        propsRef.current.onHoverDoodle?.(hoveredDoodle);
      }
      canvas.style.cursor = topHovered ? "pointer" : "default";
    };

    rafId = requestAnimationFrame(frame);

    const entitiesMap = entitiesRef.current;

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      for (const entity of entitiesMap.values()) {
        if (entity.texture) gl.deleteTexture(entity.texture);
        entity.texture = null;
        entity.ready = false;
        entity.loading = false;
      }
      residentTexCountRef.current = 0;
      inFlightTexLoadsRef.current = 0;
      gl.deleteBuffer(bgBuffer);
      gl.deleteBuffer(spriteBuffer);
      gl.deleteBuffer(cylMeshBuffer);
      gl.deleteBuffer(cylLineBuffer);
      gl.deleteBuffer(citySolidBuffer);
      gl.deleteBuffer(cityEdgeBuffer);
      gl.deleteBuffer(cityRoadBuffer);
      gl.deleteBuffer(cityBoundaryBuffer);
      gl.deleteBuffer(cityPoiStemBuffer);
      gl.deleteBuffer(cityBizStemBuffer);
      gl.deleteBuffer(cityMuralBuffer);
      gl.deleteBuffer(metroTrackBuffer);
      gl.deleteBuffer(metroCarBuffer);
      gl.deleteBuffer(metroPointPosBuffer);
      gl.deleteBuffer(metroPointSizeBuffer);
      gl.deleteBuffer(metroPointColorBuffer);
      gl.deleteBuffer(trafficStreakPosBuffer);
      gl.deleteBuffer(trafficStreakColBuffer);
      gl.deleteBuffer(particlePosBuffer);
      gl.deleteBuffer(particleSizeBuffer);
      gl.deleteBuffer(particleColorBuffer);
      gl.deleteProgram(bgProgram);
      gl.deleteProgram(particleProgram);
      gl.deleteProgram(spriteProgram);
      gl.deleteProgram(cylSpriteProgram);
      gl.deleteProgram(cylLineProgram);
      gl.deleteProgram(citySolidProgram);
      gl.deleteProgram(cityEdgeProgram);
      gl.deleteProgram(cityLineProgram);
      gl.deleteProgram(cityColorLineProgram);
      gl.deleteProgram(cityMuralProgram);
      gl.deleteProgram(cityPointProgram);
      gl.deleteProgram(cloudProgram);
      glRef.current = null;
    };
  }, []);

  const intersectGround = (
    screenX: number,
    screenY: number
  ): [number, number] | null => {
    const { width, height } = sizeRef.current;
    const ray = getCityCameraRay(screenX, screenY, width, height, cityCameraRef.current);
    if (ray.dir[1] >= -0.025) return null;
    const t = -ray.origin[1] / ray.dir[1];
    if (t <= 0 || t > 18) return null;
    return [ray.origin[0] + t * ray.dir[0], ray.origin[2] + t * ray.dir[2]];
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (propsRef.current.layoutMode !== "city") return;
    const cam = cityCameraRef.current;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unsupported
    }
    activePointersRef.current.set(e.pointerId, { x: px, y: py });

    cam.lastUserInteractSec = performance.now() / 1000;
    cam.focusDoodleId = null;
    cam.focusUntilSec = 0;
    cam.zoomAnimUntilSec = 0;
    cam.velX = 0;
    cam.velZ = 0;

    if (activePointersRef.current.size >= 2) {
      // Two-finger Mapbox gesture: pinch-zoom + twist-rotate + two-finger vertical tilt
      const pts = Array.from(activePointersRef.current.values());
      const p0 = pts[0];
      const p1 = pts[1];
      pinchRef.current = {
        dist: Math.max(1, Math.hypot(p1.x - p0.x, p1.y - p0.y)),
        angle: Math.atan2(p1.y - p0.y, p1.x - p0.x),
        midX: (p0.x + p1.x) * 0.5,
        midY: (p0.y + p1.y) * 0.5,
        twistUnlocked: false,
        accumAngle: 0,
      };
      cam.dragMode = "pinch";
      cam.dragMoved = true;
      cam.userMovedCamera = true;
      lastTapRef.current = null;
      return;
    }

    // Double-tap to zoom in smoothly toward the tapped point (touch devices, when not picking a wall)
    if (e.pointerType === "touch" && !propsRef.current.pickingBuilding) {
      const nowMs = performance.now();
      const prevTap = lastTapRef.current;
      if (
        prevTap &&
        nowMs - prevTap.timeMs < 320 &&
        Math.hypot(px - prevTap.x, py - prevTap.y) < 36
      ) {
        const gPt = intersectGround(px, py);
        const newDist = Math.max(0.16, cam.dist * 0.52);
        cam.zoomAnimDist = newDist;
        if (gPt) {
          const factor = 1 - newDist / cam.dist;
          cam.zoomAnimTargetX = Math.max(
            -2.2,
            Math.min(2.2, cam.targetX + (gPt[0] - cam.targetX) * factor)
          );
          cam.zoomAnimTargetZ = Math.max(
            -2.2,
            Math.min(2.2, cam.targetZ + (gPt[1] - cam.targetZ) * factor)
          );
        } else {
          cam.zoomAnimTargetX = cam.targetX;
          cam.zoomAnimTargetZ = cam.targetZ;
        }
        cam.zoomAnimUntilSec = nowMs / 1000 + 0.35;
        cam.userMovedCamera = true;
        cam.dragMoved = true;
        lastTapRef.current = null;
        return;
      }
      lastTapRef.current = { timeMs: nowMs, x: px, y: py };
    }

    // Single pointer: Right-click or Shift/Ctrl/Meta + drag = Orbit & Tilt; Left-click/touch = 1:1 Ground Pan
    cam.dragMode =
      e.button === 2 || e.shiftKey || e.ctrlKey || e.metaKey ? "orbit" : "pan";
    cam.lastX = px;
    cam.lastY = py;
    cam.dragMoved = false;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.delete(e.pointerId);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    const cam = cityCameraRef.current;
    if (activePointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (activePointersRef.current.size === 1) {
      // Seamlessly continue panning with the remaining finger without jumping
      const remaining = Array.from(activePointersRef.current.values())[0];
      cam.dragMode = "pan";
      cam.lastX = remaining.x;
      cam.lastY = remaining.y;
      cam.velX = 0;
      cam.velZ = 0;
    } else if (activePointersRef.current.size === 0) {
      cam.dragMode = "none";
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    mouseRef.current = {
      x: mx,
      y: my,
      active: true,
    };

    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: mx, y: my });
    }

    if (propsRef.current.layoutMode === "city") {
      const cam = cityCameraRef.current;
      cam.lastUserInteractSec = performance.now() / 1000;

      // Two-finger Mapbox gestures: pinch-zoom anchored to midpoint + twist-rotate + vertical tilt
      if (activePointersRef.current.size >= 2 && pinchRef.current) {
        const pts = Array.from(activePointersRef.current.values());
        const p0 = pts[0];
        const p1 = pts[1];
        const newPinchDist = Math.max(1, Math.hypot(p1.x - p0.x, p1.y - p0.y));
        const newAngle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
        const newMidX = (p0.x + p1.x) * 0.5;
        const newMidY = (p0.y + p1.y) * 0.5;

        const prev = pinchRef.current;

        // Ground point under previous midpoint stays anchored under new midpoint
        const prevGround = intersectGround(prev.midX, prev.midY);

        // 1) Pinch zoom
        const oldCamDist = cam.dist;
        const zoomRatio = prev.dist / newPinchDist;
        const newCamDist = Math.min(5.6, Math.max(0.16, oldCamDist * zoomRatio));
        cam.dist = newCamDist;

        // 2) Two-finger twist to rotate bearing (with small deadzone so pure pinches stay steady)
        const dAngle = shortestAngleDelta(prev.angle, newAngle);
        prev.accumAngle += Math.abs(dAngle);
        if (!prev.twistUnlocked && prev.accumAngle > 0.14) {
          prev.twistUnlocked = true;
        }
        if (prev.twistUnlocked) {
          cam.yaw -= dAngle;
        }

        // 3) Two-finger parallel vertical drag to tilt pitch (when fingers aren't pinching hard)
        const mdy = newMidY - prev.midY;
        const mdx = newMidX - prev.midX;
        const distChangeFrac = Math.abs(newPinchDist - prev.dist) / Math.max(20, prev.dist);
        if (distChangeFrac < 0.035 && Math.abs(mdy) > Math.abs(mdx) * 1.35) {
          const nextElev = cam.elevRad + mdy * 0.0055;
          cam.elevRad = Math.min(
            (82 * Math.PI) / 180,
            Math.max((10 * Math.PI) / 180, nextElev)
          );
        } else if (prevGround) {
          // Exact 1:1 ground anchor lock under the pinch midpoint!
          const nextGround = intersectGround(newMidX, newMidY);
          if (nextGround) {
            const gxDiff = prevGround[0] - nextGround[0];
            const gzDiff = prevGround[1] - nextGround[1];
            if (Math.hypot(gxDiff, gzDiff) < 0.8) {
              cam.targetX = Math.max(-2.2, Math.min(2.2, cam.targetX + gxDiff));
              cam.targetZ = Math.max(-2.2, Math.min(2.2, cam.targetZ + gzDiff));
            }
          }
        }

        pinchRef.current = {
          dist: newPinchDist,
          angle: newAngle,
          midX: newMidX,
          midY: newMidY,
          twistUnlocked: prev.twistUnlocked,
          accumAngle: prev.accumAngle,
        };
        cam.dragMoved = true;
        cam.userMovedCamera = true;
        return;
      }

      if (cam.dragMode !== "none" && cam.dragMode !== "pinch") {
        const dx = mx - cam.lastX;
        const dy = my - cam.lastY;
        if (Math.hypot(dx, dy) > 2) {
          cam.dragMoved = true;
          cam.userMovedCamera = true;
          lastTapRef.current = null;
        }
        if (cam.dragMode === "orbit") {
          cam.yaw -= dx * 0.007;
          const nextElev = cam.elevRad + dy * 0.006;
          cam.elevRad = Math.min(
            (82 * Math.PI) / 180,
            Math.max((10 * Math.PI) / 180, nextElev)
          );
        } else {
          // Exact 1:1 ground-plane grab (the point under your finger stays glued to your finger!)
          const gPrev = intersectGround(cam.lastX, cam.lastY);
          const gCurr = intersectGround(mx, my);
          let stepX = 0;
          let stepZ = 0;
          if (gPrev && gCurr && Math.hypot(gPrev[0] - gCurr[0], gPrev[1] - gCurr[1]) < 0.8) {
            stepX = gPrev[0] - gCurr[0];
            stepZ = gPrev[1] - gCurr[1];
          } else {
            const panScale = cam.dist * 0.00145;
            const cosY = Math.cos(cam.yaw);
            const sinY = Math.sin(cam.yaw);
            stepX = (-dx * cosY - dy * sinY) * panScale;
            stepZ = (dx * sinY - dy * cosY) * panScale;
          }
          cam.targetX = Math.max(-2.2, Math.min(2.2, cam.targetX + stepX));
          cam.targetZ = Math.max(-2.2, Math.min(2.2, cam.targetZ + stepZ));
          // Track smoothed pan velocity for Mapbox-style kinetic glide on release
          cam.velX = cam.velX * 0.55 + (stepX * 50) * 0.45;
          cam.velZ = cam.velZ * 0.55 + (stepZ * 50) * 0.45;
        }
        cam.lastX = mx;
        cam.lastY = my;
        return;
      }
    }

    // Live 3D raycast against all 8,911 Wheaton buildings when in Pick Surface mode
    if (
      propsRef.current.layoutMode === "city" &&
      propsRef.current.pickingBuilding &&
      cityMeshRef.current
    ) {
      const { width, height } = sizeRef.current;
      const ray = getCityCameraRay(mx, my, width, height, cityCameraRef.current);
      hoveredSurfaceRef.current = raycastCitySurfaces(
        ray.origin,
        ray.dir,
        cityMeshRef.current.allWalls,
        cityMeshRef.current.allRoofs
      );
    } else if (hoveredSurfaceRef.current) {
      hoveredSurfaceRef.current = null;
    }
  };

  const handlePointerLeave = () => {
    mouseRef.current.active = false;
    activePointersRef.current.clear();
    pinchRef.current = null;
    cityCameraRef.current.dragMode = "none";
    hoveredSurfaceRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (propsRef.current.layoutMode === "city") {
      const cam = cityCameraRef.current;
      cam.focusDoodleId = null;
      cam.focusUntilSec = 0;
      cam.userMovedCamera = true;
      cam.lastUserInteractSec = performance.now() / 1000;

      const rect = e.currentTarget.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const { width, height } = sizeRef.current;

      const oldDist = cam.dist;
      const newDist = Math.min(
        5.6,
        Math.max(0.16, oldDist * Math.exp(e.deltaY * 0.0014))
      );

      // Zoom directly toward the ground point under the user's cursor (like Mapbox GL / Google Maps)
      const ray = getCityCameraRay(mx, my, width, height, cam);
      if (ray.dir[1] < -0.02) {
        const t = -ray.origin[1] / ray.dir[1];
        if (t > 0 && t < 16) {
          const gx = ray.origin[0] + t * ray.dir[0];
          const gz = ray.origin[2] + t * ray.dir[2];
          const factor = 1 - newDist / oldDist;
          cam.targetX = Math.max(
            -2.2,
            Math.min(2.2, cam.targetX + (gx - cam.targetX) * factor)
          );
          cam.targetZ = Math.max(
            -2.2,
            Math.min(2.2, cam.targetZ + (gz - cam.targetZ) * factor)
          );
        }
      }
      cam.dist = newDist;
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rawX = e.clientX - rect.left;
    const rawY = e.clientY - rect.top;
    const { width, height } = sizeRef.current;

    if (propsRef.current.layoutMode === "city") {
      if (cityCameraRef.current.dragMoved) {
        cityCameraRef.current.dragMoved = false;
        return;
      }

      // If in "Pick Any Surface" mode, raycast exact building wall under the click
      if (propsRef.current.pickingBuilding && cityMeshRef.current) {
        const ray = getCityCameraRay(
          rawX,
          rawY,
          width,
          height,
          cityCameraRef.current
        );
        const hitSurface = raycastCitySurfaces(
          ray.origin,
          ray.dir,
          cityMeshRef.current.allWalls,
          cityMeshRef.current.allRoofs
        );
        if (hitSurface) {
          hoveredSurfaceRef.current = null;
          propsRef.current.onPickSurface(hitSurface);
        }
        return;
      }

      let best: { doodle: Doodle; depth: number } | null = null;
      for (const h of cityHitsRef.current) {
        if (
          Math.hypot(h.sx - rawX, h.sy - rawY) <= h.r &&
          (!best || h.depth < best.depth)
        ) {
          best = { doodle: h.doodle, depth: h.depth };
        }
      }
      propsRef.current.onSelectDoodle(best ? best.doodle : null);
      return;
    }

    if (propsRef.current.layoutMode === "cylinder") {
      let bestHit: SpriteEntity | null = null;
      let bestDepth = -Infinity;
      for (const entity of entitiesRef.current.values()) {
        if (
          entity.cylDepth > -0.15 &&
          Math.hypot(entity.cylScreenX - rawX, entity.cylScreenY - rawY) <=
            entity.cylScreenR &&
          entity.cylDepth > bestDepth
        ) {
          bestDepth = entity.cylDepth;
          bestHit = entity;
        }
      }
      propsRef.current.onSelectDoodle(bestHit ? bestHit.doodle : null);
      return;
    }

    const { x: cx, y: cy, inside } = unprojectPitchPoint(
      rawX,
      rawY,
      width,
      height,
      currentPitchRadRef.current
    );
    if (!inside) {
      propsRef.current.onSelectDoodle(null);
      return;
    }

    // Pick topmost doodle under click (whole square in Quilt mode)
    const isQuilt = propsRef.current.layoutMode === "quilt";
    let hit: SpriteEntity | null = null;
    for (const entity of entitiesRef.current.values()) {
      if (isQuilt) {
        if (
          Math.abs(cx - entity.tileX) <= entity.tileW * 0.5 &&
          Math.abs(cy - entity.tileY) <= entity.tileH * 0.5
        ) {
          hit = entity;
        }
      } else {
        const radius = entity.renderSize * 0.46;
        if (Math.hypot(entity.x - cx, entity.y - cy) <= radius) {
          hit = entity;
        }
      }
    }

    if (hit) {
      propsRef.current.onSelectDoodle(hit.doodle);
    } else {
      propsRef.current.onSelectDoodle(null);
    }
  };

  const isPaper = backdropTheme === "paper";

  return (
    <div className="relative w-full h-full">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onWheel={handleWheel}
        onClick={handleClick}
        onContextMenu={(e) => {
          if (propsRef.current.layoutMode === "city") e.preventDefault();
        }}
        className="block w-full h-full touch-none select-none"
        aria-label="Crowd-sourced WebGL animated doodle canvas"
      />

      {/* Crisp 3D-projected POI Landmark Callouts */}
      {layoutMode === "city" && cityPois.length > 0 && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
          {cityPois.map((poi) => (
            <div
              key={poi.id}
              ref={(el) => {
                if (el) poiElsRef.current.set(poi.id, el);
                else poiElsRef.current.delete(poi.id);
              }}
              style={{
                opacity: 0,
                willChange: "transform, opacity",
                transition: "opacity 160ms ease",
                backgroundColor: isPaper
                  ? "rgba(255, 253, 248, 0.88)"
                  : "rgba(9, 14, 28, 0.78)",
                borderColor:
                  poi.kind === "metro"
                    ? "rgba(239, 68, 68, 0.7)"
                    : poi.kind === "business"
                    ? isPaper
                      ? "rgba(217, 119, 6, 0.45)"
                      : "rgba(251, 191, 36, 0.45)"
                    : isPaper
                    ? "rgba(30, 41, 59, 0.22)"
                    : "rgba(148, 197, 255, 0.35)",
                color: isPaper ? "#0f172a" : "#e2e8f0",
              }}
              className="absolute top-0 left-0 px-2 py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap shadow-sm backdrop-blur-sm flex items-center gap-1.5"
            >
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{
                  backgroundColor:
                    poi.kind === "metro"
                      ? "#ef4444"
                      : poi.kind === "business"
                      ? "#f59e0b"
                      : isPaper
                      ? "#0284c7"
                      : "#38bdf8",
                }}
              />
              <span>{poi.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
