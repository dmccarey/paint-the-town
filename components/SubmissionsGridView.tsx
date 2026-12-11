"use client";

import React, { useMemo, useState } from "react";
import { Card, Empty, Input, Tag, Typography } from "antd";
import {
  EnvironmentOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import type { Doodle } from "@/lib/types";
import { corsImageUrl } from "@/lib/imageUrl";

const { Text } = Typography;

interface SubmissionsGridViewProps {
  doodles: Doodle[];
  onSelectOnMap?: (doodle: Doodle) => void;
}

export default function SubmissionsGridView({
  doodles,
  onSelectOnMap,
}: SubmissionsGridViewProps) {
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const sorted = [...doodles].sort((a, b) => b.createdAt - a.createdAt);
    const q = query.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        d.artist.toLowerCase().includes(q) ||
        (d.buildingName || "").toLowerCase().includes(q)
    );
  }, [doodles, query]);

  return (
    <div className="w-full h-full overflow-y-auto bg-gradient-to-b from-slate-950 via-[#091022] to-slate-950 pt-24 pb-12 px-4 sm:px-6">
      <div className="w-full flex flex-col gap-6">
        {/* Search & Count Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-sm text-slate-300">
            <span className="font-semibold text-white">{filtered.length}</span>{" "}
            {filtered.length === 1 ? "submission" : "submissions"}
            {query.trim() ? ` matching "${query.trim()}"` : ""}
          </div>
          <Input
            allowClear
            prefix={<SearchOutlined className="text-slate-400" />}
            placeholder="Search by title, artist, or building…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="sm:w-80"
          />
        </div>

        {/* Cards Grid */}
        {filtered.length === 0 ? (
          <div className="py-24">
            <Empty
              description={
                <Text type="secondary">
                  {doodles.length === 0
                    ? "No submissions yet — click Draw & Submit to paint the first mural!"
                    : "No submissions match your search."}
                </Text>
              }
            />
          </div>
        ) : (
          <div
            className="grid gap-5 w-full"
            style={{
              gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
            }}
          >
            {filtered.map((doodle) => {
              const dateStr = new Date(doodle.createdAt).toLocaleDateString(
                undefined,
                { month: "short", day: "numeric", year: "numeric" }
              );
              return (
                <Card
                  key={doodle.id}
                  hoverable={Boolean(onSelectOnMap)}
                  onClick={() => onSelectOnMap?.(doodle)}
                  styles={{
                    body: { padding: 14 },
                  }}
                  style={{
                    backgroundColor: "rgba(15, 23, 42, 0.78)",
                    borderColor: "rgba(255, 255, 255, 0.1)",
                    borderRadius: 16,
                    overflow: "hidden",
                  }}
                  cover={
                    <div
                      className="aspect-square w-full flex items-center justify-center p-5 border-b border-white/10"
                      style={{
                        background:
                          "radial-gradient(circle at center, rgba(30, 41, 59, 0.85), rgba(7, 11, 22, 0.95))",
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={corsImageUrl(doodle.imageDataUrl)}
                        alt={doodle.title}
                        crossOrigin="anonymous"
                        loading="lazy"
                        className="w-full h-full object-contain drop-shadow-[0_4px_18px_rgba(0,0,0,0.45)]"
                      />
                    </div>
                  }
                >
                  <div className="flex flex-col gap-1.5">
                    <div className="text-base font-semibold text-white truncate">
                      {doodle.title}
                    </div>
                    <div className="text-xs text-slate-300 truncate">
                      by {doodle.artist}
                    </div>
                    {doodle.buildingName && (
                      <div className="pt-1">
                        <Tag
                          icon={<EnvironmentOutlined />}
                          color="cyan"
                          style={{
                            marginInlineEnd: 0,
                            fontSize: 11,
                            maxWidth: "100%",
                          }}
                          className="truncate"
                        >
                          {doodle.buildingName}
                        </Tag>
                      </div>
                    )}
                    <div className="text-[11px] text-slate-400 pt-1">
                      {dateStr}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
