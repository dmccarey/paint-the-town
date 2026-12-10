"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  ColorPicker,
  Divider,
  Drawer,
  Input,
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
  EnvironmentOutlined,
  HighlightOutlined,
  RedoOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  ThunderboltOutlined,
  UndoOutlined,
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

type ToolMode = "brush" | "neon" | "eraser";

const CANVAS_SIZE = 360;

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
  const [color, setColor] = useState("#38bdf8");
  const [brushSize, setBrushSize] = useState(10);
  const [animation, setAnimation] = useState<AnimationStyle>("swim");
  const [speed, setSpeed] = useState(1.1);
  const [scale, setScale] = useState(1.05);
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [hasStrokes, setHasStrokes] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [moderationError, setModerationError] = useState<string | null>(null);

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

  // Initialize blank history snapshot when drawer first opens
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (historyRef.current.length === 0) {
        pushHistory();
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [open, pushHistory]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * CANVAS_SIZE,
      y: ((e.clientY - rect.top) / rect.height) * CANVAS_SIZE,
    };
  };

  const applyStrokeStyle = (ctx: CanvasRenderingContext2D) => {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = brushSize;

    if (tool === "eraser") {
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "rgba(0,0,0,1)";
      ctx.shadowBlur = 0;
      ctx.shadowColor = "transparent";
    } else if (tool === "neon") {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = color;
      ctx.shadowBlur = Math.max(12, brushSize * 1.6);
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

    canvas.setPointerCapture(e.pointerId);
    const pt = getCanvasPoint(e);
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

  const handleSubmit = async () => {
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

    const imageDataUrl = canvas.toDataURL("image/png");
    setModerationError(null);
    try {
      await onSubmit({
        title: title.trim() || "Crowd Doodle",
        artist: artist.trim() || "Guest Artist",
        imageDataUrl,
        animation,
        speed,
        scale,
        accentColor: color === "#0f172a" ? "#38bdf8" : color,
        buildingId: selectedSurface?.buildingId,
        buildingName: selectedSurface?.buildingName,
        surface: selectedSurface ?? undefined,
      });

      // Clear pad after successful launch
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      historyRef.current = [];
      historyIndexRef.current = -1;
      setHasStrokes(false);
      setTitle("");
      pushHistory();
      onClose();
    } catch (err) {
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
          <Tag
            icon={<SafetyCertificateOutlined />}
            color="cyan"
            style={{ marginInlineEnd: 0, fontSize: 11 }}
          >
            AI Moderated
          </Tag>
        </div>
      }
      placement="right"
      size="default"
      styles={{ wrapper: { width: 440, maxWidth: "100vw" } }}
      open={open}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-3">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="primary"
            size="large"
            icon={<RocketOutlined />}
            loading={submitting}
            disabled={!hasStrokes}
            onClick={handleSubmit}
          >
            {submitting ? "Submitting…" : "Submit"}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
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

        {/* Drawing Pad */}
        <div className="flex flex-col items-center">
          <div
            className="relative rounded-xl overflow-hidden border border-white/15 shadow-inner"
            style={{
              width: "100%",
              maxWidth: CANVAS_SIZE,
              aspectRatio: "1 / 1",
              backgroundImage:
                "linear-gradient(45deg, rgba(255,255,255,0.05) 25%, transparent 25%), linear-gradient(-45deg, rgba(255,255,255,0.05) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(255,255,255,0.05) 75%), linear-gradient(-45deg, transparent 75%, rgba(255,255,255,0.05) 75%)",
              backgroundSize: "20px 20px",
              backgroundPosition: "0 0, 0 10px, 10px -10px, -10px 0px",
              backgroundColor: "#0f172a",
            }}
          >
            <canvas
              ref={canvasRef}
              width={CANVAS_SIZE}
              height={CANVAS_SIZE}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="w-full h-full block cursor-crosshair touch-none"
            />
            {!hasStrokes && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <Text type="secondary" className="text-sm opacity-75">
                  Draw anything here — transparent background
                </Text>
              </div>
            )}
          </div>
        </div>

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

        {/* Color Swatches & Picker */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {QUICK_COLORS.map((swatch) => {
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
                    borderColor: active ? "#38bdf8" : "rgba(255,255,255,0.25)",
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

        {/* Brush Size */}
        <div>
          <div className="flex justify-between text-xs mb-1">
            <Text type="secondary">Brush Size</Text>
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
            WebGL Motion Style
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

        {/* Speed & Size */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <div className="flex justify-between text-xs mb-1">
              <Text type="secondary">Motion Speed</Text>
              <Text>{speed.toFixed(1)}x</Text>
            </div>
            <Slider
              min={0.5}
              max={2.2}
              step={0.1}
              value={speed}
              onChange={setSpeed}
            />
          </div>
          <div>
            <div className="flex justify-between text-xs mb-1">
              <Text type="secondary">Canvas Size</Text>
              <Text>{scale.toFixed(2)}x</Text>
            </div>
            <Slider
              min={0.7}
              max={1.6}
              step={0.05}
              value={scale}
              onChange={setScale}
            />
          </div>
        </div>

        {/* Optional Surface Picker */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <Text type="secondary" className="text-xs">
              Surface Placement (Optional — shared surfaces cycle murals)
            </Text>
          </div>
          {selectedSurface ? (
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-sky-400/40 bg-sky-500/10">
              <Space size={6} className="min-w-0">
                <EnvironmentOutlined style={{ color: "#38bdf8" }} />
                <Text ellipsis className="text-xs text-sky-100">
                  Picked surface: {selectedSurface.buildingName}
                </Text>
              </Space>
              <Space size={4}>
                <Button size="small" type="link" onClick={onStartPickOnMap}>
                  Change
                </Button>
                <Button size="small" type="text" onClick={onClearSurface}>
                  Clear
                </Button>
              </Space>
            </div>
          ) : (
            <Button
              block
              type="primary"
              ghost
              icon={<EnvironmentOutlined />}
              onClick={onStartPickOnMap}
            >
              Pick Wall or Roof on 3D Map
            </Button>
          )}
        </div>

        {/* Metadata */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Text type="secondary" className="text-xs block mb-1">
              Doodle Title
            </Text>
            <Input
              placeholder="e.g. Happy Jellyfish"
              maxLength={48}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div>
            <Text type="secondary" className="text-xs block mb-1">
              Your Name
            </Text>
            <Input
              placeholder="e.g. Alex"
              maxLength={32}
              value={artist}
              onChange={(e) => setArtist(e.target.value)}
            />
          </div>
        </div>
      </div>
    </Drawer>
  );
}
