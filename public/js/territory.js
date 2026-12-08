// Procedural metaball territory field, placement validation & 2x2 / 3x3 formation detection
import { CATALOG, INFLUENCE_POWER, INFLUENCE_RADIUS, getTheme, numKey, tileKey } from "./config.js";

export function influenceValue(dx, dy, radius) {
  return Math.pow(radius / Math.max(0.35, Math.hypot(dx, dy)), INFLUENCE_POWER);
}

export function getOwnerTheme(state, ownerId) {
  const p = state.players.get(ownerId);
  return getTheme(p ? p.colorId : "azure");
}

export function getAllInfluenceSources(state, extraSource = null) {
  const sources = [];
  for (const op of state.outposts.values()) {
    sources.push({ ownerId: op.ownerId, cx: op.x, cy: op.y, radius: INFLUENCE_RADIUS.outpost, order: op.claimOrder });
  }
  for (const fort of state.forts.values()) {
    sources.push({ ownerId: fort.ownerId, cx: fort.x + 0.5, cy: fort.y + 0.5, radius: INFLUENCE_RADIUS.fort, order: fort.claimOrder });
  }
  for (const castle of state.castles.values()) {
    sources.push({ ownerId: castle.ownerId, cx: castle.x + 1.0, cy: castle.y + 1.0, radius: INFLUENCE_RADIUS.castle, order: castle.claimOrder });
  }
  if (extraSource) sources.push(extraSource);
  return sources;
}

export function isTileBlockedForStructure(state, tx, ty) {
  const k = tileKey(tx, ty);
  return state.outposts.has(k) || state.fortTiles.has(k) || state.castleTiles.has(k);
}

export function canPlaceMyFootprint(state, bx, by, size) {
  if (!state.myPlayerId) return false;
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      const tx = bx + dx;
      const ty = by + dy;
      if (isTileBlockedForStructure(state, tx, ty)) return false;
      const owner = state.territoryTiles.get(tileKey(tx, ty))?.ownerId;
      if (owner && owner !== state.myPlayerId) return false;
    }
  }
  return true;
}

export function computePreviewClaimTiles(state, kind, bx, by) {
  const radius = INFLUENCE_RADIUS[kind];
  const size = CATALOG[kind].size;
  const cx = bx + (size - 1) * 0.5;
  const cy = by + (size - 1) * 0.5;
  const sources = getAllInfluenceSources(state, {
    ownerId: state.myPlayerId,
    cx,
    cy,
    radius,
    order: 999999999,
  });
  const reach = Math.ceil(radius * 2.2);
  const previewSet = new Set();

  for (let ty = Math.floor(cy - reach); ty <= Math.ceil(cy + reach); ty++) {
    for (let tx = Math.floor(cx - reach); tx <= Math.ceil(cx + reach); tx++) {
      let mySum = 0;
      let rivalMax = 0;
      const rivalSums = new Map();
      for (const s of sources) {
        const d = Math.hypot(tx - s.cx, ty - s.cy);
        if (d > s.radius * 2.45) continue;
        const v = influenceValue(tx - s.cx, ty - s.cy, s.radius);
        if (s.ownerId === state.myPlayerId) mySum += v;
        else rivalSums.set(s.ownerId, (rivalSums.get(s.ownerId) || 0) + v);
      }
      for (const rv of rivalSums.values()) if (rv > rivalMax) rivalMax = rv;
      if (mySum >= 1.0 && mySum > rivalMax) {
        if (state.territoryTiles.get(tileKey(tx, ty))?.ownerId !== state.myPlayerId) {
          previewSet.add(tileKey(tx, ty));
        }
      }
    }
  }
  return previewSet;
}

export function findMySquareContaining(state, tx, ty, size) {
  if (!state.myPlayerId) return null;
  for (let by = ty - size + 1; by <= ty; by++) {
    for (let bx = tx - size + 1; bx <= tx; bx++) {
      let ok = true;
      for (let dy = 0; dy < size && ok; dy++) {
        for (let dx = 0; dx < size; dx++) {
          if (state.outposts.get(tileKey(bx + dx, by + dy))?.ownerId !== state.myPlayerId) {
            ok = false;
            break;
          }
        }
      }
      if (ok) return { bx, by };
    }
  }
  return null;
}

export function isValidMyCastle3x3(state, cbx, cby) {
  if (!state.myPlayerId) return false;
  const seenFortKeys = new Set();
  for (let dy = 0; dy < 3; dy++) {
    for (let dx = 0; dx < 3; dx++) {
      const k = tileKey(cbx + dx, cby + dy);
      const op = state.outposts.get(k);
      if (op && op.ownerId === state.myPlayerId) continue;
      const fk = state.fortTiles.get(k);
      if (fk) {
        const fort = state.forts.get(fk);
        if (
          fort &&
          fort.ownerId === state.myPlayerId &&
          fort.x >= cbx && fort.x + 1 <= cbx + 2 &&
          fort.y >= cby && fort.y + 1 <= cby + 2
        ) {
          seenFortKeys.add(fk);
          continue;
        }
      }
      return false;
    }
  }
  return seenFortKeys.size <= 1;
}

export function findMyCastle3x3Containing(state, tx, ty) {
  for (let cby = ty - 2; cby <= ty; cby++) {
    for (let cbx = tx - 2; cbx <= tx; cbx++) {
      if (isValidMyCastle3x3(state, cbx, cby)) return { bx: cbx, by: cby };
    }
  }
  return null;
}

export function findMyCastle3x3ForFort(state, fort) {
  for (const [cbx, cby] of [
    [fort.x - 1, fort.y - 1],
    [fort.x, fort.y - 1],
    [fort.x - 1, fort.y],
    [fort.x, fort.y],
  ]) {
    if (isValidMyCastle3x3(state, cbx, cby)) return { bx: cbx, by: cby };
  }
  return null;
}

export function getAllMyFort2x2Squares(state) {
  if (!state.myPlayerId) return [];
  const squares = [];
  for (const op of state.outposts.values()) {
    if (op.ownerId !== state.myPlayerId) continue;
    const { x: bx, y: by } = op;
    if (
      state.outposts.get(tileKey(bx + 1, by))?.ownerId === state.myPlayerId &&
      state.outposts.get(tileKey(bx, by + 1))?.ownerId === state.myPlayerId &&
      state.outposts.get(tileKey(bx + 1, by + 1))?.ownerId === state.myPlayerId
    ) {
      squares.push({ bx, by });
    }
  }
  return squares;
}

export function getAllMyCastle3x3Squares(state) {
  if (!state.myPlayerId) return [];
  const found = new Map();
  for (const op of state.outposts.values()) {
    if (op.ownerId !== state.myPlayerId) continue;
    const key = tileKey(op.x, op.y);
    if (!found.has(key) && isValidMyCastle3x3(state, op.x, op.y)) found.set(key, { bx: op.x, by: op.y });
  }
  for (const fort of state.forts.values()) {
    if (fort.ownerId !== state.myPlayerId) continue;
    for (const [cbx, cby] of [
      [fort.x - 1, fort.y - 1],
      [fort.x, fort.y - 1],
      [fort.x - 1, fort.y],
      [fort.x, fort.y],
    ]) {
      const key = tileKey(cbx, cby);
      if (!found.has(key) && isValidMyCastle3x3(state, cbx, cby)) found.set(key, { bx: cbx, by: cby });
    }
  }
  return Array.from(found.values());
}

export function rebuildTerritory(state, now, pulseSource = null) {
  const prev = new Map(state.territoryTiles);
  state.territoryTiles.clear();

  const sources = getAllInfluenceSources(state);
  const tileScores = new Map();

  for (const src of sources) {
    const reach = Math.ceil(src.radius * 2.45);
    for (let ty = Math.floor(src.cy - reach); ty <= Math.ceil(src.cy + reach); ty++) {
      for (let tx = Math.floor(src.cx - reach); tx <= Math.ceil(src.cx + reach); tx++) {
        const val = influenceValue(tx - src.cx, ty - src.cy, src.radius);
        if (val < 0.08) continue;
        const nk = numKey(tx, ty);
        let entry = tileScores.get(nk);
        if (!entry) {
          entry = { tx, ty, byOwner: new Map() };
          tileScores.set(nk, entry);
        }
        const cur = entry.byOwner.get(src.ownerId);
        if (cur) {
          cur.sum += val;
          if (src.order < cur.minOrder) cur.minOrder = src.order;
        } else {
          entry.byOwner.set(src.ownerId, { sum: val, minOrder: src.order });
        }
      }
    }
  }

  const byNum = new Map();
  for (const entry of tileScores.values()) {
    let bestOwner = null;
    let bestSum = 0;
    let bestOrder = Infinity;
    for (const [ownerId, data] of entry.byOwner.entries()) {
      if (data.sum < 1.0) continue;
      if (
        data.sum > bestSum + 0.0001 ||
        (Math.abs(data.sum - bestSum) <= 0.0001 && data.minOrder < bestOrder)
      ) {
        bestSum = data.sum;
        bestOwner = ownerId;
        bestOrder = data.minOrder;
      }
    }
    if (!bestOwner) continue;
    const k = tileKey(entry.tx, entry.ty);
    const old = prev.get(k);
    const keepOld = old && old.ownerId === bestOwner;
    const dist = pulseSource
      ? Math.round(Math.hypot(entry.tx - pulseSource.cx, entry.ty - pulseSource.cy))
      : 0;
    const tileObj = {
      tx: entry.tx,
      ty: entry.ty,
      ownerId: bestOwner,
      fac: getOwnerTheme(state, bestOwner),
      isCore: state.outposts.has(k) || state.fortTiles.has(k) || state.castleTiles.has(k),
      claimedAt: keepOld ? old.claimedAt : pulseSource ? now : now - 1000,
      rippleDist: keepOld ? old.rippleDist : dist,
      rightTile: null,
      bottomTile: null,
      borderMask: 0,
      cornerMask: 0,
    };
    state.territoryTiles.set(k, tileObj);
    byNum.set(numKey(entry.tx, entry.ty), tileObj);
  }

  const ensureTile = (tx, ty, ownerId) => {
    const k = tileKey(tx, ty);
    const nk = numKey(tx, ty);
    const cur = byNum.get(nk);
    if (!cur || cur.ownerId !== ownerId) {
      const tileObj = {
        tx, ty, ownerId,
        fac: getOwnerTheme(state, ownerId),
        isCore: true,
        claimedAt: pulseSource ? now : now - 1000,
        rippleDist: 0,
        rightTile: null, bottomTile: null, borderMask: 0, cornerMask: 0,
      };
      state.territoryTiles.set(k, tileObj);
      byNum.set(nk, tileObj);
    } else {
      cur.isCore = true;
    }
  };

  for (const op of state.outposts.values()) ensureTile(op.x, op.y, op.ownerId);
  for (const fort of state.forts.values()) {
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) ensureTile(fort.x + dx, fort.y + dy, fort.ownerId);
  }
  for (const castle of state.castles.values()) {
    for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) ensureTile(castle.x + dx, castle.y + dy, castle.ownerId);
  }

  state.bakedTerritoryTiles = [];
  state.bakedBorderTiles = [];

  for (const tile of byNum.values()) {
    const nTile = byNum.get(numKey(tile.tx, tile.ty - 1));
    const sTile = byNum.get(numKey(tile.tx, tile.ty + 1));
    const wTile = byNum.get(numKey(tile.tx - 1, tile.ty));
    const eTile = byNum.get(numKey(tile.tx + 1, tile.ty));

    const sameN = nTile?.ownerId === tile.ownerId;
    const sameS = sTile?.ownerId === tile.ownerId;
    const sameW = wTile?.ownerId === tile.ownerId;
    const sameE = eTile?.ownerId === tile.ownerId;

    tile.rightTile = sameE ? eTile : null;
    tile.bottomTile = sameS ? sTile : null;

    let bMask = 0;
    if (!sameN) bMask |= 1;
    if (!sameS) bMask |= 2;
    if (!sameW) bMask |= 4;
    if (!sameE) bMask |= 8;
    tile.borderMask = bMask;

    let cMask = 0;
    if (!sameN && !sameW) cMask |= 1;
    if (!sameN && !sameE) cMask |= 2;
    if (!sameS && !sameE) cMask |= 4;
    if (!sameS && !sameW) cMask |= 8;
    tile.cornerMask = cMask;

    state.bakedTerritoryTiles.push(tile);
    if (bMask !== 0) state.bakedBorderTiles.push(tile);
  }

  state.cachedReady2 = getAllMyFort2x2Squares(state);
  state.cachedReady3 = getAllMyCastle3x3Squares(state);
  state.territoryVersion++;
  state.cachedPreview.sig = "";
}
