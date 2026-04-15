// App — the top-level Solid component. Handles:
//   - Player identity (persisted to localStorage as an opaque UUID).
//   - Booting the Engine once a canvas is mounted.
//   - Surfacing the tiny HUD and, if needed, the world-death screen.

import { Component, createSignal, onCleanup, onMount, Show } from "solid-js";
import { api } from "./api/client";
import { Engine } from "./game/Engine";
import { HUD } from "./ui/HUD";
import { WorldDeath } from "./ui/WorldDeath";

const PLAYER_ID_KEY = "entropy:player_id";

async function ensurePlayerID(): Promise<string> {
  let id = localStorage.getItem(PLAYER_ID_KEY);
  if (id) {
    // Verify the server still knows this player. If not (DB was wiped,
    // etc.), create a new one rather than showing an error loop.
    try {
      await api.getPlayer(id);
      return id;
    } catch {
      // fall through to create a new player
    }
  }
  const player = await api.createPlayer();
  localStorage.setItem(PLAYER_ID_KEY, player.id);
  return player.id;
}

export const App: Component = () => {
  const [status, setStatus] = createSignal<"loading" | "ready" | "dead" | "error">("loading");
  const [totalEntropy, setTotalEntropy] = createSignal(0);
  const [impulseRate, setImpulseRate] = createSignal(0);
  const [errMsg, setErrMsg] = createSignal("");
  let canvasRef: HTMLCanvasElement | undefined;
  let engine: Engine | undefined;
  let sessionID: number | null = null;
  const sessionStart = Date.now();

  onMount(async () => {
    try {
      const id = await ensurePlayerID();
      if (!canvasRef) return;
      engine = new Engine(canvasRef, id, {
        onTick: (info) => {
          setTotalEntropy(info.totalEntropy);
          setImpulseRate(info.impulseRate);
          if (info.totalEntropy >= 0.999) setStatus("dead");
        },
      });
      await engine.boot();

      const sess = await api.startSession(id);
      sessionID = sess.session_id;

      // expose for console debugging
      (window as unknown as { __entropy: Engine }).__entropy = engine;

      setStatus("ready");
    } catch (e) {
      console.error(e);
      setErrMsg((e as Error).message);
      setStatus("error");
    }
  });

  onCleanup(() => {
    engine?.shutdown();
    if (sessionID != null) {
      const id = localStorage.getItem(PLAYER_ID_KEY);
      if (id) {
        const seconds = Math.floor((Date.now() - sessionStart) / 1000);
        api.endSession(sessionID, id, seconds, "page_close").catch(() => {});
      }
    }
  });

  const handleReset = async () => {
    localStorage.removeItem(PLAYER_ID_KEY);
    location.reload();
  };

  return (
    <>
      <canvas ref={canvasRef} class="entropy-canvas" />
      <Show when={status() === "ready"}>
        <HUD
          totalEntropy={totalEntropy()}
          impulseRate={impulseRate()}
          showImpulse={impulseRate() > 0.6}
        />
      </Show>
      <Show when={status() === "dead"}>
        <WorldDeath onReset={handleReset} />
      </Show>
      <Show when={status() === "error"}>
        <div class="world-death">
          <h1>THE WORLD CANNOT BE REACHED</h1>
          <p>{errMsg()}</p>
        </div>
      </Show>
    </>
  );
};
