import {
  CASTLE_BOUNTY,
  CATALOG,
  COLOR_THEMES,
  FORT_BOUNTY,
  INFLUENCE_RADIUS,
  KILL_STAR_REWARD,
  OUTPOST_BOUNTY,
  SPATIAL_BUCKET,
  influenceValue,
  numKey,
  structureCenter,
  structureInfluenceCenter,
  structureTier,
} from "./shared.js";

export const OFFLINE_STAR_CAP = 200;

export function recomputePlayerCapital(room, playerId, preferredId = null, persist = true) {
  const player = room.players.get(playerId);
  if (!player) return null;

  const owned = [];
  for (const s of room.structuresById.values()) {
    if (s.ownerId === playerId) owned.push(s);
  }

  if (owned.length === 0) {
    if (player.capitalId !== null) {
      player.capitalId = null;
      if (persist) room.persistPlayer(player);
    }
    return null;
  }

  let maxTier = 1;
  let sumX = 0;
  let sumY = 0;
  for (const s of owned) {
    const t = structureTier(s.kind);
    if (t > maxTier) maxTier = t;
    const c = structureCenter(s);
    sumX += c.cx;
    sumY += c.cy;
  }
  const avgX = sumX / owned.length;
  const avgY = sumY / owned.length;
  const topTier = owned.filter((s) => structureTier(s.kind) === maxTier);

  let chosen = null;
  if (preferredId !== null) chosen = topTier.find((s) => s.id === preferredId) || null;
  if (!chosen && player.capitalId !== null) {
    chosen = topTier.find((s) => s.id === player.capitalId) || null;
  }
  if (!chosen) {
    let bestDist = Infinity;
    for (const s of topTier) {
      const c = structureCenter(s);
      const d = Math.hypot(c.cx - avgX, c.cy - avgY);
      if (d < bestDist - 0.001 || (Math.abs(d - bestDist) <= 0.001 && (!chosen || s.id < chosen.id))) {
        bestDist = d;
        chosen = s;
      }
    }
  }

  const nextId = chosen ? chosen.id : null;
  if (player.capitalId !== nextId) {
    player.capitalId = nextId;
    if (persist) room.persistPlayer(player);
  }
  return nextId;
}

export function rebuildTerritory(room) {
  room.territoryByNum.clear();
  room.territoryCounts.clear();

  const tileScores = new Map();
  for (const s of room.structuresById.values()) {
    const { cx, cy } = structureInfluenceCenter(s);
    const radius = INFLUENCE_RADIUS[s.kind];
    const reach = Math.ceil(radius * 2.45);
    const minTx = Math.floor(cx - reach);
    const maxTx = Math.ceil(cx + reach);
    const minTy = Math.floor(cy - reach);
    const maxTy = Math.ceil(cy + reach);

    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        const val = influenceValue(tx - cx, ty - cy, radius);
        if (val < 0.08) continue;
        const nk = numKey(tx, ty);
        let entry = tileScores.get(nk);
        if (!entry) {
          entry = new Map();
          tileScores.set(nk, entry);
        }
        const cur = entry.get(s.ownerId);
        if (cur) {
          cur.sum += val;
          if (s.claimOrder < cur.minOrder) cur.minOrder = s.claimOrder;
        } else {
          entry.set(s.ownerId, { sum: val, minOrder: s.claimOrder });
        }
      }
    }
  }

  for (const [nk, byOwner] of tileScores.entries()) {
    let bestOwner = null;
    let bestSum = 0;
    let bestOrder = Infinity;
    for (const [ownerId, data] of byOwner.entries()) {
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
    if (bestOwner) room.territoryByNum.set(nk, bestOwner);
  }

  for (const s of room.structuresById.values()) {
    const sz = CATALOG[s.kind].size;
    for (let dy = 0; dy < sz; dy++) {
      for (let dx = 0; dx < sz; dx++) {
        room.territoryByNum.set(numKey(s.x + dx, s.y + dy), s.ownerId);
      }
    }
  }

  for (const ownerId of room.territoryByNum.values()) {
    room.territoryCounts.set(ownerId, (room.territoryCounts.get(ownerId) || 0) + 1);
  }
}

export function findFairSpawnTile(room) {
  if (room.structuresById.size === 0) return { tx: 0, ty: 0 };

  let sumX = 0;
  let sumY = 0;
  for (const s of room.structuresById.values()) {
    const c = structureCenter(s);
    sumX += c.cx;
    sumY += c.cy;
  }
  const baseCx = Math.round(sumX / room.structuresById.size);
  const baseCy = Math.round(sumY / room.structuresById.size);

  const isSpotClear = (tx, ty, minStructDist) => {
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        if (room.isTileBlockedForStructure(tx + dx, ty + dy)) return false;
        if (room.getTerritoryOwner(tx + dx, ty + dy)) return false;
      }
    }
    for (const s of room.structuresById.values()) {
      const c = structureCenter(s);
      if (Math.hypot(tx + 0.5 - c.cx, ty + 0.5 - c.cy) < minStructDist) return false;
    }
    return true;
  };

  const rings = [
    [18, 25, 15],
    [26, 36, 15],
    [37, 52, 14],
    [53, 76, 14],
    [77, 110, 12],
  ];

  for (const [minR, maxR, minStructDist] of rings) {
    const startAngle = Math.random() * Math.PI * 2;
    for (let attempt = 0; attempt < 36; attempt++) {
      const angle = startAngle + attempt * 2.399963229728653;
      const r = minR + ((attempt * 7) % (maxR - minR + 1));
      const tx = baseCx + Math.round(Math.cos(angle) * r);
      const ty = baseCy + Math.round(Math.sin(angle) * r);
      if (isSpotClear(tx, ty, minStructDist)) return { tx, ty };
    }
  }

  return {
    tx: baseCx + Math.round((Math.random() < 0.5 ? -1 : 1) * 90),
    ty: baseCy + Math.round((Math.random() - 0.5) * 60),
  };
}

export function findNearestAnchor(room, ownerId, wx, wy) {
  let best = null;
  let bestD = Infinity;
  for (const s of room.structuresById.values()) {
    if (s.ownerId !== ownerId) continue;
    const c = structureCenter(s);
    const d = Math.hypot(c.cx - wx, c.cy - wy);
    if (d < bestD) {
      bestD = d;
      const radius = s.kind === "castle" ? 5.8 : s.kind === "fort" ? 4.5 : 3.4;
      const detectRadius = s.kind === "castle" ? 11.0 : s.kind === "fort" ? 8.5 : 6.5;
      best = { x: c.cx, y: c.cy, radius, detectRadius };
    }
  }
  return best;
}

export function findNearestHostileStructure(room, attackerOwnerId, wx, wy, maxDist) {
  let best = null;
  let bestD = maxDist;
  for (const s of room.structuresById.values()) {
    if (s.ownerId === attackerOwnerId) continue;
    const c = structureCenter(s);
    const d = Math.hypot(c.cx - wx, c.cy - wy);
    if (d < bestD) {
      bestD = d;
      const reach = s.kind === "castle" ? 2.05 : s.kind === "fort" ? 1.48 : 0.92;
      best = { struct: s, cx: c.cx, cy: c.cy, reach };
    }
  }
  return best;
}

export function resolveStructureFall(room, struct, attackerOwnerId) {
  const c = structureCenter(struct);
  const oldOwnerId = struct.ownerId;
  const isCastle = struct.kind === "castle";
  const isFort = struct.kind === "fort";
  const bounty = isCastle ? CASTLE_BOUNTY : isFort ? FORT_BOUNTY : OUTPOST_BOUNTY;

  room.ctx.storage.transactionSync(() => {
    room.unindexStructure(struct);
    room.deleteStructureRow(struct.id);
    recomputePlayerCapital(room, oldOwnerId, null, true);

    const attacker = room.players.get(attackerOwnerId);
    if (attacker && attackerOwnerId !== oldOwnerId) {
      attacker.stars += bounty;
      room.persistPlayer(attacker);
    }
  });

  rebuildTerritory(room);

  room.emitEvent({
    kind: "shockwave",
    cx: c.cx,
    cy: c.cy,
    startR: isCastle ? 1.3 : isFort ? 0.9 : 0.4,
    expandR: isCastle ? 2.6 : isFort ? 2.0 : 1.2,
    color: "255, 160, 120",
  });

  const lbl = isCastle ? " CASTLE DESTROYED!" : isFort ? " FORT DESTROYED!" : " DESTROYED!";
  room.emitEvent({ kind: "star_gain", ownerId: attackerOwnerId, amount: bounty });
  room.emitEvent({
    kind: "float",
    wx: c.cx,
    wy: c.cy - 0.35,
    text: `+${bounty}★${lbl}`,
    color: "#ffe484",
  });
  return true;
}

function executeUnitStrike(room, attacker, defender) {
  const dx = defender.wx - attacker.wx;
  const dy = defender.wy - attacker.wy;
  const len = Math.hypot(dx, dy) || 1;
  if (Math.abs(dx) > 0.02) attacker.facing = dx >= 0 ? 1 : -1;

  let alliesEngaged = 0;
  for (const ally of room.units.values()) {
    if (
      ally.id !== attacker.id &&
      ally.ownerId === attacker.ownerId &&
      Math.hypot(ally.wx - defender.wx, ally.wy - defender.wy) < 1.35
    ) {
      alliesEngaged++;
    }
  }

  const flankBonus = alliesEngaged > 0 ? 1 : 0;
  const chargeBonus = attacker.unitType === "cavalry" && attacker.chargeReady ? 2 : 0;
  if (chargeBonus > 0) attacker.chargeReady = false;

  const dmg = attacker.atk + flankBonus + chargeBonus;
  defender.hp -= dmg;
  room.dirtyUnits = true;

  const attTheme = COLOR_THEMES[room.players.get(attacker.ownerId)?.colorId || "azure"];
  room.emitEvent({ kind: "lunge", unitId: attacker.id, dx: dx / len, dy: dy / len });
  room.emitEvent({
    kind: "combat_ring",
    wx: defender.wx,
    wy: defender.wy,
    color: attTheme.color,
    maxRadius: chargeBonus > 0 ? 17 : 13,
  });
  room.emitEvent({
    kind: "float",
    wx: defender.wx,
    wy: defender.wy - 0.25,
    text:
      chargeBonus > 0
        ? `-${Math.round(dmg)} CHARGE!`
        : flankBonus > 0
        ? `-${Math.round(dmg)}!`
        : `-${Math.round(dmg)}`,
    color: attTheme.light,
  });

  if (defender.hp <= 0) {
    const deadX = defender.wx;
    const deadY = defender.wy;
    room.units.delete(defender.id);
    room.deleteUnitRow(defender.id);
    for (const u of room.units.values()) {
      if (u.targetId === defender.id) u.targetId = null;
    }
    if (attacker.ownerId !== defender.ownerId) {
      room.awardStars(attacker.ownerId, KILL_STAR_REWARD, deadX, deadY);
    }
  }
}

export function stepSimulation(room, dtMs, now) {
  const dt = dtMs / 1000;
  const online = room.getOnlinePlayerIds();

  for (const p of room.players.values()) {
    const isOnline = online.has(p.id);
    const hasStructures = room.countPlayerStructures(p.id) > 0;
    if (!isOnline && !hasStructures) continue;
    if (!isOnline && p.stars >= OFFLINE_STAR_CAP) continue;

    const interval = room.getPlayerStarIntervalMs(p.id);
    p.starProgress += dtMs / interval;
    if (p.starProgress >= 1) {
      const gained = Math.floor(p.starProgress);
      p.starProgress -= gained;
      p.stars += gained;
      room.dirtyPlayers = true;
      room.emitEvent({ kind: "star_gain", ownerId: p.id, amount: gained });
    }
  }

  const hpUpdates = [];
  for (const s of room.structuresById.values()) {
    if (s.hp < s.maxHp && Math.random() < 0.008) {
      const c = structureCenter(s);
      let threatNear = false;
      for (const u of room.units.values()) {
        if (u.ownerId !== s.ownerId && Math.hypot(u.wx - c.cx, u.wy - c.cy) < 4.2) {
          threatNear = true;
          break;
        }
      }
      if (!threatNear) {
        s.hp = Math.min(s.maxHp, s.hp + 0.5);
        room.persistStructure(s);
        hpUpdates.push([s.key, s.kind, Math.round(s.hp * 10) / 10]);
      }
    }
  }

  const allUnits = Array.from(room.units.values());
  let structureDestroyed = false;

  if (allUnits.length > 0) {
    room.dirtyUnits = true;
    const spatial = new Map();
    const targetedBy = new Map();

    for (let i = 0; i < allUnits.length; i++) {
      const u = allUnits[i];
      const bk = numKey(Math.floor(u.wx / SPATIAL_BUCKET), Math.floor(u.wy / SPATIAL_BUCKET));
      let bucket = spatial.get(bk);
      if (!bucket) {
        bucket = [];
        spatial.set(bk, bucket);
      }
      bucket.push(u);

      if (u.targetId !== null) {
        let arr = targetedBy.get(u.targetId);
        if (!arr) {
          arr = [];
          targetedBy.set(u.targetId, arr);
        }
        arr.push(u);
      }
    }

    const structList = Array.from(room.structuresById.values());

    for (let idx = 0; idx < allUnits.length; idx++) {
      const u = allUnits[idx];
      if (!room.units.has(u.id)) continue;

      let desiredVx = 0;
      let desiredVy = 0;
      const isCav = u.unitType === "cavalry";

      const anchor = findNearestAnchor(room, u.ownerId, u.wx, u.wy);
      if (anchor) {
        u.homeX = anchor.x;
        u.homeY = anchor.y;
        u.homeRadius = anchor.radius + (isCav ? 1.8 : 0);
        u.detectRadius = anchor.detectRadius + (isCav ? 2.2 : 0);
      }

      const ubx = Math.floor(u.wx / SPATIAL_BUCKET);
      const uby = Math.floor(u.wy / SPATIAL_BUCKET);

      let bestHostileUnit = null;
      let bestScore = -Infinity;
      let rallyPartner = null;
      let sepX = 0;
      let sepY = 0;

      const detectSelf = isCav ? 9.5 : 6.5;
      const detectHome = u.detectRadius || 6.5;
      const rallyRange = isCav ? 10.0 : 7.5;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const bucket = spatial.get(numKey(ubx + dx, uby + dy));
          if (!bucket) continue;

          for (let j = 0; j < bucket.length; j++) {
            const other = bucket[j];
            if (other.id === u.id || !room.units.has(other.id)) continue;

            const ox = u.wx - other.wx;
            const oy = u.wy - other.wy;
            const dSelf = Math.hypot(ox, oy);

            const minSep = u.ownerId === other.ownerId ? (isCav ? 0.68 : 0.54) : 0.46;
            if (dSelf > 0.0001 && dSelf < minSep) {
              const push = ((minSep - dSelf) / minSep) * 2.0;
              sepX += (ox / dSelf) * push;
              sepY += (oy / dSelf) * push;
            }

            if (other.ownerId === u.ownerId) continue;

            const dHome = Math.hypot(other.wx - u.homeX, other.wy - u.homeY);
            let alliesTargeting = 0;
            let partner = null;
            const tAllies = targetedBy.get(other.id);
            if (tAllies) {
              for (let k = 0; k < tAllies.length; k++) {
                const ally = tAllies[k];
                if (ally.id !== u.id && ally.ownerId === u.ownerId) {
                  if (Math.hypot(ally.wx - u.wx, ally.wy - u.wy) <= rallyRange) {
                    alliesTargeting++;
                    partner = ally;
                  }
                }
              }
            }

            if (dSelf > detectSelf && dHome > detectHome && alliesTargeting === 0) continue;

            const score =
              22 - dSelf * 1.6 - dHome * 0.7 + alliesTargeting * 6.5 + (other.maxHp - other.hp) * 0.8;
            if (score > bestScore) {
              bestScore = score;
              bestHostileUnit = other;
              rallyPartner = partner;
            }
          }
        }
      }

      if (bestHostileUnit) {
        const newlyEngaged = u.targetId !== bestHostileUnit.id;
        u.targetId = bestHostileUnit.id;
        if (newlyEngaged && rallyPartner) {
          room.emitEvent({
            kind: "rally",
            ax: u.wx,
            ay: u.wy,
            bx: rallyPartner.wx,
            by: rallyPartner.wy,
            ownerId: u.ownerId,
          });
        }

        const flankAngle = (u.id * 2.39996) % (Math.PI * 2);
        const flankX = bestHostileUnit.wx + Math.cos(flankAngle) * 0.48;
        const flankY = bestHostileUnit.wy + Math.sin(flankAngle) * 0.48;
        const distEnemy = Math.hypot(bestHostileUnit.wx - u.wx, bestHostileUnit.wy - u.wy);

        if (distEnemy <= (isCav ? 0.78 : 0.68)) {
          if (now >= u.nextAttackAt) {
            executeUnitStrike(room, u, bestHostileUnit);
            u.nextAttackAt = now + (isCav ? 850 : 920) + Math.random() * 200;
          }
        } else {
          const toX = flankX - u.wx;
          const toY = flankY - u.wy;
          const toLen = Math.hypot(toX, toY) || 1;
          const chaseSpeed = isCav ? 3.1 : 1.85;
          desiredVx = (toX / toLen) * chaseSpeed;
          desiredVy = (toY / toLen) * chaseSpeed;
          if (isCav && distEnemy > 2.2) u.chargeReady = true;
        }
      } else {
        u.targetId = null;
        if (isCav) u.chargeReady = true;

        const searchDist = isCav ? 12.0 : 9.0;
        const siegeTarget = findNearestHostileStructure(room, u.ownerId, u.wx, u.wy, searchDist);

        if (siegeTarget && room.structuresById.has(siegeTarget.struct.id)) {
          const ringAngle = (u.id * 2.39996) % (Math.PI * 2);
          const standR = siegeTarget.reach - 0.14;
          const goalX = siegeTarget.cx + Math.cos(ringAngle) * standR;
          const goalY = siegeTarget.cy + Math.sin(ringAngle) * standR;
          const distCenter = Math.hypot(siegeTarget.cx - u.wx, siegeTarget.cy - u.wy);

          if (distCenter <= siegeTarget.reach + 0.14) {
            if (now >= u.nextAttackAt) {
              const s = siegeTarget.struct;
              const dx = siegeTarget.cx - u.wx;
              const dy = siegeTarget.cy - u.wy;
              const len = Math.hypot(dx, dy) || 1;
              if (Math.abs(dx) > 0.02) u.facing = dx >= 0 ? 1 : -1;

              const dmg = u.atk * 1.15;
              s.hp -= dmg;

              const attTheme = COLOR_THEMES[room.players.get(u.ownerId)?.colorId || "azure"];
              room.emitEvent({ kind: "lunge", unitId: u.id, dx: dx / len, dy: dy / len });
              room.emitEvent({
                kind: "combat_ring",
                wx: u.wx + (dx / len) * 0.4,
                wy: u.wy + (dy / len) * 0.4,
                color: attTheme.color,
                maxRadius: 11,
              });
              room.emitEvent({
                kind: "float",
                wx: siegeTarget.cx + (Math.random() - 0.5) * 0.5,
                wy: siegeTarget.cy - 0.4,
                text: `-${Math.round(dmg)}`,
                color: attTheme.light,
              });

              if (s.hp <= 0) {
                resolveStructureFall(room, s, u.ownerId);
                structureDestroyed = true;
              } else {
                room.persistStructure(s);
                hpUpdates.push([s.key, s.kind, Math.round(s.hp * 10) / 10]);
              }

              u.nextAttackAt = now + (isCav ? 900 : 980) + Math.random() * 200;
            }
          } else {
            const dx = goalX - u.wx;
            const dy = goalY - u.wy;
            const d = Math.hypot(dx, dy) || 1;
            const marchSpeed = isCav ? 2.75 : 1.65;
            desiredVx = (dx / d) * marchSpeed;
            desiredVy = (dy / d) * marchSpeed;
          }
        } else {
          if (u.hp < u.maxHp && now >= u.nextHealAt) {
            if (room.getTerritoryOwner(Math.floor(u.wx), Math.floor(u.wy)) === u.ownerId) {
              u.hp = Math.min(u.maxHp, u.hp + 1);
            }
            u.nextHealAt = now + 3500;
          }

          if (now < u.pauseUntil) {
            desiredVx = 0;
            desiredVy = 0;
          } else {
            const distGoal = u.goalX !== null ? Math.hypot(u.goalX - u.wx, u.goalY - u.wy) : 0;
            if (u.goalX === null || distGoal < 0.25) {
              if (u.goalX !== null && Math.random() < 0.65) {
                u.pauseUntil = now + (isCav ? 650 + Math.random() * 1200 : 900 + Math.random() * 1900);
              }
              const ventureOut = Math.random() < 0.36;
              const baseR = u.homeRadius || (isCav ? 5.2 : 3.4);
              const maxR = ventureOut ? baseR + 1.5 : Math.max(2.0, baseR - 1.0);
              const angle = Math.random() * Math.PI * 2;
              const rad = 1.1 + Math.random() * (maxR - 1.1);
              u.goalX = u.homeX + Math.cos(angle) * rad;
              u.goalY = u.homeY + Math.sin(angle) * rad;
            } else {
              const dx = u.goalX - u.wx;
              const dy = u.goalY - u.wy;
              const d = Math.hypot(dx, dy) || 1;
              const walkSpeed = isCav ? 1.45 : 0.85;
              desiredVx = (dx / d) * walkSpeed;
              desiredVy = (dy / d) * walkSpeed;
            }
          }
        }
      }

      for (let si = 0; si < structList.length; si++) {
        const s = structList[si];
        const c = structureCenter(s);
        const dx = u.wx - c.cx;
        const dy = u.wy - c.cy;
        const bound = s.kind === "castle" ? 1.7 : s.kind === "fort" ? 1.2 : 0.6;
        if (Math.abs(dx) > bound || Math.abs(dy) > bound) continue;
        const d = Math.hypot(dx, dy);
        const minR = s.kind === "castle" ? 1.56 : s.kind === "fort" ? 1.04 : 0.48;
        const force = s.kind === "castle" ? 2.6 : s.kind === "fort" ? 2.2 : 1.5;
        if (d > 0.0001 && d < minR) {
          const push = ((minR - d) / minR) * force;
          sepX += (dx / d) * push;
          sepY += (dy / d) * push;
        }
      }

      const blend = 1 - Math.exp(-8 * dt);
      u.vx += (desiredVx + sepX - u.vx) * blend;
      u.vy += (desiredVy + sepY - u.vy) * blend;
      u.wx += u.vx * dt;
      u.wy += u.vy * dt;
      if (Math.abs(u.vx) > 0.05) u.facing = u.vx >= 0 ? 1 : -1;
    }
  }

  return { structureDestroyed, hpUpdates };
}
