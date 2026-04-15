// Engine is the top-level orchestrator for the client game loop. It owns
// the canvas, the camera, the world state, the input handler, the
// renderer, the entropy system, and the live WebSocket. One instance
// lives for the duration of the page.

import { Camera } from "./Camera";
import { Input, type TileClickEvent } from "./Input";
import { Renderer } from "./Renderer";
import { WorldState } from "./WorldState";
import { EntropySystem } from "./EntropySystem";
import { api, LiveSocket } from "../api/client";
import type { Tile, TileUpdatePayload } from "../api/types";

export interface EngineEvents {
  onTick?: (info: EngineTick) => void;
}

export interface EngineTick {
  fps: number;
  impulseRate: number;
  totalEntropy: number;
}

export class Engine {
  canvas: HTMLCanvasElement;
  camera!: Camera;
  renderer!: Renderer;
  input!: Input;
  world = new WorldState();
  entropy!: EntropySystem;
  socket!: LiveSocket;

  playerID: string;
  private running = false;
  private rafHandle = 0;
  private frameCount = 0;
  private fpsLastMs = 0;
  private fps = 0;
  private totalEntropy = 0;
  private anchorMs = Date.now();

  constructor(canvas: HTMLCanvasElement, playerID: string, private events: EngineEvents = {}) {
    this.canvas = canvas;
    this.playerID = playerID;
  }

  async boot() {
    // Fetch world + player state in parallel.
    const [world, player] = await Promise.all([
      api.getWorld(this.playerID),
      api.getPlayer(this.playerID),
    ]);
    this.world.load(world);
    this.totalEntropy = player.total_entropy;

    this.camera = new Camera({
      worldWidth: world.width,
      worldHeight: world.height,
      tileSize: 24,
      minZoom: 0.5,
      maxZoom: 3,
    });

    this.renderer = new Renderer(this.canvas, this.camera, this.world, { anchorMs: this.anchorMs });
    this.renderer.resize();

    this.entropy = new EntropySystem(this.playerID, this.world);

    this.input = new Input(this.canvas, this.camera, {
      onTileClick: (ev: TileClickEvent) => this.entropy.handleClick(ev),
      onPan: (dx: number, dy: number) => this.camera.panByPixels(dx, dy),
      onZoom: (x: number, y: number, f: number) => this.camera.zoomAt(x, y, f),
    });

    this.socket = new LiveSocket(this.playerID);
    this.socket.onMessage((msg) => this.onWSMessage(msg.type, msg.payload));
    this.socket.connect();

    window.addEventListener("resize", this.onResize);
    this.start();
  }

  shutdown() {
    this.running = false;
    cancelAnimationFrame(this.rafHandle);
    this.input?.detach();
    this.socket?.close();
    window.removeEventListener("resize", this.onResize);
  }

  private onResize = () => {
    this.renderer.resize();
  };

  private onWSMessage(type: string, payload: unknown) {
    if (type === "tile.update") {
      const p = payload as TileUpdatePayload;
      this.world.updateEntropy(p.tile_id, p.entropy);
      this.totalEntropy = p.total;
    } else if (type === "entropy.total") {
      const p = payload as { total: number };
      this.totalEntropy = p.total;
    }
  }

  private start() {
    this.running = true;
    const loop = (t: number) => {
      if (!this.running) return;
      this.rafHandle = requestAnimationFrame(loop);
      this.renderer.draw(t);
      this.frameCount++;
      if (t - this.fpsLastMs >= 500) {
        this.fps = (this.frameCount * 1000) / (t - this.fpsLastMs);
        this.fpsLastMs = t;
        this.frameCount = 0;
        this.events.onTick?.({
          fps: this.fps,
          impulseRate: this.input.currentImpulseRate(t),
          totalEntropy: this.totalEntropy,
        });
      }
    };
    this.fpsLastMs = performance.now();
    this.rafHandle = requestAnimationFrame(loop);
  }

  // Utility for debugging — kept on the instance so it can be invoked from
  // the browser console: window.__entropy.dumpTile(x, y).
  dumpTile(x: number, y: number): Tile | undefined {
    return this.world.get(x, y);
  }
}
