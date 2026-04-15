// Input handles pointer (mouse + touch) and keyboard events, plus the
// IMPULSE DETECTION that is central to the behavioral physics of ENTROPY.
//
// Impulse detection fires `onImpulsiveClick` when the player clicks faster
// than a sustainable rate. It is deliberately lenient — we don't want to
// punish people for playing, only to make visible when they're being
// compulsive.

import type { Camera } from "./Camera";
import { rapidClickRate } from "../utils/entropy";

export type TileClickEvent = {
  tileX: number;
  tileY: number;
  impulsive: boolean;
  impulseRate: number; // 0..1
};

export interface InputCallbacks {
  onTileClick?: (ev: TileClickEvent) => void;
  onPan?: (dx: number, dy: number) => void;
  onZoom?: (screenX: number, screenY: number, factor: number) => void;
}

export class Input {
  private clickTimestamps: number[] = [];
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragMoved = false;
  private pointers = new Map<number, { x: number; y: number }>();
  private lastPinchDist = 0;

  constructor(
    public canvas: HTMLCanvasElement,
    public camera: Camera,
    public callbacks: InputCallbacks,
  ) {
    this.attach();
  }

  /** Current impulsive-click rate in [0,1]. 1 == very compulsive. */
  currentImpulseRate(nowMs = performance.now()): number {
    return rapidClickRate(this.clickTimestamps, nowMs);
  }

  private attach() {
    const c = this.canvas;
    c.addEventListener("pointerdown", this.onPointerDown);
    c.addEventListener("pointermove", this.onPointerMove);
    c.addEventListener("pointerup", this.onPointerUp);
    c.addEventListener("pointercancel", this.onPointerUp);
    c.addEventListener("wheel", this.onWheel, { passive: false });
    c.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  detach() {
    const c = this.canvas;
    c.removeEventListener("pointerdown", this.onPointerDown);
    c.removeEventListener("pointermove", this.onPointerMove);
    c.removeEventListener("pointerup", this.onPointerUp);
    c.removeEventListener("pointercancel", this.onPointerUp);
    c.removeEventListener("wheel", this.onWheel);
  }

  private onPointerDown = (e: PointerEvent) => {
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) {
      this.dragging = true;
      this.dragMoved = false;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
    }
    if (this.pointers.size === 2) {
      this.lastPinchDist = this.pinchDistance();
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX;
    p.y = e.clientY;

    if (this.pointers.size === 2) {
      // Pinch-to-zoom.
      const d = this.pinchDistance();
      if (this.lastPinchDist > 0) {
        const factor = d / this.lastPinchDist;
        const [a, b] = [...this.pointers.values()];
        const cx = (a.x + b.x) / 2;
        const cy = (a.y + b.y) / 2;
        const rect = this.canvas.getBoundingClientRect();
        this.callbacks.onZoom?.(cx - rect.left, cy - rect.top, factor);
      }
      this.lastPinchDist = d;
      return;
    }

    if (this.dragging && this.pointers.size === 1) {
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      if (Math.hypot(e.clientX - this.dragStartX, e.clientY - this.dragStartY) > 5) {
        this.dragMoved = true;
      }
      if (this.dragMoved) this.callbacks.onPan?.(dx, dy);
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.lastPinchDist = 0;

    if (this.dragging && !this.dragMoved) {
      // This was a tap, not a drag.
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const world = this.camera.screenToWorld(sx, sy);
      const tx = Math.floor(world.x + 0.5);
      const ty = Math.floor(world.y + 0.5);

      const now = performance.now();
      this.clickTimestamps.push(now);
      // Trim window — keep last 3s only.
      const cutoff = now - 3000;
      while (this.clickTimestamps.length && this.clickTimestamps[0] < cutoff) {
        this.clickTimestamps.shift();
      }
      const rate = rapidClickRate(this.clickTimestamps, now);

      this.callbacks.onTileClick?.({
        tileX: tx,
        tileY: ty,
        impulsive: rate > 0.6,
        impulseRate: rate,
      });
    }
    if (this.pointers.size === 0) this.dragging = false;
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    this.callbacks.onZoom?.(e.clientX - rect.left, e.clientY - rect.top, factor);
  };

  private pinchDistance(): number {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }
}
