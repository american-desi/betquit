# ENTROPY

A browser-based meditative open-world game whose physics mirror dopamine
neuroscience. Fast, impulsive actions decay the world. Patient, compounding
actions build it. The player's world IS their nervous system made visible.

This repository contains the **foundation** — Phases 1–2 of the roadmap:
a living canvas with a real entropy system, client–server state sync, and
click-velocity impulse detection.

## Repository layout

```
.
├── server/                     Go backend (single static binary)
│   ├── cmd/entropy/main.go     process entry, flags, http.Server
│   └── internal/
│       ├── api/                REST + WebSocket (gorilla/websocket)
│       ├── db/                 SQLite (modernc.org/sqlite, pure Go)
│       ├── entropy/            core behavioral-physics law
│       └── world/              per-seed map generation (value noise)
└── web/                        Solid.js + Vite frontend
    ├── src/
    │   ├── game/               engine, renderer, camera, input, world state
    │   ├── ui/                 anti-UI HUD, world-death screen
    │   ├── api/                typed fetch + auto-reconnecting WebSocket
    │   └── utils/              entropy math, time/day-phase helpers
    └── index.html
```

## What's wired up

- **Tile world** — 48×48 per player, generated deterministically from a seed
  via value noise (soil / water / stone / forest / ruin).
- **Entropy system** — every action mutates a tile's entropy (`[0,1]`),
  writes a `behavioral_events` row, and the tile's neighbors bleed on each
  background tick (contagion). Recovery is `sqrt`-scaled so the last 10 %
  gets harder.
- **Impulse detection** — client tracks click timestamps over a 1 s sliding
  window; >6 clicks/sec submits `click_rapid` (raises entropy). Calm taps
  submit `tend_gentle` (lowers it).
- **Optimistic updates** — the client applies a guess immediately; the
  server's WebSocket push overwrites if it diverges.
- **Day/night cycle** — real-time driven; one real hour = one in-game day.
  Sky color lerps through a tuned gradient table.
- **No accounts** — player ID lives in localStorage. Anyone with the UUID
  owns that world.

## Running locally

```sh
# backend — starts HTTP + WS on :8787, SQLite at ./entropy.db
cd server
go run ./cmd/entropy

# frontend — Vite dev server on :5173, proxies /api to the backend
cd web
npm install
npm run dev
```

Open http://localhost:5173. A new player + world is created on first visit
and cached in `localStorage`. Click tiles gently to tend them; click rapidly
to decay them. Watch the entropy percentage in the bottom-left.

## Production build

```sh
# build the static web bundle
cd web && npm run build   # outputs web/dist

# build the static server binary
cd server && CGO_ENABLED=0 go build -o entropy ./cmd/entropy

# run with embedded web assets
./entropy -web ../web/dist -addr :8787 -db entropy.db
```

Put Caddy in front of `:8787` and you have a single-VPS deploy.

## Bundle size

The current web bundle is **~24 KB JS / ~9 KB gzipped** — well within the
500 KB budget laid out in the design prompt. There is headroom for the
audio engine (Phase 6) and behavioral dashboard (Phase 7) before we need
to think about code-splitting.

## API quick reference

| Method | Path                         | Purpose                                      |
|--------|------------------------------|----------------------------------------------|
| POST   | `/api/player`                | create new player + generate world           |
| GET    | `/api/player/:id`            | player state                                 |
| GET    | `/api/world/:id`             | full tile list for player                    |
| POST   | `/api/action`                | submit player action (click, tend, etc.)     |
| POST   | `/api/session/start`         | mark session start                           |
| POST   | `/api/session/end`           | mark session end + playtime                  |
| GET    | `/api/reflections/:id`       | pending reflection prompts                   |
| WS     | `/api/ws/:id`                | live world state updates for that player     |

WebSocket frames are `{type, payload}` envelopes. Current types:
`tile.update` (entropy changed for one tile) and `entropy.total`
(background-tick world health recompute).

## Where the design prompt lives next

Phase 3 (Growth): `growth_entities` already has a table. Next step is a
client-side system that renders growth stages and a server-side ticker
that compounds growth over time — especially for entities with
`requires_absence = 1`, which intentionally only grow while you're offline.

Phase 4 (Temptation): `temptations` schema exists. Need an engine that
offers context-aware temptations based on recent behavioral events and
records outcomes.

Phase 5 (Reflection): `reflections` schema exists. Need a generator that
reads recent `behavioral_events` and composes one-sentence observations
in the voice of the world.

Phase 6 (Audio): Web Audio API generative soundscape — nothing wired up
yet.

## Philosophy

The game never tells you it's helping you. It never uses the words
"addiction," "therapy," "recovery," or "health." The world simply
operates on laws that happen to mirror the neuroscience of behavioral
change. The player discovers these laws through play, not instruction.
The insight is earned, not delivered.
