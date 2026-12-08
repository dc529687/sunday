# World Builder — Sunday

Full-screen, instant-play persistent multiplayer browser strategy game running on **Cloudflare Workers + SQLite Durable Objects + WebSocket Hibernation**.

**Live Server:** https://sunday.dc529687.workers.dev

## Features

- **`.io`-Style Username Sign-In:** Pick a username and banner color over the live streaming world before entering. Zero accounts, zero downloads.
- **Pure Player-vs-Player World:** No AI bots, no pre-placed NPC forts, and no simulated opponents — every rival empire on the infinite map is another real person signed onto the server.
- **Always-Visible Central Stronghold Nameplate:** Every player's central Outpost, Fort, or Brick Castle permanently displays their username at every zoom level (from close tactical combat all the way out to 1,000+ tile strategic atlas scale). When promoted via `2×2` Fort or `3×3` Castle combines — or if destroyed while other strongholds survive — the nameplate automatically tracks the player's central stronghold.
- **Organic Metaball Territory:** Nearby structures organically fuse borders, bridge corridors, and enclose interior space, dynamically contesting borders against neighboring players.
- **Structure Progression:**
  - **Outpost (`1×1`, `5 ★`):** Claims territory and speeds up star generation (`-1s / -2s / -3s`).
  - **Fort (`2×2`, `20 ★` or free `2×2` Outpost combine):** Walled stone bastion (`-6s / -8s / -10s`).
  - **Brick Castle (`3×3`, `45 ★` or free `3×3` Outpost / Fort + 5 Outposts combine):** Massive masonry fortress (`-12s / -15s / -18s`) that unlocks **Cavalry**.
- **Autonomous Living Armies:** Free-roaming **Troops (`1 ★`)** and fast-charging **Cavalry (`3 ★`)** steer smoothly across continuous space, patrol home bases, heal inside friendly territory, rally to flank rival units, and siege rival strongholds for star bounties.

## Controls

| Action | Control |
| :--- | :--- |
| **Pan Camera** | Click-and-drag (left/middle mouse) or `WASD` / Arrow keys |
| **Zoom (Tactical ↔ 1,000+ Tiles)** | Mouse wheel or pinch centered on cursor |
| **Quick-Build Hotkeys** | `1` Outpost · `2` Fort · `3` Castle · `4` Troop · `5` Cavalry |
| **Toggle Build Drawer** | `B` or `Tab` (or drag right-side handle) |
| **Return to Central Base** | `H` or `Home` (or click your username pill) |
| **Cancel / Clear Selection** | Right-click or `Esc` |

## Architecture

- `src/index.js` — Cloudflare Worker entrypoint serving `/health`, `/api/status`, upgrading `/ws` to the authoritative `WorldRoom` Durable Object, and delegating frontend assets to Workers Static Assets (`env.ASSETS`).
- `src/world-room.js` & `src/simulation.js` — SQLite-backed Durable Object (`WorldRoom`) with WebSocket Hibernation, spatial-hashed autonomous army AI, organic metaball territory evaluation, and self-rescheduling alarms (10 Hz active combat, ~2 Hz peaceful building, full zero-CPU hibernation when no players are connected).
- `src/shared.js` — Shared economy constants, color palettes, metaball influence formulas, and validation helpers.
- `public/` — Static full-screen browser client (`index.html`, `styles.css`, `assets/star.svg`, `favicon.svg`, and ES modules `js/config.js`, `js/territory.js`, `js/render.js`, `js/main.js`).
