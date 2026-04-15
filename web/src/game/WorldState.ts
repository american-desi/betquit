// Authoritative-local mirror of world state. The server is the source of
// truth, but we keep a client-side copy for rendering latency reasons.
// Incoming WS messages mutate this store; the renderer reads it every frame.

import type { Tile, World } from "../api/types";

export class WorldState {
  width = 0;
  height = 0;
  // Tiles indexed by id for O(1) updates from WS messages.
  private byID = new Map<number, Tile>();
  // Tiles indexed by (x,y) for O(1) rendering lookups.
  private byXY: (Tile | undefined)[] = [];
  // Monotonic revision — any mutation bumps it so the renderer can cheaply
  // decide whether to rebuild a cached framebuffer.
  rev = 0;

  load(world: World) {
    this.width = world.width;
    this.height = world.height;
    this.byID.clear();
    this.byXY = new Array(world.width * world.height);
    for (const t of world.tiles) {
      this.byID.set(t.id, t);
      this.byXY[t.y * world.width + t.x] = t;
    }
    this.rev++;
  }

  getByID(id: number): Tile | undefined {
    return this.byID.get(id);
  }

  get(x: number, y: number): Tile | undefined {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return undefined;
    return this.byXY[y * this.width + x];
  }

  /** Update a tile's entropy from a WS push. */
  updateEntropy(tileID: number, entropy: number) {
    const t = this.byID.get(tileID);
    if (!t) return;
    if (t.entropy === entropy) return;
    t.entropy = entropy;
    this.rev++;
  }

  /** Iterate tiles within a bounding box (inclusive). Avoids allocating. */
  forEachInRect(x0: number, y0: number, x1: number, y1: number, fn: (t: Tile) => void) {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const t = this.byXY[y * this.width + x];
        if (t) fn(t);
      }
    }
  }
}
