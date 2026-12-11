"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  ColorPicker,
  Divider,
  Drawer,
  Input,
  Modal,
  Segmented,
  Slider,
  Space,
  Tag,
  Tooltip,
  Typography,
  message,
} from "antd";
import {
  ClearOutlined,
  CompressOutlined,
  EnvironmentOutlined,
  ExpandOutlined,
  HighlightOutlined,
  RedoOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  StarOutlined,
  ThunderboltOutlined,
  UndoOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from "@ant-design/icons";
import {
  ANIMATION_STYLES,
  type AnimationStyle,
  type CreateDoodlePayload,
  type MuralSurface,
} from "@/lib/types";

const { Text } = Typography;

interface DoodleStudioDrawerProps {
  open: boolean;
  submitting: boolean;
  selectedSurface: MuralSurface | null;
  onClearSurface: () => void;
  onStartPickOnMap: () => void;
  onClose: () => void;
  onSubmit: (payload: CreateDoodlePayload) => Promise<void>;
}

type ToolMode = "brush" | "neon" | "stamp" | "eraser";

type StampShape =
  | "star"
  | "heart"
  | "circle"
  | "square"
  | "triangle"
  | "flower"
  | "bolt"
  | "sun"
  | "smiley"
  | "diamond"
  | "moon"
  | "cloud"
  | "crown"
  | "note"
  | "sparkle"
  | "hexagon"
  | "spiral"
  | "paw";

const CORE_STAMP_SHAPES: { value: StampShape; label: string; glyph: string }[] =
  [
    { value: "star", label: "Star", glyph: "★" },
    { value: "heart", label: "Heart", glyph: "♥" },
    { value: "circle", label: "Circle", glyph: "●" },
    { value: "square", label: "Square", glyph: "■" },
    { value: "triangle", label: "Triangle", glyph: "▲" },
    { value: "flower", label: "Flower", glyph: "✿" },
    { value: "bolt", label: "Bolt", glyph: "⚡" },
    { value: "sun", label: "Sun", glyph: "☀" },
    { value: "smiley", label: "Smiley", glyph: "☺" },
  ];

const EXPANDED_STAMP_SHAPES: {
  value: StampShape;
  label: string;
  glyph: string;
}[] = [
  ...CORE_STAMP_SHAPES,
  { value: "diamond", label: "Diamond", glyph: "◆" },
  { value: "moon", label: "Moon", glyph: "☾" },
  { value: "cloud", label: "Cloud", glyph: "☁" },
  { value: "crown", label: "Crown", glyph: "♛" },
  { value: "note", label: "Music Note", glyph: "♪" },
  { value: "sparkle", label: "Sparkle", glyph: "✦" },
  { value: "hexagon", label: "Hexagon", glyph: "⬡" },
  { value: "spiral", label: "Spiral", glyph: "◎" },
  { value: "paw", label: "Paw", glyph: "🐾" },
];

function drawStampShape(
  ctx: CanvasRenderingContext2D,
  shape: StampShape,
  cx: number,
  cy: number,
  radius: number,
  color: string
) {
  ctx.save();
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.shadowBlur = 0;
  ctx.shadowColor = "transparent";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.translate(cx, cy);

  switch (shape) {
    case "circle": {
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "square": {
      const s = radius * 1.7;
      ctx.fillRect(-s / 2, -s / 2, s, s);
      break;
    }
    case "triangle": {
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
        const x = Math.cos(a) * radius * 1.15;
        const y = Math.sin(a) * radius * 1.15;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "star": {
      ctx.beginPath();
      const spikes = 5;
      const outer = radius * 1.15;
      const inner = radius * 0.48;
      for (let i = 0; i < spikes * 2; i++) {
        const r = i % 2 === 0 ? outer : inner;
        const a = -Math.PI / 2 + (i * Math.PI) / spikes;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "heart": {
      const r = radius * 0.95;
      ctx.beginPath();
      ctx.moveTo(0, r * 0.95);
      ctx.bezierCurveTo(-r * 1.35, r * 0.15, -r * 1.15, -r * 0.95, 0, -r * 0.3);
      ctx.bezierCurveTo(r * 1.15, -r * 0.95, r * 1.35, r * 0.15, 0, r * 0.95);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "flower": {
      const petals = 6;
      const petalDist = radius * 0.56;
      const petalR = radius * 0.44;
      for (let i = 0; i < petals; i++) {
        const a = (i * Math.PI * 2) / petals;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * petalDist, Math.sin(a) * petalDist, petalR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.fillStyle = "#fde047";
      ctx.arc(0, 0, radius * 0.34, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "bolt": {
      const r = radius * 1.15;
      ctx.beginPath();
      ctx.moveTo(r * 0.15, -r);
      ctx.lineTo(-r * 0.58, r * 0.08);
      ctx.lineTo(-r * 0.04, r * 0.08);
      ctx.lineTo(-r * 0.25, r);
      ctx.lineTo(r * 0.58, -r * 0.12);
      ctx.lineTo(r * 0.04, -r * 0.12);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "sun": {
      ctx.lineWidth = Math.max(4, radius * 0.16);
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * radius * 0.72, Math.sin(a) * radius * 0.72);
        ctx.lineTo(Math.cos(a) * radius * 1.12, Math.sin(a) * radius * 1.12);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.54, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "smiley": {
      ctx.lineWidth = Math.max(4, radius * 0.14);
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.92, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-radius * 0.32, -radius * 0.2, radius * 0.11, 0, Math.PI * 2);
      ctx.arc(radius * 0.32, -radius * 0.2, radius * 0.11, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, radius * 0.05, radius * 0.44, 0.2, Math.PI - 0.2);
      ctx.stroke();
      break;
    }
    case "diamond": {
      ctx.beginPath();
      ctx.moveTo(0, -radius * 1.15);
      ctx.lineTo(radius * 0.85, 0);
      ctx.lineTo(0, radius * 1.15);
      ctx.lineTo(-radius * 0.85, 0);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "moon": {
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.95, 0.35 * Math.PI, 1.65 * Math.PI, false);
      ctx.arc(radius * 0.38, 0, radius * 0.72, 1.52 * Math.PI, 0.48 * Math.PI, true);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "cloud": {
      ctx.beginPath();
      ctx.arc(-radius * 0.48, radius * 0.18, radius * 0.44, 0, Math.PI * 2);
      ctx.arc(0, -radius * 0.12, radius * 0.56, 0, Math.PI * 2);
      ctx.arc(radius * 0.52, radius * 0.16, radius * 0.42, 0, Math.PI * 2);
      ctx.fillRect(-radius * 0.5, radius * 0.12, radius * 1.02, radius * 0.5);
      ctx.fill();
      break;
    }
    case "crown": {
      const r = radius;
      ctx.beginPath();
      ctx.moveTo(-r * 0.9, r * 0.65);
      ctx.lineTo(-r * 0.95, -r * 0.45);
      ctx.lineTo(-r * 0.35, r * 0.05);
      ctx.lineTo(0, -r * 0.72);
      ctx.lineTo(r * 0.35, r * 0.05);
      ctx.lineTo(r * 0.95, -r * 0.45);
      ctx.lineTo(r * 0.9, r * 0.65);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "note": {
      ctx.lineWidth = Math.max(5, radius * 0.18);
      ctx.beginPath();
      ctx.ellipse(-radius * 0.25, radius * 0.58, radius * 0.38, radius * 0.28, -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(radius * 0.08, radius * 0.52);
      ctx.lineTo(radius * 0.08, -radius * 0.85);
      ctx.quadraticCurveTo(radius * 0.85, -radius * 0.62, radius * 0.65, -radius * 0.05);
      ctx.stroke();
      break;
    }
    case "sparkle": {
      const r = radius * 1.15;
      const mid = radius * 0.24;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.quadraticCurveTo(mid * 0.4, -mid * 0.4, r, 0);
      ctx.quadraticCurveTo(mid * 0.4, mid * 0.4, 0, r);
      ctx.quadraticCurveTo(-mid * 0.4, mid * 0.4, -r, 0);
      ctx.quadraticCurveTo(-mid * 0.4, -mid * 0.4, 0, -r);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "hexagon": {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 - Math.PI / 6;
        const x = Math.cos(a) * radius;
        const y = Math.sin(a) * radius;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "spiral": {
      ctx.lineWidth = Math.max(4, radius * 0.14);
      ctx.beginPath();
      const turns = 3;
      const steps = 60;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const angle = t * turns * Math.PI * 2;
        const r = t * radius * 0.96;
        const x = Math.cos(angle) * r;
        const y = Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      break;
    }
    case "paw": {
      ctx.beginPath();
      ctx.ellipse(0, radius * 0.34, radius * 0.52, radius * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
      const toes: [number, number, number][] = [
        [-0.62, -0.15, -0.35],
        [-0.24, -0.52, -0.12],
        [0.24, -0.52, 0.12],
        [0.62, -0.15, 0.35],
      ];
      for (const [tx, ty, rot] of toes) {
        ctx.beginPath();
        ctx.ellipse(tx * radius, ty * radius, radius * 0.2, radius * 0.28, rot, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
  }

  ctx.restore();
}

function computeCanvasDims(
  surface: MuralSurface | null,
  expanded: boolean
): {
  width: number;
  height: number;
  displayW: number;
  displayH: number;
  aspect: number;
  ratioLabel: string;
} {
  const MAX_BOX_W = expanded ? 720 : 420;
  const MAX_BOX_H = expanded ? 720 : 340;

  // Keep internal pixel resolution invariant to `expanded` so toggling expand/collapse preserves artwork!
  const INTERNAL_MAX_W = 1280;
  const INTERNAL_MAX_H = 960;

  if (!surface) {
    const displaySize = Math.min(MAX_BOX_W, MAX_BOX_H);
    return {
      width: 960,
      height: 960,
      displayW: displaySize,
      displayH: displaySize,
      aspect: 1,
      ratioLabel: "1:1",
    };
  }

  const w3d = Math.hypot(
    surface.br[0] - surface.bl[0],
    surface.br[1] - surface.bl[1],
    surface.br[2] - surface.bl[2]
  );
  const h3d = Math.hypot(
    surface.tl[0] - surface.bl[0],
    surface.tl[1] - surface.bl[1],
    surface.tl[2] - surface.bl[2]
  );
  const rawAspect = w3d / Math.max(1e-5, h3d);
  // Keep exact surface ratio across wide walls & tall towers (only guard extreme 10:1+ slivers)
  const aspect = Math.min(8.0, Math.max(0.18, rawAspect));

  // Fit exact aspect ratio inside MAX_BOX_W x MAX_BOX_H without distorting width or height
  let displayW: number;
  let displayH: number;
  if (aspect >= MAX_BOX_W / MAX_BOX_H) {
    displayW = MAX_BOX_W;
    displayH = Math.max(expanded ? 96 : 52, Math.round(MAX_BOX_W / aspect));
  } else {
    displayH = MAX_BOX_H;
    displayW = Math.max(expanded ? 110 : 60, Math.round(MAX_BOX_H * aspect));
  }

  // Constant high-res internal pixel buffer locked to the exact surface aspect ratio
  let width: number;
  let height: number;
  if (aspect >= INTERNAL_MAX_W / INTERNAL_MAX_H) {
    width = INTERNAL_MAX_W;
    height = Math.max(160, Math.round(INTERNAL_MAX_W / aspect));
  } else {
    height = INTERNAL_MAX_H;
    width = Math.max(180, Math.round(INTERNAL_MAX_H * aspect));
  }

  const ratioLabel =
    aspect >= 1.05
      ? `${aspect.toFixed(1)}:1`
      : aspect <= 0.95
      ? `1:${(1 / aspect).toFixed(1)}`
      : "1:1";

  return { width, height, displayW, displayH, aspect, ratioLabel };
}

const QUICK_COLORS = [
  "#38bdf8",
  "#f472b6",
  "#facc15",
  "#4ade80",
  "#fb923c",
  "#a78bfa",
  "#f87171",
  "#ffffff",
  "#0f172a",
];

const EXPANDED_COLORS = [
  ...QUICK_COLORS,
  "#ef4444",
  "#f97316",
  "#eab308",
  "#84cc16",
  "#10b981",
  "#14b8a6",
  "#06b6d4",
  "#3b82f6",
  "#6366f1",
  "#8b5cf6",
  "#d946ef",
  "#ec4899",
  "#fda4af",
  "#fef08a",
  "#94a3b8",
];

export default function DoodleStudioDrawer({
  open,
  submitting,
  selectedSurface,
  onClearSurface,
  onStartPickOnMap,
  onClose,
  onSubmit,
}: DoodleStudioDrawerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const historyRef = useRef<ImageData[]>([]);
  const historyIndexRef = useRef(-1);

  const [tool, setTool] = useState<ToolMode>("brush");
  const [stampShape, setStampShape] = useState<StampShape>("star");
  const [zoom, setZoom] = useState<number>(1);
  const [expanded, setExpanded] = useState<boolean>(false);
  const [color, setColor] = useState("#38bdf8");
  const [brushSize, setBrushSize] = useState(10);
  const [animation, setAnimation] = useState<AnimationStyle>("swim");
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [hasStrokes, setHasStrokes] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [moderationError, setModerationError] = useState<string | null>(null);
  const [checkingModeration, setCheckingModeration] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [pendingImageDataUrl, setPendingImageDataUrl] = useState<string | null>(
    null
  );

  const canvasDims = useMemo(
    () => computeCanvasDims(selectedSurface, expanded),
    [selectedSurface, expanded]
  );

  const syncHistoryFlags = useCallback(() => {
    setCanUndo(historyIndexRef.current > 0);
    setCanRedo(historyIndexRef.current < historyRef.current.length - 1);
  }, []);

  const pushHistory = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    const snap = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const trimmed = historyRef.current.slice(0, historyIndexRef.current + 1);
    trimmed.push(snap);
    if (trimmed.length > 30) {
      trimmed.shift();
    }
    historyRef.current = trimmed;
    historyIndexRef.current = trimmed.length - 1;
    syncHistoryFlags();
  }, [syncHistoryFlags]);

  // Reset blank history snapshot whenever drawer opens or surface shape changes
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const prevSnap = historyRef.current[historyIndexRef.current];
      const dimsChanged =
        !prevSnap ||
        prevSnap.width !== canvas.width ||
        prevSnap.height !== canvas.height;
      if (dimsChanged) {
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
        historyRef.current = [];
        historyIndexRef.current = -1;
        setHasStrokes(false);
        setZoom(1);
        pushHistory();
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [open, canvasDims.width, canvasDims.height, pushHistory]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const applyStrokeStyle = (ctx: CanvasRenderingContext2D) => {
    const canvas = canvasRef.current;
    const rect = canvas?.getBoundingClientRect();
    const scaleFactor =
      canvas && rect && rect.width > 0 ? canvas.width / rect.width : 2;
    const scaledSize = brushSize * scaleFactor;

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = scaledSize;

    if (tool === "eraser") {
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "rgba(0,0,0,1)";
      ctx.shadowBlur = 0;
      ctx.shadowColor = "transparent";
    } else if (tool === "neon") {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = color;
      ctx.shadowBlur = Math.max(14, scaledSize * 1.4);
      ctx.shadowColor = color;
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = color;
      ctx.shadowBlur = 0;
      ctx.shadowColor = "transparent";
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    const pt = getCanvasPoint(e);

    if (tool === "stamp") {
      const rect = canvas.getBoundingClientRect();
      const scaleFactor = rect.width > 0 ? canvas.width / rect.width : 2;
      const radius = Math.max(18, brushSize * 2.4) * scaleFactor;
      drawStampShape(ctx, stampShape, pt.x, pt.y, radius, color);
      setHasStrokes(true);
      if (moderationError) setModerationError(null);
      pushHistory();
      return;
    }

    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    lastPointRef.current = pt;

    applyStrokeStyle(ctx);
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    ctx.lineTo(pt.x + 0.01, pt.y + 0.01);
    ctx.stroke();

    if (tool !== "eraser") {
      setHasStrokes(true);
    }
    if (moderationError) {
      setModerationError(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx || !lastPointRef.current) return;

    const pt = getCanvasPoint(e);
    const prev = lastPointRef.current;
    const midX = (prev.x + pt.x) / 2;
    const midY = (prev.y + pt.y) / 2;

    applyStrokeStyle(ctx);
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();

    lastPointRef.current = pt;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    lastPointRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
    pushHistory();
  };

  const handleUndo = () => {
    if (historyIndexRef.current <= 0) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d", { willReadFrequently: true });
    if (!canvas || !ctx) return;
    historyIndexRef.current -= 1;
    ctx.putImageData(historyRef.current[historyIndexRef.current], 0, 0);
    syncHistoryFlags();
  };

  const handleRedo = () => {
    if (historyIndexRef.current >= historyRef.current.length - 1) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d", { willReadFrequently: true });
    if (!canvas || !ctx) return;
    historyIndexRef.current += 1;
    ctx.putImageData(historyRef.current[historyIndexRef.current], 0, 0);
    syncHistoryFlags();
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d", { willReadFrequently: true });
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasStrokes(false);
    pushHistory();
  };

  const handleProceedToDetails = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    // Verify canvas actually has non-transparent pixels
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let nonEmpty = false;
    for (let i = 3; i < pixels.length; i += 16) {
      if (pixels[i] > 10) {
        nonEmpty = true;
        break;
      }
    }

    if (!nonEmpty) {
      message.warning("Sketch something on the pad first!");
      return;
    }

    // Export downscaled to max 768px longest side so uploads & CloudFront loads stay fast
    const maxExportDim = 768;
    let imageDataUrl: string;
    if (canvas.width > maxExportDim || canvas.height > maxExportDim) {
      const exportScale = maxExportDim / Math.max(canvas.width, canvas.height);
      const exportCanvas = document.createElement("canvas");
      exportCanvas.width = Math.max(1, Math.round(canvas.width * exportScale));
      exportCanvas.height = Math.max(1, Math.round(canvas.height * exportScale));
      const ectx = exportCanvas.getContext("2d");
      if (ectx) {
        ectx.imageSmoothingEnabled = true;
        ectx.imageSmoothingQuality = "high";
        ectx.drawImage(canvas, 0, 0, exportCanvas.width, exportCanvas.height);
        imageDataUrl = exportCanvas.toDataURL("image/png");
      } else {
        imageDataUrl = canvas.toDataURL("image/png");
      }
    } else {
      imageDataUrl = canvas.toDataURL("image/png");
    }

    setModerationError(null);
    setCheckingModeration(true);
    try {
      const res = await fetch("/api/doodles/moderate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageDataUrl }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        allowed?: boolean;
        error?: string;
        moderation?: { reason?: string };
      };
      if (!res.ok || data.allowed === false) {
        setModerationError(
          data.moderation?.reason ||
            data.error ||
            "This drawing was flagged by content moderation."
        );
        return;
      }
      setPendingImageDataUrl(imageDataUrl);
      setDetailsOpen(true);
    } catch {
      setModerationError(
        "Unable to verify drawing safety right now. Please try again."
      );
    } finally {
      setCheckingModeration(false);
    }
  };

  const handleFinalSubmit = async (skipMetadata = false) => {
    if (!pendingImageDataUrl) return;
    setModerationError(null);
    try {
      await onSubmit({
        title: skipMetadata ? "Crowd Doodle" : title.trim() || "Crowd Doodle",
        artist: skipMetadata ? "Guest Artist" : artist.trim() || "Guest Artist",
        imageDataUrl: pendingImageDataUrl,
        animation,
        speed: 1.1,
        scale: 1.0,
        accentColor: color === "#0f172a" ? "#38bdf8" : color,
        buildingId: selectedSurface?.buildingId,
        buildingName: selectedSurface?.buildingName,
        surface: selectedSurface ?? undefined,
      });

      // Clear pad after successful launch
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d", { willReadFrequently: true });
      if (canvas && ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      historyRef.current = [];
      historyIndexRef.current = -1;
      setHasStrokes(false);
      setTitle("");
      setPendingImageDataUrl(null);
      setDetailsOpen(false);
      pushHistory();
      onClose();
    } catch (err) {
      setDetailsOpen(false);
      setModerationError(
        err instanceof Error
          ? err.message
          : "This doodle could not be submitted."
      );
    }
  };

  return (
    <Drawer
      title={
        <div className="flex items-center justify-between gap-2 w-full pr-2">
          <Space>
            <HighlightOutlined style={{ color: "#38bdf8" }} />
            <span>Doodle Studio</span>
          </Space>
          <Space size={8}>
            <Tag
              icon={<SafetyCertificateOutlined />}
              color="cyan"
              style={{ marginInlineEnd: 0, fontSize: 11 }}
            >
              AI Moderated
            </Tag>
            <Tooltip
              title={expanded ? "Compact drawer" : "Expand workspace"}
            >
              <Button
                size="small"
                type="text"
                className="!hidden md:!inline-flex"
                icon={expanded ? <CompressOutlined /> : <ExpandOutlined />}
                onClick={() => setExpanded((e) => !e)}
              />
            </Tooltip>
          </Space>
        </div>
      }
      placement="right"
      size="default"
      styles={{
        wrapper: {
          width: expanded ? "min(1160px, 94vw)" : 480,
          maxWidth: "100vw",
          transition: "width 220ms ease",
        },
        body: expanded
          ? {
              height: "100%",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }
          : undefined,
      }}
      open={open}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-3">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="primary"
            size="large"
            icon={<RocketOutlined />}
            loading={checkingModeration || submitting}
            disabled={!hasStrokes || checkingModeration}
            onClick={() => void handleProceedToDetails()}
          >
            {checkingModeration
              ? "Checking…"
              : submitting
                ? "Submitting…"
                : "Submit"}
          </Button>
        </div>
      }
    >
      <div
        className={
          expanded ? "flex flex-col gap-3 h-full min-h-0" : "flex flex-col gap-4"
        }
      >
        {moderationError && (
          <Alert
            type="warning"
            showIcon
            closable
            onClose={() => setModerationError(null)}
            title="Blocked by Content Moderation"
            description={moderationError}
          />
        )}

        <div
          className={
            expanded
              ? "flex flex-col md:flex-row-reverse md:items-stretch gap-6 flex-1 min-h-0"
              : "flex flex-col gap-4"
          }
        >
          {/* Canvas Column (Right side full-height in expanded mode, top in compact mode) */}
          <div
            className={
              expanded
                ? "flex-1 min-w-0 min-h-0 flex flex-col gap-2"
                : "flex flex-col gap-3"
            }
          >
            {/* Target Surface Header */}
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-sky-400/35 bg-sky-500/10">
              <Space size={6} className="min-w-0">
                <EnvironmentOutlined style={{ color: "#38bdf8" }} />
                <Text ellipsis className="text-xs text-sky-100">
                  {selectedSurface
                    ? `${selectedSurface.buildingName} · ${canvasDims.ratioLabel}`
                    : "Auto-place · 1:1 Square"}
                </Text>
              </Space>
              <Space size={4}>
                <Button size="small" type="link" onClick={onStartPickOnMap}>
                  {selectedSurface ? "Change Surface" : "Pick Surface"}
                </Button>
                {selectedSurface && (
                  <Button size="small" type="text" onClick={onClearSurface}>
                    Clear
                  </Button>
                )}
              </Space>
            </div>

            {/* Drawing Pad shaped to match the exact picked building surface (zoomable 1x-4x) */}
            <div
              className={
                expanded
                  ? "flex-1 min-h-0 flex flex-col gap-1.5"
                  : "flex flex-col gap-1.5"
              }
            >
              <div className="flex items-center justify-between text-xs">
                <Text type="secondary">Canvas Zoom</Text>
                <Space size={4}>
                  <Tooltip title="Zoom out">
                    <Button
                      size="small"
                      icon={<ZoomOutOutlined />}
                      disabled={zoom <= 1}
                      onClick={() =>
                        setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))
                      }
                    />
                  </Tooltip>
                  <Button
                    size="small"
                    type="text"
                    onClick={() => setZoom(1)}
                    style={{ minWidth: 46, paddingInline: 4 }}
                  >
                    {Math.round(zoom * 100)}%
                  </Button>
                  <Tooltip title="Zoom in">
                    <Button
                      size="small"
                      icon={<ZoomInOutlined />}
                      disabled={zoom >= 4}
                      onClick={() =>
                        setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))
                      }
                    />
                  </Tooltip>
                </Space>
              </div>

              <div
                onWheel={(e) => {
                  if (e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    const delta = e.deltaY < 0 ? 0.25 : -0.25;
                    setZoom((z) =>
                      Math.min(4, Math.max(1, Number((z + delta).toFixed(2))))
                    );
                  }
                }}
                className={
                  expanded
                    ? "w-full flex-1 min-h-0 overflow-auto rounded-xl border border-white/10 bg-slate-950/60 p-3 flex items-center justify-center"
                    : "w-full overflow-auto rounded-xl border border-white/10 bg-slate-950/60 p-3 flex items-center justify-center"
                }
                style={
                  expanded
                    ? undefined
                    : {
                        maxHeight: 360,
                        minHeight: Math.min(200, canvasDims.displayH + 24),
                      }
                }
              >
                <div
                  className="relative rounded-lg overflow-hidden border border-sky-400/35 shadow-inner shrink-0"
                  style={{
                    width:
                      zoom === 1
                        ? expanded
                          ? `min(100%, ${canvasDims.displayW}px)`
                          : `min(100%, ${canvasDims.displayW}px)`
                        : `${Math.round(canvasDims.displayW * zoom)}px`,
                    maxHeight: expanded && zoom === 1 ? "100%" : undefined,
                    aspectRatio: `${canvasDims.width} / ${canvasDims.height}`,
                    backgroundImage:
                      "linear-gradient(45deg, rgba(255,255,255,0.05) 25%, transparent 25%), linear-gradient(-45deg, rgba(255,255,255,0.05) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(255,255,255,0.05) 75%), linear-gradient(-45deg, transparent 75%, rgba(255,255,255,0.05) 75%)",
                    backgroundSize: "20px 20px",
                    backgroundPosition: "0 0, 0 10px, 10px -10px, -10px 0px",
                    backgroundColor: "#0f172a",
                  }}
                >
                  <canvas
                    ref={canvasRef}
                    width={canvasDims.width}
                    height={canvasDims.height}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    className="w-full h-full block cursor-crosshair touch-none"
                  />
                  {!hasStrokes && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-4 text-center">
                      <Text type="secondary" className="text-sm opacity-75">
                        Draw here
                      </Text>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Tools, Motion & Metadata Column (Left side scrollable in expanded mode, bottom in compact mode) */}
          <div
            className={
              expanded
                ? "w-full md:w-[340px] md:shrink-0 md:overflow-y-auto md:pr-2 flex flex-col gap-4"
                : "flex flex-col gap-4"
            }
          >
            {/* Tool Bar */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <Segmented<ToolMode>
                value={tool}
                onChange={(val) => setTool(val)}
                options={[
                  {
                    label: "Ink",
                    value: "brush",
                    icon: <HighlightOutlined />,
                  },
                  {
                    label: "Neon",
                    value: "neon",
                    icon: <ThunderboltOutlined />,
                  },
                  {
                    label: "Stamp",
                    value: "stamp",
                    icon: <StarOutlined />,
                  },
                  {
                    label: "Eraser",
                    value: "eraser",
                  },
                ]}
              />

              <Space size={4}>
                <Tooltip title="Undo">
                  <Button
                    icon={<UndoOutlined />}
                    disabled={!canUndo}
                    onClick={handleUndo}
                  />
                </Tooltip>
                <Tooltip title="Redo">
                  <Button
                    icon={<RedoOutlined />}
                    disabled={!canRedo}
                    onClick={handleRedo}
                  />
                </Tooltip>
                <Tooltip title="Clear pad">
                  <Button
                    icon={<ClearOutlined />}
                    danger
                    onClick={handleClear}
                  />
                </Tooltip>
              </Space>
            </div>

            {/* Print Shapes / Stamps Palette */}
            {tool === "stamp" && (
              <div className="flex items-center gap-1.5 flex-wrap p-2 rounded-lg border border-white/10 bg-white/[0.03]">
                {(expanded ? EXPANDED_STAMP_SHAPES : CORE_STAMP_SHAPES).map(
                  (st) => {
                    const active = stampShape === st.value;
                    return (
                      <Tooltip key={st.value} title={`Print ${st.label}`}>
                        <Button
                          size="small"
                          type={active ? "primary" : "default"}
                          onClick={() => setStampShape(st.value)}
                          style={{ minWidth: 36, fontSize: 15 }}
                        >
                          {st.glyph}
                        </Button>
                      </Tooltip>
                    );
                  }
                )}
              </div>
            )}

            {/* Color Swatches & Picker */}
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                {(expanded ? EXPANDED_COLORS : QUICK_COLORS).map((swatch) => {
                  const active = color.toLowerCase() === swatch.toLowerCase();
                  return (
                    <button
                      key={swatch}
                      type="button"
                      onClick={() => {
                        setColor(swatch);
                        if (tool === "eraser") setTool("brush");
                      }}
                      aria-label={`Select color ${swatch}`}
                      className="w-6 h-6 rounded-full border-2 transition-transform cursor-pointer"
                      style={{
                        backgroundColor: swatch,
                        borderColor: active
                          ? "#38bdf8"
                          : "rgba(255,255,255,0.25)",
                        transform: active ? "scale(1.18)" : "scale(1)",
                      }}
                    />
                  );
                })}
              </div>
              <ColorPicker
                value={color}
                onChange={(_, hex) => {
                  setColor(hex);
                  if (tool === "eraser") setTool("brush");
                }}
                size="small"
              />
            </div>

            {/* Brush / Stamp Size */}
            <div>
              <div className="flex justify-between text-xs mb-1">
                <Text type="secondary">
                  {tool === "stamp" ? "Stamp Size" : "Brush Size"}
                </Text>
                <Text>{brushSize}px</Text>
              </div>
              <Slider
                min={2}
                max={32}
                value={brushSize}
                onChange={setBrushSize}
              />
            </div>

            <Divider style={{ margin: "4px 0" }} />

            {/* Animation Style */}
            <div>
              <Text strong className="block mb-2">
                Motion Style
              </Text>
              <div className="grid grid-cols-3 gap-2">
                {ANIMATION_STYLES.map((style) => {
                  const active = animation === style.value;
                  return (
                    <button
                      key={style.value}
                      type="button"
                      onClick={() => setAnimation(style.value)}
                      className="text-left p-2 rounded-lg border transition-all cursor-pointer"
                      style={{
                        borderColor: active
                          ? style.color
                          : "rgba(255,255,255,0.12)",
                        backgroundColor: active
                          ? `${style.color}20`
                          : "rgba(255,255,255,0.03)",
                      }}
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: style.color }}
                        />
                        <span className="text-xs font-semibold text-white">
                          {style.label}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 leading-tight mt-0.5">
                        {style.description}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Step 2: Optional Title & Artist Name Modal */}
      <Modal
        open={detailsOpen}
        centered
        width={420}
        title="Sign Your Mural (Optional)"
        onCancel={() => {
          if (!submitting) setDetailsOpen(false);
        }}
        mask={{ closable: !submitting }}
        footer={
          <div className="flex items-center justify-between gap-2 pt-1">
            <Button
              disabled={submitting}
              onClick={() => setDetailsOpen(false)}
            >
              Back
            </Button>
            <Space>
              <Button
                disabled={submitting}
                onClick={() => void handleFinalSubmit(true)}
              >
                Skip &amp; Submit
              </Button>
              <Button
                type="primary"
                icon={<RocketOutlined />}
                loading={submitting}
                onClick={() => void handleFinalSubmit(false)}
              >
                {submitting ? "Submitting…" : "Submit Mural"}
              </Button>
            </Space>
          </div>
        }
      >
        <div className="flex flex-col gap-4 py-2">
          {pendingImageDataUrl && (
            <div className="flex items-center justify-center rounded-xl border border-white/10 bg-slate-950/80 p-3 max-h-44 overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={pendingImageDataUrl}
                alt="Your mural preview"
                className="max-h-36 max-w-full object-contain"
              />
            </div>
          )}

          {selectedSurface && (
            <div className="flex items-center gap-1.5 text-xs text-sky-300">
              <EnvironmentOutlined />
              <span className="truncate">
                Placing on <strong>{selectedSurface.buildingName}</strong>
              </span>
            </div>
          )}

          <div>
            <Text type="secondary" className="text-xs block mb-1">
              Mural Title <span className="opacity-60">(optional)</span>
            </Text>
            <Input
              placeholder="e.g. Wheaton Sunset"
              maxLength={48}
              value={title}
              disabled={submitting}
              onChange={(e) => setTitle(e.target.value)}
              onPressEnter={() => void handleFinalSubmit(false)}
            />
          </div>

          <div>
            <Text type="secondary" className="text-xs block mb-1">
              Your Name <span className="opacity-60">(optional)</span>
            </Text>
            <Input
              placeholder="e.g. Alex"
              maxLength={32}
              value={artist}
              disabled={submitting}
              onChange={(e) => setArtist(e.target.value)}
              onPressEnter={() => void handleFinalSubmit(false)}
            />
          </div>
        </div>
      </Modal>
    </Drawer>
  );
}
