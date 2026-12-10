"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  App as AntdApp,
  Button,
  ConfigProvider,
  theme as antdTheme,
} from "antd";
import { EditOutlined, EnvironmentOutlined } from "@ant-design/icons";
import WebGLCanvas from "./WebGLCanvas";
import DoodleStudioDrawer from "./DoodleStudioDrawer";
import WheatonMarquee, { WheatonLogoSvg } from "./WheatonMarquee";
import type {
  CreateDoodlePayload,
  Doodle,
  MuralSurface,
} from "@/lib/types";

function CrowdCanvasContent() {
  const { message, notification } = AntdApp.useApp();

  const [doodles, setDoodles] = useState<Doodle[]>([]);
  const [studioOpen, setStudioOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [selectedDoodleId, setSelectedDoodleId] = useState<string | null>(null);
  const [focusDoodleSignal, setFocusDoodleSignal] = useState<{
    id: string;
    seq: number;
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

  const seenIdsRef = useRef<Set<string> | null>(null);
  const studioOpenRef = useRef(false);

  useEffect(() => {
    studioOpenRef.current = studioOpen || pickingBuilding;
  }, [studioOpen, pickingBuilding]);

  const celebrateDoodle = useCallback(
    (doodle: Doodle, isRemote: boolean) => {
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
      {/* Fullscreen 3D Wheaton Map */}
      <WebGLCanvas
        doodles={doodles}
        paused={false}
        globalSpeed={1.0}
        backdropTheme="midnight"
        mouseMode="none"
        layoutMode="city"
        filterMode="none"
        whiteFlashUntil={0}
        pitch3D={0}
        cloudsEnabled={true}
        poisEnabled={true}
        selectedDoodleId={selectedDoodleId}
        nudgeSignal={null}
        focusDoodleSignal={focusDoodleSignal}
        fireworksSignal={fireworksSignal}
        cityNavSignal={null}
        pickingBuilding={pickingBuilding}
        suppressAutoRotate={studioOpen || submitting}
        selectedSurface={selectedSurface}
        onSelectDoodle={(d) => setSelectedDoodleId(d ? d.id : null)}
        onBuildingsLoaded={() => {}}
        onPickSurface={(surface) => {
          setSelectedSurface(surface);
          setPickingBuilding(false);
          setStudioOpen(true);
          message.success(`Surface selected on ${surface.buildingName}`);
        }}
      />

      {/* Occasional Large WHEATON Logo Marquee */}
      <WheatonMarquee hidden={studioOpen || pickingBuilding} />

      {/* Top-Left Brand Lockup: WHEATON Logo + Paint the Town */}
      <div className="pointer-events-none fixed top-4 left-4 z-20 flex flex-col gap-0.5 select-none">
        <WheatonLogoSvg className="h-7 sm:h-8 w-auto text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)]" />
        <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-[0.22em] text-sky-300/95 drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)] pl-0.5">
          Paint the Town
        </span>
      </div>

      {/* Single Floating Draw & Submit CTA */}
      {!pickingBuilding && (
        <div className="fixed top-4 right-4 z-20">
          <Button
            type="primary"
            size="large"
            icon={<EditOutlined />}
            onClick={() => setStudioOpen(true)}
            style={{
              background: "linear-gradient(135deg, #38bdf8, #8b5cf6)",
              border: "none",
              fontWeight: 600,
              boxShadow: "0 8px 24px rgba(15, 23, 42, 0.55)",
            }}
          >
            Draw &amp; Submit
          </Button>
        </div>
      )}

      {/* Minimal Banner when Picking a Wall or Roof on the 3D Map */}
      {pickingBuilding && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-30">
          <div className="flex items-center gap-3 px-4 py-2 rounded-full border border-sky-400/50 bg-slate-900/90 backdrop-blur-md shadow-xl text-sm text-sky-100">
            <EnvironmentOutlined style={{ color: "#38bdf8" }} />
            <span>Click any building wall or roof to place your mural</span>
            <Button
              size="small"
              onClick={() => {
                setPickingBuilding(false);
                setStudioOpen(true);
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
          setPickingBuilding(true);
        }}
        onClose={() => setStudioOpen(false)}
        onSubmit={handleSubmitDoodle}
      />
    </div>
  );
}

export default function CrowdCanvasApp() {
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
        <CrowdCanvasContent />
      </AntdApp>
    </ConfigProvider>
  );
}
