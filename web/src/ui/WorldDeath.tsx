// WorldDeath — the permadeath screen. Shown when total entropy reaches 1.0.
// Intentionally haunting rather than punitive. No "you lost" — the world
// simply stopped.

import type { Component } from "solid-js";

interface Props {
  onReset: () => void;
}

export const WorldDeath: Component<Props> = (props) => {
  return (
    <div class="world-death">
      <h1>THE WORLD IS STILL</h1>
      <p>
        Nothing here moves anymore. What you tended, you also outpaced. A new
        seed is waiting, if you want one.
      </p>
      <button onClick={props.onReset}>begin again</button>
    </div>
  );
};
