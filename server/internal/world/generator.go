// Package world generates the initial tile map for a new player's world.
//
// We want each seed to produce a unique but recognizable landscape. The map
// is generated with a tiny value-noise field so biomes form organic blobs
// rather than random salt-and-pepper noise. Bringing in a full Perlin impl
// would be overkill for the foundation; we can upgrade later.
package world

import (
	"database/sql"
	"fmt"
	"math"
	"math/rand"
)

// Size of the generated world in tiles. Small enough that a full snapshot
// fits comfortably in a single HTTP response and big enough that the player
// has somewhere to wander. Can be tuned per-seed later.
const (
	Width  = 48
	Height = 48
)

// Tile types. These are strings rather than ints so the SQLite rows remain
// human-readable when someone inspects the DB.
const (
	TileSoil   = "soil"
	TileWater  = "water"
	TileStone  = "stone"
	TileForest = "forest"
	TileRuin   = "ruin"
)

// Generate inserts Width*Height tiles for playerID using the given seed.
// Must be called inside a transaction if you want atomicity; we wrap here.
func Generate(db *sql.DB, playerID string, seed int64) error {
	tx, err := db.Begin()
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback()

	stmt, err := tx.Prepare(`INSERT INTO world_tiles (player_id, x, y, tile_type, entropy) VALUES (?, ?, ?, ?, 0.0)`)
	if err != nil {
		return fmt.Errorf("prepare insert: %w", err)
	}
	defer stmt.Close()

	rng := rand.New(rand.NewSource(seed))
	// Pre-generate noise grid. Value noise via bilinear interpolation of a
	// coarse lattice — cheap, deterministic per seed, looks organic enough.
	noise := valueNoise(rng, Width, Height, 8)

	for y := 0; y < Height; y++ {
		for x := 0; x < Width; x++ {
			v := noise[y*Width+x]
			tile := classify(v)
			if _, err := stmt.Exec(playerID, x, y, tile); err != nil {
				return fmt.Errorf("insert tile (%d,%d): %w", x, y, err)
			}
		}
	}
	return tx.Commit()
}

// classify maps a noise value in [0,1] to a tile type. Thresholds are tuned
// so water is uncommon (so placement feels intentional) and soil dominates
// (it's the player's primary canvas).
func classify(v float64) string {
	switch {
	case v < 0.18:
		return TileWater
	case v < 0.32:
		return TileStone
	case v < 0.72:
		return TileSoil
	case v < 0.90:
		return TileForest
	default:
		return TileRuin
	}
}

// valueNoise returns a flat [w*h] slice of values in [0,1], interpolated
// bilinearly from a coarse lattice of size `lattice x lattice` corners.
// A few octaves would be fancier; a single octave reads as gentle blobs,
// which is exactly what we want for biomes.
func valueNoise(rng *rand.Rand, w, h, lattice int) []float64 {
	corners := make([]float64, (lattice+1)*(lattice+1))
	for i := range corners {
		corners[i] = rng.Float64()
	}

	out := make([]float64, w*h)
	cellW := float64(w) / float64(lattice)
	cellH := float64(h) / float64(lattice)

	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			fx := float64(x) / cellW
			fy := float64(y) / cellH
			ix := int(math.Floor(fx))
			iy := int(math.Floor(fy))
			tx := fx - float64(ix)
			ty := fy - float64(iy)

			// Smoothstep for gentler transitions than raw lerp.
			tx = tx * tx * (3 - 2*tx)
			ty = ty * ty * (3 - 2*ty)

			i00 := corners[iy*(lattice+1)+ix]
			i10 := corners[iy*(lattice+1)+ix+1]
			i01 := corners[(iy+1)*(lattice+1)+ix]
			i11 := corners[(iy+1)*(lattice+1)+ix+1]

			top := i00*(1-tx) + i10*tx
			bot := i01*(1-tx) + i11*tx
			out[y*w+x] = top*(1-ty) + bot*ty
		}
	}
	return out
}
