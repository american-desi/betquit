// HUD — anti-UI. Bottom-left. Whispered. Just three numbers the player
// might want to see. No health bar, no minimap, no resource counters.

import type { Component } from "solid-js";
import { Show } from "solid-js";

interface Props {
  totalEntropy: number;
  impulseRate: number;
  showImpulse: boolean; // only shows when currently being impulsive
}

export const HUD: Component<Props> = (props) => {
  return (
    <div class="hud">
      <div>
        <span class="label">entropy</span>
        <span class="value">{(props.totalEntropy * 100).toFixed(1)}%</span>
      </div>
      <Show when={props.showImpulse}>
        <div>
          <span class="label">breathe</span>
        </div>
      </Show>
    </div>
  );
};
