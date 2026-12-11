"use client";

import React, { useMemo, useState } from "react";
import {
  Button,
  Drawer,
  Empty,
  Popconfirm,
  Segmented,
  Space,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import {
  AimOutlined,
  AppstoreOutlined,
  DeleteOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import { corsImageUrl } from "@/lib/imageUrl";
import {
  ANIMATION_STYLES,
  type AnimationStyle,
  type Doodle,
} from "@/lib/types";

const { Text } = Typography;

interface GalleryDrawerProps {
  open: boolean;
  doodles: Doodle[];
  selectedDoodleId: string | null;
  onClose: () => void;
  onSelectDoodle: (doodle: Doodle) => void;
  onNudgeDoodle: (id: string) => void;
  onDeleteDoodle: (id: string) => void;
}

const STYLE_MAP = Object.fromEntries(
  ANIMATION_STYLES.map((s) => [s.value, s])
) as Record<AnimationStyle, (typeof ANIMATION_STYLES)[number]>;

export default function GalleryDrawer({
  open,
  doodles,
  selectedDoodleId,
  onClose,
  onSelectDoodle,
  onNudgeDoodle,
  onDeleteDoodle,
}: GalleryDrawerProps) {
  const [filter, setFilter] = useState<string>("all");

  const filtered = useMemo(() => {
    const sorted = [...doodles].sort((a, b) => b.createdAt - a.createdAt);
    if (filter === "all") return sorted;
    return sorted.filter((d) => d.animation === filter);
  }, [doodles, filter]);

  return (
    <Drawer
      title={
        <Space>
          <AppstoreOutlined style={{ color: "#a78bfa" }} />
          <span>Community Mural ({doodles.length})</span>
        </Space>
      }
      placement="left"
      styles={{ wrapper: { width: 390, maxWidth: "100vw" } }}
      open={open}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        <div className="overflow-x-auto pb-1">
          <Segmented
            size="small"
            value={filter}
            onChange={(v) => setFilter(String(v))}
            options={[
              { label: "All", value: "all" },
              ...ANIMATION_STYLES.map((s) => ({
                label: s.label,
                value: s.value,
              })),
            ]}
          />
        </div>

        {filtered.length === 0 ? (
          <Empty description="No doodles in this motion style yet" />
        ) : (
          <div className="flex flex-col gap-2.5">
            {filtered.map((doodle) => {
              const styleMeta = STYLE_MAP[doodle.animation];
              const isSelected = doodle.id === selectedDoodleId;
              return (
                <div
                  key={doodle.id}
                  className="flex items-center gap-3 p-2.5 rounded-xl border transition-colors"
                  style={{
                    borderColor: isSelected
                      ? styleMeta?.color || "#38bdf8"
                      : "rgba(255,255,255,0.1)",
                    backgroundColor: isSelected
                      ? "rgba(56, 189, 248, 0.1)"
                      : "rgba(255,255,255,0.03)",
                  }}
                >
                  <div
                    className="w-14 h-14 rounded-lg shrink-0 flex items-center justify-center overflow-hidden border border-white/10"
                    style={{ backgroundColor: "rgba(15, 23, 42, 0.7)" }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={corsImageUrl(doodle.imageDataUrl)}
                      alt={doodle.title}
                      crossOrigin="anonymous"
                      className="w-12 h-12 object-contain"
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <Text strong ellipsis className="text-sm">
                        {doodle.title}
                      </Text>
                    </div>
                    <Text type="secondary" className="text-xs block truncate">
                      by {doodle.artist}
                    </Text>
                    <div className="mt-1">
                      <Tag
                        color={styleMeta?.color || "blue"}
                        style={{ marginInlineEnd: 4, fontSize: 11 }}
                      >
                        {styleMeta?.label || doodle.animation}
                      </Tag>
                      <Tag style={{ fontSize: 11 }}>
                        {doodle.speed.toFixed(1)}x
                      </Tag>
                    </div>
                  </div>

                  <Space size={4}>
                    <Tooltip title="Boost / Sparkle">
                      <Button
                        size="small"
                        type="text"
                        icon={<ThunderboltOutlined />}
                        onClick={() => onNudgeDoodle(doodle.id)}
                      />
                    </Tooltip>
                    <Tooltip title="Spotlight">
                      <Button
                        size="small"
                        type="text"
                        icon={<AimOutlined />}
                        onClick={() => onSelectDoodle(doodle)}
                      />
                    </Tooltip>
                    <Popconfirm
                      title="Remove this doodle?"
                      okText="Remove"
                      cancelText="Cancel"
                      onConfirm={() => onDeleteDoodle(doodle.id)}
                    >
                      <Button
                        size="small"
                        type="text"
                        danger
                        icon={<DeleteOutlined />}
                      />
                    </Popconfirm>
                  </Space>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Drawer>
  );
}
