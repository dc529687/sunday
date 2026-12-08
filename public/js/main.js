// World Builder (Sunday) multiplayer client entrypoint, .io sign-in, HUD, WebSocket sync & controls
import {
  CASTLE_BOUNTY,
  CASTLE_UPGRADE_COSTS,
  CATALOG,
  COLOR_IDS,
  COLOR_THEMES,
  FORT_BOUNTY,
  FORT_UPGRADE_COSTS,
  MAX_ZOOM,
  MIN_ZOOM,
  OUTPOST_BOUNTY,
  OUTPOST_UPGRADE_COSTS,
  clearTabSession,
  getCastleReductionSec,
  getFortReductionSec,
  getStoredTokenForName,
  getTabSession,
  getTheme,
  playSfx,
  saveSessionForName,
  tileKey,
} from "./config.js";
import { createRenderer } from "./render.js";
import {
  canPlaceMyFootprint,
  findMyCastle3x3Containing,
  findMyCastle3x3ForFort,
  findMySquareContaining,
  getOwnerTheme,
  rebuildTerritory,
} from "./territory.js";

const viewportEl = document.getElementById("viewport");
const canvas = document.getElementById("world-canvas");

const hudTopLeft = document.getElementById("hud-top-left");
const btnHomePlayer = document.getElementById("btn-home-player");
const hudPlayerDot = document.getElementById("hud-player-dot");
const hudPlayerName = document.getElementById("hud-player-name");
const btnLeaderboard = document.getElementById("btn-leaderboard");
const hudConnDot = document.getElementById("hud-conn-dot");
const hudOnlineCount = document.getElementById("hud-online-count");
const leaderboardPanel = document.getElementById("leaderboard-panel");
const leaderboardSub = document.getElementById("leaderboard-sub");
const leaderboardList = document.getElementById("leaderboard-list");
const btnSound = document.getElementById("btn-sound");
const iconSoundOn = document.getElementById("icon-sound-on");
const iconSoundOff = document.getElementById("icon-sound-off");
const btnLeave = document.getElementById("btn-leave");

const shopDrawer = document.getElementById("shop-drawer");
const shopHandle = document.getElementById("shop-handle");
const shopStarsEl = document.getElementById("shop-stars");
const shopHintEl = document.getElementById("shop-hint");
const shopItemButtons = Array.from(document.querySelectorAll(".shop-item"));
const cavalrySubEl = document.getElementById("cavalry-sub");

const placementPill = document.getElementById("placement-pill");
const placementLabel = document.getElementById("placement-label");
const placementCostWrap = document.getElementById("placement-cost");
const placementCostVal = document.getElementById("placement-cost-val");
const placementCancel = document.getElementById("placement-cancel");

const upgradePill = document.getElementById("upgrade-pill");
const fallenBanner = document.getElementById("fallen-banner");
const btnRespawn = document.getElementById("btn-respawn");

const joinOverlay = document.getElementById("join-overlay");
const joinConnDot = document.getElementById("join-conn-dot");
const joinServerStatus = document.getElementById("join-server-status");
const joinForm = document.getElementById("join-form");
const usernameInput = document.getElementById("username-input");
const colorSwatchesEl = document.getElementById("color-swatches");
const joinErrorEl = document.getElementById("join-error");
const btnPlay = document.getElementById("btn-play");

const state = {
  viewWidth: 0,
  viewHeight: 0,
  dpr: 1,
  camera: { wx: 0.5, wy: 0.5 },
  velocity: { wx: 0, wy: 0 },
  cameraGlide: null,
  zoom: 1.0,
  players: new Map(),
  outposts: new Map(),
  forts: new Map(),
  fortTiles: new Map(),
  castles: new Map(),
  castleTiles: new Map(),
  structuresById: new Map(),
  territoryTiles: new Map(),
  units: new Map(),
  bakedTerritoryTiles: [],
  bakedBorderTiles: [],
  cachedReady2: [],
  cachedReady3: [],
  territoryVersion: 0,
  cachedPreview: { sig: "", tiles: [] },
  floatTexts: [],
  combatRings: [],
  rallyLines: [],
  shockwaves: [],
  myPlayerId: null,
  myToken: null,
  myName: "",
  myColorId: "azure",
  stars: 10,
  starProgress: 0,
  starIntervalMs: 30000,
  cavalryUnlocked: false,
  myFallen: false,
  lastStarGainAt: -1000,
  lastStarGainAmt: 1,
  lastStarSpendAt: -1000,
  lastStarSpendAmt: 0,
  selectedBuildItem: null,
  selectedStructure: null,
  hoverScreen: null,
};

// Shareable coordinate URL support (?x=..&y=..&z=..)
{
  const params = new URLSearchParams(window.location.search);
  const ux = Number(params.get("x")), uy = Number(params.get("y")), uz = Number(params.get("z"));
  if (params.has("x") && Number.isFinite(ux)) state.camera.wx = ux + 0.5;
  if (params.has("y") && Number.isFinite(uy)) state.camera.wy = -uy + 0.5;
  if (params.has("z") && Number.isFinite(uz)) state.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, uz));
}

const renderer = createRenderer(canvas, viewportEl, state);

let soundEnabled = localStorage.getItem("sunday_sound") !== "off";
let chosenJoinColor = "azure";
let userPickedColor = false;
let joinPending = false;
let queuedJoinPayload = null;
let hasAutoOpenedDrawer = false;
let drawerOpen = false;
let leaderboardOpen = false;
let lastUpgradeSig = "";
const pressedKeys = new Set();

let ws = null;
let wsConnected = false;
let reconnectDelay = 800;
let reconnectTimer = null;
let pingTimer = null;
let serverClockOffset = 0;

function sfx(kind) { playSfx(soundEnabled, kind); }
function syncSoundIcons() {
  iconSoundOn.classList.toggle("hidden", !soundEnabled);
  iconSoundOff.classList.toggle("hidden", soundEnabled);
}
syncSoundIcons();

function getOwnerName(ownerId) {
  return state.players.get(ownerId)?.name || "UNKNOWN";
}

function applyAccentColor(colorId) {
  const theme = getTheme(colorId);
  document.documentElement.style.setProperty("--accent", theme.color);
  document.documentElement.style.setProperty("--accent-rgb", theme.rgb);
  hudPlayerDot.style.background = theme.color;
  hudPlayerDot.style.boxShadow = `0 0 8px rgba(${theme.rgb}, 0.78)`;
  for (const el of document.querySelectorAll(".svg-accent")) el.setAttribute("fill", theme.color);
}

function spawnFloatWorld(wx, wy, text, color) {
  if (state.floatTexts.length >= 45) state.floatTexts.shift();
  state.floatTexts.push({ wx, wy, text, color, createdAt: performance.now() });
}

function spawnCombatRingWorld(wx, wy, color, maxRadius = 14) {
  if (state.combatRings.length >= 45) state.combatRings.shift();
  state.combatRings.push({ wx, wy, color, maxRadius, createdAt: performance.now() });
}

function spawnShockwave(cxTile, cyTile, startHalfTiles, expandTiles, color = "170, 222, 255") {
  if (state.shockwaves.length >= 20) state.shockwaves.shift();
  state.shockwaves.push({ cxTile, cyTile, startHalfTiles, expandTiles, color, createdAt: performance.now() });
}

function applyZoomAt(newZoom, pivotPx, pivotPy) {
  const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, newZoom));
  if (Math.abs(clamped - state.zoom) < 0.0001) return;
  const before = renderer.screenToWorld(pivotPx, pivotPy);
  state.zoom = clamped;
  const step = renderer.getCellPx();
  state.camera.wx = before.wx - (pivotPx - state.viewWidth * 0.5) / step;
  state.camera.wy = before.wy - (pivotPy - state.viewHeight * 0.5) / step;
}

function glideCameraTo(wx, wy) {
  state.velocity.wx = 0;
  state.velocity.wy = 0;
  state.cameraGlide = { targetX: wx, targetY: wy };
}

function focusHome(instant = false) {
  const me = state.myPlayerId ? state.players.get(state.myPlayerId) : null;
  const tx = me && me.capitalX !== null ? me.capitalX : 0.5;
  const ty = me && me.capitalY !== null ? me.capitalY : 0.5;
  if (instant) {
    state.cameraGlide = null;
    state.velocity.wx = 0;
    state.velocity.wy = 0;
    state.camera.wx = tx;
    state.camera.wy = ty;
  } else {
    glideCameraTo(tx, ty);
  }
}

// --- Join Modal & Swatches ---
function renderColorSwatches() {
  colorSwatchesEl.innerHTML = "";
  for (const cid of COLOR_IDS) {
    const theme = COLOR_THEMES[cid];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "color-swatch" + (chosenJoinColor === cid ? " active" : "");
    btn.style.background = theme.color;
    btn.style.color = theme.color;
    btn.title = theme.label;
    btn.setAttribute("aria-label", theme.label);
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", chosenJoinColor === cid ? "true" : "false");
    btn.addEventListener("click", () => {
      chosenJoinColor = cid;
      userPickedColor = true;
      applyAccentColor(cid);
      renderColorSwatches();
    });
    colorSwatchesEl.appendChild(btn);
  }
}

function autoSelectUnusedColor() {
  if (userPickedColor) return;
  const used = new Set();
  for (const p of state.players.values()) if (p.online) used.add(p.colorId);
  for (const cid of COLOR_IDS) {
    if (!used.has(cid)) {
      chosenJoinColor = cid;
      applyAccentColor(cid);
      renderColorSwatches();
      return;
    }
  }
}

{
  const tab = getTabSession();
  if (tab && tab.name) {
    usernameInput.value = tab.name;
    if (tab.colorId && COLOR_THEMES[tab.colorId]) {
      chosenJoinColor = tab.colorId;
      userPickedColor = true;
    }
  }
  applyAccentColor(chosenJoinColor);
  renderColorSwatches();
  setTimeout(() => usernameInput.focus(), 60);
}

function showJoinError(message) {
  if (!message) {
    joinErrorEl.classList.add("hidden");
    joinErrorEl.textContent = "";
    return;
  }
  joinErrorEl.textContent = message;
  joinErrorEl.classList.remove("hidden");
}

function setJoinOverlayVisible(visible) {
  joinOverlay.classList.toggle("hidden", !visible);
  hudTopLeft.classList.toggle("hidden", visible);
  shopDrawer.classList.toggle("hidden", visible);
  if (visible) {
    setSelectedBuildItem(null);
    state.selectedStructure = null;
    renderUpgradePill(true);
    fallenBanner.classList.add("hidden");
    setTimeout(() => usernameInput.focus(), 50);
  }
}

function updateServerPresenceUI() {
  let onlineCount = 0;
  for (const p of state.players.values()) if (p.online) onlineCount++;

  if (!wsConnected) {
    joinConnDot.className = "conn-dot connecting";
    joinServerStatus.textContent = "CONNECTING TO SERVER...";
    hudConnDot.className = "conn-dot offline";
    hudOnlineCount.textContent = "RECONNECTING";
  } else {
    joinConnDot.className = "conn-dot online";
    joinServerStatus.textContent =
      onlineCount === 0
        ? "LIVE · OPEN FRONTIER (0 ONLINE)"
        : onlineCount === 1
        ? "LIVE · 1 PLAYER ONLINE"
        : `LIVE · ${onlineCount} PLAYERS ONLINE`;
    hudConnDot.className = "conn-dot online";
    hudOnlineCount.textContent = onlineCount === 1 ? "1 ONLINE" : `${onlineCount} ONLINE`;
  }
  renderLeaderboard();
}

function renderLeaderboard() {
  const list = Array.from(state.players.values());
  leaderboardSub.textContent = list.length === 1 ? "1 EMPIRE" : `${list.length} EMPIRES`;
  leaderboardList.innerHTML = "";
  if (list.length === 0) {
    const empty = document.createElement("div");
    empty.className = "lb-empty";
    empty.textContent = "No other empires on the map yet.";
    leaderboardList.appendChild(empty);
    return;
  }

  const liveUnits = new Map();
  for (const u of state.units.values()) liveUnits.set(u.ownerId, (liveUnits.get(u.ownerId) || 0) + 1);

  for (const p of list) {
    const theme = getTheme(p.colorId);
    const row = document.createElement("button");
    row.type = "button";
    row.className = "lb-row" + (p.id === state.myPlayerId ? " me" : "");

    const sw = document.createElement("span");
    sw.className = "lb-swatch";
    sw.style.background = theme.color;
    sw.style.opacity = p.online ? "1" : "0.45";
    row.appendChild(sw);

    const nameEl = document.createElement("span");
    nameEl.className = "lb-name";
    nameEl.textContent = p.name;
    if (p.id === state.myPlayerId || !p.online) {
      const tag = document.createElement("span");
      tag.className = "lb-tag";
      tag.textContent = p.id === state.myPlayerId ? "(YOU)" : "OFFLINE";
      nameEl.appendChild(tag);
    }
    row.appendChild(nameEl);

    const stats = document.createElement("span");
    stats.className = "lb-stats";
    const uCount = liveUnits.get(p.id) || 0;
    stats.textContent = uCount > 0 ? `${p.tileCount}t · ${uCount}u` : `${p.tileCount}t`;
    row.appendChild(stats);

    row.addEventListener("click", (e) => {
      e.stopPropagation();
      if (p.capitalX !== null && p.capitalY !== null) glideCameraTo(p.capitalX, p.capitalY);
    });
    leaderboardList.appendChild(row);
  }
}

// --- WebSocket Sync ---
function sendMsg(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
    return true;
  }
  return false;
}

function applySelfState(self, now) {
  if (!self) return;
  if (self.stars > state.stars && state.myPlayerId === self.id) {
    state.lastStarGainAt = now;
    state.lastStarGainAmt = self.stars - state.stars;
  }
  state.stars = self.stars;
  state.starProgress = self.starProgress;
  state.starIntervalMs = self.starIntervalMs || 30000;
  state.cavalryUnlocked = Boolean(self.cavalryUnlocked);
  state.myFallen = Boolean(self.fallen);
  state.myColorId = self.colorId || state.myColorId;
  state.myName = self.name || state.myName;

  hudPlayerName.textContent = state.myName;
  applyAccentColor(state.myColorId);
  fallenBanner.classList.toggle("hidden", !state.myFallen || !state.myPlayerId);
  syncShopUI();
}

function applyPlayersList(list) {
  state.players.clear();
  if (Array.isArray(list)) for (const p of list) state.players.set(p.id, p);
  autoSelectUnusedColor();
  updateServerPresenceUI();
}

function applyStructuresList(list, now, pulse) {
  const prevCreated = new Map();
  const prevUpgraded = new Map();
  for (const s of state.structuresById.values()) {
    prevCreated.set(s.id, s.localCreatedAt);
    prevUpgraded.set(s.id, s.localUpgradedAt);
  }

  state.outposts.clear();
  state.forts.clear();
  state.fortTiles.clear();
  state.castles.clear();
  state.castleTiles.clear();
  state.structuresById.clear();

  if (Array.isArray(list)) {
    for (const raw of list) {
      const s = {
        ...raw,
        localCreatedAt: prevCreated.has(raw.id)
          ? prevCreated.get(raw.id)
          : Math.min(now, raw.createdAt + serverClockOffset),
        localUpgradedAt:
          prevUpgraded.has(raw.id) && raw.upgradedAt === 0
            ? prevUpgraded.get(raw.id)
            : raw.upgradedAt > 0
            ? Math.min(now, raw.upgradedAt + serverClockOffset)
            : 0,
      };
      state.structuresById.set(s.id, s);
      if (s.kind === "outpost") state.outposts.set(s.key, s);
      else if (s.kind === "fort") {
        state.forts.set(s.key, s);
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) state.fortTiles.set(tileKey(s.x + dx, s.y + dy), s.key);
      } else if (s.kind === "castle") {
        state.castles.set(s.key, s);
        for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) state.castleTiles.set(tileKey(s.x + dx, s.y + dy), s.key);
      }
    }
  }

  rebuildTerritory(state, now, pulse);
  if (state.selectedStructure) renderUpgradePill(true);
}

function applyCompactUnits(list, now) {
  const seen = new Set();
  if (Array.isArray(list)) {
    for (const row of list) {
      const [id, ownerId, tFlag, wx, wy, vx, vy, hp, maxHp, targetId, facing] = row;
      const unitType = tFlag === 1 ? "cavalry" : "troop";
      seen.add(id);
      const ex = state.units.get(id);
      if (ex) {
        ex.ownerId = ownerId; ex.unitType = unitType;
        ex.targetWx = wx; ex.targetWy = wy; ex.vx = vx; ex.vy = vy;
        ex.hp = hp; ex.maxHp = maxHp; ex.targetId = targetId || null;
        if (Math.abs(vx) > 0.05) ex.facing = vx >= 0 ? 1 : -1;
        else if (facing) ex.facing = facing;
      } else {
        state.units.set(id, {
          id, ownerId, unitType, wx, wy, targetWx: wx, targetWy: wy, vx, vy,
          facing: facing || 1, walkPhase: Math.random() * Math.PI * 2,
          lungeDx: 0, lungeDy: 0, lungeAt: 0, hp, maxHp, targetId: targetId || null, createdAt: now,
        });
      }
    }
  }
  for (const id of Array.from(state.units.keys())) if (!seen.has(id)) state.units.delete(id);
}

function processServerEvents(events, now) {
  if (!Array.isArray(events)) return;
  for (const evt of events) {
    if (evt.kind === "shockwave") {
      spawnShockwave(evt.cx, evt.cy, evt.startR, evt.expandR, evt.color);
      if (evt.color === "255, 160, 120") sfx("destroy");
      else if (evt.expandR >= 3.0) sfx("castle");
      else if (evt.expandR >= 2.0) sfx("fort");
      else sfx("build");
    } else if (evt.kind === "float") {
      spawnFloatWorld(evt.wx, evt.wy, evt.text, evt.color);
    } else if (evt.kind === "combat_ring") {
      spawnCombatRingWorld(evt.wx, evt.wy, evt.color, evt.maxRadius || 13);
      sfx("clash");
    } else if (evt.kind === "lunge") {
      const u = state.units.get(evt.unitId);
      if (u) { u.lungeDx = evt.dx; u.lungeDy = evt.dy; u.lungeAt = now; }
    } else if (evt.kind === "rally") {
      if (state.rallyLines.length >= 25) state.rallyLines.shift();
      state.rallyLines.push({ ax: evt.ax, ay: evt.ay, bx: evt.bx, by: evt.by, color: getOwnerTheme(state, evt.ownerId).rgb, createdAt: now });
    } else if (evt.kind === "star_spend" && evt.ownerId === state.myPlayerId) {
      state.lastStarSpendAt = now; state.lastStarSpendAmt = evt.amount;
    } else if (evt.kind === "star_gain" && evt.ownerId === state.myPlayerId) {
      state.lastStarGainAt = now; state.lastStarGainAmt = evt.amount; sfx("star");
    }
  }
}

function handleServerMessage(msg) {
  const now = performance.now();
  if (typeof msg.serverTime === "number") serverClockOffset = now - msg.serverTime;

  switch (msg.type) {
    case "snapshot":
      applyPlayersList(msg.players);
      applyStructuresList(msg.structures, now, null);
      applyCompactUnits(msg.units, now);
      if (msg.self) applySelfState(msg.self, now);
      break;

    case "joined":
      joinPending = false;
      btnPlay.disabled = false;
      showJoinError("");
      state.myPlayerId = msg.playerId;
      state.myToken = msg.token;
      state.myName = msg.name;
      state.myColorId = msg.colorId;
      saveSessionForName(state.myName, state.myColorId, state.myToken);
      if (msg.self) applySelfState(msg.self, now);
      setJoinOverlayVisible(false);
      if (typeof msg.focusX === "number" && typeof msg.focusY === "number") {
        state.cameraGlide = null;
        state.velocity.wx = 0; state.velocity.wy = 0;
        state.camera.wx = msg.focusX; state.camera.wy = msg.focusY;
      }
      if (!hasAutoOpenedDrawer && window.innerWidth >= 1024) {
        hasAutoOpenedDrawer = true;
        setDrawerOpen(true);
      }
      sfx("fort");
      break;

    case "join_error":
      joinPending = false;
      btnPlay.disabled = false;
      showJoinError(msg.message || "Could not join server.");
      break;

    case "left":
      state.myPlayerId = null;
      state.myToken = null;
      clearTabSession();
      setJoinOverlayVisible(true);
      break;

    case "focus":
      if (typeof msg.wx === "number" && typeof msg.wy === "number") glideCameraTo(msg.wx, msg.wy);
      break;

    case "players_update":
      applyPlayersList(msg.players);
      if (msg.self) applySelfState(msg.self, now);
      break;

    case "world_patch": {
      const prev2 = state.cachedReady2.length;
      const prev3 = state.cachedReady3.length;
      applyPlayersList(msg.players);
      applyStructuresList(msg.structures, now, msg.pulse || null);
      applyCompactUnits(msg.units, now);
      if (msg.self) applySelfState(msg.self, now);
      processServerEvents(msg.events, now);

      if (state.myPlayerId && state.cachedReady3.length > prev3) {
        const sq = state.cachedReady3[state.cachedReady3.length - 1];
        spawnFloatWorld(sq.bx + 1.5, sq.by + 0.5, "3×3 CASTLE READY!", "#e8d6ff");
        const k = tileKey(sq.bx, sq.by);
        if (state.outposts.has(k)) { setSelectedBuildItem(null); state.selectedStructure = { kind: "outpost", key: k }; renderUpgradePill(true); }
        else if (state.fortTiles.has(k)) { setSelectedBuildItem(null); state.selectedStructure = { kind: "fort", key: state.fortTiles.get(k) }; renderUpgradePill(true); }
      } else if (state.myPlayerId && state.cachedReady2.length > prev2) {
        const sq = state.cachedReady2[state.cachedReady2.length - 1];
        spawnFloatWorld(sq.bx + 1, sq.by + 0.4, "2×2 FORT READY!", "#ffe484");
        const k = tileKey(sq.bx, sq.by);
        if (state.outposts.has(k)) { setSelectedBuildItem(null); state.selectedStructure = { kind: "outpost", key: k }; renderUpgradePill(true); }
      }
      break;
    }

    case "tick":
      applyCompactUnits(msg.units, now);
      if (Array.isArray(msg.hpUpdates)) {
        for (const [key, kind, hp] of msg.hpUpdates) {
          const st = kind === "castle" ? state.castles.get(key) : kind === "fort" ? state.forts.get(key) : state.outposts.get(key);
          if (st) st.hp = hp;
        }
      }
      if (msg.self) applySelfState(msg.self, now);
      processServerEvents(msg.events, now);
      break;

    case "error":
      spawnFloatWorld(
        typeof msg.wx === "number" ? msg.wx : state.camera.wx,
        typeof msg.wy === "number" ? msg.wy : state.camera.wy,
        msg.message || "BLOCKED",
        "#ff9999"
      );
      break;
  }
}

function connectWebSocket() {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  try { ws = new WebSocket(`${proto}//${window.location.host}/ws`); }
  catch { scheduleReconnect(); return; }

  ws.addEventListener("open", () => {
    wsConnected = true;
    reconnectDelay = 800;
    updateServerPresenceUI();
    if (state.myPlayerId && state.myToken && state.myName) {
      sendMsg({ type: "join", username: state.myName, colorId: state.myColorId, token: state.myToken });
    } else if (queuedJoinPayload) {
      sendMsg(queuedJoinPayload);
      queuedJoinPayload = null;
    }
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(() => sendMsg({ type: "ping", t: Date.now() }), 25000);
  });

  ws.addEventListener("message", (ev) => {
    try { handleServerMessage(JSON.parse(ev.data)); } catch { /* ignore */ }
  });

  ws.addEventListener("close", () => {
    wsConnected = false;
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    updateServerPresenceUI();
    scheduleReconnect();
  });

  ws.addEventListener("error", () => { try { ws.close(); } catch { /* ignore */ } });
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => { reconnectTimer = null; connectWebSocket(); }, reconnectDelay);
  reconnectDelay = Math.min(4000, Math.round(reconnectDelay * 1.5));
}

// --- UI Handlers ---
joinForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (joinPending) return;
  const rawName = usernameInput.value.replace(/\s+/g, " ").trim();
  if (!rawName) {
    showJoinError("Please choose a username before entering.");
    usernameInput.focus();
    return;
  }
  showJoinError("");
  joinPending = true;
  btnPlay.disabled = true;
  const payload = {
    type: "join",
    username: rawName,
    colorId: chosenJoinColor,
    token: getStoredTokenForName(rawName),
  };
  if (!wsConnected) { queuedJoinPayload = payload; return; }
  sendMsg(payload);
});

btnHomePlayer.addEventListener("click", (e) => { e.stopPropagation(); focusHome(false); });
btnLeaderboard.addEventListener("click", (e) => {
  e.stopPropagation();
  leaderboardOpen = !leaderboardOpen;
  leaderboardPanel.classList.toggle("hidden", !leaderboardOpen);
  btnLeaderboard.setAttribute("aria-expanded", leaderboardOpen ? "true" : "false");
  renderLeaderboard();
});
btnSound.addEventListener("click", (e) => {
  e.stopPropagation();
  soundEnabled = !soundEnabled;
  localStorage.setItem("sunday_sound", soundEnabled ? "on" : "off");
  syncSoundIcons();
  if (soundEnabled) sfx("star");
});
btnLeave.addEventListener("click", (e) => {
  e.stopPropagation();
  leaderboardOpen = false;
  leaderboardPanel.classList.add("hidden");
  sendMsg({ type: "leave" });
  state.myPlayerId = null;
  state.myToken = null;
  clearTabSession();
  setJoinOverlayVisible(true);
});
btnRespawn.addEventListener("click", (e) => { e.stopPropagation(); sendMsg({ type: "respawn" }); });

function setDrawerOpen(open) {
  drawerOpen = open;
  shopDrawer.classList.toggle("open", open);
  shopDrawer.style.transform = "";
}

function setSelectedBuildItem(itemId) {
  state.selectedBuildItem = itemId;
  if (itemId) {
    state.selectedStructure = null;
    renderUpgradePill(true);
  }
  canvas.classList.toggle("placing", !!itemId);
  syncShopUI();
}

function syncShopUI() {
  shopStarsEl.textContent = String(state.stars);
  cavalrySubEl.textContent = state.cavalryUnlocked ? "Fast charger" : "Needs Castle";

  for (const btn of shopItemButtons) {
    const id = btn.dataset.item;
    const item = CATALOG[id];
    const locked = id === "cavalry" && !state.cavalryUnlocked;
    btn.disabled = locked || state.stars < item.cost;
    btn.classList.toggle("selected", state.selectedBuildItem === id);
  }

  if (
    state.selectedBuildItem &&
    (state.stars < CATALOG[state.selectedBuildItem].cost ||
      (state.selectedBuildItem === "cavalry" && !state.cavalryUnlocked))
  ) {
    state.selectedBuildItem = null;
    canvas.classList.remove("placing");
  }

  const rateSec = Math.max(1, Math.round(state.starIntervalMs / 1000));
  if (state.selectedBuildItem) {
    const item = CATALOG[state.selectedBuildItem];
    placementLabel.textContent = `PLACE ${item.name}`;
    placementCostWrap.classList.remove("hidden");
    placementCostVal.textContent = String(item.cost);
    shopHintEl.textContent = `Click map to place (${item.cost}★) · Esc cancel`;
    placementPill.classList.remove("hidden");
  } else {
    placementPill.classList.add("hidden");
    shopHintEl.textContent = `1 ★ every ${rateSec}s`;
  }

  if (state.selectedStructure) renderUpgradePill(false);
}

function getUpgradeSignature() {
  if (!state.selectedStructure || state.selectedBuildItem || !state.myPlayerId) return "hidden";
  const myCapId = state.players.get(state.myPlayerId)?.capitalId ?? null;
  const { kind, key } = state.selectedStructure;

  if (kind === "outpost") {
    const op = state.outposts.get(key);
    if (!op) return "none";
    const mine = op.ownerId === state.myPlayerId;
    const sq2 = mine ? findMySquareContaining(state, op.x, op.y, 2) : null;
    const sq3 = mine ? findMyCastle3x3Containing(state, op.x, op.y) : null;
    return `op|${op.key}|${op.ownerId}|${op.level}|${Math.ceil(op.hp)}|${state.stars}|${sq2 ? 1 : 0}|${sq3 ? 1 : 0}|${op.id === myCapId ? 1 : 0}`;
  }
  if (kind === "fort") {
    const fort = state.forts.get(key);
    if (!fort) return "none";
    const mine = fort.ownerId === state.myPlayerId;
    const sq3 = mine ? findMyCastle3x3ForFort(state, fort) : null;
    return `ft|${fort.key}|${fort.ownerId}|${fort.level}|${Math.ceil(fort.hp)}|${state.stars}|${sq3 ? 1 : 0}|${fort.id === myCapId ? 1 : 0}`;
  }
  const castle = state.castles.get(key);
  if (!castle) return "none";
  return `cs|${castle.key}|${castle.ownerId}|${castle.level}|${Math.ceil(castle.hp)}|${state.stars}|${castle.id === myCapId ? 1 : 0}`;
}

function renderUpgradePill(force = true) {
  const sig = getUpgradeSignature();
  if (!force && sig === lastUpgradeSig) return;
  lastUpgradeSig = sig;

  if (!state.selectedStructure || state.selectedBuildItem || !state.myPlayerId) {
    upgradePill.classList.add("hidden");
    return;
  }

  upgradePill.innerHTML = "";
  const { kind, key } = state.selectedStructure;
  const struct = kind === "castle" ? state.castles.get(key) : kind === "fort" ? state.forts.get(key) : state.outposts.get(key);
  if (!struct) {
    state.selectedStructure = null;
    upgradePill.classList.add("hidden");
    return;
  }

  const mine = struct.ownerId === state.myPlayerId;
  const owner = state.players.get(struct.ownerId);
  const isCap = owner && owner.capitalId === struct.id;
  const kindLabel = kind.toUpperCase();

  const sq2 = kind === "outpost" && mine ? findMySquareContaining(state, struct.x, struct.y, 2) : null;
  const sq3 =
    kind === "outpost" && mine
      ? findMyCastle3x3Containing(state, struct.x, struct.y)
      : kind === "fort" && mine
      ? findMyCastle3x3ForFort(state, struct)
      : null;

  const upgCost = mine
    ? kind === "castle" ? CASTLE_UPGRADE_COSTS[struct.level] : kind === "fort" ? FORT_UPGRADE_COSTS[struct.level] : OUTPOST_UPGRADE_COSTS[struct.level]
    : null;
  const bounty = kind === "castle" ? CASTLE_BOUNTY : kind === "fort" ? FORT_BOUNTY : OUTPOST_BOUNTY;
  const redSec = kind === "castle" ? getCastleReductionSec(struct.level) : kind === "fort" ? getFortReductionSec(struct.level) : struct.level;

  const info = document.createElement("div");
  info.className = "upgrade-info";
  const tEl = document.createElement("span");
  tEl.className = "upgrade-title";
  tEl.textContent = mine
    ? `${isCap ? "★ CENTRAL " : ""}${kindLabel} LV.${struct.level}`
    : `${getOwnerName(struct.ownerId)} · ${isCap ? "CENTRAL " : ""}${kindLabel} LV.${struct.level}`;
  const sEl = document.createElement("span");
  sEl.className = "upgrade-sub";
  sEl.textContent = `HP ${Math.ceil(struct.hp)}/${struct.maxHp} · ${
    mine ? `-${redSec}s ★${kind === "castle" ? " · Cavalry" : ""}` : `Bounty +${bounty}★`
  }${sq3 ? " · 3×3 CASTLE READY" : sq2 ? " · 2×2 FORT READY" : ""}`;
  info.append(tEl, sEl);
  upgradePill.appendChild(info);

  const actions = document.createElement("div");
  actions.className = "upgrade-actions";

  if (sq3) {
    const cBtn = document.createElement("button");
    cBtn.className = "upg-btn castle-btn";
    cBtn.textContent = "CASTLE (3×3)";
    cBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      sendMsg({ type: "combine", target: "castle", bx: sq3.bx, by: sq3.by });
    });
    actions.appendChild(cBtn);
  }

  if (sq2) {
    const fBtn = document.createElement("button");
    fBtn.className = "upg-btn fort-btn";
    fBtn.textContent = "FORT (2×2)";
    fBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      sendMsg({ type: "combine", target: "fort", bx: sq2.bx, by: sq2.by });
    });
    actions.appendChild(fBtn);
  }

  if (mine && upgCost !== null) {
    const btn = document.createElement("button");
    btn.className = kind === "castle" ? "upg-btn castle-btn" : kind === "fort" ? "upg-btn fort-btn" : "upg-btn";
    btn.disabled = state.stars < upgCost;
    const lbl = document.createElement("span"); lbl.textContent = `LV.${struct.level + 1}`;
    const img = document.createElement("img"); img.src = "/assets/star.svg"; img.alt = ""; img.className = "inline-star";
    const val = document.createElement("span"); val.textContent = String(upgCost);
    btn.append(lbl, img, val);
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      sendMsg({ type: "upgrade", kind, key: struct.key });
    });
    actions.appendChild(btn);
  }

  const closeBtn = document.createElement("button");
  closeBtn.className = "placement-cancel";
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    state.selectedStructure = null;
    renderUpgradePill(true);
  });
  actions.appendChild(closeBtn);

  upgradePill.appendChild(actions);
  upgradePill.classList.remove("hidden");
}

// Drawer swipe handle
let handleDrag = null;
shopHandle.addEventListener("pointerdown", (e) => {
  e.stopPropagation();
  shopHandle.setPointerCapture(e.pointerId);
  const drawerW = shopDrawer.offsetWidth || 212;
  handleDrag = { id: e.pointerId, startX: e.clientX, drawerW, startOffset: drawerOpen ? 0 : drawerW, moved: false, currentOffset: drawerOpen ? 0 : drawerW };
});
shopHandle.addEventListener("pointermove", (e) => {
  if (!handleDrag || handleDrag.id !== e.pointerId) return;
  const dx = e.clientX - handleDrag.startX;
  if (!handleDrag.moved && Math.abs(dx) > 4) { handleDrag.moved = true; shopDrawer.classList.add("swiping"); }
  if (handleDrag.moved) {
    handleDrag.currentOffset = Math.max(0, Math.min(handleDrag.drawerW, handleDrag.startOffset + dx));
    shopDrawer.style.transform = `translate3d(${handleDrag.currentOffset}px, -50%, 0)`;
  }
});
function finishHandleDrag(e, cancelled) {
  if (!handleDrag || handleDrag.id !== e.pointerId) return;
  const d = handleDrag; handleDrag = null;
  shopDrawer.classList.remove("swiping");
  if (shopHandle.hasPointerCapture(e.pointerId)) shopHandle.releasePointerCapture(e.pointerId);
  if (cancelled) { setDrawerOpen(drawerOpen); return; }
  setDrawerOpen(!d.moved ? !drawerOpen : d.currentOffset < d.drawerW * 0.5);
}
shopHandle.addEventListener("pointerup", (e) => finishHandleDrag(e, false));
shopHandle.addEventListener("pointercancel", (e) => finishHandleDrag(e, true));

function handleCatalogSelect(id) {
  if (!state.myPlayerId) return;
  if (id === "cavalry" && !state.cavalryUnlocked) { spawnFloatWorld(state.camera.wx, state.camera.wy, "BUILD A CASTLE FIRST", "#e8d6ff"); return; }
  if (state.stars < CATALOG[id].cost) { spawnFloatWorld(state.camera.wx, state.camera.wy, `NEED ${CATALOG[id].cost}★`, "#ff9999"); return; }
  if (state.selectedBuildItem === id) setSelectedBuildItem(null);
  else {
    setSelectedBuildItem(id);
    if (window.innerWidth < 1024) setDrawerOpen(false);
  }
}

for (const btn of shopItemButtons) btn.addEventListener("click", (e) => { e.stopPropagation(); handleCatalogSelect(btn.dataset.item); });
placementCancel.addEventListener("click", (e) => { e.stopPropagation(); setSelectedBuildItem(null); });

// --- Canvas Pointer, Touch Pinch, Wheel & Keyboard Controls ---
const activePointers = new Map();
let singlePointer = null;
let pinchState = null;

canvas.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  if (state.selectedBuildItem) setSelectedBuildItem(null);
  else if (state.selectedStructure) { state.selectedStructure = null; renderUpgradePill(true); }
});

canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const sensitivity = e.ctrlKey ? 0.013 : 0.0028;
  state.velocity.wx = 0; state.velocity.wy = 0; state.cameraGlide = null;
  applyZoomAt(state.zoom * Math.exp(-e.deltaY * sensitivity), e.clientX - rect.left, e.clientY - rect.top);
}, { passive: false });

canvas.addEventListener("pointerdown", (e) => {
  if (e.button === 2) return;
  canvas.setPointerCapture(e.pointerId);
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  state.cameraGlide = null;

  if (activePointers.size === 1) {
    const wasCoasting = Math.hypot(state.velocity.wx, state.velocity.wy) > 0.05;
    state.velocity.wx = 0; state.velocity.wy = 0;
    singlePointer = {
      id: e.pointerId, button: e.button, startX: e.clientX, startY: e.clientY,
      lastX: e.clientX, lastY: e.clientY, lastTime: performance.now(),
      isDragging: false, wasCoasting, pinched: false,
    };
  } else if (activePointers.size === 2) {
    const pts = Array.from(activePointers.values());
    const rect = canvas.getBoundingClientRect();
    pinchState = {
      lastDist: Math.max(10, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)),
      midX: (pts[0].x + pts[1].x) * 0.5 - rect.left,
      midY: (pts[0].y + pts[1].y) * 0.5 - rect.top,
    };
    if (singlePointer) singlePointer.pinched = true;
    state.velocity.wx = 0; state.velocity.wy = 0;
  }
});

canvas.addEventListener("pointermove", (e) => {
  const rect = canvas.getBoundingClientRect();
  state.hoverScreen = { x: e.clientX - rect.left, y: e.clientY - rect.top };
  if (!activePointers.has(e.pointerId)) return;
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (activePointers.size === 2 && pinchState) {
    const pts = Array.from(activePointers.values());
    const dist = Math.max(10, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
    const midX = (pts[0].x + pts[1].x) * 0.5 - rect.left;
    const midY = (pts[0].y + pts[1].y) * 0.5 - rect.top;
    const step = renderer.getCellPx();
    state.camera.wx -= (midX - pinchState.midX) / step;
    state.camera.wy -= (midY - pinchState.midY) / step;
    applyZoomAt(state.zoom * (dist / pinchState.lastDist), midX, midY);
    pinchState.lastDist = dist; pinchState.midX = midX; pinchState.midY = midY;
    return;
  }

  if (!singlePointer || singlePointer.id !== e.pointerId || singlePointer.pinched) return;
  if (!singlePointer.isDragging && Math.hypot(e.clientX - singlePointer.startX, e.clientY - singlePointer.startY) > 5) {
    singlePointer.isDragging = true;
    canvas.classList.add("dragging");
  }
  if (singlePointer.isDragging) {
    const now = performance.now();
    const dt = Math.max(1, now - singlePointer.lastTime);
    const step = renderer.getCellPx();
    const dWx = -(e.clientX - singlePointer.lastX) / step;
    const dWy = -(e.clientY - singlePointer.lastY) / step;
    state.camera.wx += dWx; state.camera.wy += dWy;
    state.velocity.wx = state.velocity.wx * 0.45 + ((dWx / dt) * 16.6667) * 0.55;
    state.velocity.wy = state.velocity.wy * 0.45 + ((dWy / dt) * 16.6667) * 0.55;
    singlePointer.lastX = e.clientX; singlePointer.lastY = e.clientY; singlePointer.lastTime = now;
  }
});

canvas.addEventListener("pointerleave", () => { state.hoverScreen = null; });

function handleMapTap(px, py) {
  if (!state.myPlayerId) return;
  const { wx, wy } = renderer.screenToWorld(px, py);
  const tx = Math.floor(wx), ty = Math.floor(wy);
  const key = tileKey(tx, ty);

  if (leaderboardOpen) {
    leaderboardOpen = false;
    leaderboardPanel.classList.add("hidden");
    btnLeaderboard.setAttribute("aria-expanded", "false");
  }

  if (state.selectedBuildItem) {
    const itemId = state.selectedBuildItem;
    const item = CATALOG[itemId];
    if (itemId === "cavalry" && !state.cavalryUnlocked) { spawnFloatWorld(wx, wy, "BUILD A CASTLE FIRST", "#e8d6ff"); syncShopUI(); return; }
    if (state.stars < item.cost) { spawnFloatWorld(wx, wy, `NEED ${item.cost}★`, "#ff9999"); syncShopUI(); return; }

    if (itemId === "outpost" || itemId === "fort" || itemId === "castle") {
      const sz = item.size;
      const bx = sz === 1 ? tx : Math.floor(wx - (sz - 1) * 0.5);
      const by = sz === 1 ? ty : Math.floor(wy - (sz - 1) * 0.5);
      if (!canPlaceMyFootprint(state, bx, by, sz)) {
        const owner = state.territoryTiles.get(key)?.ownerId;
        spawnFloatWorld(bx + sz * 0.5, by + sz * 0.5, owner && owner !== state.myPlayerId ? "RIVAL LAND" : "BLOCKED", "#ff9999");
        return;
      }
      sendMsg({ type: "build", item: itemId, x: bx, y: by });
      return;
    }

    const owner = state.territoryTiles.get(key)?.ownerId;
    if (owner && owner !== state.myPlayerId) { spawnFloatWorld(wx, wy, "RIVAL TERRITORY", "#ff9999"); return; }
    sendMsg({ type: "spawn_unit", unitType: itemId, wx, wy });
    return;
  }

  if (state.outposts.has(key)) { state.selectedStructure = { kind: "outpost", key }; renderUpgradePill(true); return; }
  if (state.fortTiles.has(key)) { state.selectedStructure = { kind: "fort", key: state.fortTiles.get(key) }; renderUpgradePill(true); return; }
  if (state.castleTiles.has(key)) { state.selectedStructure = { kind: "castle", key: state.castleTiles.get(key) }; renderUpgradePill(true); return; }
  if (state.selectedStructure) { state.selectedStructure = null; renderUpgradePill(true); }
}

function endPointer(e, cancelled) {
  activePointers.delete(e.pointerId);
  if (activePointers.size < 2) pinchState = null;
  if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
  if (!singlePointer || singlePointer.id !== e.pointerId) return;
  const p = singlePointer; singlePointer = null;
  canvas.classList.remove("dragging");

  if (cancelled || p.pinched || p.button === 1) {
    if (cancelled || p.pinched) { state.velocity.wx = 0; state.velocity.wy = 0; }
    return;
  }
  if (p.isDragging) {
    if (performance.now() - p.lastTime > 65) { state.velocity.wx = 0; state.velocity.wy = 0; }
    return;
  }
  if (p.wasCoasting) return;
  if (drawerOpen && window.innerWidth < 900) { setDrawerOpen(false); return; }

  const rect = canvas.getBoundingClientRect();
  handleMapTap(e.clientX - rect.left, e.clientY - rect.top);
}
canvas.addEventListener("pointerup", (e) => endPointer(e, false));
canvas.addEventListener("pointercancel", (e) => endPointer(e, true));

window.addEventListener("keydown", (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || !state.myPlayerId) return;
  const k = e.key.toLowerCase();
  if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
    pressedKeys.add(k); state.cameraGlide = null; return;
  }
  if (k === "escape") {
    if (state.selectedBuildItem) setSelectedBuildItem(null);
    else if (state.selectedStructure) { state.selectedStructure = null; renderUpgradePill(true); }
    else if (leaderboardOpen) { leaderboardOpen = false; leaderboardPanel.classList.add("hidden"); }
    return;
  }
  if (k === "b" || k === "tab") { e.preventDefault(); setDrawerOpen(!drawerOpen); return; }
  if (k === "h" || k === "home") { e.preventDefault(); focusHome(false); return; }
  if (k === "1") handleCatalogSelect("outpost");
  else if (k === "2") handleCatalogSelect("fort");
  else if (k === "3") handleCatalogSelect("castle");
  else if (k === "4") handleCatalogSelect("troop");
  else if (k === "5") handleCatalogSelect("cavalry");
});
window.addEventListener("keyup", (e) => pressedKeys.delete(e.key.toLowerCase()));
window.addEventListener("blur", () => pressedKeys.clear());

// --- Main 60 FPS Loop ---
let lastFrameTime = performance.now();
let lastUiRefresh = 0;

function interpolateUnits(dtMs) {
  const dt = dtMs / 1000;
  const snap = 1 - Math.exp(-14 * dt);
  for (const u of state.units.values()) {
    const isCav = u.unitType === "cavalry";
    const px = u.wx + u.vx * dt;
    const py = u.wy + u.vy * dt;
    if (Math.hypot(u.targetWx - px, u.targetWy - py) > 4.0) {
      u.wx = u.targetWx; u.wy = u.targetWy;
    } else {
      u.wx = px + (u.targetWx - px) * snap;
      u.wy = py + (u.targetWy - py) * snap;
    }
    const speed = Math.hypot(u.vx, u.vy);
    if (speed > 0.07) u.walkPhase += speed * dt * (isCav ? 10.5 : 11.5);
    else u.walkPhase *= Math.max(0, 1 - dt * 10);
  }
}

function loop(now) {
  const dt = Math.min(32, Math.max(0, now - lastFrameTime));
  lastFrameTime = now;

  if (state.myPlayerId && state.starIntervalMs > 0) {
    state.starProgress = Math.min(0.995, state.starProgress + dt / state.starIntervalMs);
  }

  if (pressedKeys.size > 0 && state.myPlayerId) {
    let mx = 0, my = 0;
    if (pressedKeys.has("w") || pressedKeys.has("arrowup")) my -= 1;
    if (pressedKeys.has("s") || pressedKeys.has("arrowdown")) my += 1;
    if (pressedKeys.has("a") || pressedKeys.has("arrowleft")) mx -= 1;
    if (pressedKeys.has("d") || pressedKeys.has("arrowright")) mx += 1;
    if (mx !== 0 || my !== 0) {
      const len = Math.hypot(mx, my);
      const tilesPerSec = 560 / renderer.getCellPx();
      state.camera.wx += (mx / len) * tilesPerSec * (dt / 1000);
      state.camera.wy += (my / len) * tilesPerSec * (dt / 1000);
      state.velocity.wx = 0; state.velocity.wy = 0;
    }
  }

  if (state.cameraGlide) {
    const factor = 1 - Math.exp(-10 * (dt / 1000));
    state.camera.wx += (state.cameraGlide.targetX - state.camera.wx) * factor;
    state.camera.wy += (state.cameraGlide.targetY - state.camera.wy) * factor;
    if (Math.hypot(state.cameraGlide.targetX - state.camera.wx, state.cameraGlide.targetY - state.camera.wy) * renderer.getCellPx() < 0.8) {
      state.camera.wx = state.cameraGlide.targetX;
      state.camera.wy = state.cameraGlide.targetY;
      state.cameraGlide = null;
    }
  } else if (activePointers.size === 0) {
    const pxSpeed = Math.hypot(state.velocity.wx, state.velocity.wy) * renderer.getCellPx();
    if (pxSpeed > 0.05) {
      const frames = dt / 16.6667;
      state.camera.wx += state.velocity.wx * frames;
      state.camera.wy += state.velocity.wy * frames;
      const decay = Math.pow(0.91, frames);
      state.velocity.wx *= decay; state.velocity.wy *= decay;
    } else if (pxSpeed > 0) {
      state.velocity.wx = 0; state.velocity.wy = 0;
    }
  }

  interpolateUnits(dt);
  if (state.selectedStructure && now - lastUiRefresh > 250) {
    lastUiRefresh = now;
    renderUpgradePill(false);
  }

  renderer.renderFrame(now);
  requestAnimationFrame(loop);
}

new ResizeObserver(() => renderer.resize()).observe(viewportEl);
window.addEventListener("resize", () => renderer.resize());
renderer.resize();
connectWebSocket();
requestAnimationFrame(loop);
