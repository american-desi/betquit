// Time mapping between real wall-clock and in-game "world time".
//
// One real hour == one in-game day. Dawn/dusk are therefore every 30 real
// minutes, which is also the soft session cap — the game gently asks you
// to stop at sundown. That is not a coincidence.

export const REAL_SECONDS_PER_DAY = 60 * 60; // 1 real hour = 1 game day

export interface DayPhase {
  /** 0..1 position in the current day (0 = midnight, 0.5 = noon). */
  t: number;
  /** Short name of the current phase. */
  name: "night" | "dawn" | "day" | "dusk";
  /** Interpolated sky color, used by the renderer for global color temp. */
  sky: { r: number; g: number; b: number };
}

/** Returns the current day phase given a real-time anchor (ms). */
export function dayPhase(nowMs: number, anchorMs = 0): DayPhase {
  const elapsed = (nowMs - anchorMs) / 1000;
  const t = ((elapsed % REAL_SECONDS_PER_DAY) + REAL_SECONDS_PER_DAY) % REAL_SECONDS_PER_DAY;
  const frac = t / REAL_SECONDS_PER_DAY;

  let name: DayPhase["name"];
  if (frac < 0.2) name = "night";
  else if (frac < 0.3) name = "dawn";
  else if (frac < 0.7) name = "day";
  else if (frac < 0.8) name = "dusk";
  else name = "night";

  return { t: frac, name, sky: skyColor(frac) };
}

// Sky color curve — sampled via a tiny gradient table. Looks better than a
// pure trig function and is easy to tune by editing the table.
const SKY_STOPS: Array<[number, [number, number, number]]> = [
  [0.0, [8, 10, 18]],    // midnight
  [0.2, [20, 24, 40]],   // pre-dawn
  [0.28, [110, 80, 70]], // dawn
  [0.35, [200, 160, 110]],
  [0.5, [160, 180, 190]], // noon
  [0.7, [180, 130, 90]],
  [0.78, [80, 50, 60]],  // dusk
  [0.85, [20, 18, 30]],
  [1.0, [8, 10, 18]],
];

function skyColor(frac: number): { r: number; g: number; b: number } {
  for (let i = 0; i < SKY_STOPS.length - 1; i++) {
    const [t0, c0] = SKY_STOPS[i];
    const [t1, c1] = SKY_STOPS[i + 1];
    if (frac >= t0 && frac <= t1) {
      const k = (frac - t0) / (t1 - t0);
      return {
        r: c0[0] + (c1[0] - c0[0]) * k,
        g: c0[1] + (c1[1] - c0[1]) * k,
        b: c0[2] + (c1[2] - c0[2]) * k,
      };
    }
  }
  return { r: 8, g: 10, b: 18 };
}
