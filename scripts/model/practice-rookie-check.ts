// ============================================================
// Does a practice rookie room draft like a real one? (practice draft plan P3,
// 2026-12-12). Offline.
// ============================================================
//   npx jiti scripts/model/practice-rookie-check.ts [--plays 20] [--write]
//
// The practice rookie draft (lib/helpers/practiceRookie.ts) plays the other
// teams of a rookie draft. The Live Draft Board's prediction score
// (draftPrediction.ts) was fitted and checked as "the top score is the
// prediction". A practice needs more: the whole spread has to be right, or
// practice rooms come out tidier or wilder than real ones.
//
// This reads the finished rookie drafts of the newest class in the saved
// league files (.model-data/finder/leagues, written by fetch-finder-data.ts),
// each on its own order with the market every OTHER draft gives it (their
// average pick, so no draft is read against itself), and:
//
//   0. the fit          the practice room's own spread over the players left
//                       (models/practiceRookieRoom.json; --write saves it),
//                       with the weight on a manager's other drafts fitted
//                       freely beside it to see whether the board's holds.
//   1. one pick ahead   at every real pick, from the real draft so far: how
//                       often the likeliest player went against how often the
//                       room said he would, and where the taken player stood
//                       among those left against where it expected; for the
//                       board's score drawn as it stands, and for the practice
//                       room fitted without the draft being read.
//   2. whole drafts     each draft played forward from pick 1 --plays times,
//                       every seat by a room fitted without it: how far picks
//                       stray from the market, how often the best left goes,
//                       and where each real pick falls in the range the played
//                       rooms took the same player in.
//   3. the settings     the same for a tight room and a loose one.
//
// Managers' other drafts: only the drafts on file can be read here (the user's
// own leagues), counted as the app counts them: a manager's other drafts that
// finished before this one began.
//
// The report: .model-data/backtest/practice-rookie.md (git-ignored with the
// others). Nothing is written to the database or to Sleeper.
// ============================================================
import fs from "node:fs";
import path from "node:path";
import {
  OWNER_PICK_WEIGHT, OWNER_PICK_WEIGHT_ROUND1, PREDICTION_MARKET_WEIGHT, PREDICTION_RANK_SHIFT, isRookiePicks, ownerPickSignal, ownerTookShare,
  type OtherDraft, type OwnerPickSignal,
} from "../../lib/helpers/draftPrediction";
import type { PracticeVariance } from "../../lib/helpers/practiceDraft";
import {
  ROOKIE_ROOM_MODEL, ROOKIE_ROOM_REACH, rookiePracticeRun, rookiePracticeStart, rookieRoomOdds,
  type RookieOdds, type RookiePracticePlayer, type RookiePracticeSetup, type RookiePracticeSlot, type RookieRoomModel,
} from "../../lib/helpers/practiceRookie";
import { slotLabel } from "../../lib/helpers/myDrafts";
import { loadLeagues, SEASON } from "./finderData";
import { BACKTEST_DIR } from "./history";
import { fitChoice, type Row } from "./startupRoomFit";

const args = process.argv.slice(2);
const WRITE = args.includes("--write");
const flag = (name: string): number | null => { const at = args.indexOf(name); const v = at >= 0 ? Number(args[at + 1]) : NaN; return Number.isFinite(v) ? v : null; };
const PLAYS = Math.max(2, flag("--plays") ?? 20);
const MIN_PICKS = 24;
const FOLDS = 5;
const MODEL_FILE = path.resolve(__dirname, "../../lib/helpers/models/practiceRookieRoom.json");

interface RealPick { pickNo: number; round: number; rosterId: number; playerId: string; pickedBy: string; first: string; last: string; pos: string; yearsExp: string }
interface Draft { id: string; teams: number; rounds: number; start: number; end: number; picks: RealPick[] }

const drafts: Draft[] = [];
for (const lg of loadLeagues().values()) {
  for (const d of lg.file.drafts) {
    if (Number(d.season) !== SEASON || d.status !== "complete" || (d.settings?.rounds ?? 99) > 6) continue;
    const raw = [...(lg.file.draftPicks[d.draft_id] ?? [])].filter((p) => p.player_id).sort((a, b) => a.pick_no - b.pick_no);
    if (raw.length < MIN_PICKS) continue;
    const teams = Number(d.settings?.teams) || 0;
    // A whole draft, every pick in place: the order is the draft's own.
    if (!teams || raw.some((p, i) => Number(p.pick_no) !== i + 1)) continue;
    const meta = raw as unknown as { picked_by?: string; metadata?: { first_name?: string; last_name?: string; position?: string; years_exp?: string } }[];
    const picks: RealPick[] = raw.map((p, i) => ({
      pickNo: i + 1, round: Math.ceil((i + 1) / teams), rosterId: Number(p.roster_id), playerId: String(p.player_id), pickedBy: String(meta[i].picked_by ?? ""),
      first: meta[i].metadata?.first_name ?? "", last: meta[i].metadata?.last_name ?? "", pos: meta[i].metadata?.position ?? "", yearsExp: String(meta[i].metadata?.years_exp ?? ""),
    }));
    if (!isRookiePicks(picks.map((p) => ({ player_id: p.playerId, picked_by: p.pickedBy, metadata: { years_exp: p.yearsExp } })))) continue;
    const dd = d as unknown as { start_time?: number; last_picked?: number };
    drafts.push({ id: String(d.draft_id), teams, rounds: Math.ceil(picks.length / teams), start: Number(dd.start_time) || 0, end: Number(dd.last_picked) || 0, picks });
  }
}
drafts.sort((a, b) => a.id.localeCompare(b.id));
if (drafts.length < 10) throw new Error(`only ${drafts.length} completed ${SEASON} rookie drafts on file: run fetch-finder-data.ts`);

const names = new Map<string, { name: string; pos: string }>();
for (const d of drafts) for (const p of d.picks) if (!names.has(p.playerId)) names.set(p.playerId, { name: `${p.first} ${p.last}`.trim(), pos: p.pos });

/** The market for one draft: every other draft's average pick (not taken = one past its last pick), best first. */
function marketFor(skip: Draft): RookiePracticePlayer[] {
  const sums = new Map<string, { total: number; n: number }>();
  let others = 0, pastSum = 0;
  for (const d of drafts) {
    if (d === skip) continue;
    others++;
    pastSum += d.picks.length + 1;
    for (const p of d.picks) {
      const s = sums.get(p.playerId) ?? { total: 0, n: 0 };
      s.total += p.pickNo; s.n++;
      sums.set(p.playerId, s);
    }
  }
  const past = pastSum / Math.max(1, others);
  return [...sums].map(([id, s]) => ({ id, avg: (s.total + (others - s.n) * past) / others }))
    .sort((a, b) => a.avg - b.avg || a.id.localeCompare(b.id))
    .map(({ id }): RookiePracticePlayer => {
      const n = names.get(id);
      return { key: id, player_id: id, name: n?.name ?? id, position: ["QB", "RB", "WR", "TE"].includes(n?.pos ?? "") ? n!.pos : "WR", team: "", adp: Number.MAX_SAFE_INTEGER, fcValue: 0 };
    });
}

/** Each roster's signal for one draft: its managers' other drafts on file that finished before this one began. */
function signalsFor(d: Draft): Map<number, OwnerPickSignal> {
  const owners = new Map<number, Set<string>>();
  for (const p of d.picks) { if (!p.pickedBy) continue; let s = owners.get(p.rosterId); if (!s) owners.set(p.rosterId, (s = new Set())); s.add(p.pickedBy); }
  const before: OtherDraft[] = drafts.filter((o) => o !== d && o.end > 0 && d.start > 0 && o.end < d.start)
    .map((o) => ({ draftId: o.id, complete: true, picks: o.picks.map((p) => ({ player_id: p.playerId, picked_by: p.pickedBy, metadata: { years_exp: p.yearsExp } })) }));
  const out = new Map<number, OwnerPickSignal>();
  for (const [rid, ids] of owners) { const s = ownerPickSignal([...ids], before, d.id); if (s) out.set(rid, s); }
  return out;
}

const setupOf = (d: Draft, seed: number, variance: PracticeVariance): RookiePracticeSetup => {
  const order: RookiePracticeSlot[] = d.picks.map((p) => ({ pickNo: p.pickNo, round: p.round, slot: slotLabel(p.round, ((p.pickNo - 1) % d.teams) + 1), rosterId: p.rosterId, fromRosterId: p.rosterId }));
  // The check only walks `order` (a real draft can stop short of a whole round).
  return { seed, leagueId: d.id, season: String(SEASON), teams: d.teams, rounds: d.rounds, type: "linear", orderSource: "set", columns: [], order, myRosterId: -1, variance, startedAt: 0 };
};

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const quantile = (sorted: number[], q: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : NaN);
const PLACE_CUTS = [1, 2, 3, 5, 8, 12, 20];
const MAX_ROUND = 5;
const lines: string[] = [];
const say = (s = "") => { lines.push(s); console.log(s); };

const prepared = drafts.map((d) => ({ d, market: marketFor(d), signals: signalsFor(d) }));
const withSignal = prepared.reduce((s, x) => s + x.d.picks.filter((p) => x.signals.has(p.rosterId)).length, 0);
const allPicks = drafts.reduce((s, d) => s + d.picks.length, 0);

say(`# Practice rookie room against real rooms (${SEASON})`);
say();
say(`${drafts.length} finished rookie drafts on file, ${allPicks} picks. ${pct(withSignal / allPicks)} of picks were made by a manager with another draft on file finished before this one began.`);
say();

// ── 0. The fit ───────────────────────────────────────────────
// Columns: ln(n), [round 1] ln(n), n ÷ the pick number, the manager's share in rounds 2+, and in round 1, and the
// best left himself; n = place among those left. Shapes tried and dropped 12/12, each judged held out and on whole played drafts: n alone in place of
// n ÷ pick (the room is then as wide in round 2 as in round 4: real rooms widen), ln(n) × ln(pick), how far past his
// place a player has slid, a reach measured against the pick number and its square (no better than this with more parts).
const P = 6;
const rowsByDraft: Row[][] = prepared.map(({ d, market, signals }) => {
  const rows: Row[] = [];
  const gone = new Set<string>();
  for (const p of d.picks) {
    const left = market.filter((m) => !gone.has(m.key)).slice(0, ROOKIE_ROOM_REACH);
    const chosen = left.findIndex((m) => m.key === p.playerId);
    gone.add(p.playerId);
    if (chosen < 0) continue;
    const signal = signals.get(p.rosterId) ?? null;
    const idx: number[] = [], val: number[] = [], start: number[] = [0];
    left.forEach((m, i) => {
      const n = i + 1, share = ownerTookShare(signal, m.player_id).share;
      const f = [Math.log(n), p.round === 1 ? Math.log(n) : 0, n / p.pickNo, p.round > 1 ? share : 0, p.round === 1 ? share : 0, n === 1 ? 1 : 0];
      f.forEach((v, j) => { if (v !== 0) { idx.push(j); val.push(v); } });
      start.push(idx.length);
    });
    rows.push({ idx: Int32Array.from(idx), val: Float64Array.from(val), start: Int32Array.from(start), chosen, n: left.length });
  }
  return rows;
});
const ACTIVE = [0, 1, 2, 3, 4, 5];
const modelOf = (theta: readonly number[]): RookieRoomModel => ({ left: theta[0], round1: theta[1], depth: theta[2], top: theta[5] });
const thetaAll = fitChoice(rowsByDraft.flat(), P, ACTIVE, 1e-6);
const foldModels = Array.from({ length: FOLDS }, (_, f) => modelOf(fitChoice(rowsByDraft.filter((_, i) => i % FOLDS !== f).flat(), P, ACTIVE, 1e-6)));
const fitted: RookieRoomModel = {
  left: Number(thetaAll[0].toFixed(4)), round1: Number(thetaAll[1].toFixed(4)), depth: Number(thetaAll[2].toFixed(4)), top: Number(thetaAll[5].toFixed(4)),
  fitted: { at: new Date().toISOString().slice(0, 10), season: SEASON, drafts: drafts.length, picks: rowsByDraft.flat().length },
};
say("## 0. The practice room's spread");
say();
say(`Fitted on ${fitted.fitted!.picks} picks: ${fitted.left} × ln(n), ${fitted.round1} × ln(n) more in round 1, ${fitted.depth} × n ÷ the pick number, and ${fitted.top} for the best left himself (n = the player's place among those left).`);
say(`The weight on a manager's share of his other drafts, fitted freely beside it: ${thetaAll[3].toFixed(2)} in rounds 2+ and ${thetaAll[4].toFixed(2)} in round 1; the board's are ${OWNER_PICK_WEIGHT} and ${OWNER_PICK_WEIGHT_ROUND1}, which the practice room keeps.`);
say(`The app ships ${ROOKIE_ROOM_MODEL.left} / ${ROOKIE_ROOM_MODEL.round1} / ${ROOKIE_ROOM_MODEL.depth} / ${ROOKIE_ROOM_MODEL.top}${WRITE ? " (about to be replaced: --write)" : ""}.`);
say();
if (WRITE) {
  fs.writeFileSync(MODEL_FILE, `${JSON.stringify(fitted, null, 2)}\n`);
  console.log(`wrote ${MODEL_FILE}`);
}

// ── 1. One pick ahead ────────────────────────────────────────
/** The board's own score drawn as it stands: e^score over everyone left. */
function boardOdds(market: readonly RookiePracticePlayer[], gone: ReadonlySet<string>, round: number, signal: OwnerPickSignal | null): RookieOdds[] {
  const w = round === 1 ? OWNER_PICK_WEIGHT_ROUND1 : OWNER_PICK_WEIGHT;
  const rows: { key: string; market: number; score: number }[] = [];
  market.forEach((m, i) => {
    if (gone.has(m.key)) return;
    rows.push({ key: m.key, market: i + 1, score: -PREDICTION_MARKET_WEIGHT * Math.log(i + 1 + PREDICTION_RANK_SHIFT) + w * ownerTookShare(signal, m.player_id).share });
  });
  const top = Math.max(...rows.map((r) => r.score));
  const ws = rows.map((r) => Math.exp(r.score - top));
  const total = ws.reduce((s, x) => s + x, 0);
  return rows.map((r, j) => ({ key: r.key, market: r.market, place: j + 1, chance: ws[j] / total, took: null }));
}

function onePickAhead(title: string, oddsOf: (di: number, gone: ReadonlySet<string>, p: RealPick) => RookieOdds[]) {
  const byRound = Array.from({ length: MAX_ROUND + 1 }, () => ({ n: 0, topWent: 0, topSaid: 0, logLik: 0, placeReal: PLACE_CUTS.map(() => 0), placeSaid: PLACE_CUTS.map(() => 0), off: 0 }));
  prepared.forEach(({ d }, di) => {
    const gone = new Set<string>();
    for (const p of d.picks) {
      const odds = oddsOf(di, gone, p);
      const r = byRound[Math.min(MAX_ROUND, p.round)];
      const took = odds.find((o) => o.key === p.playerId);
      gone.add(p.playerId);
      if (!took) { r.off++; continue; }
      const top = odds.reduce((a, b) => (b.chance > a.chance ? b : a));
      r.n++;
      r.topWent += top.key === p.playerId ? 1 : 0;
      r.topSaid += top.chance;
      r.logLik += Math.log(Math.max(1e-12, took.chance));
      PLACE_CUTS.forEach((cut, i) => {
        if (took.place <= cut) r.placeReal[i]++;
        r.placeSaid[i] += odds.filter((o) => o.place <= cut).reduce((s, o) => s + o.chance, 0);
      });
    }
  });
  say(`## ${title}`);
  say();
  say(`| Round | Picks | Likeliest went | Room said | Avg log chance | ${PLACE_CUTS.map((c) => `Top ${c} left: real / said`).join(" | ")} |`);
  say(`| --- | --- | --- | --- | --- | ${PLACE_CUTS.map(() => "---").join(" | ")} |`);
  byRound.forEach((r, round) => {
    if (!round || !r.n) return;
    say(`| ${round === MAX_ROUND ? `${MAX_ROUND}+` : round} | ${r.n} | ${pct(r.topWent / r.n)} | ${pct(r.topSaid / r.n)} | ${(r.logLik / r.n).toFixed(3)} | ${PLACE_CUTS.map((_, i) => `${pct(r.placeReal[i] / r.n)} / ${pct(r.placeSaid[i] / r.n)}`).join(" | ")} |`);
  });
  const all = byRound.reduce((a, r) => ({ n: a.n + r.n, topWent: a.topWent + r.topWent, topSaid: a.topSaid + r.topSaid, logLik: a.logLik + r.logLik, off: a.off + r.off }), { n: 0, topWent: 0, topSaid: 0, logLik: 0, off: 0 });
  say();
  say(`All rounds: the likeliest went ${pct(all.topWent / all.n)} of the time, the room said ${pct(all.topSaid / all.n)}; average log chance ${(all.logLik / all.n).toFixed(3)}; ${all.off} picks left out (a player no other draft took, or past the ${ROOKIE_ROOM_REACH}th left).`);
  say();
}
onePickAhead("1. One pick ahead: the board's score drawn as it stands (with the managers' other drafts on file)",
  (di, gone, p) => boardOdds(prepared[di].market, gone, p.round, prepared[di].signals.get(p.rosterId) ?? null));
onePickAhead("1b. One pick ahead: the practice room, fitted without the draft being read, the market alone",
  (di, gone, p) => rookieRoomOdds(prepared[di].market, gone, p, "real", { model: foldModels[di % FOLDS] }));
onePickAhead("1c. One pick ahead: the practice room, fitted without the draft being read, with the managers' other drafts on file",
  (di, gone, p) => rookieRoomOdds(prepared[di].market, gone, p, "real", { model: foldModels[di % FOLDS], signals: prepared[di].signals }));

// ── 2 and 3. Whole drafts ────────────────────────────────────
interface Played { stray: number[][]; bestLeft: number[]; n: number[]; bins: number[]; binN: number; landSpread: number[] }
function playAll(variance: PracticeVariance, useSignals: boolean): Played {
  const out: Played = { stray: Array.from({ length: MAX_ROUND + 1 }, () => []), bestLeft: Array(MAX_ROUND + 1).fill(0), n: Array(MAX_ROUND + 1).fill(0), bins: [0, 0, 0, 0, 0], binN: 0, landSpread: [] };
  prepared.forEach(({ d, market, signals }, di) => {
    const landed = new Map<string, number[]>();
    for (let play = 0; play < PLAYS; play++) {
      const state = rookiePracticeRun(rookiePracticeStart(setupOf(d, (di * 7919 + play * 104729 + 17) >>> 0, variance)), market,
        { to: "end", seat: "room", signals: useSignals ? signals : null, model: foldModels[di % FOLDS] });
      const took = new Set<string>();
      for (const p of state.picks) {
        const r = Math.min(MAX_ROUND, Math.ceil(p.pickNo / d.teams));
        out.n[r]++;
        out.bestLeft[r] += p.place === 1 ? 1 : 0;
        out.stray[r].push(p.pickNo - p.market);
        let l = landed.get(p.key); if (!l) landed.set(p.key, (l = [])); l.push(p.pickNo);
        took.add(p.key);
      }
      // Not taken in this play: one past the last pick, as the market counts it.
      for (const p of d.picks) if (!took.has(p.playerId)) { let l = landed.get(p.playerId); if (!l) landed.set(p.playerId, (l = [])); l.push(d.picks.length + 1); }
    }
    // Where the real room took each player, against the range the played rooms took him in.
    for (const p of d.picks) {
      const l = landed.get(p.playerId);
      if (!l || l.length < PLAYS) continue;
      const below = l.filter((x) => x < p.pickNo).length, same = l.filter((x) => x === p.pickNo).length;
      const q = (below + same / 2) / l.length;
      out.bins[q < 0.1 ? 0 : q < 0.25 ? 1 : q < 0.75 ? 2 : q < 0.9 ? 3 : 4]++;
      out.binN++;
      const s = [...l].sort((a, b) => a - b);
      out.landSpread.push(quantile(s, 0.9) - quantile(s, 0.1));
    }
  });
  return out;
}

const realStray: number[][] = Array.from({ length: MAX_ROUND + 1 }, () => []);
const realBest = Array(MAX_ROUND + 1).fill(0) as number[], realN = Array(MAX_ROUND + 1).fill(0) as number[];
for (const { d, market } of prepared) {
  const placeOf = new Map(market.map((m, i) => [m.key, i + 1]));
  const gone = new Set<string>();
  for (const p of d.picks) {
    const r = Math.min(MAX_ROUND, p.round);
    const at = placeOf.get(p.playerId);
    if (at != null) {
      realN[r]++;
      realStray[r].push(p.pickNo - at);
      const firstLeft = market.find((m) => !gone.has(m.key));
      realBest[r] += firstLeft?.key === p.playerId ? 1 : 0;
    }
    gone.add(p.playerId);
  }
}

function report(title: string, played: Played) {
  say(`## ${title}`);
  say();
  say("| Round | Best left went: real / played | Pick minus market place, 10th / 25th / middle / 75th / 90th: real | played |");
  say("| --- | --- | --- | --- |");
  for (let r = 1; r <= MAX_ROUND; r++) {
    if (!realN[r] || !played.n[r]) continue;
    const a = [...realStray[r]].sort((x, y) => x - y), b = [...played.stray[r]].sort((x, y) => x - y);
    const five = (s: number[]) => [0.1, 0.25, 0.5, 0.75, 0.9].map((q) => quantile(s, q)).join(" / ");
    say(`| ${r === MAX_ROUND ? `${MAX_ROUND}+` : r} | ${pct(realBest[r] / realN[r])} / ${pct(played.bestLeft[r] / played.n[r])} | ${five(a)} | ${five(b)} |`);
  }
  say();
  say(`Where the real room took a player against the range the played rooms took him in (ideal 10 / 15 / 50 / 15 / 10): ${played.bins.map((b) => Math.round(100 * b / Math.max(1, played.binN))).join(" / ")} over ${played.binN} picks. The middle player's 10th-to-90th range in played rooms: ${quantile([...played.landSpread].sort((a, b) => a - b), 0.5)} picks.`);
  say();
}
report(`2. Whole drafts played ${PLAYS} times each: the market alone`, playAll("real", false));
report("2b. Whole drafts: with the managers' other drafts on file", playAll("real", true));
report("3. A tight room (the market alone)", playAll("tight", false));
report("3b. A loose room (the market alone)", playAll("loose", false));

fs.mkdirSync(BACKTEST_DIR, { recursive: true });
const file = path.join(BACKTEST_DIR, "practice-rookie.md");
fs.writeFileSync(file, `${lines.join("\n")}\n`);
console.log(`\nwrote ${file}`);
