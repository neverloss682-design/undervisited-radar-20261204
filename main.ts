// Undervisited Radar — rank the next Roblox breakout.
//
// Model (fitted on the 12 public practice snapshots, kept deliberately
// simple so it generalises to the hidden weeks):
//  * Growers (released > 5 days ago) are ranked by projected 30-day
//    visits / visits still needed to reach 100k. Projection = recent
//    3-day level x a damped exponential trend (log-slope of the last
//    7 days, weight 24) x a staying-power factor from favorites share
//    and session length. One-day spikes that fade are detected (peak
//    far above the rest of the series, last day well below the peak)
//    and collapse to their baseline level.
//  * Launches (released <= 5 days ago) are a lottery: ~1 in 8 with a
//    strong first day breaks out, and level barely separates winners.
//    They are ranked separately (last-day level capped at 1200, times
//    staying power) and only fill a small tail slot of the list.
//  * Week kind is estimated from the platform drift — the median
//    log-slope over all games — which separates viral / normal /
//    quiet / no-breakout weeks cleanly. It sets how many picks we
//    list and how strict the projection bar is; in no-breakout-like
//    weeks only an overwhelming projection is listed, so the answer
//    is usually the empty list (worth full points there).
// Deterministic, no dependencies, no randomness.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

type Game = {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
};

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

// Least-squares slope of log(daily) over a day window, nonzero days only.
function logSlope(d: number[], from: number, to: number): number {
  const pts: [number, number][] = [];
  for (let i = from; i < to && i < d.length; i++) {
    if (d[i] > 0) pts.push([i, Math.log(d[i])]);
  }
  if (pts.length < 2) return 0;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, y] of pts) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const n = pts.length;
  const den = n * sxx - sx * sx;
  return den === 0 ? 0 : (n * sxy - sx * sy) / den;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

// Staying power: favorites share and session length, both noisy but real.
function stayFactor(g: Game): number {
  const fav = g.visits > 0 ? g.favorites / g.visits : 0;
  return (
    (0.75 + 0.5 * clamp(fav / 0.08, 0, 1.5)) *
    (0.85 + 0.3 * clamp(g.avg_session_min / 20, 0, 1.5))
  );
}

// Projected 30-day visits / visits still needed, for an older game.
function growRatio(g: Game): number {
  const d = g.daily_visits;
  const n = d.length;
  const last = d[n - 1];
  const m3 = mean(d.slice(Math.max(0, n - 3)));
  const med = median(d);
  const mx = Math.max(...d);
  const mxIdx = d.indexOf(mx);
  const rest = d.filter((x) => x !== mx);
  const spikeRatio = mx / Math.max(1, median(rest.length ? rest : d));

  let gr = logSlope(d, Math.max(0, n - 7), n);
  if (d.slice(Math.max(0, n - 7)).filter((x) => x > 0).length < 2) {
    gr = logSlope(d, 0, n);
  }
  gr = clamp(gr, -0.1, 0.3);

  // A one-day spike that fades: peak far above the rest of the series
  // with the last day well below it. Such games collapse to baseline.
  const nz = d.filter((x) => x > 0).length;
  const fader =
    nz >= 8 &&
    (spikeRatio > 8 ||
      (mxIdx <= n - 3 && last < 0.45 * mx && mx > 3 * Math.max(1, med)));

  const level = fader ? med : m3;
  const mult = fader ? 1 : 1 + 24 * Math.max(0, gr);
  const need = 100000 - g.visits;
  if (need <= 0) return 0;
  return (level * 30 * mult * stayFactor(g)) / need;
}

// Launch score: last-day level (capped — very high first days rarely
// break out) times staying power. Only used for the tail slot.
function launchScore(g: Game): number {
  const d = g.daily_visits;
  return Math.min(d[d.length - 1], 1200) * stayFactor(g);
}

function main(): void {
  const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  let files: string[] = [];
  try {
    files = readdirSync(inDir).filter((f) => f.endsWith(".in"));
  } catch {
    return;
  }
  if (files.length === 0) return;
  files.sort();
  const file = files[0];
  const id = file.slice(0, -3);
  const snap = JSON.parse(readFileSync(join(inDir, file), "utf8")) as {
    games: Game[];
  };
  const games = snap.games || [];

  // Week kind from the platform drift: median log-slope over all games.
  const drift = median(
    games.map((g) => logSlope(g.daily_visits, 0, g.daily_visits.length)),
  );

  // maxPicks / minRatio / launchSlots per week kind.
  let maxPicks: number;
  let minRatio: number;
  let launchSlots: number;
  if (drift > 0.02) {
    maxPicks = 10; minRatio = 0.5; launchSlots = 1; // viral
  } else if (drift > -0.002) {
    maxPicks = 5; minRatio = 0.4; launchSlots = 1; // normal
  } else if (drift > -0.014) {
    maxPicks = 3; minRatio = 1.0; launchSlots = 0; // quiet
  } else {
    maxPicks = 3; minRatio = 3.0; launchSlots = 0; // no-breakout-like
  }

  const elig = games.filter((g) => g.visits < 25000);
  const growers = elig
    .filter((g) => g.days_since_release > 5)
    .map((g) => ({ id: g.id, ratio: growRatio(g) }))
    .filter((s) => s.ratio >= minRatio)
    .sort((a, b) => b.ratio - a.ratio || (a.id < b.id ? -1 : 1));
  const launches = elig
    .filter((g) => g.days_since_release <= 5)
    .map((g) => ({ id: g.id, score: launchScore(g) }))
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));

  const picks: string[] = [];
  const growTake = Math.min(growers.length, maxPicks - launchSlots);
  for (let i = 0; i < growTake; i++) picks.push(growers[i].id);
  for (let i = 0; i < launchSlots && picks.length < maxPicks && i < launches.length; i++) {
    picks.push(launches[i].id);
  }

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, id + ".out"), JSON.stringify({ ranked: picks }));
}

main();
