// Entropy math utilities used by the renderer, input detector, and HUD.
// Kept intentionally tiny — these are pure functions with no dependencies.

export const ENTROPY_MIN = 0;
export const ENTROPY_MAX = 1;

export function clamp(v: number, min = ENTROPY_MIN, max = ENTROPY_MAX): number {
  return v < min ? min : v > max ? max : v;
}

/** Linearly interpolate between a and b by t in [0,1]. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * rapidClickRate returns a 0..1 signal representing how impulsively the player
 * has been clicking over the last `windowMs` milliseconds. 0 = calm, 1 = very
 * rapid. The threshold of 6 clicks/sec is tuned empirically: below that feels
 * deliberate, above it feels compulsive.
 */
export function rapidClickRate(timestamps: number[], nowMs: number, windowMs = 1000): number {
  const cutoff = nowMs - windowMs;
  let count = 0;
  for (let i = timestamps.length - 1; i >= 0; i--) {
    if (timestamps[i] < cutoff) break;
    count++;
  }
  const clicksPerSec = (count * 1000) / windowMs;
  return clamp(clicksPerSec / 6);
}

/**
 * tintForEntropy returns an RGBA overlay color for a tile given its entropy
 * value. Used by the renderer to desaturate and grey-out decayed tiles.
 * Math is tuned by feel, not theory: the world should look lush at e=0 and
 * haunting at e=1 without ever being fully black (we still want to see).
 */
export function tintForEntropy(e: number): { r: number; g: number; b: number; a: number } {
  const t = clamp(e);
  // Desaturation pulls the tile toward a muted brownish-grey.
  const r = lerp(0, 46, t);
  const g = lerp(0, 40, t);
  const b = lerp(0, 38, t);
  const a = t * 0.65;
  return { r, g, b, a };
}
