"use client";

import React, { useEffect, useState } from "react";

interface WheatonMarqueeProps {
  hidden?: boolean;
}

export function WheatonLogoSvg({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 42 800 178"
      fill="currentColor"
      className={className}
      aria-label="WHEATON"
    >
      {/* W */}
      <path d="M5 50 L21 50 L47 166 L76 64 L103 166 L132 50 L148 50 L103 216 L76 116 L47 216 Z" />
      {/* H */}
      <path d="M154 50 L170 50 L170 96 L239 96 L239 50 L254 50 L254 207 L239 207 L239 110 L170 110 L170 207 L154 207 Z" />
      {/* E + A connected ligature */}
      <path
        fillRule="evenodd"
        d="M269 50 L346 50 L346 64 L285 64 L285 102 L327 102 L327 115 L285 115 L285 193 L333 193 L391 45 L451 207 L434 207 L423 178 L359 178 L347 207 L269 207 Z M391 84 L364 165 L418 165 Z"
      />
      {/* T */}
      <path d="M428 50 L534 50 L534 64 L489 64 L489 207 L473 207 L473 64 L428 64 Z" />
      {/* O */}
      <path
        fillRule="evenodd"
        d="M601.5 47 A78 82.5 0 1 0 601.5 212 A78 82.5 0 1 0 601.5 47 Z M601.5 60 A63 69.5 0 1 1 601.5 199 A63 69.5 0 1 1 601.5 60 Z"
      />
      {/* N */}
      <path d="M696 45 L781 124 L781 50 L796 50 L796 207 L781 207 L781 144 L708 77 L702 207 L687 207 Z" />
    </svg>
  );
}

const SCROLL_DURATION_MS = 16000;
const INITIAL_DELAY_MS = 8000;
const REPEAT_GAP_MS = 28000;

export default function WheatonMarquee({ hidden = false }: WheatonMarqueeProps) {
  const [runId, setRunId] = useState(0);
  const [active, setActive] = useState(false);

  useEffect(() => {
    let startTimer: ReturnType<typeof setTimeout> | null = null;
    let endTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = (delayMs: number) => {
      startTimer = setTimeout(() => {
        setRunId((n) => n + 1);
        setActive(true);
        endTimer = setTimeout(() => {
          setActive(false);
          scheduleNext(REPEAT_GAP_MS);
        }, SCROLL_DURATION_MS + 200);
      }, delayMs);
    };

    scheduleNext(INITIAL_DELAY_MS);

    return () => {
      if (startTimer) clearTimeout(startTimer);
      if (endTimer) clearTimeout(endTimer);
    };
  }, []);

  if (!active || hidden) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-10 overflow-hidden flex items-center"
    >
      <div
        key={runId}
        className="wheaton-marquee-track flex items-center gap-24 shrink-0"
        style={{
          animationDuration: `${SCROLL_DURATION_MS}ms`,
        }}
      >
        <WheatonLogoSvg className="h-[22vh] min-h-[120px] max-h-[260px] w-auto text-white/25 drop-shadow-[0_0_32px_rgba(56,189,248,0.28)]" />
      </div>
    </div>
  );
}
