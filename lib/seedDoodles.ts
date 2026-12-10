import type { Doodle } from "./types";

function svgToDataUrl(svg: string): string {
  const cleaned = svg.replace(/\s+/g, " ").trim();
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleaned)}`;
}

const SUN_SVG = svgToDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
  <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M160 28 L160 58 M160 262 L160 292 M28 160 L58 160 M262 160 L292 160 M66 66 L88 88 M232 232 L254 254 M254 66 L232 88 M88 232 L66 254" stroke="#facc15" stroke-width="14"/>
    <circle cx="160" cy="160" r="76" fill="#fde047" stroke="#f59e0b" stroke-width="10"/>
    <circle cx="136" cy="146" r="8" fill="#78350f"/>
    <circle cx="184" cy="146" r="8" fill="#78350f"/>
    <path d="M132 178 Q160 206 188 178" stroke="#78350f" stroke-width="9"/>
    <circle cx="118" cy="168" r="10" fill="#fb7185" opacity="0.55"/>
    <circle cx="202" cy="168" r="10" fill="#fb7185" opacity="0.55"/>
  </g>
</svg>
`);

const FISH_SVG = svgToDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
  <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M88 160 L34 112 L46 160 L34 208 Z" fill="#2dd4bf" stroke="#0f766e" stroke-width="9"/>
    <path d="M86 160 C110 92, 232 92, 274 160 C232 228, 110 228, 86 160 Z" fill="#38bdf8" stroke="#0369a1" stroke-width="10"/>
    <path d="M162 108 Q182 72 204 106" fill="#2dd4bf" stroke="#0f766e" stroke-width="8"/>
    <path d="M148 124 Q164 160 148 196 M186 116 Q202 160 186 204" stroke="#e0f2fe" stroke-width="8"/>
    <circle cx="234" cy="148" r="11" fill="#ffffff" stroke="#0369a1" stroke-width="5"/>
    <circle cx="237" cy="148" r="5" fill="#0f172a"/>
    <path d="M250 174 Q262 178 270 168" stroke="#0369a1" stroke-width="7"/>
    <circle cx="294" cy="118" r="7" stroke="#bae6fd" stroke-width="5"/>
    <circle cx="304" cy="94" r="5" stroke="#bae6fd" stroke-width="4"/>
  </g>
</svg>
`);

const ROCKET_SVG = svgToDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
  <g fill="none" stroke-linecap="round" stroke-linejoin="round" transform="rotate(32 160 160)">
    <path d="M138 228 Q160 288 182 228" fill="#fb923c" stroke="#ea580c" stroke-width="8"/>
    <path d="M148 228 Q160 264 172 228" fill="#fde047"/>
    <path d="M122 184 L88 226 L124 218 Z" fill="#f43f5e" stroke="#be123c" stroke-width="8"/>
    <path d="M198 184 L232 226 L196 218 Z" fill="#f43f5e" stroke="#be123c" stroke-width="8"/>
    <path d="M160 44 C202 90, 206 164, 194 224 L126 224 C114 164, 118 90, 160 44 Z" fill="#f8fafc" stroke="#334155" stroke-width="10"/>
    <path d="M136 88 Q160 72 184 88" stroke="#f43f5e" stroke-width="12"/>
    <circle cx="160" cy="142" r="24" fill="#38bdf8" stroke="#1e293b" stroke-width="8"/>
    <circle cx="152" cy="134" r="6" fill="#ffffff"/>
  </g>
</svg>
`);

const FLOWER_SVG = svgToDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
  <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M160 170 Q154 236 164 290" stroke="#22c55e" stroke-width="12"/>
    <path d="M160 242 Q112 228 118 202 Q146 206 160 232" fill="#4ade80" stroke="#15803d" stroke-width="7"/>
    <path d="M162 252 Q210 238 204 212 Q176 216 162 242" fill="#4ade80" stroke="#15803d" stroke-width="7"/>
    <circle cx="160" cy="84" r="34" fill="#f472b6" stroke="#db2777" stroke-width="8"/>
    <circle cx="212" cy="118" r="34" fill="#f472b6" stroke="#db2777" stroke-width="8"/>
    <circle cx="194" cy="176" r="34" fill="#f472b6" stroke="#db2777" stroke-width="8"/>
    <circle cx="126" cy="176" r="34" fill="#f472b6" stroke="#db2777" stroke-width="8"/>
    <circle cx="108" cy="118" r="34" fill="#f472b6" stroke="#db2777" stroke-width="8"/>
    <circle cx="160" cy="136" r="36" fill="#fde047" stroke="#ca8a04" stroke-width="8"/>
    <circle cx="148" cy="130" r="5" fill="#713f12"/>
    <circle cx="172" cy="130" r="5" fill="#713f12"/>
    <path d="M148 146 Q160 158 172 146" stroke="#713f12" stroke-width="6"/>
  </g>
</svg>
`);

const CAT_SVG = svgToDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
  <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M234 220 C282 222, 290 152, 260 132" stroke="#c084fc" stroke-width="14"/>
    <path d="M96 126 L84 62 L138 96 Z" fill="#c084fc" stroke="#6b21a8" stroke-width="9"/>
    <path d="M224 126 L236 62 L182 96 Z" fill="#c084fc" stroke="#6b21a8" stroke-width="9"/>
    <ellipse cx="160" cy="176" rx="86" ry="74" fill="#d8b4fe" stroke="#6b21a8" stroke-width="10"/>
    <circle cx="128" cy="160" r="9" fill="#3b0764"/>
    <circle cx="192" cy="160" r="9" fill="#3b0764"/>
    <path d="M150 180 L170 180 L160 192 Z" fill="#f472b6"/>
    <path d="M142 200 Q151 212 160 200 Q169 212 178 200" stroke="#3b0764" stroke-width="7"/>
    <path d="M62 168 L102 174 M60 188 L100 186 M258 168 L218 174 M260 188 L220 186" stroke="#6b21a8" stroke-width="7"/>
  </g>
</svg>
`);

const STAR_SVG = svgToDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
  <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M36 226 Q92 212 132 184 M48 258 Q104 240 144 212 M26 196 Q74 186 108 164" stroke="#38bdf8" stroke-width="10" opacity="0.85"/>
    <polygon points="184,48 208,116 280,118 222,162 244,230 184,188 124,230 146,162 88,118 160,116" fill="#fef08a" stroke="#eab308" stroke-width="10"/>
    <circle cx="170" cy="136" r="6" fill="#854d0e"/>
    <circle cx="198" cy="136" r="6" fill="#854d0e"/>
    <path d="M172 154 Q184 166 196 154" stroke="#854d0e" stroke-width="6"/>
  </g>
</svg>
`);

const NOTE_SVG = svgToDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
  <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M124 222 L124 88 L234 64 L234 196" stroke="#fb7185" stroke-width="16"/>
    <path d="M124 122 L234 98" stroke="#fb7185" stroke-width="14"/>
    <ellipse cx="98" cy="226" rx="34" ry="26" transform="rotate(-18 98 226)" fill="#fda4af" stroke="#e11d48" stroke-width="10"/>
    <ellipse cx="208" cy="200" rx="34" ry="26" transform="rotate(-18 208 200)" fill="#fda4af" stroke="#e11d48" stroke-width="10"/>
    <path d="M262 72 L278 58 M274 96 L292 94" stroke="#fde047" stroke-width="9"/>
  </g>
</svg>
`);

export function getSeedDoodles(): Doodle[] {
  const now = Date.now();
  return [
    {
      id: "seed-sun",
      title: "Morning Sun",
      artist: "Maya",
      imageDataUrl: SUN_SVG,
      animation: "dance",
      speed: 1.0,
      scale: 1.15,
      accentColor: "#facc15",
      createdAt: now - 1000 * 60 * 42,
      x: 0.2,
      y: 0.24,
    },
    {
      id: "seed-fish",
      title: "River Swimmer",
      artist: "Leo",
      imageDataUrl: FISH_SVG,
      animation: "swim",
      speed: 1.25,
      scale: 1.1,
      accentColor: "#38bdf8",
      createdAt: now - 1000 * 60 * 35,
      x: 0.72,
      y: 0.34,
    },
    {
      id: "seed-rocket",
      title: "Pocket Rocket",
      artist: "Sam",
      imageDataUrl: ROCKET_SVG,
      animation: "orbit",
      speed: 1.15,
      scale: 1.05,
      accentColor: "#fb923c",
      createdAt: now - 1000 * 60 * 28,
      x: 0.5,
      y: 0.52,
    },
    {
      id: "seed-flower",
      title: "Spring Bloom",
      artist: "Elena",
      imageDataUrl: FLOWER_SVG,
      animation: "wiggle",
      speed: 1.1,
      scale: 1.05,
      accentColor: "#f472b6",
      createdAt: now - 1000 * 60 * 20,
      x: 0.25,
      y: 0.72,
    },
    {
      id: "seed-cat",
      title: "Cosmic Kitty",
      artist: "Noah",
      imageDataUrl: CAT_SVG,
      animation: "bounce",
      speed: 0.95,
      scale: 1.1,
      accentColor: "#c084fc",
      createdAt: now - 1000 * 60 * 14,
      x: 0.78,
      y: 0.7,
    },
    {
      id: "seed-star",
      title: "Wish Comet",
      artist: "Chloe",
      imageDataUrl: STAR_SVG,
      animation: "float",
      speed: 1.3,
      scale: 0.95,
      accentColor: "#fde047",
      createdAt: now - 1000 * 60 * 8,
      x: 0.48,
      y: 0.22,
    },
    {
      id: "seed-note",
      title: "Groove Beat",
      artist: "Devon",
      imageDataUrl: NOTE_SVG,
      animation: "dance",
      speed: 1.35,
      scale: 0.9,
      accentColor: "#fb7185",
      createdAt: now - 1000 * 60 * 3,
      x: 0.56,
      y: 0.78,
    },
  ];
}
