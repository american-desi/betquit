// Package entropy implements ENTROPY's core behavioral-physics law.
//
// Every action in the game either raises or lowers entropy on specific
// tiles. Entropy is the universal currency of degradation — it spreads,
// it desaturates, it eventually kills the world if left unchecked.
//
// Design constraints:
//   - Entropy is bounded in [0,1]. Saturation is intentional: the player
//     should never see a number climb to 1.7 and feel helpless.
//   - Recovery is SLOW and NONLINEAR. Small patient actions yield small
//     returns early, compounding later. This mirrors neural rewiring.
//   - Contagion is local. High-entropy tiles bleed into their 4-neighbors
//     each tick, but only a tiny fraction — enough to matter over hours,
//     not seconds.
package entropy

import (
	"context"
	"database/sql"
	"math"
	"time"
)

// Action weight table. These numbers live in code rather than a DB table
// because tuning them is a creative act, not user data. When we iterate on
// the "feel" of the game, we'll edit this file.
var ActionWeights = map[string]float64{
	// Impulsive actions — raise entropy.
	"click_rapid":       0.012,
	"temptation_taken":  0.05,
	"force_growth":      0.03,
	"overconsume":       0.02,
	"hoard":             0.015,

	// Patient actions — lower entropy (negative values).
	"patience_held":      -0.004,
	"temptation_resisted": -0.015,
	"tend_gentle":        -0.008,
	"rest":               -0.01,
	"reflection_read":    -0.005,
	"absence_return":     -0.02,
}

// ApplyAction mutates a single tile's entropy and returns the delta actually
// applied (post-clamping). Returns 0 if the action has no entropy cost.
func ApplyAction(ctx context.Context, db *sql.DB, playerID string, tileID int64, action string) (float64, error) {
	weight, ok := ActionWeights[action]
	if !ok || weight == 0 {
		return 0, nil
	}
	// Nonlinear recovery: lowering entropy near zero gets harder. This is
	// the "last 10 %" of rewiring that nobody talks about.
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()

	var current float64
	if err := tx.QueryRowContext(ctx,
		`SELECT entropy FROM world_tiles WHERE id = ? AND player_id = ?`,
		tileID, playerID,
	).Scan(&current); err != nil {
		return 0, err
	}

	delta := weight
	if weight < 0 {
		// Recovery harder near zero: scale by sqrt(current).
		delta = weight * math.Sqrt(math.Max(current, 0.05))
	}
	next := Clamp(current + delta)
	actualDelta := next - current

	now := time.Now().UTC()
	if _, err := tx.ExecContext(ctx,
		`UPDATE world_tiles SET entropy = ?, last_tended_at = ? WHERE id = ?`,
		next, now, tileID,
	); err != nil {
		return 0, err
	}

	if _, err := tx.ExecContext(ctx,
		`INSERT INTO behavioral_events (player_id, event_type, entropy_delta, created_at) VALUES (?, ?, ?, ?)`,
		playerID, action, actualDelta, now,
	); err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return actualDelta, nil
}

// Propagate runs one contagion tick across all of a player's tiles. High
// entropy bleeds into 4-neighbors at a small rate. Called from the
// background tick loop, NOT from request handlers.
func Propagate(ctx context.Context, db *sql.DB, playerID string) error {
	rows, err := db.QueryContext(ctx,
		`SELECT id, x, y, entropy FROM world_tiles WHERE player_id = ?`,
		playerID,
	)
	if err != nil {
		return err
	}

	type tile struct {
		id      int64
		x, y    int
		entropy float64
	}
	// Build an (x,y)->tile map in memory. World is small (48x48), so this
	// is ~2.3k entries — cheap.
	grid := make(map[[2]int]*tile)
	for rows.Next() {
		t := &tile{}
		if err := rows.Scan(&t.id, &t.x, &t.y, &t.entropy); err != nil {
			rows.Close()
			return err
		}
		grid[[2]int{t.x, t.y}] = t
	}
	rows.Close()

	const (
		bleedRate  = 0.002 // per-tick fraction of neighbor gap transferred
		threshold  = 0.20  // tiles below this don't radiate
		globalDecay = 0.0005 // tiny natural recovery per tick everywhere
	)

	// Compute deltas in a separate pass so order of iteration doesn't matter.
	deltas := make(map[int64]float64, len(grid))
	dirs := [4][2]int{{1, 0}, {-1, 0}, {0, 1}, {0, -1}}

	for _, t := range grid {
		// Gentle natural recovery — the world trends toward life if left alone.
		deltas[t.id] -= globalDecay

		if t.entropy < threshold {
			continue
		}
		for _, d := range dirs {
			n, ok := grid[[2]int{t.x + d[0], t.y + d[1]}]
			if !ok {
				continue
			}
			gap := t.entropy - n.entropy
			if gap <= 0 {
				continue
			}
			transfer := gap * bleedRate
			deltas[n.id] += transfer
		}
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	stmt, err := tx.PrepareContext(ctx, `UPDATE world_tiles SET entropy = ? WHERE id = ?`)
	if err != nil {
		return err
	}
	defer stmt.Close()

	for _, t := range grid {
		d := deltas[t.id]
		if d == 0 {
			continue
		}
		next := Clamp(t.entropy + d)
		if next == t.entropy {
			continue
		}
		if _, err := stmt.ExecContext(ctx, next, t.id); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// RecomputeTotal recalculates player.total_entropy from the tile grid.
// Call after any batch that mutated many tiles. The total is the mean —
// not the sum — so it stays in [0,1] and represents "average world health".
func RecomputeTotal(ctx context.Context, db *sql.DB, playerID string) (float64, error) {
	var avg sql.NullFloat64
	if err := db.QueryRowContext(ctx,
		`SELECT AVG(entropy) FROM world_tiles WHERE player_id = ?`,
		playerID,
	).Scan(&avg); err != nil {
		return 0, err
	}
	val := 0.0
	if avg.Valid {
		val = avg.Float64
	}
	alive := 1
	if val >= 0.999 {
		alive = 0
	}
	if _, err := db.ExecContext(ctx,
		`UPDATE players SET total_entropy = ?, world_alive = ? WHERE id = ?`,
		val, alive, playerID,
	); err != nil {
		return 0, err
	}
	return val, nil
}

// Clamp restricts a value to [0,1]. Used anywhere entropy is written.
func Clamp(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}
