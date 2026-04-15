// Package api wires HTTP routes, the WebSocket hub, and the background
// tick loop that drives entropy propagation. The Server struct is the
// thing main.go constructs and hands to http.Server.
package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/american-desi/betquit/entropy/internal/entropy"
	"github.com/american-desi/betquit/entropy/internal/world"
	"github.com/google/uuid"
)

type Server struct {
	DB  *sql.DB
	Hub *Hub
}

func New(db *sql.DB) *Server {
	s := &Server{DB: db, Hub: NewHub()}
	go s.Hub.run()
	return s
}

// Routes returns the root http.Handler. We use the stdlib mux — we don't
// need a framework for the ~8 routes this game has.
func (s *Server) Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("POST /api/player", s.createPlayer)
	mux.HandleFunc("GET /api/player/{id}", s.getPlayer)
	mux.HandleFunc("GET /api/world/{id}", s.getWorld)
	mux.HandleFunc("POST /api/action", s.postAction)
	mux.HandleFunc("POST /api/session/start", s.startSession)
	mux.HandleFunc("POST /api/session/end", s.endSession)
	mux.HandleFunc("GET /api/reflections/{id}", s.getReflections)
	mux.HandleFunc("GET /api/ws/{id}", s.serveWS)
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("ok"))
	})

	return withCORS(withLogging(mux))
}

// StartTicker runs the background propagation loop. One goroutine handles
// all players; the world is small so we can afford to iterate everyone
// every few seconds.
func (s *Server) StartTicker(interval time.Duration) {
	go func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for range ticker.C {
			s.tickAll()
		}
	}()
}

func (s *Server) tickAll() {
	rows, err := s.DB.Query(`SELECT id FROM players WHERE world_alive = 1`)
	if err != nil {
		log.Printf("tick: list players: %v", err)
		return
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			continue
		}
		ids = append(ids, id)
	}
	rows.Close()

	for _, id := range ids {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		if err := entropy.Propagate(ctx, s.DB, id); err != nil {
			cancel()
			log.Printf("tick: propagate %s: %v", id, err)
			continue
		}
		total, err := entropy.RecomputeTotal(ctx, s.DB, id)
		cancel()
		if err != nil {
			continue
		}
		s.Hub.Broadcast(id, WSMessage{
			Type:    "entropy.total",
			Payload: map[string]float64{"total": total},
		})
	}
}

// -----------------------------------------------------------------------
// Handlers
// -----------------------------------------------------------------------

func (s *Server) createPlayer(w http.ResponseWriter, r *http.Request) {
	id := uuid.NewString()
	seed := time.Now().UnixNano()

	_, err := s.DB.ExecContext(r.Context(),
		`INSERT INTO players (id, world_seed) VALUES (?, ?)`,
		id, seed,
	)
	if err != nil {
		httpError(w, http.StatusInternalServerError, "create player: "+err.Error())
		return
	}
	if err := world.Generate(s.DB, id, seed); err != nil {
		httpError(w, http.StatusInternalServerError, "generate world: "+err.Error())
		return
	}

	p, err := s.loadPlayer(r, id)
	if err != nil {
		httpError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, p)
}

func (s *Server) getPlayer(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	p, err := s.loadPlayer(r, id)
	if err != nil {
		if err == sql.ErrNoRows {
			httpError(w, http.StatusNotFound, "player not found")
			return
		}
		httpError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *Server) loadPlayer(r *http.Request, id string) (*Player, error) {
	var p Player
	var lastSession sql.NullString
	var alive int
	err := s.DB.QueryRowContext(r.Context(),
		`SELECT id, created_at, world_seed, total_entropy, session_count,
		        total_playtime_seconds, last_session_at, world_alive
		   FROM players WHERE id = ?`,
		id,
	).Scan(&p.ID, &p.CreatedAt, &p.WorldSeed, &p.TotalEntropy, &p.SessionCount,
		&p.TotalPlaytimeSeconds, &lastSession, &alive)
	if err != nil {
		return nil, err
	}
	if lastSession.Valid {
		p.LastSessionAt = lastSession.String
	}
	p.WorldAlive = alive == 1
	return &p, nil
}

func (s *Server) getWorld(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	rows, err := s.DB.QueryContext(r.Context(),
		`SELECT id, x, y, tile_type, entropy, growth_stage
		   FROM world_tiles WHERE player_id = ? ORDER BY y, x`,
		id,
	)
	if err != nil {
		httpError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer rows.Close()

	out := World{Width: world.Width, Height: world.Height, Tiles: []Tile{}}
	for rows.Next() {
		var t Tile
		if err := rows.Scan(&t.ID, &t.X, &t.Y, &t.TileType, &t.Entropy, &t.GrowthStage); err != nil {
			httpError(w, http.StatusInternalServerError, err.Error())
			return
		}
		out.Tiles = append(out.Tiles, t)
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) postAction(w http.ResponseWriter, r *http.Request) {
	var req ActionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpError(w, http.StatusBadRequest, "invalid body")
		return
	}
	if req.PlayerID == "" || req.Action == "" {
		httpError(w, http.StatusBadRequest, "player_id and action required")
		return
	}

	// Resolve tile_id if caller supplied (x,y) instead.
	tileID := req.TileID
	if tileID == 0 && (req.X != 0 || req.Y != 0) {
		err := s.DB.QueryRowContext(r.Context(),
			`SELECT id FROM world_tiles WHERE player_id = ? AND x = ? AND y = ?`,
			req.PlayerID, req.X, req.Y,
		).Scan(&tileID)
		if err != nil {
			httpError(w, http.StatusNotFound, "tile not found")
			return
		}
	}

	delta, err := entropy.ApplyAction(r.Context(), s.DB, req.PlayerID, tileID, req.Action)
	if err != nil {
		httpError(w, http.StatusInternalServerError, err.Error())
		return
	}
	total, _ := entropy.RecomputeTotal(r.Context(), s.DB, req.PlayerID)

	var tileEntropy float64
	if tileID != 0 {
		s.DB.QueryRowContext(r.Context(),
			`SELECT entropy FROM world_tiles WHERE id = ?`, tileID,
		).Scan(&tileEntropy)
	}

	resp := ActionResponse{
		EntropyDelta: delta,
		TileEntropy:  tileEntropy,
		TotalEntropy: total,
	}

	// Push update so other tabs/devices of the same player see it too.
	s.Hub.Broadcast(req.PlayerID, WSMessage{
		Type: "tile.update",
		Payload: map[string]interface{}{
			"tile_id": tileID,
			"entropy": tileEntropy,
			"total":   total,
			"action":  req.Action,
		},
	})

	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) startSession(w http.ResponseWriter, r *http.Request) {
	var body struct {
		PlayerID string `json:"player_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.PlayerID == "" {
		httpError(w, http.StatusBadRequest, "player_id required")
		return
	}
	res, err := s.DB.ExecContext(r.Context(),
		`INSERT INTO sessions (player_id) VALUES (?)`, body.PlayerID,
	)
	if err != nil {
		httpError(w, http.StatusInternalServerError, err.Error())
		return
	}
	id, _ := res.LastInsertId()
	_, _ = s.DB.ExecContext(r.Context(),
		`UPDATE players SET session_count = session_count + 1, last_session_at = CURRENT_TIMESTAMP WHERE id = ?`,
		body.PlayerID,
	)
	writeJSON(w, http.StatusOK, map[string]interface{}{"session_id": id})
}

func (s *Server) endSession(w http.ResponseWriter, r *http.Request) {
	var body struct {
		SessionID int64  `json:"session_id"`
		PlayerID  string `json:"player_id"`
		Reason    string `json:"reason"`
		Seconds   int    `json:"seconds"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, http.StatusBadRequest, "invalid body")
		return
	}
	_, _ = s.DB.ExecContext(r.Context(),
		`UPDATE sessions SET ended_at = CURRENT_TIMESTAMP, end_reason = ? WHERE id = ?`,
		body.Reason, body.SessionID,
	)
	if body.PlayerID != "" && body.Seconds > 0 {
		_, _ = s.DB.ExecContext(r.Context(),
			`UPDATE players SET total_playtime_seconds = total_playtime_seconds + ? WHERE id = ?`,
			body.Seconds, body.PlayerID,
		)
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) getReflections(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	rows, err := s.DB.QueryContext(r.Context(),
		`SELECT id, message, COALESCE(context, ''), shown_at
		   FROM reflections WHERE player_id = ? AND dismissed = 0
		   ORDER BY shown_at DESC LIMIT 20`,
		id,
	)
	if err != nil {
		httpError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer rows.Close()
	out := []Reflection{}
	for rows.Next() {
		var ref Reflection
		if err := rows.Scan(&ref.ID, &ref.Message, &ref.Context, &ref.ShownAt); err == nil {
			out = append(out, ref)
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// -----------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------

func writeJSON(w http.ResponseWriter, status int, payload interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func httpError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

// withCORS permits the dev Vite server (localhost:5173) and any same-origin
// prod build. We're permissive here because there is no auth and no
// sensitive data — each player's ID is their own opaque key.
func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func withLogging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next.ServeHTTP(w, r)
		// Skip noisy WS logs.
		if !strings.HasPrefix(r.URL.Path, "/api/ws/") {
			log.Printf("%s %s %s", r.Method, r.URL.Path, time.Since(start))
		}
	})
}

