export type AnimationStyle =
  | "float"
  | "swim"
  | "bounce"
  | "orbit"
  | "dance"
  | "wiggle";

export type BackdropTheme = "midnight" | "black" | "paper" | "cosmic";

export type MouseMode = "repel" | "attract" | "none";

export type LayoutMode = "freeform" | "quilt" | "cylinder" | "city";

export type FilterMode =
  | "none"
  | "white"
  | "neon"
  | "rainbow"
  | "mono"
  | "invert";

export const FILTER_OPTIONS: { value: FilterMode; label: string }[] = [
  { value: "none", label: "Original" },
  { value: "white", label: "White" },
  { value: "neon", label: "Neon" },
  { value: "rainbow", label: "Rainbow" },
  { value: "mono", label: "Noir" },
  { value: "invert", label: "Invert" },
];

export interface MuralSurface {
  wallId: string;
  buildingId: string;
  buildingName: string;
  bl: [number, number, number];
  br: [number, number, number];
  tl: [number, number, number];
  tr: [number, number, number];
  center: [number, number, number];
  normal: [number, number, number];
  wallArea: number;
}

export interface BuildingOption {
  id: string;
  name: string;
  muralCount?: number;
}

export interface Doodle {
  id: string;
  title: string;
  artist: string;
  imageDataUrl: string;
  animation: AnimationStyle;
  speed: number;
  scale: number;
  accentColor: string;
  createdAt: number;
  x?: number;
  y?: number;
  buildingId?: string;
  buildingName?: string;
  surface?: MuralSurface;
}

export interface CreateDoodlePayload {
  title: string;
  artist: string;
  imageDataUrl: string;
  animation: AnimationStyle;
  speed: number;
  scale: number;
  accentColor: string;
  buildingId?: string;
  buildingName?: string;
  surface?: MuralSurface;
}

export const ANIMATION_STYLES: {
  value: AnimationStyle;
  label: string;
  description: string;
  color: string;
}[] = [
  {
    value: "float",
    label: "Float",
    description: "Gentle zero-gravity drift & bob",
    color: "#38bdf8",
  },
  {
    value: "swim",
    label: "Swim",
    description: "GPU wave flex as it glides",
    color: "#2dd4bf",
  },
  {
    value: "bounce",
    label: "Bounce",
    description: "Playful rebound with squash & stretch",
    color: "#fb923c",
  },
  {
    value: "orbit",
    label: "Orbit",
    description: "Graceful swirling orbital path",
    color: "#a78bfa",
  },
  {
    value: "dance",
    label: "Dance",
    description: "Rhythmic pulse & jaunty tilt",
    color: "#f472b6",
  },
  {
    value: "wiggle",
    label: "Boil",
    description: "Hand-drawn frame-boil wobble",
    color: "#facc15",
  },
];
