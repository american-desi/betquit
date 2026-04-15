// Camera handles the transformation between world coordinates (tile units)
// and screen coordinates (pixels). It supports pan and zoom with gentle
// clamping so the player can't get lost in the void.

export interface CameraConfig {
  worldWidth: number;   // in tiles
  worldHeight: number;  // in tiles
  tileSize: number;     // base pixel size of one tile at zoom=1
  minZoom: number;
  maxZoom: number;
}

export class Camera {
  // Center of view in tile units (can be fractional).
  x: number;
  y: number;
  zoom: number;
  viewportW = 0;
  viewportH = 0;

  constructor(public cfg: CameraConfig) {
    this.x = cfg.worldWidth / 2;
    this.y = cfg.worldHeight / 2;
    this.zoom = 1;
  }

  setViewport(w: number, h: number) {
    this.viewportW = w;
    this.viewportH = h;
    this.clampPosition();
  }

  panByPixels(dx: number, dy: number) {
    const ts = this.effectiveTileSize();
    this.x -= dx / ts;
    this.y -= dy / ts;
    this.clampPosition();
  }

  zoomAt(screenX: number, screenY: number, factor: number) {
    const before = this.screenToWorld(screenX, screenY);
    const next = Math.max(this.cfg.minZoom, Math.min(this.cfg.maxZoom, this.zoom * factor));
    this.zoom = next;
    const after = this.screenToWorld(screenX, screenY);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
    this.clampPosition();
  }

  effectiveTileSize(): number {
    return this.cfg.tileSize * this.zoom;
  }

  /** Convert screen pixel to world tile coord (fractional). */
  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    const ts = this.effectiveTileSize();
    const cx = this.viewportW / 2;
    const cy = this.viewportH / 2;
    return {
      x: this.x + (sx - cx) / ts,
      y: this.y + (sy - cy) / ts,
    };
  }

  /** Convert world tile coord to screen pixel. */
  worldToScreen(wx: number, wy: number): { x: number; y: number } {
    const ts = this.effectiveTileSize();
    const cx = this.viewportW / 2;
    const cy = this.viewportH / 2;
    return {
      x: cx + (wx - this.x) * ts,
      y: cy + (wy - this.y) * ts,
    };
  }

  /** Return the inclusive tile-coord rectangle currently visible. */
  visibleTileRect(): { x0: number; y0: number; x1: number; y1: number } {
    const ts = this.effectiveTileSize();
    const halfW = this.viewportW / 2 / ts;
    const halfH = this.viewportH / 2 / ts;
    return {
      x0: Math.max(0, Math.floor(this.x - halfW) - 1),
      y0: Math.max(0, Math.floor(this.y - halfH) - 1),
      x1: Math.min(this.cfg.worldWidth - 1, Math.ceil(this.x + halfW) + 1),
      y1: Math.min(this.cfg.worldHeight - 1, Math.ceil(this.y + halfH) + 1),
    };
  }

  private clampPosition() {
    // Keep the camera center within the world bounds with a small margin.
    const margin = 2;
    this.x = Math.max(margin, Math.min(this.cfg.worldWidth - margin, this.x));
    this.y = Math.max(margin, Math.min(this.cfg.worldHeight - margin, this.y));
  }
}
