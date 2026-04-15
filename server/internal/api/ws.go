package api

import (
	"log"
	"net/http"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// Hub is a tiny pub/sub of {playerID -> active sockets}. We don't need rooms
// or user-to-user messaging; each player only ever listens to their own
// world's updates (possibly across multiple tabs or devices).
type Hub struct {
	mu      sync.RWMutex
	clients map[string]map[*client]struct{}
	publish chan broadcast
}

type broadcast struct {
	playerID string
	msg      WSMessage
}

type client struct {
	playerID string
	conn     *websocket.Conn
	send     chan WSMessage
	hub      *Hub
}

func NewHub() *Hub {
	return &Hub{
		clients: make(map[string]map[*client]struct{}),
		publish: make(chan broadcast, 256),
	}
}

// Broadcast is the public fire-and-forget entry point. Safe to call from
// any goroutine; if the channel is full we drop (world state is eventually
// consistent anyway — next tick will correct it).
func (h *Hub) Broadcast(playerID string, msg WSMessage) {
	select {
	case h.publish <- broadcast{playerID, msg}:
	default:
		log.Printf("ws: publish channel full, dropping %s/%s", playerID, msg.Type)
	}
}

func (h *Hub) run() {
	for b := range h.publish {
		h.mu.RLock()
		set := h.clients[b.playerID]
		for c := range set {
			select {
			case c.send <- b.msg:
			default:
				// Slow client — drop message rather than block the hub.
			}
		}
		h.mu.RUnlock()
	}
}

func (h *Hub) register(c *client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	set, ok := h.clients[c.playerID]
	if !ok {
		set = make(map[*client]struct{})
		h.clients[c.playerID] = set
	}
	set[c] = struct{}{}
}

func (h *Hub) unregister(c *client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if set, ok := h.clients[c.playerID]; ok {
		delete(set, c)
		if len(set) == 0 {
			delete(h.clients, c.playerID)
		}
	}
}

// upgrader allows any origin; the game has no cookies and no auth to steal.
// If we add auth later, this must be locked down.
var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true },
}

func (s *Server) serveWS(w http.ResponseWriter, r *http.Request) {
	playerID := r.PathValue("id")
	if playerID == "" {
		http.Error(w, "missing player id", http.StatusBadRequest)
		return
	}
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	c := &client{
		playerID: playerID,
		conn:     conn,
		send:     make(chan WSMessage, 32),
		hub:      s.Hub,
	}
	s.Hub.register(c)
	go c.writePump()
	c.readPump()
}

const (
	writeWait  = 10 * time.Second
	pongWait   = 60 * time.Second
	pingPeriod = (pongWait * 9) / 10
)

func (c *client) readPump() {
	defer func() {
		c.hub.unregister(c)
		c.conn.Close()
		close(c.send)
	}()
	c.conn.SetReadLimit(4096)
	c.conn.SetReadDeadline(time.Now().Add(pongWait))
	c.conn.SetPongHandler(func(string) error {
		c.conn.SetReadDeadline(time.Now().Add(pongWait))
		return nil
	})
	// We don't currently accept any client->server messages over WS.
	// All mutations go through the REST API so they're easy to debug.
	for {
		if _, _, err := c.conn.ReadMessage(); err != nil {
			return
		}
	}
}

func (c *client) writePump() {
	ticker := time.NewTicker(pingPeriod)
	defer ticker.Stop()
	for {
		select {
		case msg, ok := <-c.send:
			c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if !ok {
				c.conn.WriteMessage(websocket.CloseMessage, nil)
				return
			}
			if err := c.conn.WriteJSON(msg); err != nil {
				return
			}
		case <-ticker.C:
			c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}
