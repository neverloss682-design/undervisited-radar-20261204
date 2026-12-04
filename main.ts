// Undervisited Radar — pick the Roblox games most likely to cross
// 100k visits in the next 30 days.
//
// How it works, in brief:
//  - Established games (out more than 5 days) are scored by how much of
//    the gap to 100k their next 30 days would cover: recent daily level
//    times a damped growth trend, times a retention factor built from
//    favorites share and session length. A single-day spike that fades
//    is spotted and reset to the game's ordinary level.
//  - Brand-new launches (5 days or fewer) are judged on their own: their
//    first-day level, capped, times the same retention factor. They only
//    ever fill the last slot or two.
//  - The whole platform's drift — the median log-slope across every game
//    in the snapshot — tells us what kind of week this is (viral, flat,
//    quiet, or dead), and that sets how long the list may be and how
//    strong a projection has to be to earn a place. In a dead-looking
//    week only a runaway projection gets listed, so the answer is
//    usually an empty list.
// Pure TypeScript, no imports beyond node:fs / node:path, deterministic.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TARGET = 100000;
const VISIT_CAP = 25000;
const LAUNCH_AGE = 5;

type Entry = {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
};

// --- small numeric helpers ---------------------------------------------

function mid(values: number[]): number {
  if (values.length === 0) return 0;
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.floor(ordered.length / 2)];
}

function avg(values: number[]): number {
  if (values.length === 0) return 0;
  let total = 0;
  for (const v of values) total += v;
  return total / values.length;
}

function bound(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

// Least-squares slope of log(daily visits) over days [from, to).
// Days with zero visits carry no log, so they are skipped; with fewer
// than two usable days the slope is 0.
function trendSlope(series: number[], from: number, to: number): number {
  const points: Array<[number, number]> = [];
  for (let i = from; i < to && i < series.length; i++) {
    if (series[i] > 0) points.push([i, Math.log(series[i])]);
  }
  if (points.length < 2) return 0;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, y] of points) {
    sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  const n = points.length;
  const denom = n * sxx - sx * sx;
  return denom === 0 ? 0 : (n * sxy - sx * sy) / denom;
}

// Retention: how much of a game's audience sticks. Favorites share and
// session length are both noisy, but both point the same way.
function retention(game: Entry): number {
  const favShare = game.visits > 0 ? game.favorites / game.visits : 0;
  const favPart = 0.75 + 0.5 * bound(favShare / 0.08, 0, 1.5);
  const sessPart = 0.85 + 0.3 * bound(game.avg_session_min / 20, 0, 1.5);
  return favPart * sessPart;
}

// --- scoring ------------------------------------------------------------

// For an established game: projected 30-day visits divided by the visits
// still needed to reach 100k. Projection = recent 3-day level x a damped
// trend multiplier x retention. A fading one-day spike collapses the
// level to the series median and kills the trend multiplier.
function coverage(game: Entry): number {
  const series = game.daily_visits;
  const n = series.length;
  const recent = avg(series.slice(Math.max(0, n - 3)));
  const typical = mid(series);
  const peak = Math.max(...series);
  const peakDay = series.indexOf(peak);
  const others = series.filter((v) => v !== peak);
  const peakRatio = peak / Math.max(1, mid(others.length > 0 ? others : series));
  const last = series[n - 1];

  let slope = trendSlope(series, Math.max(0, n - 7), n);
  const recentDays = series.slice(Math.max(0, n - 7)).filter((v) => v > 0).length;
  if (recentDays < 2) slope = trendSlope(series, 0, n);
  slope = bound(slope, -0.1, 0.3);

  const nonzero = series.filter((v) => v > 0).length;
  const fadingSpike =
    nonzero >= 8 &&
    (peakRatio > 8 ||
      (peakDay <= n - 3 && last < 0.45 * peak && peak > 3 * Math.max(1, typical)));

  const level = fadingSpike ? typical : recent;
  const growth = fadingSpike ? 1 : 1 + 24 * Math.max(0, slope);
  const gap = TARGET - game.visits;
  if (gap <= 0) return 0;
  return (level * 30 * growth * retention(game)) / gap;
}

// For a fresh launch: last-day level, capped so a huge first day does
// not dominate, times retention. Only ever used for the tail slot.
function launchAppeal(game: Entry): number {
  const series = game.daily_visits;
  return Math.min(series[series.length - 1], 1200) * retention(game);
}

// --- week regime --------------------------------------------------------
// The platform drift (median log-slope across all games) separates the
// four week kinds; each kind gets its own list length, projection bar,
// and number of launch slots.
function regime(drift: number): { picks: number; bar: number; launches: number } {
  if (drift > 0.02) return { picks: 10, bar: 0.5, launches: 1 }; // viral
  if (drift > -0.002) return { picks: 5, bar: 0.4, launches: 1 }; // normal
  if (drift > -0.014) return { picks: 3, bar: 1.0, launches: 0 }; // quiet
  return { picks: 3, bar: 3.0, launches: 0 }; // nothing breaking out
}

function run(): void {
  const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  let files: string[];
  try {
    files = readdirSync(inDir).filter((f) => f.endsWith(".in")).sort();
  } catch {
    return;
  }
  if (files.length === 0) return;
  const file = files[0];
  const id = file.slice(0, -3);
  const snapshot = JSON.parse(readFileSync(join(inDir, file), "utf8")) as {
    games: Entry[];
  };
  const games = snapshot.games ?? [];

  const drift = mid(games.map((g) => trendSlope(g.daily_visits, 0, g.daily_visits.length)));
  const { picks, bar, launches } = regime(drift);

  const eligible = games.filter((g) => g.visits < VISIT_CAP);
  const established = eligible
    .filter((g) => g.days_since_release > LAUNCH_AGE)
    .map((g) => ({ id: g.id, score: coverage(g) }))
    .filter((s) => s.score >= bar)
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  const fresh = eligible
    .filter((g) => g.days_since_release <= LAUNCH_AGE)
    .map((g) => ({ id: g.id, score: launchAppeal(g) }))
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));

  const ranked: string[] = [];
  const take = Math.min(established.length, picks - launches);
  for (let i = 0; i < take; i++) ranked.push(established[i].id);
  for (let i = 0; i < launches && ranked.length < picks && i < fresh.length; i++) {
    ranked.push(fresh[i].id);
  }

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, id + ".out"), JSON.stringify({ ranked }));
}

run();
