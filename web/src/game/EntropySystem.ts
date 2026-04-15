// Client-side entropy coordinator. Translates player actions into action
// strings the server's entropy.ApplyAction understands, and optimistically
// updates local state so the UI feels responsive even on laggy links.
//
// The server remains the authority — its WebSocket pushes will overwrite
// our optimistic guesses if they diverge.

import type { WorldState } from "./WorldState";
import type { TileClickEvent } from "./Input";
import { api } from "../api/client";
import { clamp } from "../utils/entropy";

// Optimistic-update deltas. These should loosely match the server's
// ActionWeights table (server/internal/entropy/system.go). Intentionally
// pessimistic (slightly larger magnitude) so if we're wrong, we err on the
// side of showing the player consequence immediately.
const OPTIMISTIC_DELTA: Record<string, number> = {
  click_rapid: 0.015,
  tend_gentle: -0.005,
};

export class EntropySystem {
  constructor(
    private playerID: string,
    private world: WorldState,
  ) {}

  /**
   * Handle a tile click. Decides which action to submit based on whether
   * the click was impulsive or deliberate, applies an optimistic local
   * update, and fires the network request.
   */
  async handleClick(ev: TileClickEvent) {
    const tile = this.world.get(ev.tileX, ev.tileY);
    if (!tile) return;

    const action = ev.impulsive ? "click_rapid" : "tend_gentle";
    const guess = OPTIMISTIC_DELTA[action] ?? 0;
    this.world.updateEntropy(tile.id, clamp(tile.entropy + guess));

    try {
      const resp = await api.action({
        player_id: this.playerID,
        action,
        tile_id: tile.id,
        metadata: { impulse_rate: ev.impulseRate },
      });
      // Server is truth — overwrite optimistic value.
      this.world.updateEntropy(tile.id, resp.tile_entropy);
    } catch (err) {
      // On failure, roll back the optimistic update.
      this.world.updateEntropy(tile.id, tile.entropy);
      console.warn("entropy action failed:", err);
    }
  }
}
