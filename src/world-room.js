import { DurableObject } from "cloudflare:workers";
import {
  CASTLE_MAX_HP,
  CASTLE_UPGRADE_COSTS,
  CATALOG,
  COLOR_IDS,
  COLOR_THEMES,
  FORT_MAX_HP,
  FORT_UPGRADE_COSTS,
  MAX_GLOBAL_UNITS,
  MAX_STRUCTURES_PER_PLAYER,
  MAX_UNITS_PER_PLAYER,
  OUTPOST_MAX_HP,
  OUTPOST_UPGRADE_COSTS,
  STAR_BASE_INTERVAL_MS,
  STAR_MIN_INTERVAL_MS,
  STARTING_STARS,
  getCastleReductionSec,
  getFortReductionSec,
  isValidTileCoord,
  isValidWorldCoord,
  numKey,
  sanitizeColorId,
  sanitizeUsername,
  structureCenter,
  structureInfluenceCenter,
  tileKey,
} from "./shared.js";
import {
  OFFLINE_STAR_CAP,
  findFairSpawnTile,
  findNearestAnchor,
  rebuildTerritory,
  recomputePlayerCapital,
  stepSimulation,
} from "./simulation.js";

const TICK_ACTIVE_MS = 100;
const TICK_IDLE_MS = 450;
const CHECKPOINT_INTERVAL_MS = 3000;
const MAX_OFFLINE_CATCHUP_MS = 15 * 60 * 1000;

export class WorldRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);

    this.players = new Map();
    this.playersByToken = new Map();
    this.playersByNameLower = new Map();

    this.outposts = new Map();
    this.forts = new Map();
    this.fortTiles = new Map();
    this.castles = new Map();
    this.castleTiles = new Map();
    this.structuresById = new Map();

    this.territoryByNum = new Map();
    this.territoryCounts = new Map();
    this.units = new Map();

    this.nextEntityId = 1;
    this.lastSimAt = Date.now();
    this.lastCheckpointAt = Date.now();
    this.dirtyUnits = false;
    this.dirtyPlayers = false;
    this.pendingEvents = [];

    this.ctx.blockConcurrencyWhile(async () => {
      this.initSchema();
      this.loadFromStorage();
    });
  }

  initSchema() {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS players (
        id TEXT PRIMARY KEY,
        token TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        name_lower TEXT NOT NULL UNIQUE,
        color_id TEXT NOT NULL,
        stars INTEGER NOT NULL DEFAULT 10,
        star_progress REAL NOT NULL DEFAULT 0,
        cavalry_unlocked INTEGER NOT NULL DEFAULT 0,
        capital_id INTEGER,
        joined_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS structures (
        id INTEGER PRIMARY KEY,
        kind TEXT NOT NULL,
        struct_key TEXT NOT NULL UNIQUE,
        owner_id TEXT NOT NULL,
        x INTEGER NOT NULL,
        y INTEGER NOT NULL,
        level INTEGER NOT NULL DEFAULT 1,
        hp REAL NOT NULL,
        max_hp REAL NOT NULL,
        claim_order INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        upgraded_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS units (
        id INTEGER PRIMARY KEY,
        owner_id TEXT NOT NULL,
        unit_type TEXT NOT NULL,
        wx REAL NOT NULL,
        wy REAL NOT NULL,
        vx REAL NOT NULL DEFAULT 0,
        vy REAL NOT NULL DEFAULT 0,
        facing INTEGER NOT NULL DEFAULT 1,
        hp REAL NOT NULL,
        max_hp REAL NOT NULL,
        atk REAL NOT NULL,
        charge_ready INTEGER NOT NULL DEFAULT 0,
        home_x REAL NOT NULL,
        home_y REAL NOT NULL,
        home_radius REAL NOT NULL DEFAULT 3.4,
        detect_radius REAL NOT NULL DEFAULT 6.5,
        created_at INTEGER NOT NULL
      );
    `);
  }

  loadFromStorage() {
    for (const row of this.ctx.storage.sql.exec("SELECT key, value FROM meta").toArray()) {
      const parsed = Number(row.value);
      if (row.key === "nextEntityId" && Number.isFinite(parsed) && parsed > 0) this.nextEntityId = parsed;
      if (row.key === "lastSimAt" && Number.isFinite(parsed) && parsed > 0) this.lastSimAt = parsed;
    }

    for (const r of this.ctx.storage.sql.exec("SELECT * FROM players").toArray()) {
      const p = {
        id: r.id,
        token: r.token,
        name: r.name,
        nameLower: r.name_lower,
        colorId: sanitizeColorId(r.color_id) || "azure",
        stars: Number(r.stars) || 0,
        starProgress: Number(r.star_progress) || 0,
        cavalryUnlocked: Boolean(r.cavalry_unlocked),
        capitalId: r.capital_id !== null && r.capital_id !== undefined ? Number(r.capital_id) : null,
        joinedAt: Number(r.joined_at) || Date.now(),
        lastSeenAt: Number(r.last_seen_at) || Date.now(),
      };
      this.players.set(p.id, p);
      this.playersByToken.set(p.token, p.id);
      this.playersByNameLower.set(p.nameLower, p.id);
    }

    for (const r of this.ctx.storage.sql.exec("SELECT * FROM structures").toArray()) {
      const s = {
        id: Number(r.id),
        kind: r.kind,
        key: r.struct_key,
        ownerId: r.owner_id,
        x: Number(r.x),
        y: Number(r.y),
        level: Number(r.level) || 1,
        hp: Number(r.hp),
        maxHp: Number(r.max_hp),
        claimOrder: Number(r.claim_order),
        createdAt: Number(r.created_at),
        upgradedAt: Number(r.upgraded_at) || 0,
      };
      if (s.id >= this.nextEntityId) this.nextEntityId = s.id + 1;
      if (s.claimOrder >= this.nextEntityId) this.nextEntityId = s.claimOrder + 1;
      this.indexStructure(s);
    }

    const now = Date.now();
    for (const r of this.ctx.storage.sql.exec("SELECT * FROM units").toArray()) {
      const u = {
        id: Number(r.id),
        ownerId: r.owner_id,
        unitType: r.unit_type === "cavalry" ? "cavalry" : "troop",
        wx: Number(r.wx),
        wy: Number(r.wy),
        vx: Number(r.vx) || 0,
        vy: Number(r.vy) || 0,
        facing: Number(r.facing) >= 0 ? 1 : -1,
        hp: Number(r.hp),
        maxHp: Number(r.max_hp),
        atk: Number(r.atk),
        chargeReady: Boolean(r.charge_ready),
        homeX: Number(r.home_x),
        homeY: Number(r.home_y),
        homeRadius: Number(r.home_radius) || 3.4,
        detectRadius: Number(r.detect_radius) || 6.5,
        goalX: null,
        goalY: null,
        pauseUntil: now + 300,
        targetId: null,
        nextAttackAt: now + 450,
        nextHealAt: now + 3500,
        createdAt: Number(r.created_at) || now,
      };
      if (u.id >= this.nextEntityId) this.nextEntityId = u.id + 1;
      if (this.players.has(u.ownerId)) this.units.set(u.id, u);
    }

    for (const p of this.players.values()) {
      recomputePlayerCapital(this, p.id, p.capitalId, false);
    }
    rebuildTerritory(this);
  }

  indexStructure(s) {
    this.structuresById.set(s.id, s);
    if (s.kind === "outpost") this.outposts.set(s.key, s);
    else if (s.kind === "fort") {
      this.forts.set(s.key, s);
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) this.fortTiles.set(tileKey(s.x + dx, s.y + dy), s.key);
      }
    } else if (s.kind === "castle") {
      this.castles.set(s.key, s);
      for (let dy = 0; dy < 3; dy++) {
        for (let dx = 0; dx < 3; dx++) this.castleTiles.set(tileKey(s.x + dx, s.y + dy), s.key);
      }
    }
  }

  unindexStructure(s) {
    this.structuresById.delete(s.id);
    if (s.kind === "outpost") this.outposts.delete(s.key);
    else if (s.kind === "fort") {
      this.forts.delete(s.key);
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) this.fortTiles.delete(tileKey(s.x + dx, s.y + dy));
      }
    } else if (s.kind === "castle") {
      this.castles.delete(s.key);
      for (let dy = 0; dy < 3; dy++) {
        for (let dx = 0; dx < 3; dx++) this.castleTiles.delete(tileKey(s.x + dx, s.y + dy));
      }
    }
  }

  persistMeta() {
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?), (?, ?)",
      "nextEntityId",
      String(this.nextEntityId),
      "lastSimAt",
      String(this.lastSimAt)
    );
  }

  persistPlayer(p) {
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO players
        (id, token, name, name_lower, color_id, stars, star_progress, cavalry_unlocked, capital_id, joined_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      p.id,
      p.token,
      p.name,
      p.nameLower,
      p.colorId,
      Math.floor(p.stars),
      p.starProgress,
      p.cavalryUnlocked ? 1 : 0,
      p.capitalId !== null ? p.capitalId : null,
      p.joinedAt,
      p.lastSeenAt
    );
  }

  persistStructure(s) {
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO structures
        (id, kind, struct_key, owner_id, x, y, level, hp, max_hp, claim_order, created_at, upgraded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      s.id,
      s.kind,
      s.key,
      s.ownerId,
      s.x,
      s.y,
      s.level,
      s.hp,
      s.maxHp,
      s.claimOrder,
      s.createdAt,
      s.upgradedAt
    );
  }

  deleteStructureRow(id) {
    this.ctx.storage.sql.exec("DELETE FROM structures WHERE id = ?", id);
  }

  persistUnit(u) {
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO units
        (id, owner_id, unit_type, wx, wy, vx, vy, facing, hp, max_hp, atk, charge_ready, home_x, home_y, home_radius, detect_radius, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      u.id,
      u.ownerId,
      u.unitType,
      u.wx,
      u.wy,
      u.vx,
      u.vy,
      u.facing,
      u.hp,
      u.maxHp,
      u.atk,
      u.chargeReady ? 1 : 0,
      u.homeX,
      u.homeY,
      u.homeRadius,
      u.detectRadius,
      u.createdAt
    );
  }

  deleteUnitRow(id) {
    this.ctx.storage.sql.exec("DELETE FROM units WHERE id = ?", id);
  }

  flushCheckpoint(now) {
    this.ctx.storage.transactionSync(() => {
      if (this.dirtyPlayers) {
        for (const p of this.players.values()) this.persistPlayer(p);
        this.dirtyPlayers = false;
      }
      if (this.dirtyUnits) {
        for (const u of this.units.values()) this.persistUnit(u);
        this.dirtyUnits = false;
      }
      this.persistMeta();
    });
    this.lastCheckpointAt = now;
  }

  getOnlinePlayerIds() {
    const online = new Set();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment();
      if (att && att.playerId) online.add(att.playerId);
    }
    return online;
  }

  getPlayerStarIntervalMs(playerId) {
    let reductionSec = 0;
    for (const op of this.outposts.values()) if (op.ownerId === playerId) reductionSec += op.level;
    for (const f of this.forts.values()) if (f.ownerId === playerId) reductionSec += getFortReductionSec(f.level);
    for (const c of this.castles.values()) if (c.ownerId === playerId) reductionSec += getCastleReductionSec(c.level);
    return Math.max(STAR_MIN_INTERVAL_MS, STAR_BASE_INTERVAL_MS - reductionSec * 1000);
  }

  countPlayerStructures(playerId) {
    let n = 0;
    for (const s of this.structuresById.values()) if (s.ownerId === playerId) n++;
    return n;
  }

  countPlayerUnits(playerId) {
    let n = 0;
    for (const u of this.units.values()) if (u.ownerId === playerId) n++;
    return n;
  }

  getTerritoryOwner(tx, ty) {
    return this.territoryByNum.get(numKey(tx, ty)) || null;
  }

  isTileBlockedForStructure(tx, ty) {
    const k = tileKey(tx, ty);
    return this.outposts.has(k) || this.fortTiles.has(k) || this.castleTiles.has(k);
  }

  canPlaceFootprint(playerId, bx, by, size) {
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        const tx = bx + dx;
        const ty = by + dy;
        if (!isValidTileCoord(tx) || !isValidTileCoord(ty)) return { ok: false, reason: "OUT OF BOUNDS" };
        if (this.isTileBlockedForStructure(tx, ty)) return { ok: false, reason: "OCCUPIED" };
        const owner = this.getTerritoryOwner(tx, ty);
        if (owner && owner !== playerId) return { ok: false, reason: "RIVAL LAND" };
      }
    }
    return { ok: true };
  }

  pickAvailableColor(requestedColorId) {
    const clean = sanitizeColorId(requestedColorId);
    if (clean) return clean;
    const online = this.getOnlinePlayerIds();
    const usedCounts = new Map(COLOR_IDS.map((c) => [c, 0]));
    for (const p of this.players.values()) {
      usedCounts.set(p.colorId, (usedCounts.get(p.colorId) || 0) + (online.has(p.id) ? 10 : 1));
    }
    let best = COLOR_IDS[0];
    let bestScore = Infinity;
    for (const cid of COLOR_IDS) {
      const sc = usedCounts.get(cid) || 0;
      if (sc < bestScore) {
        bestScore = sc;
        best = cid;
      }
    }
    return best;
  }

  spawnStarterOutpost(player, now) {
    const { tx, ty } = findFairSpawnTile(this);
    const op = {
      id: this.nextEntityId++,
      kind: "outpost",
      key: tileKey(tx, ty),
      ownerId: player.id,
      x: tx,
      y: ty,
      level: 1,
      hp: OUTPOST_MAX_HP[1],
      maxHp: OUTPOST_MAX_HP[1],
      claimOrder: this.nextEntityId++,
      createdAt: now,
      upgradedAt: 0,
    };
    this.indexStructure(op);
    player.capitalId = op.id;
    return op;
  }

  emitEvent(evt) {
    if (this.pendingEvents.length < 80) this.pendingEvents.push(evt);
  }

  awardStars(ownerId, amount, wx, wy, labelSuffix = "") {
    const p = this.players.get(ownerId);
    if (!p) return;
    p.stars += amount;
    this.dirtyPlayers = true;
    this.emitEvent({ kind: "star_gain", ownerId, amount });
    if (wx !== undefined && wy !== undefined) {
      this.emitEvent({ kind: "float", wx, wy: wy - 0.35, text: `+${amount}★${labelSuffix}`, color: "#ffe484" });
    }
  }

  serializePlayers() {
    const online = this.getOnlinePlayerIds();
    const structCounts = new Map();
    const unitCounts = new Map();
    for (const s of this.structuresById.values()) structCounts.set(s.ownerId, (structCounts.get(s.ownerId) || 0) + 1);
    for (const u of this.units.values()) unitCounts.set(u.ownerId, (unitCounts.get(u.ownerId) || 0) + 1);

    const list = [];
    for (const p of this.players.values()) {
      const sCount = structCounts.get(p.id) || 0;
      const uCount = unitCounts.get(p.id) || 0;
      const isOnline = online.has(p.id);
      if (!isOnline && sCount === 0 && uCount === 0) continue;

      let capX = null;
      let capY = null;
      let capKind = null;
      if (p.capitalId !== null) {
        const cap = this.structuresById.get(p.capitalId);
        if (cap) {
          const c = structureCenter(cap);
          capX = c.cx;
          capY = c.cy;
          capKind = cap.kind;
        }
      }

      list.push({
        id: p.id,
        name: p.name,
        colorId: p.colorId,
        capitalId: p.capitalId,
        capitalKind: capKind,
        capitalX: capX,
        capitalY: capY,
        online: isOnline,
        tileCount: this.territoryCounts.get(p.id) || 0,
        structureCount: sCount,
        unitCount: uCount,
      });
    }

    list.sort((a, b) => b.tileCount - a.tileCount || b.structureCount - a.structureCount || a.name.localeCompare(b.name));
    return list;
  }

  serializeSelf(playerId) {
    if (!playerId) return null;
    const p = this.players.get(playerId);
    if (!p) return null;
    const sCount = this.countPlayerStructures(playerId);
    return {
      id: p.id,
      name: p.name,
      colorId: p.colorId,
      stars: Math.floor(p.stars),
      starProgress: Number(p.starProgress.toFixed(4)),
      starIntervalMs: this.getPlayerStarIntervalMs(playerId),
      cavalryUnlocked: p.cavalryUnlocked,
      capitalId: p.capitalId,
      structureCount: sCount,
      fallen: sCount === 0,
    };
  }

  serializeStructures() {
    const out = [];
    for (const s of this.structuresById.values()) {
      out.push({
        id: s.id,
        kind: s.kind,
        key: s.key,
        ownerId: s.ownerId,
        x: s.x,
        y: s.y,
        level: s.level,
        hp: Math.round(s.hp * 10) / 10,
        maxHp: s.maxHp,
        claimOrder: s.claimOrder,
        createdAt: s.createdAt,
        upgradedAt: s.upgradedAt,
      });
    }
    return out;
  }

  serializeUnitsCompact() {
    const out = [];
    for (const u of this.units.values()) {
      out.push([
        u.id,
        u.ownerId,
        u.unitType === "cavalry" ? 1 : 0,
        Math.round(u.wx * 100) / 100,
        Math.round(u.wy * 100) / 100,
        Math.round(u.vx * 100) / 100,
        Math.round(u.vy * 100) / 100,
        Math.round(u.hp * 10) / 10,
        u.maxHp,
        u.targetId || 0,
        u.facing,
      ]);
    }
    return out;
  }

  sendToSocket(ws, payload) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Socket closed
    }
  }

  sendSnapshot(ws, now) {
    const att = ws.deserializeAttachment();
    this.sendToSocket(ws, {
      type: "snapshot",
      serverTime: now,
      players: this.serializePlayers(),
      structures: this.serializeStructures(),
      units: this.serializeUnitsCompact(),
      self: this.serializeSelf(att?.playerId || null),
    });
  }

  broadcastWorldPatch(now, pulse = null) {
    const events = this.pendingEvents.splice(0, this.pendingEvents.length);
    const players = this.serializePlayers();
    const structures = this.serializeStructures();
    const units = this.serializeUnitsCompact();

    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment();
      this.sendToSocket(ws, {
        type: "world_patch",
        serverTime: now,
        players,
        structures,
        units,
        pulse,
        events,
        self: this.serializeSelf(att?.playerId || null),
      });
    }
  }

  broadcastTick(now, hpUpdates) {
    const events = this.pendingEvents.splice(0, this.pendingEvents.length);
    const units = this.serializeUnitsCompact();

    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment();
      this.sendToSocket(ws, {
        type: "tick",
        serverTime: now,
        units,
        hpUpdates,
        events,
        self: this.serializeSelf(att?.playerId || null),
      });
    }
  }

  async ensureAlarmScheduled() {
    const existing = await this.ctx.storage.getAlarm();
    if (existing === null) {
      await this.ctx.storage.setAlarm(Date.now() + (this.units.size > 0 ? TICK_ACTIVE_MS : TICK_IDLE_MS));
    }
  }

  applyOfflineCatchupIfNeeded(now) {
    const gap = now - this.lastSimAt;
    if (gap <= 1500) return;

    const effectiveMs = Math.min(gap, MAX_OFFLINE_CATCHUP_MS);
    let changed = false;
    for (const p of this.players.values()) {
      if (this.countPlayerStructures(p.id) === 0 || p.stars >= OFFLINE_STAR_CAP) continue;
      p.starProgress += effectiveMs / this.getPlayerStarIntervalMs(p.id);
      const gained = Math.floor(p.starProgress);
      if (gained > 0) {
        p.starProgress -= gained;
        p.stars = Math.min(OFFLINE_STAR_CAP, p.stars + gained);
        changed = true;
      }
    }
    this.lastSimAt = now;
    if (changed) {
      this.dirtyPlayers = true;
      this.flushCheckpoint(now);
    } else {
      this.persistMeta();
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const now = Date.now();

    if (url.pathname === "/status") {
      const online = this.getOnlinePlayerIds();
      const players = this.serializePlayers();
      return Response.json({
        status: "ok",
        playersOnline: online.size,
        activeEmpires: players.length,
        structures: this.structuresById.size,
        units: this.units.size,
        players: players.map((p) => ({
          name: p.name,
          colorId: p.colorId,
          online: p.online,
          structures: p.structureCount,
          tiles: p.tileCount,
        })),
      });
    }

    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("Expected WebSocket Upgrade", { status: 426 });
      }
      this.applyOfflineCatchupIfNeeded(now);

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ playerId: null, connectedAt: now });

      this.sendSnapshot(server, now);
      await this.ensureAlarmScheduled();
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response("Not Found", { status: 404 });
  }

  async webSocketMessage(ws, rawMessage) {
    if (typeof rawMessage !== "string" || rawMessage.length > 8192) return;
    let msg;
    try {
      msg = JSON.parse(rawMessage);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== "string") return;

    const now = Date.now();
    this.applyOfflineCatchupIfNeeded(now);

    switch (msg.type) {
      case "ping":
        this.sendToSocket(ws, { type: "pong", t: msg.t || now, serverTime: now });
        return;
      case "join":
        this.handleJoin(ws, msg, now);
        await this.ensureAlarmScheduled();
        return;
      case "leave":
        this.handleLeave(ws, now);
        return;
      case "build":
        this.handleBuild(ws, msg, now);
        await this.ensureAlarmScheduled();
        return;
      case "spawn_unit":
        this.handleSpawnUnit(ws, msg, now);
        if (this.units.size > 0) await this.ctx.storage.setAlarm(Date.now() + TICK_ACTIVE_MS);
        else await this.ensureAlarmScheduled();
        return;
      case "upgrade":
        this.handleUpgrade(ws, msg, now);
        return;
      case "combine":
        this.handleCombine(ws, msg, now);
        return;
      case "respawn":
        this.handleRespawn(ws, now);
        return;
      default:
        return;
    }
  }

  async webSocketClose(ws) {
    const now = Date.now();
    const att = ws.deserializeAttachment();
    if (att?.playerId) {
      const p = this.players.get(att.playerId);
      if (p) {
        p.lastSeenAt = now;
        this.dirtyPlayers = true;
      }
    }

    const remaining = this.ctx.getWebSockets().filter((s) => s !== ws);
    if (remaining.length === 0) {
      this.lastSimAt = now;
      this.flushCheckpoint(now);
      await this.ctx.storage.deleteAlarm();
    } else if (att?.playerId) {
      const players = this.serializePlayers();
      for (const other of remaining) {
        const oAtt = other.deserializeAttachment();
        this.sendToSocket(other, {
          type: "players_update",
          serverTime: now,
          players,
          self: this.serializeSelf(oAtt?.playerId || null),
        });
      }
    }
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws);
  }

  handleJoin(ws, msg, now) {
    const cleanName = sanitizeUsername(msg.username);
    if (!cleanName) {
      this.sendToSocket(ws, { type: "join_error", message: "Pick a username (1–18 characters) before entering." });
      return;
    }

    const nameLower = cleanName.toLowerCase();
    const token = typeof msg.token === "string" && msg.token.length >= 16 ? msg.token : null;
    const requestedColor = sanitizeColorId(msg.colorId);
    const tokenPid = token ? this.playersByToken.get(token) : null;
    const namePid = this.playersByNameLower.get(nameLower) || null;

    let player = null;
    let spawnOp = null;

    if (tokenPid && this.players.has(tokenPid)) {
      player = this.players.get(tokenPid);
      if (namePid && namePid !== player.id) {
        this.sendToSocket(ws, { type: "join_error", message: `"${cleanName}" is already claimed by another player.` });
        return;
      }
      if (player.nameLower !== nameLower) {
        this.playersByNameLower.delete(player.nameLower);
        player.name = cleanName;
        player.nameLower = nameLower;
        this.playersByNameLower.set(nameLower, player.id);
      }
      if (requestedColor) player.colorId = requestedColor;
      player.lastSeenAt = now;

      this.ctx.storage.transactionSync(() => {
        if (this.countPlayerStructures(player.id) === 0) {
          player.stars = Math.max(player.stars, STARTING_STARS);
          spawnOp = this.spawnStarterOutpost(player, now);
          this.persistStructure(spawnOp);
        } else {
          recomputePlayerCapital(this, player.id, player.capitalId, false);
        }
        this.persistPlayer(player);
        this.persistMeta();
      });
    } else {
      if (namePid) {
        const holder = this.players.get(namePid);
        const holderDefunct =
          holder &&
          !this.getOnlinePlayerIds().has(namePid) &&
          this.countPlayerStructures(namePid) === 0 &&
          this.countPlayerUnits(namePid) === 0 &&
          now - holder.lastSeenAt > 10 * 60 * 1000;

        if (holderDefunct) {
          this.ctx.storage.transactionSync(() => {
            this.players.delete(namePid);
            this.playersByToken.delete(holder.token);
            this.playersByNameLower.delete(holder.nameLower);
            this.ctx.storage.sql.exec("DELETE FROM players WHERE id = ?", namePid);
          });
        } else {
          this.sendToSocket(ws, {
            type: "join_error",
            message: `"${cleanName}" is already active on this server. Pick another name!`,
          });
          return;
        }
      }

      player = {
        id: "p_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12),
        token: crypto.randomUUID(),
        name: cleanName,
        nameLower,
        colorId: this.pickAvailableColor(requestedColor),
        stars: STARTING_STARS,
        starProgress: 0,
        cavalryUnlocked: false,
        capitalId: null,
        joinedAt: now,
        lastSeenAt: now,
      };

      this.ctx.storage.transactionSync(() => {
        this.players.set(player.id, player);
        this.playersByToken.set(player.token, player.id);
        this.playersByNameLower.set(player.nameLower, player.id);
        spawnOp = this.spawnStarterOutpost(player, now);
        this.persistStructure(spawnOp);
        this.persistPlayer(player);
        this.persistMeta();
      });
    }

    if (spawnOp) {
      rebuildTerritory(this);
      const c = structureCenter(spawnOp);
      this.emitEvent({ kind: "shockwave", cx: c.cx, cy: c.cy, startR: 0.5, expandR: 1.5, color: COLOR_THEMES[player.colorId].rgb });
      this.emitEvent({ kind: "float", wx: c.cx, wy: c.cy - 0.5, text: `${player.name} JOINED`, color: COLOR_THEMES[player.colorId].light });
    }

    const prevAtt = ws.deserializeAttachment() || {};
    ws.serializeAttachment({ ...prevAtt, playerId: player.id });

    let focusX = 0.5;
    let focusY = 0.5;
    const cap = player.capitalId !== null ? this.structuresById.get(player.capitalId) : null;
    if (cap) {
      const c = structureCenter(cap);
      focusX = c.cx;
      focusY = c.cy;
    }

    this.sendToSocket(ws, {
      type: "joined",
      playerId: player.id,
      token: player.token,
      name: player.name,
      colorId: player.colorId,
      focusX,
      focusY,
      self: this.serializeSelf(player.id),
    });

    this.broadcastWorldPatch(now, spawnOp ? { cx: spawnOp.x, cy: spawnOp.y } : null);
  }

  handleLeave(ws, now) {
    const att = ws.deserializeAttachment();
    if (!att?.playerId) return;
    const p = this.players.get(att.playerId);
    if (p) {
      p.lastSeenAt = now;
      this.persistPlayer(p);
    }
    ws.serializeAttachment({ ...att, playerId: null });
    this.sendToSocket(ws, { type: "left" });

    const players = this.serializePlayers();
    for (const sock of this.ctx.getWebSockets()) {
      const sAtt = sock.deserializeAttachment();
      this.sendToSocket(sock, {
        type: "players_update",
        serverTime: now,
        players,
        self: this.serializeSelf(sAtt?.playerId || null),
      });
    }
  }

  handleRespawn(ws, now) {
    const att = ws.deserializeAttachment();
    if (!att?.playerId) return;
    const player = this.players.get(att.playerId);
    if (!player || this.countPlayerStructures(player.id) > 0) return;

    let spawnOp = null;
    this.ctx.storage.transactionSync(() => {
      player.stars = Math.max(player.stars, STARTING_STARS);
      player.starProgress = 0;
      player.lastSeenAt = now;
      spawnOp = this.spawnStarterOutpost(player, now);
      this.persistStructure(spawnOp);
      this.persistPlayer(player);
      this.persistMeta();
    });

    rebuildTerritory(this);
    const c = structureCenter(spawnOp);
    this.emitEvent({ kind: "shockwave", cx: c.cx, cy: c.cy, startR: 0.5, expandR: 1.5, color: COLOR_THEMES[player.colorId].rgb });
    this.emitEvent({ kind: "float", wx: c.cx, wy: c.cy - 0.5, text: `${player.name} RESPAWNED`, color: COLOR_THEMES[player.colorId].light });
    this.sendToSocket(ws, { type: "focus", wx: c.cx, wy: c.cy });
    this.broadcastWorldPatch(now, { cx: spawnOp.x, cy: spawnOp.y });
  }

  handleBuild(ws, msg, now) {
    const att = ws.deserializeAttachment();
    if (!att?.playerId) return;
    const player = this.players.get(att.playerId);
    if (!player) return;

    const item = msg.item;
    if (item !== "outpost" && item !== "fort" && item !== "castle") return;
    const bx = msg.x;
    const by = msg.y;
    if (!isValidTileCoord(bx) || !isValidTileCoord(by)) return;

    const catalogItem = CATALOG[item];
    if (player.stars < catalogItem.cost) {
      this.sendToSocket(ws, { type: "error", message: `NEED ${catalogItem.cost}★`, wx: bx + 0.5, wy: by + 0.5 });
      return;
    }
    if (this.countPlayerStructures(player.id) >= MAX_STRUCTURES_PER_PLAYER) {
      this.sendToSocket(ws, { type: "error", message: "STRUCTURE CAP REACHED", wx: bx + 0.5, wy: by + 0.5 });
      return;
    }
    const check = this.canPlaceFootprint(player.id, bx, by, catalogItem.size);
    if (!check.ok) {
      this.sendToSocket(ws, { type: "error", message: check.reason, wx: bx + catalogItem.size * 0.5, wy: by + catalogItem.size * 0.5 });
      return;
    }

    let touchesPlayer = false;
    if (item === "outpost") {
      for (let dy = -2; dy <= 2 && !touchesPlayer; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (Math.abs(dx) === 2 && Math.abs(dy) === 2) continue;
          if (this.getTerritoryOwner(bx + dx, by + dy) === player.id) {
            touchesPlayer = true;
            break;
          }
        }
      }
    }

    const maxHp = item === "castle" ? CASTLE_MAX_HP[1] : item === "fort" ? FORT_MAX_HP[1] : OUTPOST_MAX_HP[1];
    const wasLocked = !player.cavalryUnlocked;
    const struct = {
      id: this.nextEntityId++,
      kind: item,
      key: tileKey(bx, by),
      ownerId: player.id,
      x: bx,
      y: by,
      level: 1,
      hp: maxHp,
      maxHp,
      claimOrder: this.nextEntityId++,
      createdAt: now,
      upgradedAt: 0,
    };

    this.ctx.storage.transactionSync(() => {
      player.stars -= catalogItem.cost;
      player.lastSeenAt = now;
      if (item === "castle") player.cavalryUnlocked = true;
      this.indexStructure(struct);
      recomputePlayerCapital(this, player.id, null, false);
      this.persistStructure(struct);
      this.persistPlayer(player);
      this.persistMeta();
    });

    rebuildTerritory(this);
    const c = structureCenter(struct);
    const ic = structureInfluenceCenter(struct);
    const theme = COLOR_THEMES[player.colorId];

    this.emitEvent({ kind: "star_spend", ownerId: player.id, amount: catalogItem.cost });
    if (item === "castle") {
      this.emitEvent({ kind: "shockwave", cx: c.cx, cy: c.cy, startR: 1.5, expandR: 3.2, color: "255, 224, 130" });
      this.emitEvent({ kind: "shockwave", cx: c.cx, cy: c.cy, startR: 1.1, expandR: 2.3, color: theme.rgb });
      this.emitEvent({ kind: "float", wx: c.cx, wy: c.cy - 0.6, text: wasLocked ? "CASTLE! CAVALRY UNLOCKED!" : "CASTLE BUILT!", color: "#ffe484" });
    } else if (item === "fort") {
      this.emitEvent({ kind: "shockwave", cx: c.cx, cy: c.cy, startR: 1.0, expandR: 2.2, color: theme.rgb });
      this.emitEvent({ kind: "float", wx: c.cx, wy: c.cy - 0.4, text: "FORT BUILT!", color: theme.light });
    } else {
      this.emitEvent({ kind: "shockwave", cx: c.cx, cy: c.cy, startR: 0.5, expandR: 1.15, color: theme.rgb });
      if (touchesPlayer) this.emitEvent({ kind: "float", wx: c.cx, wy: c.cy - 0.2, text: "MERGED", color: theme.light });
    }

    this.broadcastWorldPatch(now, { cx: ic.cx, cy: ic.cy });
  }

  handleSpawnUnit(ws, msg, now) {
    const att = ws.deserializeAttachment();
    if (!att?.playerId) return;
    const player = this.players.get(att.playerId);
    if (!player) return;

    const unitType = msg.unitType;
    if (unitType !== "troop" && unitType !== "cavalry") return;
    const wx = msg.wx;
    const wy = msg.wy;
    if (!isValidWorldCoord(wx) || !isValidWorldCoord(wy)) return;

    if (unitType === "cavalry" && !player.cavalryUnlocked) {
      this.sendToSocket(ws, { type: "error", message: "BUILD A CASTLE FIRST", wx, wy });
      return;
    }
    const cost = CATALOG[unitType].cost;
    if (player.stars < cost) {
      this.sendToSocket(ws, { type: "error", message: `NEED ${cost}★`, wx, wy });
      return;
    }
    if (this.countPlayerUnits(player.id) >= MAX_UNITS_PER_PLAYER || this.units.size >= MAX_GLOBAL_UNITS) {
      this.sendToSocket(ws, { type: "error", message: "ARMY CAP REACHED", wx, wy });
      return;
    }
    const ownerAtTile = this.getTerritoryOwner(Math.floor(wx), Math.floor(wy));
    if (ownerAtTile && ownerAtTile !== player.id) {
      this.sendToSocket(ws, { type: "error", message: "RIVAL TERRITORY", wx, wy });
      return;
    }

    const isCav = unitType === "cavalry";
    const anchor = findNearestAnchor(this, player.id, wx, wy);
    const unit = {
      id: this.nextEntityId++,
      ownerId: player.id,
      unitType,
      wx,
      wy,
      vx: 0,
      vy: 0,
      facing: Math.random() < 0.5 ? 1 : -1,
      hp: isCav ? 16 : 10,
      maxHp: isCav ? 16 : 10,
      atk: isCav ? 4.5 : 3.0,
      chargeReady: isCav,
      homeX: anchor ? anchor.x : wx,
      homeY: anchor ? anchor.y : wy,
      homeRadius: anchor ? anchor.radius + (isCav ? 1.8 : 0) : isCav ? 5.2 : 3.2,
      detectRadius: anchor ? anchor.detectRadius + (isCav ? 2.2 : 0) : isCav ? 9.5 : 6.5,
      goalX: null,
      goalY: null,
      pauseUntil: now + 300,
      targetId: null,
      nextAttackAt: now + 450,
      nextHealAt: now + 3500,
      createdAt: now,
    };

    this.ctx.storage.transactionSync(() => {
      player.stars -= cost;
      player.lastSeenAt = now;
      this.units.set(unit.id, unit);
      this.persistUnit(unit);
      this.persistPlayer(player);
      this.persistMeta();
    });

    this.emitEvent({ kind: "star_spend", ownerId: player.id, amount: cost });
    this.broadcastTick(now, []);
  }

  handleUpgrade(ws, msg, now) {
    const att = ws.deserializeAttachment();
    if (!att?.playerId) return;
    const player = this.players.get(att.playerId);
    if (!player || typeof msg.key !== "string") return;

    const map =
      msg.kind === "outpost"
        ? { struct: this.outposts.get(msg.key), costs: OUTPOST_UPGRADE_COSTS, hps: OUTPOST_MAX_HP, label: "OUTPOST" }
        : msg.kind === "fort"
        ? { struct: this.forts.get(msg.key), costs: FORT_UPGRADE_COSTS, hps: FORT_MAX_HP, label: "FORT" }
        : msg.kind === "castle"
        ? { struct: this.castles.get(msg.key), costs: CASTLE_UPGRADE_COSTS, hps: CASTLE_MAX_HP, label: "CASTLE" }
        : null;
    if (!map || !map.struct || map.struct.ownerId !== player.id) return;

    const struct = map.struct;
    const cost = map.costs[struct.level];
    if (!cost || player.stars < cost) {
      const c = structureCenter(struct);
      this.sendToSocket(ws, { type: "error", message: cost ? `NEED ${cost}★` : "MAX LEVEL", wx: c.cx, wy: c.cy });
      return;
    }

    this.ctx.storage.transactionSync(() => {
      player.stars -= cost;
      player.lastSeenAt = now;
      struct.level += 1;
      const gain = map.hps[struct.level] - struct.maxHp;
      struct.maxHp = map.hps[struct.level];
      struct.hp = Math.min(struct.maxHp, struct.hp + gain);
      struct.upgradedAt = now;
      this.persistStructure(struct);
      this.persistPlayer(player);
    });

    const c = structureCenter(struct);
    const startR = msg.kind === "castle" ? 1.5 : msg.kind === "fort" ? 1.0 : 0.5;
    const expandR = msg.kind === "castle" ? 2.0 : msg.kind === "fort" ? 1.4 : 0.9;
    this.emitEvent({ kind: "star_spend", ownerId: player.id, amount: cost });
    this.emitEvent({ kind: "shockwave", cx: c.cx, cy: c.cy, startR, expandR, color: "255, 224, 130" });
    this.emitEvent({ kind: "float", wx: c.cx, wy: c.cy - 0.35, text: `${map.label} LV.${struct.level}`, color: "#ffe484" });
    this.broadcastWorldPatch(now);
  }

  isValidPlayerCastle3x3(playerId, cbx, cby) {
    const seenFortKeys = new Set();
    for (let dy = 0; dy < 3; dy++) {
      for (let dx = 0; dx < 3; dx++) {
        const k = tileKey(cbx + dx, cby + dy);
        const op = this.outposts.get(k);
        if (op && op.ownerId === playerId) continue;
        const fk = this.fortTiles.get(k);
        if (fk) {
          const fort = this.forts.get(fk);
          if (fort && fort.ownerId === playerId && fort.x >= cbx && fort.x + 1 <= cbx + 2 && fort.y >= cby && fort.y + 1 <= cby + 2) {
            seenFortKeys.add(fk);
            continue;
          }
        }
        return false;
      }
    }
    return seenFortKeys.size <= 1;
  }

  handleCombine(ws, msg, now) {
    const att = ws.deserializeAttachment();
    if (!att?.playerId) return;
    const player = this.players.get(att.playerId);
    if (!player) return;

    const { target, bx, by } = msg;
    if (!isValidTileCoord(bx) || !isValidTileCoord(by)) return;
    const theme = COLOR_THEMES[player.colorId];

    if (target === "fort") {
      const ops = [];
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const op = this.outposts.get(tileKey(bx + dx, by + dy));
          if (!op || op.ownerId !== player.id) return;
          ops.push(op);
        }
      }

      let levelSum = 0;
      let includedCapital = false;
      for (const op of ops) {
        levelSum += op.level;
        if (op.id === player.capitalId) includedCapital = true;
      }
      const startLevel = levelSum >= 8 ? 2 : 1;
      const maxHp = FORT_MAX_HP[startLevel];
      const fort = {
        id: this.nextEntityId++,
        kind: "fort",
        key: tileKey(bx, by),
        ownerId: player.id,
        x: bx,
        y: by,
        level: startLevel,
        hp: maxHp,
        maxHp,
        claimOrder: this.nextEntityId++,
        createdAt: now,
        upgradedAt: now,
      };

      this.ctx.storage.transactionSync(() => {
        for (const op of ops) {
          this.unindexStructure(op);
          this.deleteStructureRow(op.id);
        }
        this.indexStructure(fort);
        recomputePlayerCapital(this, player.id, includedCapital ? fort.id : null, false);
        player.lastSeenAt = now;
        this.persistStructure(fort);
        this.persistPlayer(player);
        this.persistMeta();
      });

      rebuildTerritory(this);
      this.emitEvent({ kind: "shockwave", cx: bx + 1, cy: by + 1, startR: 1.0, expandR: 2.2, color: "255, 224, 130" });
      this.emitEvent({ kind: "shockwave", cx: bx + 1, cy: by + 1, startR: 0.8, expandR: 1.6, color: theme.rgb });
      this.emitEvent({ kind: "float", wx: bx + 1, wy: by + 0.5, text: "FORT BUILT!", color: "#ffe484" });
      this.broadcastWorldPatch(now, { cx: bx + 0.5, cy: by + 0.5 });
      return;
    }

    if (target === "castle") {
      if (!this.isValidPlayerCastle3x3(player.id, bx, by)) return;
      const ops = [];
      let containedFort = null;
      for (let dy = 0; dy < 3; dy++) {
        for (let dx = 0; dx < 3; dx++) {
          const k = tileKey(bx + dx, by + dy);
          const op = this.outposts.get(k);
          if (op && op.ownerId === player.id) ops.push(op);
          else if (this.fortTiles.has(k)) containedFort = this.forts.get(this.fortTiles.get(k));
        }
      }

      let levelCredit = 0;
      let includedCapital = false;
      for (const op of ops) {
        levelCredit += op.level;
        if (op.id === player.capitalId) includedCapital = true;
      }
      if (containedFort) {
        levelCredit += containedFort.level * 5;
        if (containedFort.id === player.capitalId) includedCapital = true;
      }

      const startLevel = levelCredit >= 15 ? 2 : 1;
      const wasLocked = !player.cavalryUnlocked;
      const maxHp = CASTLE_MAX_HP[startLevel];
      const castle = {
        id: this.nextEntityId++,
        kind: "castle",
        key: tileKey(bx, by),
        ownerId: player.id,
        x: bx,
        y: by,
        level: startLevel,
        hp: maxHp,
        maxHp,
        claimOrder: this.nextEntityId++,
        createdAt: now,
        upgradedAt: now,
      };

      this.ctx.storage.transactionSync(() => {
        for (const op of ops) {
          this.unindexStructure(op);
          this.deleteStructureRow(op.id);
        }
        if (containedFort) {
          this.unindexStructure(containedFort);
          this.deleteStructureRow(containedFort.id);
        }
        player.cavalryUnlocked = true;
        player.lastSeenAt = now;
        this.indexStructure(castle);
        recomputePlayerCapital(this, player.id, includedCapital ? castle.id : null, false);
        this.persistStructure(castle);
        this.persistPlayer(player);
        this.persistMeta();
      });

      rebuildTerritory(this);
      this.emitEvent({ kind: "shockwave", cx: bx + 1.5, cy: by + 1.5, startR: 1.5, expandR: 3.2, color: "255, 224, 130" });
      this.emitEvent({ kind: "shockwave", cx: bx + 1.5, cy: by + 1.5, startR: 1.2, expandR: 2.5, color: "182, 120, 255" });
      this.emitEvent({ kind: "shockwave", cx: bx + 1.5, cy: by + 1.5, startR: 1.0, expandR: 1.9, color: theme.rgb });
      this.emitEvent({
        kind: "float",
        wx: bx + 1.5,
        wy: by + 0.7,
        text: wasLocked ? "CASTLE! CAVALRY UNLOCKED!" : "CASTLE BUILT!",
        color: "#ffe484",
      });
      this.broadcastWorldPatch(now, { cx: bx + 1.0, cy: by + 1.0 });
    }
  }

  async alarm() {
    const now = Date.now();
    const sockets = this.ctx.getWebSockets();
    if (sockets.length === 0) {
      this.lastSimAt = now;
      this.flushCheckpoint(now);
      return;
    }

    try {
      const dtMs = Math.min(250, Math.max(16, now - this.lastSimAt));
      this.lastSimAt = now;
      const { structureDestroyed, hpUpdates } = stepSimulation(this, dtMs, now);
      if (structureDestroyed) this.broadcastWorldPatch(now);
      else this.broadcastTick(now, hpUpdates);

      if (now - this.lastCheckpointAt >= CHECKPOINT_INTERVAL_MS && (this.dirtyUnits || this.dirtyPlayers)) {
        this.flushCheckpoint(now);
      }
    } catch (err) {
      console.error(JSON.stringify({ message: "alarm_tick_error", error: err instanceof Error ? err.message : String(err) }));
    }

    if (this.ctx.getWebSockets().length > 0) {
      await this.ctx.storage.setAlarm(Date.now() + (this.units.size > 0 ? TICK_ACTIVE_MS : TICK_IDLE_MS));
    }
  }
}
