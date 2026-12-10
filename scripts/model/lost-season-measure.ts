// ============================================================
// Offline: the veterans who lost a season, and what they did the season
// they came back (startup draft plan M1, 2026-12-10). Descriptive only: the
// line itself is fitted and graded held out in fit-next-season.ts.
// ============================================================
//   npx jiti scripts/model/lost-season-measure.ts [from=2015] [to=2025] [--list]
//
// A lost season S: 4+ games in S−1, under 4 in S. Grouped by his roster
// status in the last regular-season week of S that has one (RES = a reserve
// list: injured reserve, PUP, NFI; none = on no roster all season).
// ============================================================

import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import { NEXT_MIN_GAMES, seasonLine, type SeasonLine } from "../../lib/projections/nextSeason";
import { modelPosition, type ModelPosition } from "../../lib/projections/playerLayer";
import type { PlayerGameRow } from "../../lib/nflverse/ingest";
import { loadPlayerGames, loadPlayerIds, loadRosterStatus } from "./history";

const args = process.argv.slice(2);
const [from = 2015, to = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const LIST = args.includes("--list");

const pts = (s: Record<string, number>, pos: ModelPosition) => computeLeagueFpts(s, DEFAULT_SCORING, pos);
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

const lines = new Map<string, { line: SeasonLine; pos: ModelPosition }>(); // `${season}|${gsis}`
const lastStatus = new Map<string, { week: number; status: string; code: string | null }>();
const reserveWeeks = new Map<string, number>();
const birth = new Map<string, string>(), names = new Map<string, string>(), rookieYear = new Map<string, number>();
for (let S = from; S <= to; S++) {
  for (const i of loadPlayerIds(S)) {
    if (i.birth_date) birth.set(i.gsis_id, i.birth_date);
    if (i.name) names.set(i.gsis_id, i.name);
    if (i.rookie_year != null) rookieYear.set(i.gsis_id, i.rookie_year);
  }
  const byPlayer = new Map<string, PlayerGameRow[]>();
  for (const g of loadPlayerGames(S)) {
    if (!modelPosition(g.position) || !g.team) continue;
    (byPlayer.get(g.gsis_id) ?? byPlayer.set(g.gsis_id, []).get(g.gsis_id)!).push(g);
  }
  for (const [gsis, list] of byPlayer) {
    const line = seasonLine(list);
    const pos = modelPosition(list[list.length - 1].position);
    if (line && pos) lines.set(`${S}|${gsis}`, { line, pos });
  }
  for (const r of loadRosterStatus(S)) {
    if (r.week > 18) continue;
    const key = `${S}|${r.gsis_id}`, seen = lastStatus.get(key);
    if (!seen || r.week >= seen.week) lastStatus.set(key, { week: r.week, status: r.status ?? "", code: r.code });
    if (r.status === "RES") reserveWeeks.set(key, (reserveWeeks.get(key) ?? 0) + 1);
  }
}

interface Lost { S: number; gsis: string; pos: ModelPosition; status: string; resWeeks: number; curGames: number; back: SeasonLine; next: SeasonLine | null; age: number | null }
const lost: Lost[] = [];
for (let S = from + 1; S < to; S++) {
  for (const [key, b] of lines) {
    const [season, gsis] = key.split("|");
    if (Number(season) !== S - 1 || b.line.games < NEXT_MIN_GAMES) continue;
    const cur = lines.get(`${S}|${gsis}`)?.line ?? null;
    if (cur && cur.games >= NEXT_MIN_GAMES) continue;
    const bd = birth.get(gsis);
    lost.push({
      S, gsis, pos: b.pos, status: lastStatus.get(`${S}|${gsis}`)?.status || "none", resWeeks: reserveWeeks.get(`${S}|${gsis}`) ?? 0,
      curGames: cur?.games ?? 0, back: b.line, next: lines.get(`${S + 1}|${gsis}`)?.line ?? null,
      age: bd ? (Date.parse(`${S + 1}-09-01`) - Date.parse(bd)) / (365.25 * 86400_000) : null,
    });
  }
}

const describe = (name: string, list: readonly Lost[]) => {
  if (list.length === 0) return;
  const back = list.filter((l) => l.next && l.next.games >= NEXT_MIN_GAMES);
  const ratio = back.length ? mean(back.map((l) => pts(l.next!.perGame, l.pos))) / mean(back.map((l) => pts(l.back.perGame, l.pos))) : NaN;
  console.log(`  ${name.padEnd(44)} n ${String(list.length).padStart(4)} · played again ${(100 * list.filter((l) => l.next).length / list.length).toFixed(0).padStart(3)}% · games next ${mean(list.map((l) => l.next?.games ?? 0)).toFixed(1).padStart(4)} (season before ${mean(list.map((l) => l.back.games)).toFixed(1)}) · ` +
    `4+ games back n ${String(back.length).padStart(3)}: points a game ${mean(back.map((l) => pts(l.next!.perGame, l.pos))).toFixed(1)} after ${mean(back.map((l) => pts(l.back.perGame, l.pos))).toFixed(1)} (×${ratio.toFixed(2)})`);
};

console.log(`Lost seasons ${from + 1}–${to - 1} (4+ games the season before, under 4 that season; the season after is graded):`);
for (const floor of [0, 6, 8, 12]) {
  console.log(`\nSeason before worth ${floor}+ points a game, 8+ games:`);
  const pool = lost.filter((l) => l.back.games >= 8 && pts(l.back.perGame, l.pos) >= floor);
  for (const status of [...new Set(pool.map((l) => l.status))].sort()) describe(`status ${status}`, pool.filter((l) => l.status === status));
  const res = pool.filter((l) => l.status === "RES");
  describe("reserve, no game that season", res.filter((l) => l.curGames === 0));
  describe("reserve, 1–3 games that season", res.filter((l) => l.curGames > 0));
  for (const P of ["QB", "RB", "WR", "TE"] as const) describe(`reserve, ${P}`, res.filter((l) => l.pos === P));
  for (const [name, lo, hi] of [["25 and under", 0, 26], ["26–28", 26, 29], ["29–31", 29, 32], ["32 and over", 32, 99]] as const) {
    describe(`reserve, age ${name} at his return`, res.filter((l) => l.age != null && l.age >= lo && l.age < hi));
  }
  const notRes = pool.filter((l) => l.status !== "RES" && l.resWeeks >= 8);
  describe("not reserve at the end, 8+ weeks on it", notRes);
}

if (LIST) {
  console.log("\nReserve at the season's end, 8+ points a game over 8+ games the season before:");
  for (const l of lost.filter((x) => x.status === "RES" && x.back.games >= 8 && pts(x.back.perGame, x.pos) >= 8).sort((a, b) => a.S - b.S || pts(b.back.perGame, b.pos) - pts(a.back.perGame, a.pos))) {
    console.log(`  ${l.S} ${(names.get(l.gsis) ?? l.gsis).slice(0, 24).padEnd(24)} ${l.pos} age ${l.age?.toFixed(0) ?? " ?"} · ${l.curGames} g that season${rookieYear.get(l.gsis) === l.S - 1 ? " (after his rookie year)" : ""} · before ${pts(l.back.perGame, l.pos).toFixed(1)} × ${l.back.games} · after ${l.next ? `${pts(l.next.perGame, l.pos).toFixed(1)} × ${l.next.games}` : "never played"}`);
  }
}
