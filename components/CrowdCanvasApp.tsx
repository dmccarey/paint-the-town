"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  App as AntdApp,
  Button,
  ConfigProvider,
  theme as antdTheme,
} from "antd";
import {
  AppstoreOutlined,
  EditOutlined,
  EnvironmentOutlined,
  GlobalOutlined,
} from "@ant-design/icons";
import WebGLCanvas from "./WebGLCanvas";
import DoodleStudioDrawer from "./DoodleStudioDrawer";
import SubmissionsGridView from "./SubmissionsGridView";
import WheatonMarquee, { WheatonLogoSvg } from "./WheatonMarquee";
import { corsImageUrl } from "@/lib/imageUrl";
import type {
  CreateDoodlePayload,
  Doodle,
  MuralSurface,
} from "@/lib/types";

interface ScenicSpot {
  x: number;
  z: number;
  dist: number;
  elevDeg: number;
}

// Curated low-zoom scenic viewpoints around Wheaton, MD for ambient idle orbits
const SCENIC_SPOTS: ScenicSpot[] = [
  { x: 0.56, z: 0.48, dist: 1.05, elevDeg: 26 }, // Downtown Wheaton Arts District
  { x: 0.42, z: 0.62, dist: 1.15, elevDeg: 28 }, // Westfield Wheaton & Georgia Ave
  { x: 0.5, z: -0.58, dist: 1.1, elevDeg: 26 }, // Glenmont Metro Corridor
  { x: -0.15, z: 0.15, dist: 1.25, elevDeg: 30 }, // Wheaton Central Neighborhoods
  { x: 0.72, z: 0.12, dist: 1.0, elevDeg: 24 }, // Wheaton Library & Parks
];

function CrowdCanvasContent({ initialView = "map" }: { initialView?: "map" | "gallery" }) {
  const { message, notification } = AntdApp.useApp();

  const [showLanding, setShowLanding] = useState<boolean>(initialView === "map");
  const [viewMode, setViewMode] = useState<"map" | "gallery">(initialView);
  const [doodles, setDoodles] = useState<Doodle[]>([]);
  const [studioOpen, setStudioOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [selectedDoodleId, setSelectedDoodleId] = useState<string | null>(null);
  const [focusDoodleSignal, setFocusDoodleSignal] = useState<{
    id: string;
    seq: number;
    soloExtrude?: boolean;
  } | null>(null);
  const [fireworksSignal, setFireworksSignal] = useState<{
    id: string;
    color: string;
    seq: number;
  } | null>(null);
  const [selectedSurface, setSelectedSurface] = useState<MuralSurface | null>(
    null
  );
  const [pickingBuilding, setPickingBuilding] = useState(false);
  const [tourState, setTourState] = useState<{
    doodle: Doodle;
    index: number;
    total: number;
  } | null>(null);
  const [spotlightDoodle, setSpotlightDoodle] = useState<Doodle | null>(null);
  const [hoveredDoodle, setHoveredDoodle] = useState<Doodle | null>(null);
  const [scenicSpot, setScenicSpot] = useState<ScenicSpot | null>(null);

  const seenIdsRef = useRef<Set<string> | null>(null);
  const spotlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const studioOpenRef = useRef(false);
  const lastActivityRef = useRef<number>(0);
  const tourIndexRef = useRef<number>(0);
  const scenicIndexRef = useRef<number>(0);
  const idleModeRef = useRef<"none" | "tour" | "scenic">("none");

  const recentDoodles = useMemo(
    () => [...doodles].sort((a, b) => b.createdAt - a.createdAt).slice(0, 12),
    [doodles]
  );
  const recentDoodlesRef = useRef<Doodle[]>(recentDoodles);
  useEffect(() => {
    recentDoodlesRef.current = recentDoodles;
  }, [recentDoodles]);

  useEffect(() => {
    studioOpenRef.current =
      showLanding || studioOpen || pickingBuilding || viewMode === "gallery";
    if (showLanding || studioOpen || pickingBuilding || viewMode === "gallery") {
      idleModeRef.current = "none";
      lastActivityRef.current = Date.now();
    }
  }, [showLanding, studioOpen, pickingBuilding, viewMode]);

  // Track user interaction so idle tour & scenic drift pause immediately on any input
  useEffect(() => {
    lastActivityRef.current = Date.now();
    const markActive = () => {
      lastActivityRef.current = Date.now();
      if (idleModeRef.current !== "none") {
        idleModeRef.current = "none";
        setTourState(null);
        setScenicSpot(null);
      }
    };
    window.addEventListener("pointerdown", markActive, { passive: true });
    window.addEventListener("wheel", markActive, { passive: true });
    window.addEventListener("keydown", markActive);
    window.addEventListener("touchstart", markActive, { passive: true });
      return () => {
      window.removeEventListener("pointerdown", markActive);
      window.removeEventListener("wheel", markActive);
      window.removeEventListener("keydown", markActive);
      window.removeEventListener("touchstart", markActive);
      if (spotlightTimerRef.current) {
        clearTimeout(spotlightTimerRef.current);
      }
    };
  }, []);

  // Alternating idle exhibition loop:
  // - Part of the time: solo-building Mural Tour (up to 3 stops, 6.5s each)
  // - Rest of the time: slow low-zoom scenic orbits across different Wheaton neighborhoods (2 spots, 12s each)
  useEffect(() => {
    const IDLE_MS = 10_000;
    const TOUR_STEP_MS = 6_500;
    const SCENIC_STEP_MS = 12_000;
    const TOUR_STOPS_PER_CYCLE = 3;
    const SCENIC_STOPS_PER_CYCLE = 2;

    let lastStepAt = 0;
    let phaseStopsRemaining = 0;

    const tick = () => {
      if (studioOpenRef.current) return;
      const now = Date.now();
      if (now - lastActivityRef.current < IDLE_MS) return;

      const list = recentDoodlesRef.current;

      // Start a fresh idle cycle (begin with scenic drift if no doodles yet, otherwise tour)
      if (idleModeRef.current === "none") {
        if (list.length > 0) {
          idleModeRef.current = "tour";
          phaseStopsRemaining = Math.min(TOUR_STOPS_PER_CYCLE, list.length);
        } else {
          idleModeRef.current = "scenic";
          phaseStopsRemaining = SCENIC_STOPS_PER_CYCLE;
        }
        lastStepAt = 0;
      }

      const stepDuration =
        idleModeRef.current === "tour" ? TOUR_STEP_MS : SCENIC_STEP_MS;
      if (lastStepAt !== 0 && now - lastStepAt < stepDuration) return;

      // Switch phases when current phase's stops finish
      if (phaseStopsRemaining <= 0) {
        if (idleModeRef.current === "tour") {
          idleModeRef.current = "scenic";
          phaseStopsRemaining = SCENIC_STOPS_PER_CYCLE;
        } else if (list.length > 0) {
          idleModeRef.current = "tour";
          phaseStopsRemaining = Math.min(TOUR_STOPS_PER_CYCLE, list.length);
        } else {
          phaseStopsRemaining = SCENIC_STOPS_PER_CYCLE;
        }
      }

      lastStepAt = now;
      phaseStopsRemaining -= 1;

      if (idleModeRef.current === "tour" && list.length > 0) {
        const idx = tourIndexRef.current % list.length;
        const target = list[idx];
        tourIndexRef.current = (idx + 1) % list.length;

        setScenicSpot(null);
        setTourState({ doodle: target, index: idx + 1, total: list.length });
        setSelectedDoodleId(target.id);
        setFocusDoodleSignal((prev) => ({
          id: target.id,
          seq: (prev?.seq ?? 0) + 1,
        }));
      } else {
        const sIdx = scenicIndexRef.current % SCENIC_SPOTS.length;
        scenicIndexRef.current = (sIdx + 1) % SCENIC_SPOTS.length;
        setTourState(null);
        setScenicSpot(SCENIC_SPOTS[sIdx]);
      }
    };

    const interval = setInterval(tick, 500);
    return () => clearInterval(interval);
  }, []);

  const celebrateDoodle = useCallback(
    (doodle: Doodle, isRemote: boolean) => {
      // Pause tour & scenic drift so the new submission gets full spotlight
      lastActivityRef.current = Date.now();
      idleModeRef.current = "none";
      tourIndexRef.current = 0;
      setTourState(null);
      setScenicSpot(null);

      setSelectedDoodleId(doodle.id);
      setFireworksSignal((prev) => ({
        id: doodle.id,
        color: doodle.accentColor || "#38bdf8",
        seq: (prev?.seq ?? 0) + 1,
      }));
      // Don't hijack camera while the local user is actively drawing or picking a wall
      if (!isRemote || !studioOpenRef.current) {
        setFocusDoodleSignal((prev) => ({
          id: doodle.id,
          seq: (prev?.seq ?? 0) + 1,
        }));
      }
      notification.success({
        title: doodle.buildingName
          ? `New mural on ${doodle.buildingName}!`
          : "New mural painted on Wheaton!",
        description: `"${doodle.title}" by ${doodle.artist} just landed on the map.`,
        placement: "bottomLeft",
        duration: 4.5,
      });
    },
    [notification]
  );

  // Initial load + fast 2.5s crowd-sync polling so any device's submission triggers fireworks & spotlight
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await fetch("/api/doodles", { cache: "no-store" });
        if (!res.ok || !active) return;
        const data = (await res.json()) as { doodles?: Doodle[] };
        if (!active || !Array.isArray(data.doodles)) return;

        const incoming = data.doodles;
        if (seenIdsRef.current === null) {
          seenIdsRef.current = new Set(incoming.map((d) => d.id));
        } else {
          const newlyArrived: Doodle[] = [];
          for (const d of incoming) {
            if (!seenIdsRef.current.has(d.id)) {
              seenIdsRef.current.add(d.id);
              newlyArrived.push(d);
            }
          }
          if (newlyArrived.length > 0) {
            const latest = newlyArrived[newlyArrived.length - 1];
            celebrateDoodle(latest, true);
          }
        }
        setDoodles(incoming);
      } catch {
        // ignore transient polling errors
      }
    };
    void load();
    const interval = setInterval(load, 2500);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [celebrateDoodle]);

  const handleSubmitDoodle = async (payload: CreateDoodlePayload) => {
    setSubmitting(true);
    try {
      const res = await fetch("/api/doodles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as {
          error?: string;
          moderation?: { category?: string; reason?: string };
        };
        if (res.status === 422 && err.moderation) {
          const label = err.moderation.category
            ? ` (${err.moderation.category.replace("_", " ")})`
            : "";
          const reason =
            err.moderation.reason || err.error || "Flagged as inappropriate.";
          notification.warning({
            title: `Submission blocked${label}`,
            description: reason,
            placement: "bottomLeft",
            duration: 5,
          });
          throw new Error(reason);
        }
        throw new Error(err.error || "Could not submit doodle");
      }
      const data = (await res.json()) as { doodle: Doodle };
      if (seenIdsRef.current) {
        seenIdsRef.current.add(data.doodle.id);
      }
      setDoodles((prev) => [...prev, data.doodle]);
      setSelectedSurface(null);
      celebrateDoodle(data.doodle, false);
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : "Failed to submit doodle"
      );
      throw err;
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative w-screen h-dvh overflow-hidden select-none">
      {/* Fullscreen 3D Wheaton Map (kept mounted when hidden so WebGL state stays instant) */}
      <div
        className="w-full h-full"
        style={{ display: viewMode === "map" ? "block" : "none" }}
      >
        <WebGLCanvas
          doodles={doodles}
          paused={viewMode !== "map"}
          globalSpeed={1.0}
          backdropTheme="midnight"
          mouseMode="none"
          layoutMode="city"
          filterMode="none"
          whiteFlashUntil={0}
          pitch3D={0}
          cloudsEnabled={true}
          cloudBoost={showLanding}
          poisEnabled={!showLanding}
          selectedDoodleId={selectedDoodleId}
          nudgeSignal={null}
          focusDoodleSignal={focusDoodleSignal}
          fireworksSignal={fireworksSignal}
          cityNavSignal={null}
          pickingBuilding={pickingBuilding}
          suppressAutoRotate={studioOpen || submitting}
          tourActive={Boolean(
            tourState && viewMode === "map" && !studioOpen && !pickingBuilding
          )}
          scenicSpot={
            viewMode === "map" && !studioOpen && !pickingBuilding
              ? scenicSpot
              : null
          }
          selectedSurface={selectedSurface}
          onSelectDoodle={(d) => setSelectedDoodleId(d ? d.id : null)}
          onHoverDoodle={setHoveredDoodle}
          onBuildingsLoaded={() => {}}
          onPickSurface={(surface) => {
            setSelectedSurface(surface);
            setPickingBuilding(false);
            setStudioOpen(true);
            message.success(`Surface selected on ${surface.buildingName}`);
          }}
        />
      </div>

      {/* All Submissions Card Gallery View */}
      {viewMode === "gallery" && (
        <SubmissionsGridView
          doodles={doodles}
          onSelectOnMap={(doodle) => {
            setViewMode("map");
            setSelectedDoodleId(doodle.id);
            setSpotlightDoodle(doodle);
            if (spotlightTimerRef.current) {
              clearTimeout(spotlightTimerRef.current);
            }
            spotlightTimerRef.current = setTimeout(() => {
              setSpotlightDoodle(null);
            }, 5500);
            setFocusDoodleSignal((prev) => ({
              id: doodle.id,
              seq: (prev?.seq ?? 0) + 1,
              soloExtrude: true,
            }));
          }}
        />
      )}

      {/* Fullscreen Branded Landing Screen over Live 3D Wheaton Backdrop */}
      {showLanding && (
        <div
          className="fixed inset-0 z-40 flex flex-col items-center justify-center px-6 text-center transition-opacity duration-500"
          style={{
            background:
              "radial-gradient(circle at 50% 45%, rgba(9, 14, 28, 0.22) 0%, rgba(2, 6, 23, 0.48) 100%)",
            backdropFilter: "blur(1px)",
          }}
        >
          <div className="flex flex-col items-center max-w-2xl">
            <WheatonLogoSvg className="w-[min(82vw,520px)] h-auto text-white drop-shadow-[0_6px_32px_rgba(56,189,248,0.28)]" />
            <div className="mt-3 text-sm sm:text-base font-semibold uppercase tracking-[0.34em] text-sky-300">
              Paint My Town
            </div>
            <p className="mt-6 text-base sm:text-lg text-slate-200/90 font-normal">
              Pick any building in Wheaton and turn its walls into living community art.
            </p>
            <div className="mt-8 flex items-center gap-3">
              <Button
                type="primary"
                size="large"
                icon={<EditOutlined />}
                onClick={() => {
                  setShowLanding(false);
                  setViewMode("map");
                  setSelectedSurface(null);
                  setPickingBuilding(true);
                }}
                style={{
                  height: 48,
                  paddingInline: 28,
                  fontSize: 15,
                  fontWeight: 600,
                  background: "linear-gradient(135deg, #38bdf8, #8b5cf6)",
                  border: "none",
                  boxShadow: "0 12px 32px rgba(56, 189, 248, 0.28)",
                }}
              >
                Paint My Town
              </Button>
              <Button
                size="large"
                onClick={() => setShowLanding(false)}
                style={{
                  height: 48,
                  paddingInline: 24,
                  fontSize: 15,
                  backgroundColor: "rgba(15, 23, 42, 0.72)",
                  borderColor: "rgba(255, 255, 255, 0.2)",
                  color: "#e2e8f0",
                }}
              >
                Explore Map
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Occasional Large WHEATON Logo Marquee */}
      <WheatonMarquee
        hidden={
          showLanding || studioOpen || pickingBuilding || viewMode === "gallery"
        }
      />

      {/* Top-Left Brand Lockup: WHEATON Logo + Paint My Town */}
      {!showLanding && (
        <div className="pointer-events-none fixed top-4 left-4 z-20 inline-flex flex-col items-center gap-0.5 select-none">
          <WheatonLogoSvg className="h-7 sm:h-8 w-auto text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)]" />
          <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-[0.22em] mr-[-0.22em] text-center text-sky-300/95 drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)]">
            Paint My Town
          </span>
        </div>
      )}

      {/* Floating View Switcher + Draw & Submit CTA */}
      {!showLanding && !pickingBuilding && (
        <div className="fixed top-4 right-4 z-20 flex items-center gap-2">
          <Button
            size="large"
            className="!hidden md:!inline-flex"
            icon={
              viewMode === "gallery" ? (
                <GlobalOutlined />
              ) : (
                <AppstoreOutlined />
              )
            }
            onClick={() =>
              setViewMode((v) => (v === "gallery" ? "map" : "gallery"))
            }
            style={{
              backgroundColor: "rgba(15, 23, 42, 0.78)",
              borderColor: "rgba(255, 255, 255, 0.16)",
              backdropFilter: "blur(10px)",
            }}
          >
            {viewMode === "gallery" ? "Map" : "Submissions"}
          </Button>
          <Button
            type="primary"
            size="large"
            icon={<EditOutlined />}
            onClick={() => {
              setViewMode("map");
              setSelectedSurface(null);
              setPickingBuilding(true);
            }}
            style={{
              background: "linear-gradient(135deg, #38bdf8, #8b5cf6)",
              border: "none",
              fontWeight: 600,
              boxShadow: "0 8px 24px rgba(15, 23, 42, 0.55)",
            }}
          >
            Paint My Town
          </Button>
        </div>
      )}

      {/* Author Caption Card (shown on mural hover, during idle tour, OR for 5.5s after clicking a submission) */}
      {(hoveredDoodle ?? tourState?.doodle ?? spotlightDoodle) &&
        !showLanding &&
        viewMode === "map" &&
        !studioOpen &&
        !pickingBuilding && (() => {
          const cardDoodle = (hoveredDoodle ?? tourState?.doodle ?? spotlightDoodle)!;
          return (
            <div className="pointer-events-none fixed bottom-6 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100vw-2rem)]">
              <div className="flex items-center gap-3.5 px-4 py-2.5 rounded-2xl border border-white/15 bg-slate-950/80 backdrop-blur-md shadow-2xl">
                <div className="w-12 h-12 rounded-xl bg-slate-900/90 border border-white/10 flex items-center justify-center shrink-0 overflow-hidden">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={corsImageUrl(cardDoodle.imageDataUrl)}
                    alt={cardDoodle.title}
                    crossOrigin="anonymous"
                    className="w-10 h-10 object-contain"
                  />
                </div>
                <div className="min-w-0 pr-1">
                  <div className="text-sm sm:text-base font-semibold text-white truncate max-w-[260px] sm:max-w-[360px]">
                    {cardDoodle.title}
                  </div>
                  <div className="text-xs text-slate-300 truncate max-w-[260px] sm:max-w-[360px]">
                    by {cardDoodle.artist}
                    {cardDoodle.buildingName
                      ? ` · ${cardDoodle.buildingName}`
                      : ""}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {new Date(cardDoodle.createdAt).toLocaleDateString(
                      undefined,
                      { month: "short", day: "numeric", year: "numeric" }
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

      {/* Step 1 Banner: Pick a Wall or Roof before Opening the Matched Canvas */}
      {pickingBuilding && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-30 max-w-[calc(100vw-2rem)]">
          <div className="flex items-center gap-2.5 px-4 py-2 rounded-full border border-sky-400/50 bg-slate-900/90 backdrop-blur-md shadow-xl text-xs sm:text-sm text-sky-100">
            <EnvironmentOutlined style={{ color: "#38bdf8" }} />
            <span className="truncate">
              Step 1: Click any building wall to match your canvas
            </span>
            <Button
              size="small"
              type="primary"
              ghost
              onClick={() => {
                setPickingBuilding(false);
                setSelectedSurface(null);
                setStudioOpen(true);
              }}
            >
              Skip
            </Button>
            <Button
              size="small"
              onClick={() => {
                setPickingBuilding(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* Draw & Submit Studio Drawer */}
      <DoodleStudioDrawer
        open={studioOpen}
        submitting={submitting}
        selectedSurface={selectedSurface}
        onClearSurface={() => setSelectedSurface(null)}
        onStartPickOnMap={() => {
          setStudioOpen(false);
          setViewMode("map");
          setPickingBuilding(true);
        }}
        onClose={() => setStudioOpen(false)}
        onSubmit={handleSubmitDoodle}
      />
    </div>
  );
}

export default function CrowdCanvasApp({
  initialView = "map",
}: {
  initialView?: "map" | "gallery";
}) {
  return (
    <ConfigProvider
      theme={{
        algorithm: antdTheme.darkAlgorithm,
        token: {
          colorPrimary: "#38bdf8",
          borderRadius: 10,
          colorBgElevated: "#0f172a",
          colorBgContainer: "#0f172a",
        },
      }}
    >
      <AntdApp>
        <CrowdCanvasContent initialView={initialView} />
      </AntdApp>
    </ConfigProvider>
  );
}
