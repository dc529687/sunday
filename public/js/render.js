// High-DPI Canvas 2D renderer: Grid, Territory, Outpost/Fort/Brick Castle, Troops/Cavalry,
// Always-On Central Stronghold Username Plates, Combat FX & HUD overlays
import {
  AXIS_COLOR_RGB,
  BG_RGB,
  CATALOG,
  CELL_SIZE,
  GRID_COLOR_RGB,
  MONO_FONT,
  TAB_FADE,
  TAB_HEIGHT,
  TAB_MIN_WIDTH,
  TAB_RADIUS,
  clamp01,
  easeOutBack,
  easeOutCubic,
  easeOutQuart,
  getTheme,
  smin,
  smoothstep01,
  tileKey,
} from "./config.js";
import { canPlaceMyFootprint, computePreviewClaimTiles, getOwnerTheme } from "./territory.js";

export function createRenderer(canvas, viewportEl, state) {
  const ctx = canvas.getContext("2d");
  const gridCanvas = document.createElement("canvas");
  const gridCtx = gridCanvas.getContext("2d");
  const maskCanvas = document.createElement("canvas");
  const maskCtx = maskCanvas.getContext("2d");
  const tabBackdropCache = new Map();

  let activeTabWidth = TAB_MIN_WIDTH;
  let tabBackdropEntry = null;
  let lastGridSig = "";

  const starImg = new Image();
  starImg.src = "/assets/star.svg";

  function getCellPx() {
    return CELL_SIZE * state.zoom;
  }

  function worldToScreen(wx, wy) {
    const step = getCellPx();
    return {
      x: state.viewWidth * 0.5 + (wx - state.camera.wx) * step,
      y: state.viewHeight * 0.5 + (wy - state.camera.wy) * step,
    };
  }

  function tileToScreen(tx, ty) {
    return worldToScreen(tx, ty);
  }

  function screenToWorld(px, py) {
    const step = getCellPx();
    return {
      wx: state.camera.wx + (px - state.viewWidth * 0.5) / step,
      wy: state.camera.wy + (py - state.viewHeight * 0.5) / step,
    };
  }

  function getCenterCoords() {
    const tx = Math.floor(state.camera.wx);
    const ty = Math.floor(state.camera.wy);
    return { x: tx === 0 ? 0 : tx, y: ty === 0 ? 0 : -ty };
  }

  function tabSignedDistance(x, y, centerX, tabWidth) {
    const dx = Math.abs(x - centerX) - (tabWidth * 0.5 - TAB_RADIUS);
    const dy = Math.abs(y) - (TAB_HEIGHT - TAB_RADIUS);
    const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
    const inside = Math.min(Math.max(dx, dy), 0);
    return outside + inside - TAB_RADIUS;
  }

  function buildTabBackdrop(tabWidth) {
    activeTabWidth = tabWidth;
    const cached = tabBackdropCache.get(tabWidth);
    if (cached) {
      tabBackdropEntry = cached;
      return;
    }

    const padX = TAB_FADE + 8;
    const padY = TAB_FADE + 8;
    const bw = Math.ceil(tabWidth + padX * 2);
    const bh = Math.ceil(TAB_HEIGHT + padY);
    const c = document.createElement("canvas");
    c.width = bw;
    c.height = bh;
    const cCtx = c.getContext("2d");
    const img = cCtx.createImageData(bw, bh);
    const data = img.data;
    const localCenterX = bw * 0.5;

    for (let ty = 0; ty < bh; ty++) {
      const y = ty + 0.5;
      for (let tx = 0; tx < bw; tx++) {
        const d = tabSignedDistance(tx + 0.5, y, localCenterX, tabWidth);
        const alpha = smoothstep01(1 - d / TAB_FADE);
        const idx = (ty * bw + tx) * 4;
        data[idx] = BG_RGB[0];
        data[idx + 1] = BG_RGB[1];
        data[idx + 2] = BG_RGB[2];
        data[idx + 3] = Math.round(alpha * 255);
      }
    }

    cCtx.putImageData(img, 0, 0);
    const entry = { canvas: c, w: bw, h: bh };
    if (tabBackdropCache.size >= 24) tabBackdropCache.clear();
    tabBackdropCache.set(tabWidth, entry);
    tabBackdropEntry = entry;
  }

  function buildEdgeFadeMask(width, height) {
    const scale = 0.25;
    const maskW = Math.max(1, Math.round(width * scale));
    const maskH = Math.max(1, Math.round(height * scale));
    maskCanvas.width = maskW;
    maskCanvas.height = maskH;
    const img = maskCtx.createImageData(maskW, maskH);
    const data = img.data;
    const hw = width * 0.5;
    const edgePad = 2;
    const fadeWidth = Math.min(28, Math.min(width, height) * 0.06);

    for (let my = 0; my < maskH; my++) {
      const y = ((my + 0.5) / maskH) * height;
      const distY = Math.min(y, height - y);
      for (let mx = 0; mx < maskW; mx++) {
        const x = ((mx + 0.5) / maskW) * width;
        const distFromEdge = Math.min(Math.min(x, width - x), distY);
        const distFromTab = tabSignedDistance(x, y, hw, activeTabWidth);
        const alpha = smoothstep01((smin(distFromEdge, distFromTab, 12) - edgePad) / fadeWidth);
        const idx = (my * maskW + mx) * 4;
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = Math.round(alpha * 255);
      }
    }
    maskCtx.putImageData(img, 0, 0);
  }

  function updateGridCache(force = false) {
    const cellPx = getCellPx();
    const tileStep = cellPx >= 10 ? 1 : cellPx >= 2.2 ? 5 : cellPx >= 1.1 ? 10 : 25;
    const step = cellPx * tileStep;
    const origin0 = worldToScreen(0, 0);
    const startX = ((origin0.x % step) + step) % step;
    const startY = ((origin0.y % step) + step) % step;
    const sig = `${tileStep}|${step.toFixed(3)}|${startX.toFixed(2)}|${startY.toFixed(2)}`;
    if (!force && sig === lastGridSig) return;
    lastGridSig = sig;

    gridCtx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    gridCtx.clearRect(0, 0, state.viewWidth, state.viewHeight);

    const gridAlpha = 0.34 + 0.66 * clamp01((step - 8) / 18);
    gridCtx.strokeStyle = `rgba(${GRID_COLOR_RGB}, ${gridAlpha.toFixed(3)})`;
    gridCtx.lineWidth = 1;

    gridCtx.beginPath();
    for (let x = startX; x <= state.viewWidth + 1; x += step) {
      const px = Math.floor(x) + 0.5;
      gridCtx.moveTo(px, 0);
      gridCtx.lineTo(px, state.viewHeight);
    }
    for (let y = startY; y <= state.viewHeight + 1; y += step) {
      const py = Math.floor(y) + 0.5;
      gridCtx.moveTo(0, py);
      gridCtx.lineTo(state.viewWidth, py);
    }
    gridCtx.stroke();

    gridCtx.globalCompositeOperation = "destination-in";
    gridCtx.imageSmoothingEnabled = true;
    gridCtx.drawImage(maskCanvas, 0, 0, state.viewWidth, state.viewHeight);
    gridCtx.globalCompositeOperation = "source-over";
  }

  function resize() {
    const rect = viewportEl.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    state.dpr = window.devicePixelRatio || 1;
    state.viewWidth = rect.width;
    state.viewHeight = rect.height;
    const pixelW = Math.round(state.viewWidth * state.dpr);
    const pixelH = Math.round(state.viewHeight * state.dpr);
    canvas.width = pixelW;
    canvas.height = pixelH;
    gridCanvas.width = pixelW;
    gridCanvas.height = pixelH;
    buildTabBackdrop(activeTabWidth);
    buildEdgeFadeMask(state.viewWidth, state.viewHeight);
    updateGridCache(true);
  }

  function getVisibleBounds() {
    const tl = screenToWorld(0, 0);
    const br = screenToWorld(state.viewWidth, state.viewHeight);
    return {
      minTx: Math.floor(tl.wx) - 2,
      maxTx: Math.ceil(br.wx) + 2,
      minTy: Math.floor(tl.wy) - 2,
      maxTy: Math.ceil(br.wy) + 2,
    };
  }

  function drawCombinedTerritory(bounds, now) {
    const step = getCellPx();
    const { minTx, maxTx, minTy, maxTy } = bounds;
    const halfW = state.viewWidth * 0.5;
    const halfH = state.viewHeight * 0.5;
    const camX = state.camera.wx;
    const camY = state.camera.wy;
    const zoom = state.zoom;

    const steadyDrawW = Math.max(1.4, step + 0.6);
    for (let i = 0; i < state.bakedTerritoryTiles.length; i++) {
      const tile = state.bakedTerritoryTiles[i];
      if (tile.tx < minTx || tile.tx > maxTx || tile.ty < minTy || tile.ty > maxTy) continue;
      const px = halfW + (tile.tx - camX) * step;
      const py = halfH + (tile.ty - camY) * step;
      const elapsed = now - tile.claimedAt;
      if (elapsed > 450) {
        ctx.fillStyle = tile.isCore ? tile.fac.fillCoreTint : tile.fac.fillTint;
        ctx.fillRect(px, py, steadyDrawW, steadyDrawW);
      } else {
        const delay = tile.rippleDist === 0 ? 0 : Math.min(200, tile.rippleDist * 48);
        const p = easeOutCubic(clamp01((elapsed - delay) / 170));
        if (p <= 0) continue;
        const inset = (1 - p) * 4 * zoom;
        const baseAlpha = tile.isCore ? 0.16 : 0.095;
        const flash = tile.rippleDist === 0 ? (1 - easeOutQuart(clamp01(elapsed / 240))) * 0.22 : 0;
        ctx.fillStyle = `rgba(${tile.fac.rgb}, ${(baseAlpha * p + flash).toFixed(3)})`;
        const drawW = Math.max(1.4, step - inset * 2 + 0.6);
        ctx.fillRect(px + inset, py + inset, drawW, drawW);
      }
    }

    if (step >= 14) {
      ctx.save();
      ctx.lineWidth = 1;
      for (let i = 0; i < state.bakedTerritoryTiles.length; i++) {
        const tile = state.bakedTerritoryTiles[i];
        if (!tile.rightTile && !tile.bottomTile) continue;
        if (tile.tx < minTx || tile.tx > maxTx || tile.ty < minTy || tile.ty > maxTy) continue;
        if (now - tile.claimedAt < 140) continue;
        const px = halfW + (tile.tx - camX) * step;
        const py = halfH + (tile.ty - camY) * step;
        ctx.strokeStyle = tile.fac.seamColor;
        ctx.beginPath();
        if (tile.rightTile && now - tile.rightTile.claimedAt >= 140) {
          const vx = Math.floor(px + step) + 0.5;
          ctx.moveTo(vx, py);
          ctx.lineTo(vx, py + step);
        }
        if (tile.bottomTile && now - tile.bottomTile.claimedAt >= 140) {
          const hy = Math.floor(py + step) + 0.5;
          ctx.moveTo(px, hy);
          ctx.lineTo(px + step, hy);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.lineCap = "square";
    const baseLineW = Math.max(1.2, 1.55 * Math.sqrt(zoom));
    const pinSize = Math.max(2, 3 * Math.sqrt(zoom));
    const hp = pinSize * 0.5;

    for (let i = 0; i < state.bakedBorderTiles.length; i++) {
      const tile = state.bakedBorderTiles[i];
      if (tile.tx < minTx || tile.tx > maxTx || tile.ty < minTy || tile.ty > maxTy) continue;
      const elapsed = now - tile.claimedAt;
      const isAnim = elapsed < 600;
      const edgeP = isAnim ? easeOutCubic(clamp01((elapsed - 120) / 260)) : 1;
      if (edgeP <= 0) continue;
      const lockRaw = isAnim ? clamp01((elapsed - 360) / 200) : 0;
      const lockPulse = lockRaw > 0 && lockRaw < 1 ? Math.sin(lockRaw * Math.PI) : 0;
      const fac = tile.fac;

      const px = halfW + (tile.tx - camX) * step;
      const py = halfH + (tile.ty - camY) * step;
      const L = Math.floor(px) + 0.5;
      const T = Math.floor(py) + 0.5;
      const R = Math.floor(px + step) + 0.5;
      const B = Math.floor(py + step) + 0.5;

      ctx.strokeStyle = lockPulse > 0.35 ? fac.light : fac.color;
      ctx.globalAlpha = 0.92 * edgeP;
      ctx.lineWidth = baseLineW + lockPulse * 0.6;

      const bMask = tile.borderMask;
      ctx.beginPath();
      if (edgeP >= 0.999) {
        if (bMask & 1) { ctx.moveTo(L, T); ctx.lineTo(R, T); }
        if (bMask & 2) { ctx.moveTo(L, B); ctx.lineTo(R, B); }
        if (bMask & 4) { ctx.moveTo(L, T); ctx.lineTo(L, B); }
        if (bMask & 8) { ctx.moveTo(R, T); ctx.lineTo(R, B); }
      } else {
        const halfX = (R - L) * 0.5, halfY = (B - T) * 0.5;
        const spanX = halfX * edgeP, spanY = halfY * edgeP;
        const mx = L + halfX, my = T + halfY;
        if (bMask & 1) { ctx.moveTo(mx - spanX, T); ctx.lineTo(mx + spanX, T); }
        if (bMask & 2) { ctx.moveTo(mx - spanX, B); ctx.lineTo(mx + spanX, B); }
        if (bMask & 4) { ctx.moveTo(L, my - spanY); ctx.lineTo(L, my + spanY); }
        if (bMask & 8) { ctx.moveTo(R, my - spanY); ctx.lineTo(R, my + spanY); }
      }
      ctx.stroke();

      if (edgeP > 0.85 && step >= 14 && tile.cornerMask !== 0) {
        const cMask = tile.cornerMask;
        ctx.fillStyle = fac.light;
        if (cMask & 1) ctx.fillRect(L - hp, T - hp, pinSize, pinSize);
        if (cMask & 2) ctx.fillRect(R - hp, T - hp, pinSize, pinSize);
        if (cMask & 4) ctx.fillRect(R - hp, B - hp, pinSize, pinSize);
        if (cMask & 8) ctx.fillRect(L - hp, B - hp, pinSize, pinSize);
      }
    }
    ctx.restore();

    const pulse = 0.44 + 0.34 * Math.sin(now * 0.005);
    if (state.cachedReady2.length > 0 && step >= 4) {
      ctx.save();
      ctx.strokeStyle = `rgba(255, 220, 120, ${pulse.toFixed(3)})`;
      ctx.lineWidth = Math.max(1, 1.4 * zoom);
      ctx.setLineDash([4 * Math.max(0.4, zoom), 3 * Math.max(0.4, zoom)]);
      for (const sq of state.cachedReady2) {
        const tl = tileToScreen(sq.bx, sq.by);
        ctx.strokeRect(tl.x + 1, tl.y + 1, step * 2 - 2, step * 2 - 2);
      }
      ctx.restore();
    }
    if (state.cachedReady3.length > 0 && step >= 3) {
      ctx.save();
      ctx.strokeStyle = `rgba(216, 172, 255, ${(pulse + 0.15).toFixed(3)})`;
      ctx.lineWidth = Math.max(1.2, 1.8 * zoom);
      ctx.setLineDash([5 * Math.max(0.4, zoom), 3 * Math.max(0.4, zoom)]);
      for (const sq of state.cachedReady3) {
        const tl = tileToScreen(sq.bx, sq.by);
        ctx.strokeRect(tl.x + 1, tl.y + 1, step * 3 - 2, step * 3 - 2);
      }
      ctx.restore();
    }
  }

  function drawShockwaves(now) {
    const step = getCellPx();
    for (let i = state.shockwaves.length - 1; i >= 0; i--) {
      const sw = state.shockwaves[i];
      const t = (now - sw.createdAt) / 380;
      if (t >= 1) { state.shockwaves.splice(i, 1); continue; }
      const c = worldToScreen(sw.cxTile, sw.cyTile);
      const half = (sw.startHalfTiles + easeOutQuart(t) * sw.expandTiles) * step;
      ctx.strokeStyle = `rgba(${sw.color}, ${((1 - t) * 0.55).toFixed(3)})`;
      ctx.lineWidth = Math.max(1, 1.6 * state.zoom);
      ctx.strokeRect(c.x - half, c.y - half, half * 2, half * 2);
    }
  }

  function drawTinyHpBar(x, y, w, ratio, color) {
    const h = Math.max(2, 2.6 * state.zoom);
    ctx.fillStyle = "rgba(4, 12, 24, 0.9)";
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, Math.max(1, w * clamp01(ratio)), h);
  }

  function drawOutpostIcon(outpost, now) {
    const step = getCellPx(), zoom = state.zoom;
    const pos = tileToScreen(outpost.x, outpost.y);
    const cx = pos.x + step * 0.5, cy = pos.y + step * 0.5;
    const fac = getOwnerTheme(state, outpost.ownerId);
    const isMine = outpost.ownerId === state.myPlayerId;

    if (step < 5) {
      const s = Math.max(2.6, step * 0.9);
      ctx.fillStyle = fac.light;
      ctx.fillRect(cx - s * 0.5, cy - s * 0.5, s, s);
      return;
    }

    const elapsed = Math.max(0, now - outpost.localCreatedAt);
    const upgElapsed = outpost.localUpgradedAt > 0 ? Math.max(0, now - outpost.localUpgradedAt) : 0;
    const upgBounce = upgElapsed > 0 && upgElapsed < 280 ? 1 + Math.sin((upgElapsed / 280) * Math.PI) * 0.16 : 1;
    const scale = easeOutBack(clamp01(elapsed / 260)) * upgBounce * zoom;
    const dropY = (1 - easeOutCubic(clamp01(elapsed / 210))) * -10 * zoom;
    const flagP = easeOutBack(clamp01((elapsed - 140) / 180));
    const hearthBreath = 0.78 + 0.22 * Math.sin((now - outpost.localCreatedAt) * 0.0045);

    ctx.save();
    ctx.globalAlpha = clamp01(elapsed / 90);
    ctx.translate(cx, cy + zoom);
    ctx.scale(scale, scale);

    if (outpost.level >= 3) {
      ctx.strokeStyle = fac.light;
      ctx.lineWidth = 1.3;
      ctx.strokeRect(-13.5, -14.5, 27, 27);
    }

    const shadowP = easeOutCubic(clamp01(elapsed / 210));
    ctx.fillStyle = `rgba(2, 8, 18, ${(0.55 * shadowP).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(0, 7.5, 9.8 * shadowP, 2.8 * shadowP, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.translate(0, dropY / Math.max(0.01, scale));

    if (outpost.level >= 2) {
      ctx.fillStyle = fac.wall;
      ctx.fillRect(-10.5, -0.5, 3.8, 7.5);
      ctx.fillRect(6.7, -0.5, 3.8, 7.5);
      if (outpost.level >= 3) {
        ctx.fillStyle = isMine ? "#f2b844" : fac.color;
        ctx.fillRect(-10.5, -2.5, 3.8, 2);
        ctx.fillRect(6.7, -2.5, 3.8, 2);
      }
    }

    const peakY = outpost.level >= 3 ? -9 : outpost.level === 2 ? -8.2 : -7.5;
    ctx.fillStyle = fac.tunicLit;
    ctx.beginPath(); ctx.moveTo(0, peakY); ctx.lineTo(-9.2, 7); ctx.lineTo(0, 7); ctx.closePath(); ctx.fill();
    ctx.fillStyle = fac.tunicShade;
    ctx.beginPath(); ctx.moveTo(0, peakY); ctx.lineTo(0, 7); ctx.lineTo(9.2, 7); ctx.closePath(); ctx.fill();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
    ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.moveTo(-9.2, 7); ctx.lineTo(0, peakY); ctx.lineTo(9.2, 7); ctx.stroke();

    ctx.fillStyle = "#0a1930";
    ctx.beginPath(); ctx.moveTo(0, -0.5); ctx.lineTo(-2.9, 7); ctx.lineTo(2.9, 7); ctx.closePath(); ctx.fill();

    const glow = ctx.createRadialGradient(0, 5.2, 0.4, 0, 5.2, 5.5);
    glow.addColorStop(0, `rgba(${fac.hearth}, ${(0.85 * hearthBreath).toFixed(3)})`);
    glow.addColorStop(1, "rgba(255, 148, 56, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(0, 5.2, 5.5, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = `rgba(255, 238, 185, ${(0.95 * hearthBreath).toFixed(3)})`;
    ctx.beginPath(); ctx.arc(0, 5.4, 1.15, 0, Math.PI * 2); ctx.fill();

    if (flagP > 0) {
      ctx.save();
      ctx.translate(0, peakY);
      ctx.scale(Math.max(0.01, flagP), Math.max(0.01, flagP));
      ctx.strokeStyle = "#cfe4ff";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -5.5); ctx.stroke();
      ctx.fillStyle = isMine && outpost.level >= 3 ? "#f2b844" : fac.color;
      ctx.beginPath(); ctx.moveTo(0, -5.5); ctx.lineTo(5.8, -3.7); ctx.lineTo(0, -1.9); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    if (outpost.hp < outpost.maxHp) {
      drawTinyHpBar(pos.x + 4 * zoom, pos.y + step - 4.2 * zoom, step - 8 * zoom, outpost.hp / outpost.maxHp, fac.color);
    } else if (outpost.level > 1 && step >= 14) {
      ctx.fillStyle = isMine ? "#ffe484" : fac.light;
      const pip = Math.max(1.5, 2 * zoom);
      for (let i = 0; i < outpost.level; i++) {
        const px = cx - (outpost.level - 1) * 2.5 * zoom + i * 5 * zoom;
        ctx.fillRect(px - pip * 0.5, pos.y + step - 4.2 * zoom, pip, pip);
      }
    }
  }

  function drawFort(fort, now) {
    const step = getCellPx(), zoom = state.zoom;
    const tl = tileToScreen(fort.x, fort.y);
    const size = step * 2, cx = tl.x + size * 0.5, cy = tl.y + size * 0.5;
    const fac = getOwnerTheme(state, fort.ownerId);
    const isMine = fort.ownerId === state.myPlayerId;

    if (step < 4.5) {
      const s = Math.max(4.0, size * 0.88);
      ctx.fillStyle = fac.deck;
      ctx.fillRect(cx - s * 0.5, cy - s * 0.5, s, s);
      ctx.strokeStyle = fac.light;
      ctx.lineWidth = 1;
      ctx.strokeRect(cx - s * 0.5, cy - s * 0.5, s, s);
      return;
    }

    const elapsed = Math.max(0, now - fort.localCreatedAt);
    const upgElapsed = fort.localUpgradedAt > 0 ? Math.max(0, now - fort.localUpgradedAt) : 0;
    const upgBounce = upgElapsed > 0 && upgElapsed < 300 ? 1 + Math.sin((upgElapsed / 300) * Math.PI) * 0.12 : 1;
    const scale = easeOutBack(clamp01(elapsed / 320)) * upgBounce * zoom;
    const dropY = (1 - easeOutCubic(clamp01(elapsed / 240))) * -12;
    const hearthBreath = 0.8 + 0.2 * Math.sin(now * 0.004);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    const shadowP = easeOutCubic(clamp01(elapsed / 240));
    ctx.fillStyle = `rgba(2, 8, 18, ${(0.6 * shadowP).toFixed(3)})`;
    ctx.fillRect(-25 * shadowP, -22 * shadowP + 5, 50 * shadowP, 46 * shadowP);
    ctx.translate(0, dropY);

    ctx.fillStyle = fac.deck;
    ctx.fillRect(-23, -23, 46, 46);
    ctx.strokeStyle = isMine && fort.level >= 3 ? "#f2b844" : fac.wall;
    ctx.lineWidth = 3.2;
    ctx.strokeRect(-22, -22, 44, 44);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
    ctx.lineWidth = 1;
    ctx.strokeRect(-20.5, -20.5, 41, 41);

    for (const [bx, by] of [[-23, -23], [13, -23], [13, 13], [-23, 13]]) {
      ctx.fillStyle = fac.tunicLit;
      ctx.fillRect(bx, by, 10, 10);
      ctx.fillStyle = fac.tunicShade;
      ctx.beginPath(); ctx.moveTo(bx + 10, by); ctx.lineTo(bx + 10, by + 10); ctx.lineTo(bx, by + 10); ctx.closePath(); ctx.fill();
      ctx.fillStyle = fort.level >= 2 ? fac.color : fac.wallDark;
      ctx.fillRect(bx + 2.5, by + 2.5, 5, 5);
    }

    ctx.fillStyle = "#061326";
    ctx.fillRect(-5, 19, 10, 5);
    ctx.fillStyle = fac.tunicLit; ctx.fillRect(-11, -10, 11, 20);
    ctx.fillStyle = fac.tunicShade; ctx.fillRect(0, -10, 11, 20);

    ctx.strokeStyle = "rgba(6, 19, 38, 0.28)";
    ctx.lineWidth = 0.9;
    ctx.beginPath(); ctx.moveTo(-11, -4); ctx.lineTo(11, -4); ctx.moveTo(-11, 2); ctx.lineTo(11, 2); ctx.stroke();

    ctx.fillStyle = fac.tunicLit;
    ctx.fillRect(-11, -13, 4, 3); ctx.fillRect(-2, -13, 4, 3);
    ctx.fillStyle = fac.tunicShade;
    ctx.fillRect(7, -13, 4, 3);

    const glow = ctx.createRadialGradient(0, 3, 0.5, 0, 3, 9);
    glow.addColorStop(0, `rgba(${fac.hearth}, ${(0.85 * hearthBreath).toFixed(3)})`);
    glow.addColorStop(1, "rgba(255, 100, 56, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(0, 3, 9, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = "#0a1930"; ctx.fillRect(-2.8, 3, 5.6, 7);
    ctx.fillStyle = `rgba(${fac.hearth}, ${(0.95 * hearthBreath).toFixed(3)})`;
    ctx.fillRect(-1.4, 5, 2.8, 3);

    ctx.strokeStyle = "#e2eeff"; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(0, -23); ctx.stroke();
    ctx.fillStyle = isMine && fort.level >= 2 ? "#f2b844" : fac.color;
    ctx.beginPath(); ctx.moveTo(0, -23); ctx.lineTo(9.5, -20.2); ctx.lineTo(0, -17.4); ctx.closePath(); ctx.fill();
    ctx.restore();

    if (fort.hp < fort.maxHp) {
      drawTinyHpBar(tl.x + 8 * zoom, tl.y + size - 5.5 * zoom, size - 16 * zoom, fort.hp / fort.maxHp, fac.color);
    } else if (step >= 12) {
      ctx.fillStyle = isMine ? "#ffe484" : fac.light;
      const pip = Math.max(1.8, 2.4 * zoom);
      for (let i = 0; i < fort.level; i++) {
        const px = cx - (fort.level - 1) * 3.5 * zoom + i * 7 * zoom;
        ctx.fillRect(px - pip * 0.5, tl.y + size - 5 * zoom, pip, pip);
      }
    }
  }

  function drawBrickMasonry(x, y, w, h, rowH, colW) {
    ctx.strokeStyle = "rgba(6, 19, 38, 0.34)";
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    for (let ry = y + rowH; ry < y + h - 0.5; ry += rowH) {
      ctx.moveTo(x, ry); ctx.lineTo(x + w, ry);
    }
    let row = 0;
    for (let ry = y; ry < y + h - 0.5; ry += rowH) {
      const nextY = Math.min(y + h, ry + rowH);
      const offset = (row % 2) * (colW * 0.5);
      for (let rx = x + offset; rx < x + w - 0.5; rx += colW) {
        if (rx <= x + 0.5) continue;
        ctx.moveTo(rx, ry); ctx.lineTo(rx, nextY);
      }
      row++;
    }
    ctx.stroke();
  }

  function drawCastle(castle, now) {
    const step = getCellPx(), zoom = state.zoom;
    const tl = tileToScreen(castle.x, castle.y);
    const size = step * 3, cx = tl.x + size * 0.5, cy = tl.y + size * 0.5;
    const fac = getOwnerTheme(state, castle.ownerId);
    const isMine = castle.ownerId === state.myPlayerId;

    if (step < 4) {
      const s = Math.max(5.5, size * 0.92);
      ctx.fillStyle = fac.color;
      ctx.fillRect(cx - s * 0.5, cy - s * 0.5, s, s);
      ctx.strokeStyle = "#ffe484";
      ctx.lineWidth = 1.2;
      ctx.strokeRect(cx - s * 0.5, cy - s * 0.5, s, s);
      return;
    }

    const elapsed = Math.max(0, now - castle.localCreatedAt);
    const upgElapsed = castle.localUpgradedAt > 0 ? Math.max(0, now - castle.localUpgradedAt) : 0;
    const upgBounce = upgElapsed > 0 && upgElapsed < 320 ? 1 + Math.sin((upgElapsed / 320) * Math.PI) * 0.1 : 1;
    const scale = easeOutBack(clamp01(elapsed / 360)) * upgBounce * zoom;
    const dropY = (1 - easeOutCubic(clamp01(elapsed / 260))) * -14;
    const hearthBreath = 0.8 + 0.2 * Math.sin(now * 0.0038);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    const shadowP = easeOutCubic(clamp01(elapsed / 260));
    ctx.fillStyle = `rgba(2, 8, 18, ${(0.66 * shadowP).toFixed(3)})`;
    ctx.fillRect(-41 * shadowP, -36 * shadowP + 6, 82 * shadowP, 76 * shadowP);
    ctx.translate(0, dropY);

    ctx.fillStyle = fac.deck; ctx.fillRect(-36, -36, 72, 72);
    ctx.fillStyle = fac.wall;
    ctx.fillRect(-39, -39, 78, 9); ctx.fillRect(-39, 30, 78, 9);
    ctx.fillRect(-39, -30, 9, 60); ctx.fillRect(30, -30, 9, 60);
    ctx.fillStyle = fac.tunicLit;
    ctx.fillRect(-39, -39, 78, 3); ctx.fillRect(-39, -36, 3, 66);

    drawBrickMasonry(-30, -39, 60, 9, 4.5, 10);
    drawBrickMasonry(-30, 30, 60, 9, 4.5, 10);
    drawBrickMasonry(-39, -24, 9, 48, 6, 9);
    drawBrickMasonry(30, -24, 9, 48, 6, 9);

    for (let mx = -23; mx <= 19; mx += 7) {
      ctx.fillStyle = fac.tunicLit; ctx.fillRect(mx, -42, 4, 3);
      ctx.fillStyle = fac.tunicShade; ctx.fillRect(mx, 28, 4, 2.5);
    }

    for (const [tx, ty] of [[-42, -42], [27, -42], [27, 27], [-42, 27]]) {
      ctx.fillStyle = fac.tunicLit; ctx.fillRect(tx, ty, 8, 15);
      ctx.fillStyle = fac.tunicShade; ctx.fillRect(tx + 8, ty, 7, 15);
      drawBrickMasonry(tx, ty, 15, 15, 5, 7.5);
      ctx.fillStyle = fac.deck; ctx.fillRect(tx + 3, ty + 3, 9, 9);
      ctx.fillStyle = fac.color; ctx.fillRect(tx + 4.5, ty + 4.5, 6, 6);
      ctx.fillStyle = fac.tunicLit;
      ctx.fillRect(tx, ty - 2.5, 3.5, 2.5); ctx.fillRect(tx + 5.75, ty - 2.5, 3.5, 2.5); ctx.fillRect(tx + 11.5, ty - 2.5, 3.5, 2.5);
    }

    ctx.fillStyle = fac.tunicLit; ctx.fillRect(-13, 25, 13, 15);
    ctx.fillStyle = fac.tunicShade; ctx.fillRect(0, 25, 13, 15);
    drawBrickMasonry(-13, 25, 26, 15, 5, 8.5);
    for (let gx = -12; gx <= 9; gx += 6) { ctx.fillStyle = fac.tunicLit; ctx.fillRect(gx, 22.5, 3.5, 2.5); }

    ctx.fillStyle = "#061326";
    ctx.beginPath(); ctx.moveTo(-6, 40); ctx.lineTo(-6, 33); ctx.arc(0, 33, 6, Math.PI, 0, false); ctx.lineTo(6, 40); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(180, 210, 245, 0.45)"; ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(-3, 28); ctx.lineTo(-3, 40); ctx.moveTo(0, 27); ctx.lineTo(0, 40);
    ctx.moveTo(3, 28); ctx.lineTo(3, 40); ctx.moveTo(-6, 34); ctx.lineTo(6, 34);
    ctx.stroke();

    ctx.fillStyle = "rgba(2, 8, 18, 0.45)"; ctx.fillRect(-19, -15, 41, 36);
    ctx.fillStyle = fac.tunicLit; ctx.fillRect(-20, -18, 20, 34);
    ctx.fillStyle = fac.tunicShade; ctx.fillRect(0, -18, 20, 34);
    drawBrickMasonry(-20, -18, 40, 34, 5.5, 10);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)"; ctx.lineWidth = 1; ctx.strokeRect(-19.5, -17.5, 39, 33);
    for (let kx = -20; kx <= 16; kx += 7.2) {
      ctx.fillStyle = kx < 0 ? fac.tunicLit : fac.tunicShade; ctx.fillRect(kx, -22, 4.4, 4);
    }

    ctx.fillStyle = fac.tunicLit; ctx.fillRect(-11, -30, 11, 13);
    ctx.fillStyle = fac.tunicShade; ctx.fillRect(0, -30, 11, 13);
    drawBrickMasonry(-11, -30, 22, 13, 4.3, 7.3);
    for (let dx = -11; dx <= 8; dx += 6.2) {
      ctx.fillStyle = dx < 0 ? "#f2f8ff" : fac.tunicLit; ctx.fillRect(dx, -33.2, 3.6, 3.2);
    }

    const glow = ctx.createRadialGradient(0, 1, 1, 0, 1, 14);
    glow.addColorStop(0, `rgba(${fac.hearth}, ${(0.72 * hearthBreath).toFixed(3)})`);
    glow.addColorStop(1, "rgba(255, 160, 70, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(0, 1, 14, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = "#0a1930";
    ctx.fillRect(-13.5, -9, 3, 7); ctx.fillRect(10.5, -9, 3, 7); ctx.fillRect(-1.8, -26, 3.6, 5.5);
    ctx.fillStyle = `rgba(${fac.hearth}, ${(0.95 * hearthBreath).toFixed(3)})`;
    ctx.fillRect(-12.7, -7, 1.4, 3.5); ctx.fillRect(11.3, -7, 1.4, 3.5); ctx.fillRect(-1, -24.5, 2, 3);

    ctx.fillStyle = "#0a1930";
    ctx.beginPath(); ctx.moveTo(-4, 16); ctx.lineTo(-4, 7); ctx.arc(0, 7, 4, Math.PI, 0, false); ctx.lineTo(4, 16); ctx.closePath(); ctx.fill();
    ctx.fillStyle = `rgba(${fac.hearth}, ${(0.88 * hearthBreath).toFixed(3)})`;
    ctx.fillRect(-2, 8.5, 4, 4.5);

    ctx.strokeStyle = "#fff5d6"; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(0, -33.2); ctx.lineTo(0, -45); ctx.stroke();
    ctx.fillStyle = isMine ? "#f2b844" : fac.color;
    ctx.beginPath(); ctx.moveTo(0, -45); ctx.lineTo(13, -41.5); ctx.lineTo(0, -38); ctx.closePath(); ctx.fill();
    ctx.restore();

    if (castle.hp < castle.maxHp) {
      drawTinyHpBar(tl.x + 12 * zoom, tl.y + size - 6 * zoom, size - 24 * zoom, castle.hp / castle.maxHp, fac.color);
    } else if (step >= 10) {
      ctx.fillStyle = "#ffe484";
      const pip = Math.max(2, 2.8 * zoom);
      for (let i = 0; i < castle.level; i++) {
        const px = cx - (castle.level - 1) * 4.5 * zoom + i * 9 * zoom;
        ctx.fillRect(px - pip * 0.5, tl.y + size - 5.5 * zoom, pip, pip);
      }
    }
  }

  function drawRoundedRectPath(x, y, w, h, r) {
    const rr = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  // Always displays every player's username on their central Outpost / Fort / Castle at ALL zooms
  function drawCapitalNameplates() {
    const step = getCellPx(), zoom = state.zoom;
    ctx.save();

    for (const p of state.players.values()) {
      if (p.capitalId === null || p.capitalId === undefined) continue;
      const cap = state.structuresById.get(p.capitalId);
      if (!cap) continue;

      const sz = cap.kind === "castle" ? 3 : cap.kind === "fort" ? 2 : 1;
      const tl = tileToScreen(cap.x, cap.y);
      const cx = tl.x + step * sz * 0.5;
      const cy = tl.y + step * sz * 0.5;
      if (cx < -140 || cx > state.viewWidth + 140 || cy < -120 || cy > state.viewHeight + 120) continue;

      const fac = getTheme(p.colorId);
      const isMine = p.id === state.myPlayerId;
      const topOffset =
        step >= 6
          ? cap.kind === "castle" ? 50 * zoom + 10 : cap.kind === "fort" ? 29 * zoom + 10 : 18 * zoom + 10
          : 14;

      const fontSize = zoom >= 0.45 ? 11.5 : 10.5;
      ctx.font = `700 ${fontSize}px ${MONO_FONT}`;
      const textW = ctx.measureText(p.name).width;
      const badgeW = 11, padX = 8;
      const pillW = Math.ceil(textW + badgeW + padX * 2 + 2);
      const pillH = 21;
      const pillX = Math.round(cx - pillW * 0.5);
      const pillY = Math.round(cy - topOffset - pillH);

      ctx.fillStyle = "rgba(6, 19, 38, 0.92)";
      ctx.beginPath();
      ctx.moveTo(cx - 4.5, pillY + pillH - 1);
      ctx.lineTo(cx + 4.5, pillY + pillH - 1);
      ctx.lineTo(cx, pillY + pillH + 4.5);
      ctx.closePath();
      ctx.fill();

      ctx.save();
      ctx.shadowColor = isMine ? `rgba(${fac.rgb}, 0.42)` : "rgba(2, 8, 18, 0.72)";
      ctx.shadowBlur = isMine ? 10 : 6;
      drawRoundedRectPath(pillX, pillY, pillW, pillH, 7);
      ctx.fillStyle = "rgba(6, 19, 38, 0.90)";
      ctx.fill();
      ctx.restore();

      drawRoundedRectPath(pillX + 0.5, pillY + 0.5, pillW - 1, pillH - 1, 6.5);
      ctx.strokeStyle = isMine ? fac.light : fac.color;
      ctx.lineWidth = isMine ? 1.35 : 1.1;
      ctx.stroke();

      const iconCx = pillX + padX + 3.5;
      const iconCy = pillY + pillH * 0.5;
      if (cap.kind === "castle") {
        ctx.fillStyle = "#ffe484";
        ctx.beginPath();
        ctx.moveTo(iconCx - 4, iconCy + 3);
        ctx.lineTo(iconCx - 4, iconCy - 2);
        ctx.lineTo(iconCx - 1.6, iconCy + 0.2);
        ctx.lineTo(iconCx, iconCy - 3.2);
        ctx.lineTo(iconCx + 1.6, iconCy + 0.2);
        ctx.lineTo(iconCx + 4, iconCy - 2);
        ctx.lineTo(iconCx + 4, iconCy + 3);
        ctx.closePath();
        ctx.fill();
      } else if (cap.kind === "fort") {
        ctx.fillStyle = fac.color;
        ctx.beginPath();
        ctx.moveTo(iconCx, iconCy - 3.6);
        ctx.lineTo(iconCx + 3.6, iconCy);
        ctx.lineTo(iconCx, iconCy + 3.6);
        ctx.lineTo(iconCx - 3.6, iconCy);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = p.online ? fac.color : "rgba(165, 206, 250, 0.5)";
        ctx.beginPath();
        ctx.arc(iconCx, iconCy, 3, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = isMine ? "#ffffff" : fac.light;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(p.name, pillX + padX + badgeW, pillY + pillH * 0.5 + 0.5);
    }

    ctx.restore();
  }

  function drawSelectedStructureFrame(now) {
    if (!state.selectedStructure) return;
    const step = getCellPx();
    const { kind, key } = state.selectedStructure;
    const obj = kind === "castle" ? state.castles.get(key) : kind === "fort" ? state.forts.get(key) : state.outposts.get(key);
    if (!obj) return;
    const sz = kind === "castle" ? 3 : kind === "fort" ? 2 : 1;
    const pos = tileToScreen(obj.x, obj.y);
    const L = pos.x, T = pos.y, R = pos.x + step * sz, B = pos.y + step * sz;
    const arm = Math.max(4, 7 * state.zoom);
    const pulse = 0.72 + 0.28 * Math.sin(now * 0.008);

    ctx.save();
    ctx.strokeStyle = `rgba(255, 255, 255, ${pulse.toFixed(3)})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(L, T + arm); ctx.lineTo(L, T); ctx.lineTo(L + arm, T);
    ctx.moveTo(R - arm, T); ctx.lineTo(R, T); ctx.lineTo(R, T + arm);
    ctx.moveTo(R, B - arm); ctx.lineTo(R, B); ctx.lineTo(R - arm, B);
    ctx.moveTo(L + arm, B); ctx.lineTo(L, B); ctx.lineTo(L, B - arm);
    ctx.stroke();
    ctx.restore();
  }

  function drawUnit(unit, now) {
    const sPos = worldToScreen(unit.wx, unit.wy);
    const sx = sPos.x, sy = sPos.y, margin = CELL_SIZE * 1.5;
    if (sx < -margin || sx > state.viewWidth + margin || sy < -margin || sy > state.viewHeight + margin) return;

    const fac = getOwnerTheme(state, unit.ownerId);
    const isMine = unit.ownerId === state.myPlayerId;
    const isCav = unit.unitType === "cavalry";
    const zoom = state.zoom;

    if (zoom < 0.14) {
      ctx.fillStyle = isCav ? "#ffe484" : fac.light;
      ctx.beginPath();
      ctx.arc(sx, sy, isCav ? 2.2 : 1.6, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    const elapsed = Math.max(0, now - unit.createdAt);
    const popScale = easeOutBack(clamp01(elapsed / 240));
    const dropY = (1 - easeOutCubic(clamp01(elapsed / 200))) * -8;
    const lungeT = clamp01((now - unit.lungeAt) / 180);
    const bump = lungeT > 0 && lungeT < 1 ? Math.sin(lungeT * Math.PI) : 0;
    const lungeX = unit.lungeDx * bump * (isCav ? 7 : 5) * zoom;
    const lungeY = unit.lungeDy * bump * (isCav ? 7 : 5) * zoom;
    const thrust = bump * (isCav ? 6 : 4.5);

    const speed = Math.hypot(unit.vx, unit.vy);
    const stride = speed > 0.07 ? Math.sin(unit.walkPhase) : 0;
    const bob = speed > 0.07 ? Math.abs(Math.sin(unit.walkPhase)) * (isCav ? -1.8 : -1.3) : 0;
    const unitScale = Math.max(0.45, Math.pow(zoom, 0.85));

    const ringT = clamp01(elapsed / 280);
    if (ringT < 1) {
      ctx.save();
      ctx.strokeStyle = `rgba(${fac.rgb}, ${((1 - ringT) * 0.65).toFixed(3)})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(sx, sy + 2 * unitScale, (4 + easeOutCubic(ringT) * (isCav ? 12 : 9)) * unitScale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.globalAlpha = clamp01(elapsed / 80);
    ctx.translate(sx + lungeX, sy + lungeY);
    ctx.scale(unitScale, unitScale);

    if (isMine && unit.targetId) {
      ctx.strokeStyle = `rgba(${fac.rgb}, 0.55)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(0, isCav ? 7.5 : 6.2, isCav ? 9.5 : 6.5, isCav ? 3.4 : 2.6, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    const shadowP = easeOutCubic(clamp01(elapsed / 200));
    ctx.fillStyle = `rgba(2, 8, 18, ${(0.55 * shadowP).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(0, isCav ? 7.6 : 6.4, (isCav ? 8.8 : 5.2) * shadowP, (isCav ? 2.7 : 2.0) * shadowP, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.translate(0, dropY + bob);
    ctx.scale(popScale * (unit.facing || 1), popScale);

    if (isCav) {
      const gallopA = stride * 3.8, gallopB = Math.sin(unit.walkPhase + 1.4) * 3.5;
      ctx.strokeStyle = "#8aa5cc"; ctx.lineWidth = 1.4; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(-7.2, 0.2); ctx.lineTo(-10.2, 2.2 - stride * 1.1); ctx.stroke();

      ctx.strokeStyle = "#7693bc"; ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-4.8, 2.5); ctx.lineTo(-5.8 - gallopB, 7.2);
      ctx.moveTo(4.2, 2.5); ctx.lineTo(5.2 + gallopA, 7.2);
      ctx.stroke();

      ctx.fillStyle = "#b7cee8";
      ctx.beginPath();
      ctx.moveTo(-7.2, 0.2); ctx.lineTo(4.6, -0.8); ctx.lineTo(8.2, -5.8); ctx.lineTo(10.8, -4.5);
      ctx.lineTo(9.2, -1.6); ctx.lineTo(6.4, 2.8); ctx.lineTo(-6.6, 2.8);
      ctx.closePath(); ctx.fill();

      ctx.fillStyle = fac.color; ctx.fillRect(-3.6, -0.8, 6.2, 3.6);

      ctx.strokeStyle = "#e0efff"; ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-4.0, 2.5); ctx.lineTo(-4.6 + gallopA, 7.4);
      ctx.moveTo(5.0, 2.5); ctx.lineTo(5.8 - gallopB, 7.4);
      ctx.stroke();

      ctx.fillStyle = fac.tunicLit;
      ctx.beginPath(); ctx.moveTo(-2.5, -7.2); ctx.lineTo(0.2, -7.2); ctx.lineTo(0.2, -0.6); ctx.lineTo(-2.8, -0.6); ctx.closePath(); ctx.fill();
      ctx.fillStyle = fac.tunicShade;
      ctx.beginPath(); ctx.moveTo(0.2, -7.2); ctx.lineTo(2.6, -7.2); ctx.lineTo(2.9, -0.6); ctx.lineTo(0.2, -0.6); ctx.closePath(); ctx.fill();

      ctx.fillStyle = fac.head; ctx.beginPath(); ctx.arc(0, -9.4, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = fac.color; ctx.beginPath(); ctx.arc(0, -9.8, 2.35, Math.PI, Math.PI * 2); ctx.closePath(); ctx.fill();

      ctx.fillStyle = fac.color;
      ctx.beginPath(); ctx.moveTo(-4.0, -5.8); ctx.lineTo(-1.2, -5.8); ctx.lineTo(-1.2, -2.0); ctx.lineTo(-2.6, -0.8); ctx.lineTo(-4.0, -2.0); ctx.closePath(); ctx.fill();

      ctx.strokeStyle = "#ffe484"; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(-1 + thrust * 0.4, -3.5); ctx.lineTo(13.5 + thrust, -6.5); ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.moveTo(15.2 + thrust, -6.9); ctx.lineTo(12.6 + thrust, -7.4); ctx.lineTo(12.9 + thrust, -5.4); ctx.closePath(); ctx.fill();
    } else {
      ctx.strokeStyle = fac.tunicShade; ctx.lineWidth = 1.7; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(-1, 1.5); ctx.lineTo(-1.4 - stride * 2.8, 6); ctx.stroke();
      ctx.strokeStyle = fac.tunicLit;
      ctx.beginPath(); ctx.moveTo(1, 1.5); ctx.lineTo(1.4 + stride * 2.8, 6); ctx.stroke();

      ctx.fillStyle = fac.color;
      ctx.beginPath(); ctx.moveTo(-4.6, -3.2); ctx.lineTo(-2.0, -3.2); ctx.lineTo(-2.0, 1.0); ctx.lineTo(-3.3, 2.2); ctx.lineTo(-4.6, 1.0); ctx.closePath(); ctx.fill();
      ctx.fillStyle = fac.tunicLit;
      ctx.beginPath(); ctx.moveTo(-2.6, -4.4); ctx.lineTo(0.2, -4.4); ctx.lineTo(0.2, 2.2); ctx.lineTo(-3.3, 2.2); ctx.closePath(); ctx.fill();
      ctx.fillStyle = fac.tunicShade;
      ctx.beginPath(); ctx.moveTo(0.2, -4.4); ctx.lineTo(2.8, -4.4); ctx.lineTo(3.4, 2.2); ctx.lineTo(0.2, 2.2); ctx.closePath(); ctx.fill();

      ctx.fillStyle = fac.head; ctx.beginPath(); ctx.arc(0, -6.9, 2.45, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = fac.color; ctx.beginPath(); ctx.arc(0, -7.3, 2.55, Math.PI * 1.05, Math.PI * 1.98); ctx.closePath(); ctx.fill();

      ctx.strokeStyle = fac.light; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(2.2 + thrust * 0.5, 1.5); ctx.lineTo(5.6 + thrust, -7.5); ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.moveTo(6.1 + thrust, -8.8); ctx.lineTo(4.7 + thrust, -6.5); ctx.lineTo(6.5 + thrust, -6.1); ctx.closePath(); ctx.fill();
    }
    ctx.restore();

    if (unit.hp < unit.maxHp) {
      const bw = (isCav ? 17 : 13) * unitScale;
      drawTinyHpBar(sx - bw * 0.5, sy + (isCav ? 10 : 9) * unitScale, bw, unit.hp / unit.maxHp, fac.color);
    }
  }

  function drawCombatEffects(now) {
    for (let i = state.rallyLines.length - 1; i >= 0; i--) {
      const rl = state.rallyLines[i];
      const t = (now - rl.createdAt) / 480;
      if (t >= 1) { state.rallyLines.splice(i, 1); continue; }
      const a = worldToScreen(rl.ax, rl.ay), b = worldToScreen(rl.bx, rl.by);
      ctx.save();
      ctx.strokeStyle = `rgba(${rl.color || "145, 212, 255"}, ${((1 - t) * 0.55).toFixed(3)})`;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.restore();
    }

    for (let i = state.combatRings.length - 1; i >= 0; i--) {
      const r = state.combatRings[i];
      const t = (now - r.createdAt) / 260;
      if (t >= 1) { state.combatRings.splice(i, 1); continue; }
      const p = worldToScreen(r.wx, r.wy);
      ctx.save();
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = (1 - t) * 0.72;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, (3 + easeOutCubic(t) * r.maxRadius) * Math.max(0.5, state.zoom), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawPlacementPreview() {
    if (!state.selectedBuildItem || !state.hoverScreen || !state.myPlayerId) return;
    const step = getCellPx();
    const myTheme = getTheme(state.myColorId);
    const item = state.selectedBuildItem;
    ctx.save();

    if (item === "outpost" || item === "fort" || item === "castle") {
      const size = CATALOG[item].size;
      const { wx, wy } = screenToWorld(state.hoverScreen.x, state.hoverScreen.y);
      const bx = Math.floor(wx - (size - 1) * 0.5);
      const by = Math.floor(wy - (size - 1) * 0.5);
      const valid = canPlaceMyFootprint(state, bx, by, size);

      if (valid) {
        const pSig = `${item}|${bx}|${by}|${state.territoryVersion}|${state.myPlayerId}`;
        if (state.cachedPreview.sig !== pSig) {
          const previewSet = computePreviewClaimTiles(state, item, bx, by);
          const list = [];
          for (const k of previewSet) {
            const [tx, ty] = k.split(",").map(Number);
            let mask = 0;
            if (!previewSet.has(tileKey(tx, ty - 1)) && state.territoryTiles.get(tileKey(tx, ty - 1))?.ownerId !== state.myPlayerId) mask |= 1;
            if (!previewSet.has(tileKey(tx, ty + 1)) && state.territoryTiles.get(tileKey(tx, ty + 1))?.ownerId !== state.myPlayerId) mask |= 2;
            if (!previewSet.has(tileKey(tx - 1, ty)) && state.territoryTiles.get(tileKey(tx - 1, ty))?.ownerId !== state.myPlayerId) mask |= 4;
            if (!previewSet.has(tileKey(tx + 1, ty)) && state.territoryTiles.get(tileKey(tx + 1, ty))?.ownerId !== state.myPlayerId) mask |= 8;
            list.push({ tx, ty, mask });
          }
          state.cachedPreview = { sig: pSig, tiles: list };
        }

        ctx.fillStyle = `rgba(${myTheme.rgb}, 0.12)`;
        ctx.strokeStyle = `rgba(${myTheme.rgb}, 0.58)`;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        for (const pt of state.cachedPreview.tiles) {
          const pos = tileToScreen(pt.tx, pt.ty);
          ctx.fillRect(pos.x + 0.5, pos.y + 0.5, step - 1, step - 1);
          if (pt.mask & 1) { ctx.moveTo(pos.x, pos.y + 0.5); ctx.lineTo(pos.x + step, pos.y + 0.5); }
          if (pt.mask & 2) { ctx.moveTo(pos.x, pos.y + step - 0.5); ctx.lineTo(pos.x + step, pos.y + step - 0.5); }
          if (pt.mask & 4) { ctx.moveTo(pos.x + 0.5, pos.y); ctx.lineTo(pos.x + 0.5, pos.y + step); }
          if (pt.mask & 8) { ctx.moveTo(pos.x + step - 0.5, pos.y); ctx.lineTo(pos.x + step - 0.5, pos.y + step); }
        }
        ctx.stroke();
      }

      const fp = tileToScreen(bx, by);
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = valid ? myTheme.light : "rgba(240, 93, 94, 0.82)";
      ctx.fillStyle = valid ? `rgba(${myTheme.rgb}, 0.2)` : "rgba(240, 93, 94, 0.2)";
      ctx.lineWidth = 1.4;
      ctx.fillRect(fp.x + 1, fp.y + 1, step * size - 2, step * size - 2);
      ctx.strokeRect(fp.x + 1, fp.y + 1, step * size - 2, step * size - 2);
    } else {
      const { wx, wy } = screenToWorld(state.hoverScreen.x, state.hoverScreen.y);
      const owner = state.territoryTiles.get(tileKey(Math.floor(wx), Math.floor(wy)))?.ownerId;
      const blocked = Boolean(owner && owner !== state.myPlayerId);
      const isCav = item === "cavalry";
      const r = (isCav ? 10 : 8) * Math.max(0.6, state.zoom);
      ctx.strokeStyle = blocked ? "rgba(240, 93, 94, 0.82)" : isCav ? "rgba(255, 224, 130, 0.88)" : myTheme.color;
      ctx.fillStyle = blocked ? "rgba(240, 93, 94, 0.18)" : isCav ? "rgba(255, 224, 130, 0.16)" : `rgba(${myTheme.rgb}, 0.18)`;
      ctx.lineWidth = 1.25;
      ctx.beginPath(); ctx.arc(state.hoverScreen.x, state.hoverScreen.y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  function drawFloatTexts(now) {
    for (let i = state.floatTexts.length - 1; i >= 0; i--) {
      const ft = state.floatTexts[i];
      const t = (now - ft.createdAt) / 920;
      if (t >= 1) { state.floatTexts.splice(i, 1); continue; }
      const p = worldToScreen(ft.wx, ft.wy);
      ctx.save();
      ctx.font = `700 10.5px ${MONO_FONT}`;
      ctx.fillStyle = ft.color;
      ctx.globalAlpha = 1 - t * t;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.shadowColor = "rgba(4, 12, 24, 0.94)";
      ctx.shadowBlur = 4;
      ctx.fillText(ft.text, p.x, p.y - 8 - easeOutCubic(t) * 18);
      ctx.restore();
    }
  }

  function drawAxisCoordinates() {
    const step = getCellPx();
    let axisStep = 500;
    for (const c of [5, 10, 25, 50, 100, 200, 250, 500]) {
      if (c * step >= 64) { axisStep = c; break; }
    }
    const tl = screenToWorld(0, 0), br = screenToWorld(state.viewWidth, state.viewHeight);
    const firstTx = Math.ceil((Math.floor(tl.wx) - 1) / axisStep) * axisStep;
    const firstTy = Math.ceil((Math.floor(tl.wy) - 1) / axisStep) * axisStep;

    ctx.save();
    ctx.font = `500 10.5px ${MONO_FONT}`;
    ctx.lineWidth = 1;
    ctx.shadowColor = "rgba(6, 19, 38, 0.92)";
    ctx.shadowBlur = 4;

    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (let tx = firstTx; tx <= Math.ceil(br.wx) + 1; tx += axisStep) {
      const cx = worldToScreen(tx + 0.5, 0).x;
      const alpha = smoothstep01((Math.min(cx, state.viewWidth - cx) - 28) / 22);
      if (alpha <= 0.01) continue;
      ctx.fillStyle = `rgba(${AXIS_COLOR_RGB}, ${alpha.toFixed(3)})`;
      ctx.strokeStyle = `rgba(${AXIS_COLOR_RGB}, ${(0.45 * alpha).toFixed(3)})`;
      const tickX = Math.floor(cx) + 0.5;
      ctx.beginPath(); ctx.moveTo(tickX, state.viewHeight - 5); ctx.lineTo(tickX, state.viewHeight - 2); ctx.stroke();
      ctx.fillText(String(tx === 0 ? 0 : tx), cx, state.viewHeight - 13);
    }

    ctx.textAlign = "left";
    for (let ty = firstTy; ty <= Math.ceil(br.wy) + 1; ty += axisStep) {
      const cy = worldToScreen(0, ty + 0.5).y;
      const alpha = smoothstep01((Math.min(cy, state.viewHeight - cy) - 24) / 18);
      if (alpha <= 0.01) continue;
      ctx.fillStyle = `rgba(${AXIS_COLOR_RGB}, ${alpha.toFixed(3)})`;
      ctx.strokeStyle = `rgba(${AXIS_COLOR_RGB}, ${(0.45 * alpha).toFixed(3)})`;
      const tickY = Math.floor(cy) + 0.5;
      ctx.beginPath(); ctx.moveTo(4, tickY); ctx.lineTo(7, tickY); ctx.stroke();
      ctx.fillText(String(ty === 0 ? 0 : -ty), 12, cy);
    }
    ctx.restore();
  }

  function drawTopCoordinateTab(now) {
    const { x, y } = getCenterCoords();
    const coordLabel = `[${x},${y}]`;
    const countLabel = state.myPlayerId ? String(state.stars) : "LIVE";
    const iconSize = 16, gapIcon = 5;

    ctx.save();
    ctx.font = `600 12px ${MONO_FONT}`;
    const coordW = ctx.measureText(coordLabel).width;
    const countW = ctx.measureText(countLabel).width;
    const starRowW = (state.myPlayerId ? iconSize + gapIcon : 0) + countW;

    const neededWidth = Math.max(TAB_MIN_WIDTH, Math.ceil((Math.max(coordW, starRowW, 60) + 32) / 16) * 16);
    if (neededWidth !== activeTabWidth && state.viewWidth > 0) buildTabBackdrop(neededWidth);

    if (tabBackdropEntry) {
      ctx.drawImage(tabBackdropEntry.canvas, Math.round(state.viewWidth * 0.5 - tabBackdropEntry.w * 0.5), 0, tabBackdropEntry.w, tabBackdropEntry.h);
    }

    const centerX = state.viewWidth * 0.5;
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(coordLabel, centerX, 18);

    const rowY = 36.5;
    if (state.myPlayerId) {
      const startX = centerX - starRowW * 0.5;
      const gainElapsed = now - state.lastStarGainAt;
      const gainPulse = gainElapsed >= 0 && gainElapsed < 380 ? Math.sin((gainElapsed / 380) * Math.PI) : 0;

      const s = iconSize * (1 + gainPulse * 0.24);
      ctx.save();
      ctx.translate(startX + iconSize * 0.5, rowY);
      if (gainPulse > 0.01) {
        ctx.shadowColor = `rgba(255, 226, 130, ${(0.85 * gainPulse).toFixed(3)})`;
        ctx.shadowBlur = 9 * gainPulse;
      }
      if (starImg.complete && starImg.naturalWidth > 0) ctx.drawImage(starImg, -s * 0.5, -s * 0.5, s, s);
      ctx.restore();

      const countX = startX + iconSize + gapIcon;
      ctx.fillStyle = gainPulse > 0.2 ? "#ffffff" : "#fff3d1";
      ctx.textAlign = "left";
      ctx.fillText(countLabel, countX, rowY + 0.5);

      if (gainElapsed >= 0 && gainElapsed < 650) {
        const t = gainElapsed / 650;
        ctx.save();
        ctx.font = `700 9.5px ${MONO_FONT}`;
        ctx.fillStyle = `rgba(255, 226, 130, ${(1 - t * t).toFixed(3)})`;
        ctx.textAlign = "center";
        ctx.fillText(`+${state.lastStarGainAmt}`, countX + countW * 0.5, rowY - 7 - easeOutCubic(t) * 6);
        ctx.restore();
      }

      const spendElapsed = now - state.lastStarSpendAt;
      if (spendElapsed >= 0 && spendElapsed < 600) {
        const t = spendElapsed / 600;
        ctx.save();
        ctx.font = `700 9.5px ${MONO_FONT}`;
        ctx.fillStyle = `rgba(255, 165, 165, ${(1 - t * t).toFixed(3)})`;
        ctx.textAlign = "left";
        ctx.fillText(`-${state.lastStarSpendAmt}`, countX + countW + 4, rowY - easeOutCubic(t) * 6);
        ctx.restore();
      }

      const barW = Math.max(58, Math.round(starRowW + 14));
      const barX = Math.round(centerX - barW * 0.5);
      ctx.fillStyle = "rgba(121, 190, 255, 0.16)";
      ctx.fillRect(barX, 48.5, barW, 1.6);
      ctx.fillStyle = gainPulse > 0.3 ? "#fff3c4" : "#f2b844";
      ctx.fillRect(barX, 48.5, barW * clamp01(state.starProgress), 1.6);
    } else {
      ctx.font = `700 10px ${MONO_FONT}`;
      ctx.fillStyle = "#79beff";
      ctx.fillText("SUNDAY · LIVE", centerX, rowY + 0.5);
    }
    ctx.restore();
  }

  function drawCenterCrosshair() {
    const cx = Math.floor(state.viewWidth * 0.5) + 0.5;
    const cy = Math.floor(state.viewHeight * 0.5) + 0.5;
    ctx.save();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
    ctx.lineWidth = 1;
    ctx.shadowColor = "rgba(6, 19, 38, 0.85)";
    ctx.shadowBlur = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6); ctx.lineTo(cx, cy + 6);
    ctx.moveTo(cx - 6, cy); ctx.lineTo(cx + 6, cy);
    ctx.stroke();
    ctx.restore();
  }

  function renderFrame(now) {
    const bounds = getVisibleBounds();
    updateGridCache(false);

    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    ctx.clearRect(0, 0, state.viewWidth, state.viewHeight);
    ctx.drawImage(gridCanvas, 0, 0, state.viewWidth, state.viewHeight);

    drawCombinedTerritory(bounds, now);
    drawShockwaves(now);
    drawPlacementPreview();
    drawSelectedStructureFrame(now);

    for (const op of state.outposts.values()) {
      if (op.x >= bounds.minTx && op.x <= bounds.maxTx && op.y >= bounds.minTy && op.y <= bounds.maxTy) {
        drawOutpostIcon(op, now);
      }
    }
    for (const f of state.forts.values()) {
      if (f.x + 1 >= bounds.minTx && f.x <= bounds.maxTx && f.y + 1 >= bounds.minTy && f.y <= bounds.maxTy) {
        drawFort(f, now);
      }
    }
    for (const c of state.castles.values()) {
      if (c.x + 2 >= bounds.minTx && c.x <= bounds.maxTx && c.y + 2 >= bounds.minTy && c.y <= bounds.maxTy) {
        drawCastle(c, now);
      }
    }

    drawCombatEffects(now);
    const sortedUnits = Array.from(state.units.values()).sort((a, b) => a.wy - b.wy);
    for (let i = 0; i < sortedUnits.length; i++) drawUnit(sortedUnits[i], now);

    drawCapitalNameplates();
    drawFloatTexts(now);
    drawAxisCoordinates();
    drawTopCoordinateTab(now);
    drawCenterCrosshair();
  }

  return { resize, renderFrame, screenToWorld, getCellPx };
}
