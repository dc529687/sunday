// Shared World Builder (Sunday) game constants, color palettes & metaball influence math

export const CELL_SIZE = 32;
export const MIN_ZOOM = 0.025;
export const MAX_ZOOM = 1.0;

export const STARTING_STARS = 10;
export const STAR_BASE_INTERVAL_MS = 30000;
export const STAR_MIN_INTERVAL_MS = 1000;

export const KILL_STAR_REWARD = 2;
export const OUTPOST_BOUNTY = 5;
export const FORT_BOUNTY = 12;
export const CASTLE_BOUNTY = 25;

export const OUTPOST_UPGRADE_COSTS = { 1: 5, 2: 10, 3: null };
export const OUTPOST_MAX_HP = { 1: 24, 2: 38, 3: 54 };
export const FORT_UPGRADE_COSTS = { 1: 10, 2: 15, 3: null };
export const FORT_MAX_HP = { 1: 72, 2: 108, 3: 148 };
export const CASTLE_UPGRADE_COSTS = { 1: 15, 2: 25, 3: null };
export const CASTLE_MAX_HP = { 1: 180, 2: 250, 3: 340 };

export const INFLUENCE_POWER = 2.2;
export const INFLUENCE_RADIUS = {
  outpost: 1.54,
  fort: 3.12,
  castle: 4.65,
};

export const CATALOG = {
  outpost: { id: "outpost", name: "OUTPOST", cost: 5, size: 1 },
  fort: { id: "fort", name: "FORT", cost: 20, size: 2 },
  castle: { id: "castle", name: "CASTLE", cost: 45, size: 3 },
  troop: { id: "troop", name: "TROOP", cost: 1 },
  cavalry: { id: "cavalry", name: "CAVALRY", cost: 3 },
};

export const MAX_STRUCTURES_PER_PLAYER = 150;
export const MAX_UNITS_PER_PLAYER = 60;
export const MAX_GLOBAL_UNITS = 320;
export const MAX_COORD = 500000;
export const SPATIAL_BUCKET = 8;

export const COLOR_THEMES = {
  azure: {
    id: "azure",
    label: "Azure",
    color: "#5ab4ff",
    rgb: "90, 180, 255",
    light: "#d7f0ff",
    tunicLit: "#dcecff",
    tunicShade: "#8eb0dc",
    head: "#f4f8ff",
    deck: "#102849",
    wall: "#95b4de",
    wallDark: "#1b427a",
    hearth: "255, 215, 118",
  },
  crimson: {
    id: "crimson",
    label: "Crimson",
    color: "#f05d5e",
    rgb: "240, 93, 94",
    light: "#ffd0d0",
    tunicLit: "#ffd4d4",
    tunicShade: "#d97072",
    head: "#ffeaea",
    deck: "#2c1324",
    wall: "#cc666c",
    wallDark: "#7a232e",
    hearth: "255, 120, 105",
  },
  emerald: {
    id: "emerald",
    label: "Emerald",
    color: "#3fd18b",
    rgb: "63, 209, 139",
    light: "#c4fae0",
    tunicLit: "#ccf5e1",
    tunicShade: "#5bb58a",
    head: "#ebfff5",
    deck: "#0e2b27",
    wall: "#5ac292",
    wallDark: "#1c6348",
    hearth: "130, 255, 195",
  },
  violet: {
    id: "violet",
    label: "Violet",
    color: "#b678ff",
    rgb: "182, 120, 255",
    light: "#e8d6ff",
    tunicLit: "#e4d0ff",
    tunicShade: "#9d70d9",
    head: "#f4ebff",
    deck: "#21153b",
    wall: "#a779e0",
    wallDark: "#4e2d82",
    hearth: "212, 165, 255",
  },
  amber: {
    id: "amber",
    label: "Amber",
    color: "#ff8c42",
    rgb: "255, 140, 66",
    light: "#ffd9be",
    tunicLit: "#ffe0c7",
    tunicShade: "#d9824a",
    head: "#fff2e6",
    deck: "#301d15",
    wall: "#de8a52",
    wallDark: "#7d3f1b",
    hearth: "255, 180, 110",
  },
  solar: {
    id: "solar",
    label: "Solar",
    color: "#f2cf43",
    rgb: "242, 207, 67",
    light: "#fff2b5",
    tunicLit: "#fff1bd",
    tunicShade: "#cfae3a",
    head: "#fff9e0",
    deck: "#2b2612",
    wall: "#d9be52",
    wallDark: "#756118",
    hearth: "255, 235, 130",
  },
  rose: {
    id: "rose",
    label: "Rose",
    color: "#e87ea1",
    rgb: "232, 126, 161",
    light: "#ffd6e4",
    tunicLit: "#ffd9e6",
    tunicShade: "#cc7090",
    head: "#ffedf3",
    deck: "#2e1629",
    wall: "#d47998",
    wallDark: "#752c4a",
    hearth: "255, 160, 195",
  },
  cyan: {
    id: "cyan",
    label: "Cyan",
    color: "#36e2ec",
    rgb: "54, 226, 236",
    light: "#ccfaff",
    tunicLit: "#d1faff",
    tunicShade: "#5ebac4",
    head: "#ebfeff",
    deck: "#0d2b36",
    wall: "#5fc5cf",
    wallDark: "#1c5e69",
    hearth: "130, 245, 255",
  },
};

export const COLOR_IDS = Object.keys(COLOR_THEMES);

export function tileKey(tx, ty) {
  return `${tx},${ty}`;
}

export function numKey(tx, ty) {
  return (tx + 1048576) * 2097152 + (ty + 1048576);
}

export function isValidTileCoord(n) {
  return Number.isInteger(n) && n >= -MAX_COORD && n <= MAX_COORD;
}

export function isValidWorldCoord(n) {
  return typeof n === "number" && Number.isFinite(n) && n >= -MAX_COORD && n <= MAX_COORD;
}

export function influenceValue(dx, dy, radius) {
  const d = Math.hypot(dx, dy);
  return Math.pow(radius / Math.max(0.35, d), INFLUENCE_POWER);
}

export function getFortReductionSec(level) {
  return 4 + level * 2;
}

export function getCastleReductionSec(level) {
  return 9 + level * 3;
}

export function sanitizeUsername(raw) {
  if (typeof raw !== "string") return "";
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length < 1) return "";
  return cleaned.slice(0, 18).trim();
}

export function sanitizeColorId(raw) {
  if (typeof raw === "string" && Object.prototype.hasOwnProperty.call(COLOR_THEMES, raw)) {
    return raw;
  }
  return null;
}

export function structureCenter(s) {
  if (s.kind === "castle") return { cx: s.x + 1.5, cy: s.y + 1.5 };
  if (s.kind === "fort") return { cx: s.x + 1.0, cy: s.y + 1.0 };
  return { cx: s.x + 0.5, cy: s.y + 0.5 };
}

export function structureInfluenceCenter(s) {
  if (s.kind === "castle") return { cx: s.x + 1.0, cy: s.y + 1.0 };
  if (s.kind === "fort") return { cx: s.x + 0.5, cy: s.y + 0.5 };
  return { cx: s.x, cy: s.y };
}

export function structureTier(kind) {
  if (kind === "castle") return 3;
  if (kind === "fort") return 2;
  return 1;
}
