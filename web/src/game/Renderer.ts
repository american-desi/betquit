// Renderer draws the tile map, entropy overlays, and ambient effects onto
// an HTML5 canvas. We draw fresh every frame (simple, correct) and rely on
// the small world size to keep it cheap on mobile.
//
// Rendering layers, bottom to top:
//   1. Sky tint (full-screen rect colored by day phase)
//   2. Base tile colors
//   3. Entropy overlay (desaturation + cracks at high entropy)
//   4. Ambient particles (fireflies at low entropy, static at high)
//   5. Vignette

import type { Camera } from "./Camera";
import type { WorldState } from "./WorldState";
import type { Tile, TileType } from "../api/types";
import { clamp, tintForEntropy } from "../utils/entropy";
import { dayPhase } from "../utils/time";

// Base colors per tile type. Stored as rgb tuples so we can interpolate.
const TILE_BASE: Record<TileType, [number, number, number]> = {
  soil:   [78, 62, 44],
  water:  [44, 70, 92],
  stone:  [92, 92, 96],
  forest: [38, 72, 48],
  ruin:   [70, 60, 58],
};

// Variation color used to break up flat tile fields — lerped in by a
// deterministic per-tile noise based on (x,y).
const TILE_HIGH: Record<TileType, [number, number, number]> = {
  soil:   [108, 88, 60],
  water:  [70, 100, 130],
  stone:  [130, 130, 138],
  forest: [60, 104, 68],
  ruin:   [96, 82, 78],
};

export interface RendererOptions {
  anchorMs: number; // when the player's day started
}

export class Renderer {
  ctx: CanvasRenderingContext2D;
  lastDrawMs = 0;
  // Firefly particles — lazily allocated; count scales with low-entropy area.
  private fireflies: Firefly[] = [];

  constructor(
    public canvas: HTMLCanvasElement,
    public camera: Camera,
    public world: WorldState,
    public opts: RendererOptions,
  ) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("canvas 2d context not available");
    this.ctx = ctx;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.floor(rect.width * dpr);
    this.canvas.height = Math.floor(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.camera.setViewport(rect.width, rect.height);
  }

  draw(nowMs: number) {
    this.lastDrawMs = nowMs;
    const { ctx, camera, world } = this;
    const { width: vw, height: vh } = camera.viewportW
      ? { width: camera.viewportW, height: camera.viewportH }
      : { width: this.canvas.width, height: this.canvas.height };

    const phase = dayPhase(nowMs, this.opts.anchorMs);

    // 1. Sky background.
    ctx.fillStyle = `rgb(${phase.sky.r | 0}, ${phase.sky.g | 0}, ${phase.sky.b | 0})`;
    ctx.fillRect(0, 0, vw, vh);

    // 2. Tiles.
    const rect = camera.visibleTileRect();
    const ts = camera.effectiveTileSize();

    // Multiply sky brightness into tile color so tiles dim at night.
    const dayBrightness = clamp(
      (phase.sky.r + phase.sky.g + phase.sky.b) / (3 * 200),
      0.25,
      1.0,
    );

    world.forEachInRect(rect.x0, rect.y0, rect.x1, rect.y1, (t: Tile) => {
      const sp = camera.worldToScreen(t.x, t.y);
      drawTile(ctx, t, sp.x, sp.y, ts, dayBrightness);
    });

    // 3. Entropy overlay — cracks and digital glitch artifacts above a
    //    threshold. Cheap: just stroke lines with randomness keyed by tile id.
    world.forEachInRect(rect.x0, rect.y0, rect.x1, rect.y1, (t: Tile) => {
      if (t.entropy < 0.45) return;
      const sp = camera.worldToScreen(t.x, t.y);
      drawCracks(ctx, t, sp.x, sp.y, ts);
    });

    // 4. Ambient particles.
    this.updateFireflies(nowMs, phase.name);
    drawFireflies(ctx, this.fireflies, vw, vh);

    // 5. Vignette — subtle, always on; darker at night.
    drawVignette(ctx, vw, vh, dayBrightness);
  }

  private updateFireflies(nowMs: number, phaseName: string) {
    const targetCount = phaseName === "night" || phaseName === "dusk" ? 40 : 10;
    const dt = Math.min(0.1, (nowMs - (this.fireflyLastMs || nowMs)) / 1000);
    this.fireflyLastMs = nowMs;

    while (this.fireflies.length < targetCount) {
      this.fireflies.push({
        x: Math.random() * this.camera.viewportW,
        y: Math.random() * this.camera.viewportH,
        phase: Math.random() * Math.PI * 2,
        speed: 0.2 + Math.random() * 0.3,
      });
    }
    while (this.fireflies.length > targetCount) this.fireflies.pop();

    for (const f of this.fireflies) {
      f.phase += dt * f.speed;
      f.x += Math.cos(f.phase) * 0.5;
      f.y += Math.sin(f.phase * 0.7) * 0.3;
      // Wrap.
      if (f.x < 0) f.x += this.camera.viewportW;
      if (f.x > this.camera.viewportW) f.x -= this.camera.viewportW;
      if (f.y < 0) f.y += this.camera.viewportH;
      if (f.y > this.camera.viewportH) f.y -= this.camera.viewportH;
    }
  }
  private fireflyLastMs = 0;
}

interface Firefly {
  x: number;
  y: number;
  phase: number;
  speed: number;
}

function drawTile(
  ctx: CanvasRenderingContext2D,
  t: Tile,
  sx: number,
  sy: number,
  ts: number,
  dayBrightness: number,
) {
  const base = TILE_BASE[t.tile_type] || TILE_BASE.soil;
  const high = TILE_HIGH[t.tile_type] || TILE_HIGH.soil;

  // Cheap per-tile noise so flat fields get texture. Hash (x,y) deterministically.
  const h = hash2(t.x, t.y);
  const mix = (h & 0xff) / 255;

  const rFull = base[0] + (high[0] - base[0]) * mix;
  const gFull = base[1] + (high[1] - base[1]) * mix;
  const bFull = base[2] + (high[2] - base[2]) * mix;

  // Entropy desaturates: pull toward grey, then add dim overlay.
  const e = clamp(t.entropy);
  const grey = (rFull + gFull + bFull) / 3;
  const r = rFull * (1 - e * 0.6) + grey * (e * 0.6);
  const g = gFull * (1 - e * 0.6) + grey * (e * 0.6);
  const b = bFull * (1 - e * 0.6) + grey * (e * 0.6);

  ctx.fillStyle = `rgb(${(r * dayBrightness) | 0}, ${(g * dayBrightness) | 0}, ${(b * dayBrightness) | 0})`;
  // Small epsilon so tiles don't show seams from sub-pixel rounding.
  ctx.fillRect(sx - ts / 2, sy - ts / 2, ts + 1, ts + 1);

  const tint = tintForEntropy(t.entropy);
  if (tint.a > 0.01) {
    ctx.fillStyle = `rgba(${tint.r | 0}, ${tint.g | 0}, ${tint.b | 0}, ${tint.a})`;
    ctx.fillRect(sx - ts / 2, sy - ts / 2, ts + 1, ts + 1);
  }
}

function drawCracks(
  ctx: CanvasRenderingContext2D,
  t: Tile,
  sx: number,
  sy: number,
  ts: number,
) {
  const e = clamp(t.entropy);
  const n = Math.floor((e - 0.45) * 8); // 0..4 cracks
  if (n <= 0) return;
  ctx.save();
  ctx.strokeStyle = `rgba(15, 12, 10, ${0.3 + e * 0.5})`;
  ctx.lineWidth = Math.max(1, ts * 0.04);
  const half = ts / 2;
  for (let i = 0; i < n; i++) {
    const h = hash2(t.x * 31 + i, t.y * 17 + i);
    const ax = sx + ((h & 0xff) / 255 - 0.5) * ts;
    const ay = sy + (((h >> 8) & 0xff) / 255 - 0.5) * ts;
    const bx = ax + (((h >> 16) & 0xff) / 255 - 0.5) * half;
    const by = ay + (((h >> 24) & 0xff) / 255 - 0.5) * half;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
  }
  ctx.restore();
}

function drawFireflies(
  ctx: CanvasRenderingContext2D,
  flies: Firefly[],
  _vw: number,
  _vh: number,
) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const f of flies) {
    const alpha = 0.4 + 0.5 * Math.abs(Math.sin(f.phase));
    const r = 2 + Math.abs(Math.sin(f.phase * 0.8));
    const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r * 3);
    grad.addColorStop(0, `rgba(245, 230, 160, ${alpha})`);
    grad.addColorStop(1, "rgba(245, 230, 160, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(f.x, f.y, r * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawVignette(ctx: CanvasRenderingContext2D, w: number, h: number, dayBrightness: number) {
  const strength = 0.25 + (1 - dayBrightness) * 0.4;
  const grad = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.7);
  grad.addColorStop(0, "rgba(0,0,0,0)");
  grad.addColorStop(1, `rgba(0,0,0,${strength})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
}

// Cheap deterministic 32-bit integer hash of (x,y). Used anywhere we need
// per-tile randomness that doesn't shimmer between frames.
function hash2(x: number, y: number): number {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263;
  h = (h ^ (h >>> 13)) * 1274126177;
  return (h ^ (h >>> 16)) >>> 0;
}
