-- ENTROPY schema. SQLite (WAL). All timestamps are UTC.

CREATE TABLE IF NOT EXISTS players (
    id TEXT PRIMARY KEY,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    world_seed INTEGER NOT NULL,
    total_entropy REAL NOT NULL DEFAULT 0.0,
    session_count INTEGER NOT NULL DEFAULT 0,
    total_playtime_seconds INTEGER NOT NULL DEFAULT 0,
    last_session_at DATETIME,
    world_alive INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS world_tiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    x INTEGER NOT NULL,
    y INTEGER NOT NULL,
    tile_type TEXT NOT NULL,
    entropy REAL NOT NULL DEFAULT 0.0,
    growth_stage INTEGER NOT NULL DEFAULT 0,
    last_tended_at DATETIME,
    planted_at DATETIME,
    UNIQUE(player_id, x, y)
);

CREATE INDEX IF NOT EXISTS idx_tiles_player ON world_tiles(player_id);
CREATE INDEX IF NOT EXISTS idx_tiles_entropy ON world_tiles(player_id, entropy);

CREATE TABLE IF NOT EXISTS behavioral_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    metadata TEXT,
    entropy_delta REAL NOT NULL DEFAULT 0.0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_events_player_time ON behavioral_events(player_id, created_at);
CREATE INDEX IF NOT EXISTS idx_events_type ON behavioral_events(event_type);

CREATE TABLE IF NOT EXISTS growth_entities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    tile_id INTEGER REFERENCES world_tiles(id) ON DELETE CASCADE,
    entity_type TEXT NOT NULL,
    growth_value REAL NOT NULL DEFAULT 0.0,
    max_growth REAL NOT NULL DEFAULT 1.0,
    growth_rate REAL NOT NULL DEFAULT 0.01,
    requires_absence INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_growth_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_growth_player ON growth_entities(player_id);
CREATE INDEX IF NOT EXISTS idx_growth_tile ON growth_entities(tile_id);

CREATE TABLE IF NOT EXISTS temptations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    temptation_type TEXT NOT NULL,
    offered_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    resolved_at DATETIME,
    outcome TEXT,
    entropy_cost REAL NOT NULL DEFAULT 0.0,
    payload TEXT
);

CREATE INDEX IF NOT EXISTS idx_temptations_player ON temptations(player_id);

CREATE TABLE IF NOT EXISTS reflections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    message TEXT NOT NULL,
    context TEXT,
    shown_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    dismissed INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_reflections_player ON reflections(player_id);

CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at DATETIME,
    entropy_delta REAL NOT NULL DEFAULT 0.0,
    end_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_player ON sessions(player_id);
