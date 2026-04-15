// entropy is the single-binary ENTROPY server. It owns the SQLite database,
// the HTTP+WebSocket API, the background entropy-propagation ticker, and
// optionally serves the pre-built web bundle.
//
// Typical deployment is one process on one VPS behind Caddy, so this stays
// deliberately simple: flags for the things that change per-environment,
// no config files, no service discovery.
package main

import (
	"flag"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/american-desi/betquit/entropy/internal/api"
	"github.com/american-desi/betquit/entropy/internal/db"
)

func main() {
	addr := flag.String("addr", ":8787", "listen address")
	dbPath := flag.String("db", "entropy.db", "path to SQLite database file")
	webDir := flag.String("web", "", "optional directory of pre-built web assets to serve")
	tick := flag.Duration("tick", 10*time.Second, "entropy propagation tick interval")
	flag.Parse()

	absDB, err := filepath.Abs(*dbPath)
	if err != nil {
		log.Fatalf("resolve db path: %v", err)
	}
	log.Printf("entropy: db=%s addr=%s tick=%s", absDB, *addr, *tick)

	database, err := db.Open(absDB)
	if err != nil {
		log.Fatalf("open db: %v", err)
	}
	defer database.Close()

	server := api.New(database)
	server.StartTicker(*tick)

	mux := http.NewServeMux()
	mux.Handle("/api/", server.Routes())
	mux.Handle("/ws/", server.Routes()) // alias so /ws/<id> works too

	if *webDir != "" {
		info, err := os.Stat(*webDir)
		if err != nil || !info.IsDir() {
			log.Fatalf("web dir %q not found", *webDir)
		}
		fs := http.FileServer(http.Dir(*webDir))
		// SPA fallback: serve index.html for unknown paths so client-side
		// routing works.
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			p := filepath.Join(*webDir, r.URL.Path)
			if _, err := os.Stat(p); os.IsNotExist(err) {
				http.ServeFile(w, r, filepath.Join(*webDir, "index.html"))
				return
			}
			fs.ServeHTTP(w, r)
		})
		log.Printf("entropy: serving static assets from %s", *webDir)
	}

	srv := &http.Server{
		Addr:              *addr,
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Printf("entropy: listening on %s", *addr)
	if err := srv.ListenAndServe(); err != nil {
		log.Fatalf("server: %v", err)
	}
}
