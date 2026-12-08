// Client constants, faction themes, math/easing, token storage & procedural audio

export const CELL_SIZE = 32;
export const MIN_ZOOM = 0.025;
export const MAX_ZOOM = 1.0;

export const GRID_COLOR_RGB = "27, 66, 122";
export const AXIS_COLOR_RGB = "121, 190, 255";
export const BG_RGB = [6, 19, 38];

export const TAB_MIN_WIDTH = 104;
export const TAB_HEIGHT = 57;
export const TAB_RADIUS = 17;
export const TAB_FADE = 20;

export const OUTPOST_BOUNTY = 5;
export const FORT_BOUNTY = 12;
export const CASTLE_BOUNTY = 25;

export const OUTPOST_UPGRADE_COSTS = { 1: 5, 2: 10, 3: null };
export const FORT_UPGRADE_COSTS = { 1: 10, 2: 15, 3: null };
export const CASTLE_UPGRADE_COSTS = { 1: 15, 2: 25, 3: null };

export const INFLUENCE_POWER = 2.2;
export const INFLUENCE_RADIUS = { outpost: 1.54, fort: 3.12, castle: 4.65 };

export const CATALOG = {
  outpost: { id: "outpost", name: "OUTPOST", cost: 5, size: 1 },
  fort: { id: "fort", name: "FORT", cost: 20, size: 2 },
  castle: { id: "castle", name: "CASTLE", cost: 45, size: 3 },
  troop: { id: "troop", name: "TROOP", cost: 1 },
  cavalry: { id: "cavalry", name: "CAVALRY", cost: 3 },
};

export const COLOR_THEMES = {
  azure: {
    id: "azure", label: "Azure", color: "#5ab4ff", rgb: "90, 180, 255", light: "#d7f0ff",
    tunicLit: "#dcecff", tunicShade: "#8eb0dc", head: "#f4f8ff", deck: "#102849",
    wall: "#95b4de", wallDark: "#1b427a", hearth: "255, 215, 118",
  },
  crimson: {
    id: "crimson", label: "Crimson", color: "#f05d5e", rgb: "240, 93, 94", light: "#ffd0d0",
    tunicLit: "#ffd4d4", tunicShade: "#d97072", head: "#ffeaea", deck: "#2c1324",
    wall: "#cc666c", wallDark: "#7a232e", hearth: "255, 120, 105",
  },
  emerald: {
    id: "emerald", label: "Emerald", color: "#3fd18b", rgb: "63, 209, 139", light: "#c4fae0",
    tunicLit: "#ccf5e1", tunicShade: "#5bb58a", head: "#ebfff5", deck: "#0e2b27",
    wall: "#5ac292", wallDark: "#1c6348", hearth: "130, 255, 195",
  },
  violet: {
    id: "violet", label: "Violet", color: "#b678ff", rgb: "182, 120, 255", light: "#e8d6ff",
    tunicLit: "#e4d0ff", tunicShade: "#9d70d9", head: "#f4ebff", deck: "#21153b",
    wall: "#a779e0", wallDark: "#4e2d82", hearth: "212, 165, 255",
  },
  amber: {
    id: "amber", label: "Amber", color: "#ff8c42", rgb: "255, 140, 66", light: "#ffd9be",
    tunicLit: "#ffe0c7", tunicShade: "#d9824a", head: "#fff2e6", deck: "#301d15",
    wall: "#de8a52", wallDark: "#7d3f1b", hearth: "255, 180, 110",
  },
  solar: {
    id: "solar", label: "Solar", color: "#f2cf43", rgb: "242, 207, 67", light: "#fff2b5",
    tunicLit: "#fff1bd", tunicShade: "#cfae3a", head: "#fff9e0", deck: "#2b2612",
    wall: "#d9be52", wallDark: "#756118", hearth: "255, 235, 130",
  },
  rose: {
    id: "rose", label: "Rose", color: "#e87ea1", rgb: "232, 126, 161", light: "#ffd6e4",
    tunicLit: "#ffd9e6", tunicShade: "#cc7090", head: "#ffedf3", deck: "#2e1629",
    wall: "#d47998", wallDark: "#752c4a", hearth: "255, 160, 195",
  },
  cyan: {
    id: "cyan", label: "Cyan", color: "#36e2ec", rgb: "54, 226, 236", light: "#ccfaff",
    tunicLit: "#d1faff", tunicShade: "#5ebac4", head: "#ebfeff", deck: "#0d2b36",
    wall: "#5fc5cf", wallDark: "#1c5e69", hearth: "130, 245, 255",
  },
};

export const COLOR_IDS = Object.keys(COLOR_THEMES);

for (const f of Object.values(COLOR_THEMES)) {
  f.fillTint = `rgba(${f.rgb}, 0.095)`;
  f.fillCoreTint = `rgba(${f.rgb}, 0.16)`;
  f.seamColor = `rgba(${f.rgb}, 0.2)`;
}

export const MONO_FONT =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace';

export function tileKey(tx, ty) { return `${tx},${ty}`; }
export function numKey(tx, ty) { return (tx + 1048576) * 2097152 + (ty + 1048576); }
export function getTheme(colorId) { return COLOR_THEMES[colorId] || COLOR_THEMES.azure; }
export function clamp01(v) { return Math.max(0, Math.min(1, v)); }
export function smoothstep01(t) { const c = clamp01(t); return c * c * (3 - 2 * c); }
export function smin(a, b, k) { const h = clamp01(0.5 + (0.5 * (b - a)) / k); return b * (1 - h) + a * h - k * h * (1 - h); }
export function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
export function easeOutQuart(t) { return 1 - Math.pow(1 - t, 4); }
export function easeOutBack(t) { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); }
export function getFortReductionSec(level) { return 4 + level * 2; }
export function getCastleReductionSec(level) { return 9 + level * 3; }

// Tab-safe token persistence (supports multi-tab multiplayer testing + persistent reconnect)
export function loadTokensByName() {
  try { return JSON.parse(localStorage.getItem("sunday_tokens_v1") || "{}") || {}; } catch { return {}; }
}

export function saveSessionForName(username, colorId, token) {
  try {
    const map = loadTokensByName();
    map[username.toLowerCase()] = { token, colorId, name: username };
    localStorage.setItem("sunday_tokens_v1", JSON.stringify(map));
    sessionStorage.setItem("sunday_tab_session_v1", JSON.stringify({ name: username, colorId, token }));
  } catch { /* ignore */ }
}

export function getTabSession() {
  try { return JSON.parse(sessionStorage.getItem("sunday_tab_session_v1") || "null"); } catch { return null; }
}

export function clearTabSession() {
  try { sessionStorage.removeItem("sunday_tab_session_v1"); } catch { /* ignore */ }
}

export function getStoredTokenForName(username) {
  const clean = username.trim().toLowerCase();
  if (!clean) return null;
  const tab = getTabSession();
  if (tab && tab.name && tab.name.toLowerCase() === clean && tab.token) return tab.token;
  return loadTokensByName()[clean]?.token || null;
}

// Lightweight Web Audio procedural soundscape
let audioCtx = null;
export function playSfx(enabled, kind) {
  if (!enabled) return;
  const tone = (freq, dur, type = "sine", vol = 0.045, slideTo = null) => {
    try {
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        audioCtx = new AC();
      }
      if (audioCtx.state === "suspended") audioCtx.resume();
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (slideTo !== null) osc.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(vol, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    } catch { /* ignore */ }
  };

  if (kind === "build") tone(210, 0.11, "triangle", 0.055, 130);
  else if (kind === "fort" || kind === "castle") {
    tone(330, 0.14, "triangle", 0.05);
    setTimeout(() => tone(440, 0.18, "triangle", 0.05), 65);
    if (kind === "castle") setTimeout(() => tone(554.37, 0.24, "sine", 0.055), 135);
  } else if (kind === "clash") tone(620 + Math.random() * 140, 0.05, "square", 0.015, 240);
  else if (kind === "destroy") tone(135, 0.24, "sawtooth", 0.045, 52);
  else if (kind === "star") tone(660, 0.09, "sine", 0.025, 880);
}
