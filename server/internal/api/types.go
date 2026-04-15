package api

// DTOs shared between HTTP handlers and the WebSocket hub. Keep this file
// small — anything that needs to cross the wire should be declared here so
// the frontend's types.ts stays in sync by eyeballing one file.

type Player struct {
	ID                   string  `json:"id"`
	CreatedAt            string  `json:"created_at"`
	WorldSeed            int64   `json:"world_seed"`
	TotalEntropy         float64 `json:"total_entropy"`
	SessionCount         int     `json:"session_count"`
	TotalPlaytimeSeconds int     `json:"total_playtime_seconds"`
	LastSessionAt        string  `json:"last_session_at,omitempty"`
	WorldAlive           bool    `json:"world_alive"`
}

type Tile struct {
	ID          int64   `json:"id"`
	X           int     `json:"x"`
	Y           int     `json:"y"`
	TileType    string  `json:"tile_type"`
	Entropy     float64 `json:"entropy"`
	GrowthStage int     `json:"growth_stage"`
}

type World struct {
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Tiles  []Tile `json:"tiles"`
}

type ActionRequest struct {
	PlayerID string                 `json:"player_id"`
	Action   string                 `json:"action"`
	TileID   int64                  `json:"tile_id,omitempty"`
	X        int                    `json:"x,omitempty"`
	Y        int                    `json:"y,omitempty"`
	Metadata map[string]interface{} `json:"metadata,omitempty"`
}

type ActionResponse struct {
	EntropyDelta float64 `json:"entropy_delta"`
	TileEntropy  float64 `json:"tile_entropy"`
	TotalEntropy float64 `json:"total_entropy"`
}

// WSMessage is the envelope for anything pushed over the WebSocket.
// Type is a discriminator; Payload is the already-encoded JSON document.
type WSMessage struct {
	Type    string      `json:"type"`
	Payload interface{} `json:"payload"`
}

type Reflection struct {
	ID       int64  `json:"id"`
	Message  string `json:"message"`
	Context  string `json:"context,omitempty"`
	ShownAt  string `json:"shown_at"`
}
