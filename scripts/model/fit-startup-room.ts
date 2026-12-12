// ============================================================
// Who a startup room takes next (startup draft plan S9, 2026-12-10). Offline.
// ============================================================
//   npx jiti scripts/model/fit-startup-room.ts [--refresh] [--write] [--quick]
//
// Fits lib/helpers/models/startupRoom.json, the numbers behind "who goes
// before my next pick" (lib/helpers/startupRoom.ts), on the user's own past
// Superflex dynasty startups (startupRoomData.ts; run
// startup-picks-measure.ts first, it keeps the drafts). Nothing is written
// to the database or to Sleeper. Four parts:
//
//   1. the room's board   how far each source (Sleeper's ADP, FantasyCalc,
//                         KeepTradeCut, the user's other rooms) and each mix
//                         of them is from where rooms took players. Sets
//                         `adpShare`, and says what a live KeepTradeCut read
//                         would add.
//   2. one pick           each startup is played back pick by pick; at every
//                         pick of another team the players still there are
//                         the choice, and what moves it is fitted: the place
//                         on the room's board, the team's need at the
//                         position, its lean, a run, a slide. The user's own picks are
//                         left out (the room is everybody else). Each family
//                         is kept only if it predicts picks of startups it
//                         wasn't fitted on better.
//   3. the forecast       the app's own play of the room
//                         (startupRoom.ts roomGoneChances) on startups it
//                         wasn't fitted on: for the best left at a pick, the
//                         chance said that each is gone 6, 12 and 22 picks on
//                         against what happened, beside the plain curve
//                         the pick value chart starts from (startupPicks.ts
//                         stillThere: no team, no play; the chart itself also
//                         makes the room's picks add up, which this curve
//                         alone doesn't).
//   4. the room's spread  S7's measure again on Superflex dynasty startups
//                         alone (S7 paired every draft over six rounds of the
//                         same season and size, the account's redraft drafts
//                         among them).
//
// --write saves the model; without it the report alone is written
// (.model-data/backtest/startup-room.md, git-ignored: it names leagues).
// ============================================================
import fs from "node:fs";
import path from "node:path";
import {
  NEED_RANGE, ROOM_POSITIONS, roomFeatureNames, roomFeatures, roomGoneChances, roomModelFromVector, roomPosCode, roomReach, roomUtility, roomVector,
  type ForecastKicker, type ForecastPlayer, type RoomPos, type StartupRoomModel,
} from "../../lib/helpers/startupRoom";
import { ROOM_SPREAD, stillThere } from "../../lib/helpers/startupPicks";
import { BACKTEST_DIR } from "./history";
import { loadRoomDrafts, SOURCES, type RoomDraft, type SourceId } from "./startupRoomData";
import {
  NUISANCE, NUISANCE_BOARD, actualOrder, buildRows, candidates, effective, fairBoard, fitChoice, meanLogLik, mixedRanks, playBack,
  type BoardKind, type Weights,
} from "./startupRoomFit";

const args = process.argv.slice(2);
const REFRESH = args.includes("--refresh");
const WRITE = args.includes("--write");
const QUICK = args.includes("--quick");
/** The room's spread S7 shipped (startupPicks.ts ROOM_SPREAD before S9). */
const ROOM_SPREAD_WAS = 1.4;
const MODEL_FILE = path.resolve(__dirname, "../../lib/helpers/models/startupRoom.json");

const median = (xs: readonly number[]): number => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };
const quantile = (xs: readonly number[], q: number): number => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN; };
const mean = (xs: readonly number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const pct = (x: number) => `${Math.round(100 * x)}%`;

const DEPTH = 240;
const MISSING = 6;
/** |board place − place taken| ÷ √(place taken), for every player taken in the first DEPTH. */
function misses(d: RoomDraft, ranks: Map<string, number>): { at: number; e: number; listed: boolean }[] {
  const out: { at: number; e: number; listed: boolean }[] = [];
  for (const [id, at] of actualOrder(d)) {
    if (at > DEPTH) continue;
    const r = ranks.get(id);
    out.push({ at, e: r == null ? MISSING : Math.min(MISSING, Math.abs(r - at) / Math.sqrt(at)), listed: r != null });
  }
  return out;
}

async function main() {
  const lines: string[] = [];
  const say = (...text: string[]) => { for (const t of text) { lines.push(t); console.log(t); } };
  const { drafts, skipped } = await loadRoomDrafts({ refresh: REFRESH });
  say("# Who a startup room takes next", "", `Run ${new Date().toISOString()}. Superflex dynasty snake startups: ${drafts.length} (${drafts.filter((d) => d.kickers).length} take kicker picks; ${drafts.filter((d) => d.preDraft).length} before the NFL draft). Left out: ${skipped.length} (redraft drafts, other formats, drafts not whole).`, "");
  say("| Draft | Date | Teams × rounds | Kicker picks | Sources | Other rooms | My picks |", "| --- | --- | --- | --- | --- | --- | --- |",
    ...drafts.map((d) => `| ${d.name} | ${new Date(d.start).toISOString().slice(0, 10)} | ${d.teams} × ${d.rounds} | ${d.kickers ? d.picks.filter((p) => p.id?.startsWith("K")).length : "–"} | ${SOURCES.filter((s) => d.has[s]).join(" ")} | ${d.roomsFrom} | ${d.picks.filter((p) => p.mine).length} |`), "");

  // ── 1. The room's board ─────────────────────────────────────
  const BANDS: [number, number][] = [[1, 24], [25, 72], [73, 144], [145, DEPTH]];
  const missOf = (set: RoomDraft[], w: Weights) => set.flatMap((d) => misses(d, mixedRanks(d, w)));
  const table = (title: string, set: RoomDraft[], mixes: [string, Weights][]) => {
    say(`### ${title} (${set.length} startups)`, "", `| Board | Mean miss ÷ √pick | Middle | Picks 1–24 | 25–72 | 73–144 | 145–${DEPTH} | Listed |`, "| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const [label, w] of mixes) {
      const all = missOf(set, w);
      if (all.length === 0) continue;
      say(`| ${label} | ${mean(all.map((x) => x.e)).toFixed(3)} | ${median(all.map((x) => x.e)).toFixed(2)} | ${BANDS.map(([lo, hi]) => mean(all.filter((x) => x.at >= lo && x.at <= hi).map((x) => x.e)).toFixed(2)).join(" | ")} | ${pct(all.filter((x) => x.listed).length / all.length)} |`);
    }
    say("");
  };
  const SHARES = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
  const grid = (a: SourceId, b: SourceId): [string, Weights][] => SHARES.map((x) => [`${a} ${pct(x)} · ${b} ${pct(1 - x)}`, { [a]: x, [b]: 1 - x } as Weights]);
  const bestShare = (set: RoomDraft[], a: SourceId, b: SourceId): number => {
    let best = 0, low = Infinity;
    for (let x = 0; x <= 1.0001; x += 0.05) { const m = mean(missOf(set, { [a]: x, [b]: 1 - x } as Weights).map((e) => e.e)); if (m < low) { low = m; best = x; } }
    return Math.round(best * 100) / 100;
  };

  say("## 1. The room's board", "", `For every player taken in the first ${DEPTH} (kickers aside): how far the board's place for him was from where the room took him, in picks ÷ √(the pick). A player a board doesn't list counts as ${MISSING}.`, "");
  const summer = drafts.filter((d) => d.has.adp && d.has.ktc && d.season < 2026);
  table("After the NFL draft, 2024 and 2025: Sleeper's ADP of that summer against KeepTradeCut that day", summer, grid("adp", "ktc"));
  const adpShare = bestShare(summer, "adp", "ktc");
  // Does the share hold on startups it wasn't picked on? Each season's best share read on the other season.
  const s24 = summer.filter((d) => d.season === 2024), s25 = summer.filter((d) => d.season === 2025);
  const cross = (fitOn: RoomDraft[], readOn: RoomDraft[]) => { const x = bestShare(fitOn, "adp", "ktc"); return `${pct(x)} → ${mean(missOf(readOn, { adp: x, ktc: 1 - x }).map((e) => e.e)).toFixed(3)} (ADP alone ${mean(missOf(readOn, { adp: 1 }).map((e) => e.e)).toFixed(3)})`; };
  say(`**The ADP's share with the least miss: ${pct(adpShare)}.** Picked on one season and read on the other: 2024's on 2025 ${cross(s24, s25)}; 2025's on 2024 ${cross(s25, s24)}.`, "");
  const withRooms = summer.filter((d) => d.has.rooms);
  table("The same startups with 2+ other rooms of the user's: the other rooms as a board", withRooms, [["adp", { adp: 1 }], ["ktc", { ktc: 1 }], ["rooms", { rooms: 1 }], [`adp ${pct(adpShare)} · ktc ${pct(1 - adpShare)}`, { adp: adpShare, ktc: 1 - adpShare }], ["adp 50% · rooms 50%", { adp: 0.5, rooms: 0.5 }], ["adp 40% · ktc 20% · rooms 40%", { adp: 0.4, ktc: 0.2, rooms: 0.4 }]]);
  const y26 = drafts.filter((d) => d.has.fc && d.has.ktc);
  table("2026: FantasyCalc that day against KeepTradeCut that day", y26, grid("fc", "ktc"));
  const y26post = y26.filter((d) => d.has.adp);
  table("2026 after the NFL draft, with Sleeper's ADP as it stands today (made months after these drafts: not a fair read of the ADP)", y26post, [["adp", { adp: 1 }], ["fc", { fc: 1 }], ["ktc", { ktc: 1 }], ...[0.5, 0.6, 0.7, 0.8].map((x): [string, Weights] => [`adp ${pct(x)} · fc ${pct(1 - x)}`, { adp: x, fc: 1 - x }]), ["adp 60% · fc 20% · ktc 20%", { adp: 0.6, fc: 0.2, ktc: 0.2 }], ["adp 70% · fc 15% · ktc 15%", { adp: 0.7, fc: 0.15, ktc: 0.15 }]]);
  const pre = drafts.filter((d) => d.preDraft && d.has.ktc && d.has.rooms);
  table("Before the NFL draft (kicker season), startups with 2+ other rooms: KeepTradeCut that day and the other rooms", pre, [["ktc", { ktc: 1 }], ["rooms", { rooms: 1 }], ...[0.5, 0.6, 0.7, 0.8].map((x): [string, Weights] => [`rooms ${pct(x)} · ktc ${pct(1 - x)}`, { rooms: x, ktc: 1 - x }])]);

  // ── 4 (measured here, reported last). The room's spread on these startups alone ──
  const spreadLines: string[] = [];
  let SPREAD_NEW = ROOM_SPREAD;
  {
    const SB: [number, number][] = [[1, 12], [13, 36], [37, 72], [73, 120], [121, 180], [181, 400]];
    const diffs: { m: number; d: number }[] = [];
    let pairs = 0;
    for (let i = 0; i < drafts.length; i++) for (let j = i + 1; j < drafts.length; j++) {
      const a = drafts[i], b = drafts[j];
      if (a.season !== b.season || a.kickers !== b.kickers || a.teams !== b.teams || a.preDraft !== b.preDraft || Math.abs(a.start - b.start) > 30 * 86_400_000) continue;
      pairs++;
      const at = new Map(a.picks.filter((p) => p.id && !p.id.startsWith("K")).map((p) => [p.id!, p.pickNo]));
      for (const p of b.picks) { const x = p.id ? at.get(p.id) : undefined; if (x) diffs.push({ m: (x + p.pickNo) / 2, d: (x - p.pickNo) / Math.sqrt((x + p.pickNo) / 2) }); }
    }
    spreadLines.push(`Pairs of these startups of the same season, kind, size and side of the NFL draft within 30 days: ${pairs}; players taken in both: ${diffs.length.toLocaleString("en-US")}. One room's spread ÷ √pick (from the middle half of the difference, ÷ √2):`, "",
      "| Usual pick | Players | One room's spread ÷ √pick |", "| --- | --- | --- |");
    for (const [lo, hi] of SB) {
      const xs = diffs.filter((x) => x.m >= lo && x.m < hi + 1).map((x) => x.d);
      if (xs.length >= 20) spreadLines.push(`| ${lo} to ${hi} | ${xs.length} | ${(((quantile(xs, 0.75) - quantile(xs, 0.25)) / 1.349) / Math.SQRT2).toFixed(2)} |`);
    }
    const xs = diffs.filter((x) => x.m > 12).map((x) => x.d);
    SPREAD_NEW = Math.round((((quantile(xs, 0.75) - quantile(xs, 0.25)) / 1.349) / Math.SQRT2) * 10) / 10;
    spreadLines.push(`| past pick 12 | ${xs.length} | ${(((quantile(xs, 0.75) - quantile(xs, 0.25)) / 1.349) / Math.SQRT2).toFixed(2)} |`, "", `S7 measured ${ROOM_SPREAD_WAS} with the account's redraft drafts paired in; on these startups alone it is ${SPREAD_NEW}. Part 3 reads the plain still-there curve at both.`, "");
  }

  // ── 2. One pick ─────────────────────────────────────────────
  say("## 2. One pick of the room", "");
  // The usual age of a drafted player by position (the first 200 players of each startup).
  const ages: Record<RoomPos, number[]> = { QB: [], RB: [], WR: [], TE: [] };
  for (const d of drafts) for (const [id, at] of actualOrder(d)) { const p = d.pool.get(id)!; if (at <= 200 && p.age != null && roomPosCode(p.pos) >= 0) ages[p.pos as RoomPos].push(p.age); }
  const posAge = Object.fromEntries(ROOM_POSITIONS.map((p) => [p, Math.round(mean(ages[p]) * 10) / 10])) as Record<RoomPos, number>;
  say(`The usual age of a drafted player (the first 200 of each startup): ${ROOM_POSITIONS.map((p) => `${p} ${posAge[p]}`).join(", ")}.`, "");

  const boards = drafts.map((d) => fairBoard(d, adpShare));
  const cands = drafts.map((d, i) => candidates(d, mixedRanks(d, boards[i].w), posAge));
  say(`Each startup is played back on the fairest board of the app's kind the day allows: ${boards.filter((b) => b.kind === "adp").length} on Sleeper's ADP of that summer with KeepTradeCut (${pct(adpShare)} / ${pct(1 - adpShare)}), ${boards.filter((b) => b.kind === "rooms").length} on the user's other rooms with a value site (the same shares; FantasyCalc in 2026, else KeepTradeCut), ${boards.filter((b) => b.kind === "value").length} on a value site alone.`, "");

  // How far down the board a pick reaches: the taken player's place among those left.
  const full = drafts.map((d, i) => playBack(d, cands[i], { reach: [0, 0], posAge }, { reachAll: true }));
  const places = full.flatMap((steps, i) => steps.filter((s) => !s.mine && s.place != null).map((s) => ({ t: s.pickNo, o: s.place!, kind: boards[i].kind })));
  const RB: [number, number][] = [[1, 24], [25, 72], [73, 144], [145, 240], [241, 400]];
  say("The taken player's place among those left on the room's board:", "", "| Picks | Picks read | Middle | 75th | 90th | 95th | 98th | 99th |", "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...RB.map(([lo, hi]) => { const xs = places.filter((x) => x.t >= lo && x.t <= hi).map((x) => x.o); return `| ${lo}–${hi} | ${xs.length} | ${[0.5, 0.75, 0.9, 0.95, 0.98, 0.99].map((q) => quantile(xs, q)).join(" | ")} |`; }), "");
  // The reach: a line in √pick over the 98th percentile by band.
  const reachPts = [[1, 12], [13, 36], [37, 72], [73, 120], [121, 180], [181, 260], [261, 400]].map(([lo, hi]) => { const xs = places.filter((x) => x.t >= lo && x.t <= hi); return { r: Math.sqrt(mean(xs.map((x) => x.t))), q: quantile(xs.map((x) => x.o), 0.95) }; }).filter((x) => Number.isFinite(x.q));
  const mr = mean(reachPts.map((x) => x.r)), mq = mean(reachPts.map((x) => x.q));
  const slope = reachPts.reduce((s, x) => s + (x.r - mr) * (x.q - mq), 0) / reachPts.reduce((s, x) => s + (x.r - mr) ** 2, 0);
  const reach: [number, number] = [Math.round(mq - slope * mr), Math.round(slope * 10) / 10];
  const outside = Math.round(1000 * places.filter((x) => x.o > roomReach({ reach }, x.t)).length / places.length) / 1000;
  say(`The reach a pick is played over: ${reach[0]} + ${reach[1]} × √pick of the best left (a line through the 95th percentile by depth, never under 8); ${(100 * outside).toFixed(1)}% of picks took a player further down than that, by depth ${RB.map(([lo, hi]) => { const xs = places.filter((x) => x.t >= lo && x.t <= hi); return `${lo}–${hi} ${(100 * xs.filter((x) => x.o > roomReach({ reach }, x.t)).length / xs.length).toFixed(1)}%`; }).join(", ")}. The play gives that share of picks to nobody on the board (\`outside\`).`, "");

  const names = roomFeatureNames();
  const P = names.length + NUISANCE.length;
  const col = (pred: (n: string) => boolean) => names.map((n, j) => (pred(n) ? j : -1)).filter((j) => j >= 0);
  const refs = new Set(ROOM_POSITIONS.map((p) => `need:${p}:0`));
  const FAMILIES: [string, number[]][] = [
    ["the board alone", [...col((n) => n === "rank" || n === "logRank" || n === "pick"), ...NUISANCE.slice(0, NUISANCE_BOARD).map((_, j) => names.length + j)]],
    ["+ need", col((n) => n.startsWith("need:") && !refs.has(n))],
    ["+ lean", col((n) => n === "age" || n === "pick:lean")],
    ["+ kickers already taken", col((n) => n === "pick:have")],
    ["+ a run", col((n) => n === "run")],
    ["+ a slide", [...col((n) => n === "late"), names.length + NUISANCE_BOARD, names.length + NUISANCE_BOARD + 1]],
  ];
  const stepsAt = (depthPower: number, set: number[]) => set.flatMap((i) => buildRows(playBack(drafts[i], cands[i], { reach, posAge }), depthPower, boards[i].kind));
  const all = drafts.map((_, i) => i);
  // Five folds by startup, in date order (every fifth).
  const FOLDS = 5;
  const foldOf = (i: number) => i % FOLDS;

  // The depth power: the full model on everything, by likelihood. The slide is left out of this: it is read in the
  // depth power's own unit and has not held between startups, so it must not choose the unit for the rest.
  const everyCol = FAMILIES.filter(([label]) => label !== "+ a slide").flatMap(([, c]) => c);
  let depthPower = 0.5;
  if (!QUICK) {
    say("| Spread grows as pick^ | Mean log-likelihood a pick (every startup, every family but the slide) |", "| --- | --- |");
    let bestLl = -Infinity;
    for (const g of [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]) {
      const rows = stepsAt(g, all);
      const ll = meanLogLik(rows, fitChoice(rows, P, everyCol));
      say(`| ${g} | ${ll.toFixed(4)} |`);
      if (ll > bestLl) { bestLl = ll; depthPower = g; }
    }
    say("", `**Depth power kept: ${depthPower}.**`, "");
  }

  const rowsOf = drafts.map((_, i) => stepsAt(depthPower, [i]));
  const picksRead = rowsOf.reduce((s, r) => s + r.length, 0);
  say(`Picks read (another team's, the taken player on the room's board and inside the reach): ${picksRead.toLocaleString("en-US")} of ${drafts.reduce((s, d) => s + d.picks.filter((p) => !p.mine).length, 0).toLocaleString("en-US")}.`, "");

  // Each family, added in turn: fitted on four folds, read on the fifth.
  say("Each family added in turn, fitted on four fifths of the startups and read on the other fifth (mean log-likelihood a pick; higher is better; the same picks every row):", "",
    "| Model | Read on startups it wasn't fitted on | Gain on the row above | Folds of 5 that gain | On the startups with a summer ADP |", "| --- | --- | --- | --- | --- |");
  const kept: number[] = [];
  let prev: { ll: number; byFold: number[]; byKind: number[] } | null = null;
  const keptFamilies: string[] = [];
  const heldOut = (active: number[]) => {
    const byFold: number[] = [];
    const kindLl: Record<BoardKind, [number, number]> = { adp: [0, 0], rooms: [0, 0], value: [0, 0] };
    let total = 0, n = 0, adpTotal = 0, adpN = 0;
    for (let f = 0; f < FOLDS; f++) {
      const train = all.filter((i) => foldOf(i) !== f).flatMap((i) => rowsOf[i]);
      const theta = fitChoice(train, P, active);
      let ft = 0, fn = 0;
      for (const i of all.filter((x) => foldOf(x) === f)) {
        const ll = meanLogLik(rowsOf[i], theta) * rowsOf[i].length;
        ft += ll; fn += rowsOf[i].length;
        kindLl[boards[i].kind][0] += ll; kindLl[boards[i].kind][1] += rowsOf[i].length;
        if (boards[i].kind === "adp") { adpTotal += ll; adpN += rowsOf[i].length; }
      }
      byFold.push(ft / fn); total += ft; n += fn;
    }
    const byKind = (["adp", "rooms", "value"] as const).map((k) => kindLl[k][0] / Math.max(1, kindLl[k][1]));
    return { ll: total / n, byFold, byKind, adp: adpTotal / Math.max(1, adpN) };
  };
  for (const [label, cols] of FAMILIES) {
    const tryCols = [...kept, ...cols];
    const r = heldOut(tryCols);
    const gain = prev ? r.ll - prev.ll : 0;
    const folds = prev ? r.byFold.filter((x, f) => x > prev!.byFold[f]).length : FOLDS;
    const keep = !prev || (gain > 0 && folds >= 4);
    say(`| ${label}${keep ? "" : " (not kept)"} | ${r.ll.toFixed(4)} | ${prev ? (gain >= 0 ? "+" : "") + gain.toFixed(4) : "–"} | ${prev ? folds : "–"} | ${r.adp.toFixed(4)} |`);
    if (prev) console.log(`  ${label}: gain by fold ${r.byFold.map((x, f) => (x - prev!.byFold[f]).toFixed(4)).join(" ")}; by board (adp rooms value) ${r.byKind.map((x, k) => (x - prev!.byKind[k]).toFixed(4)).join(" ")}`);
    if (keep) { kept.push(...cols); prev = r; keptFamilies.push(label); }
  }
  say("", `A family is kept when it gains on startups it wasn't fitted on in at least 4 folds of 5. Kept: ${keptFamilies.join(", ")}.`, "");
  if (args.includes("--families")) return;

  // The model: the kept families on every startup; the app's numbers are the ones read on a summer ADP.
  const allRows = all.flatMap((i) => rowsOf[i]);
  const theta = fitChoice(allRows, P, kept);
  const rest = { adpShare, reach, outside, depthPower, posAge, fitted: { at: new Date().toISOString().slice(0, 10), drafts: drafts.length, picks: allRows.length } };
  const model = roomModelFromVector(effective(theta, "adp"), rest);
  // The simulation's sum must be the fit's.
  {
    const vec = roomVector(model);
    let worst = 0;
    for (const steps of [playBack(drafts[0], cands[0], model), playBack(drafts[drafts.length - 1], cands[drafts.length - 1], model)]) {
      for (const s of steps.slice(0, 120)) for (const { c, place } of s.cands.slice(0, 12)) {
        const a = roomFeatures(s.ctx, c, place, depthPower).reduce((sum, f, j) => sum + f * vec[j], 0);
        worst = Math.max(worst, Math.abs(a - roomUtility(model, s.ctx, c, place)));
      }
    }
    if (worst > 1e-9) throw new Error(`roomUtility and roomFeatures disagree by ${worst}`);
  }
  // The same families fitted on each kind of board alone: do they agree?
  const appCols = kept.filter((j) => j < names.length);
  const alone = (kind: BoardKind) => fitChoice(all.filter((i) => boards[i].kind === kind).flatMap((i) => rowsOf[i]), P, appCols);
  const tAdp = alone("adp"), tRooms = alone("rooms"), tValue = alone("value");
  say("The fitted numbers (a plus makes the pick likelier; e^x is the multiple on the odds). **The app's**: every startup in one fit, in which a startup played back on another kind of board has its own numbers for how closely the room follows the board and for the positions that board has high or low. Beside it, the same families fitted on each kind of board alone:", "",
    "| | The app's | × odds | Summer ADP alone | Other rooms alone | A value site alone |", "| --- | --- | --- | --- | --- | --- |",
    ...names.map((n, j) => (kept.includes(j) ? `| ${n} | ${theta[j].toFixed(3)} | ${n === "rank" || n === "logRank" ? "" : Math.exp(theta[j]).toFixed(2)} | ${tAdp[j].toFixed(3)} | ${tRooms[j].toFixed(3)} | ${tValue[j].toFixed(3)} |` : null)).filter((x): x is string => !!x), "",
    `What the other boards took up (added to the app's numbers on those startups): ${NUISANCE.map((n, j) => `${n} ${theta[names.length + j].toFixed(3)}`).join(", ")}.`, "");
  say(`Need buckets are the team's count of the position less the league's starting slots for it (a Superflex slot is a quarterback's): ${ROOM_POSITIONS.map((p) => `${p} ${NEED_RANGE[p][0]} to +${NEED_RANGE[p][1]}`).join(", ")}; 0 (the starting slots just filled) is the level the others are read against.`, "");

  // ── 3. The forecast against what happened ───────────────────
  say("## 3. The forecast on startups it wasn't fitted on", "");
  const WATCH = 24, LENS = [6, 12, 22];
  type Call = { said: number; flat: number; flatNew: number; board: number; hit: 0 | 1; len: number; t: number; pos: number; need: number; kind: string };
  const calls: Call[] = [];
  const SIMS = QUICK ? 150 : 400;
  for (let f = 0; f < FOLDS; f++) {
    const train = all.filter((i) => foldOf(i) !== f).flatMap((i) => rowsOf[i]);
    const tFull = fitChoice(train, P, kept), tBoard = fitChoice(train, P, FAMILIES[0][1]);
    for (const i of all.filter((x) => foldOf(x) === f)) {
      const d = drafts[i];
      const foldModel = roomModelFromVector(effective(tFull, boards[i].kind), rest);
      const boardOnly = roomModelFromVector(effective(tBoard, boards[i].kind), rest);
      const steps = playBack(d, cands[i], foldModel, { snapshots: true });
      const takenAt = new Map(d.picks.filter((p) => p.id).map((p) => [p.id!, p.pickNo]));
      for (let s0 = 0; s0 < steps.length; s0 += 7) {
        const st = steps[s0];
        if (st.pickNo > 264) break;
        const snap = st.snapshot!;
        const players: ForecastPlayer[] = snap.left.filter((c) => !c.kicker).map((c) => ({ key: c.id, name: c.name, pos: ROOM_POSITIONS[c.pos] ?? "", age: c.age, usual: c.usual, blend: 0 }));
        const kickers: ForecastKicker[] = snap.left.filter((c) => c.kicker).map((c) => ({ key: c.id, name: c.name, n: c.kicker, usual: c.usual, blend: 0 }));
        const watch = st.cands.slice(0, WATCH);
        for (const len of LENS) {
          const win = steps.slice(s0, s0 + len);
          if (win.length < len) continue;
          const common = { players, kickers, teams: snap.teams, teamCount: d.teams, slots: st.ctx.slots, recent: snap.recent, kickersTaken: snap.kickersTaken, picks: win.map((w) => ({ pickNo: w.pickNo, rosterId: w.rosterId })), sims: SIMS, seed: 7 + i * 1000 + s0 };
          const said = roomGoneChances({ ...common, model: foldModel });
          const board = roomGoneChances({ ...common, model: boardOnly });
          const end = win[win.length - 1].pickNo;
          // How the teams picking in the window stand at each position as it opens: their count less the starting
          // slots, averaged over the window's picks.
          const need = [0, 1, 2, 3].map((pc) => mean(win.map((w) => (snap.teams.get(w.rosterId)?.counts[pc] ?? 0) - st.ctx.slots[ROOM_POSITIONS[pc]])));
          for (const { c } of watch) {
            if (c.kicker) continue;
            const at = takenAt.get(c.id);
            // The plain curve under the pick value chart: gone by the end of the window, given he is there now.
            const flat = 1 - stillThere(c.usual, end + 1, ROOM_SPREAD_WAS) / stillThere(c.usual, st.pickNo, ROOM_SPREAD_WAS);
            const flatNew = 1 - stillThere(c.usual, end + 1, SPREAD_NEW) / stillThere(c.usual, st.pickNo, SPREAD_NEW);
            calls.push({ said: said.get(c.id) ?? 0, board: board.get(c.id) ?? 0, flat, flatNew, hit: at != null && at <= end ? 1 : 0, len, t: st.pickNo, pos: c.pos, need: need[c.pos] ?? 0, kind: boards[i].kind });
          }
        }
      }
    }
  }
  const brier = (xs: Call[], of: (c: Call) => number) => mean(xs.map((c) => (of(c) - c.hit) ** 2));
  const logloss = (xs: Call[], of: (c: Call) => number) => -mean(xs.map((c) => { const p = Math.min(0.995, Math.max(0.005, of(c))); return c.hit ? Math.log(p) : Math.log(1 - p); }));
  say(`At every 7th pick of each startup (through pick 264) the ${WATCH} best left on the room's board are watched: the chance said that each is gone within the next 6, 12 and 22 picks against whether he was. The model is fitted on the other four fifths of the startups; ${SIMS} plays a window. "The plain curve" is startupPicks.ts stillThere on the same board (the curve the pick value chart starts from, without the chart's own step that makes the room's picks add up). Calls: ${calls.length.toLocaleString("en-US")}.`, "",
    `| Window | Calls | Gone | Squared miss: the plain curve at spread ${ROOM_SPREAD_WAS} | at ${SPREAD_NEW} | the board alone, played | with the teams | Log loss: curve at ${ROOM_SPREAD_WAS} | board | teams |`, "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const len of [...LENS, 0]) {
    const xs = len ? calls.filter((c) => c.len === len) : calls;
    say(`| ${len ? `${len} picks` : "all"} | ${xs.length} | ${pct(mean(xs.map((c) => c.hit)))} | ${brier(xs, (c) => c.flat).toFixed(4)} | ${brier(xs, (c) => c.flatNew).toFixed(4)} | ${brier(xs, (c) => c.board).toFixed(4)} | ${brier(xs, (c) => c.said).toFixed(4)} | ${logloss(xs, (c) => c.flat).toFixed(4)} | ${logloss(xs, (c) => c.board).toFixed(4)} | ${logloss(xs, (c) => c.said).toFixed(4)} |`);
  }
  say("", "Where the teams matter: the same calls by how the teams picking in the window stood at the player's position when it opened (their count less the starting slots, averaged over the window's picks). Said with the teams / the board alone / happened; squared miss with the teams / the board alone:", "",
    "| Position | Teams short (≤ −1) | About filled | Teams over (≥ +1.5) |", "| --- | --- | --- | --- |");
  for (let pc = 0; pc < 4; pc++) {
    const cell = (xs: Call[]) => (xs.length < 150 ? `– (${xs.length})` : `${pct(mean(xs.map((c) => c.said)))} / ${pct(mean(xs.map((c) => c.board)))} / ${pct(mean(xs.map((c) => c.hit)))}; ${brier(xs, (c) => c.said).toFixed(4)} / ${brier(xs, (c) => c.board).toFixed(4)} (${xs.length})`);
    const xs = calls.filter((c) => c.pos === pc);
    say(`| ${ROOM_POSITIONS[pc]} | ${cell(xs.filter((c) => c.need <= -1))} | ${cell(xs.filter((c) => c.need > -1 && c.need < 1.5))} | ${cell(xs.filter((c) => c.need >= 1.5))} |`);
  }
  say("", "Said against happened, with the teams (every window):", "", `| Said gone | Calls | Said (mean) | Happened | The plain curve at ${ROOM_SPREAD_WAS} said | at ${SPREAD_NEW} | The board alone said |`, "| --- | --- | --- | --- | --- | --- | --- |");
  for (const [lo, hi] of [[0, 0.1], [0.1, 0.2], [0.2, 0.3], [0.3, 0.4], [0.4, 0.5], [0.5, 0.6], [0.6, 0.7], [0.7, 0.8], [0.8, 0.9], [0.9, 1.001]]) {
    const xs = calls.filter((c) => c.said >= lo && c.said < hi);
    if (xs.length) say(`| ${pct(lo)}–${pct(Math.min(1, hi))} | ${xs.length} | ${pct(mean(xs.map((c) => c.said)))} | ${pct(mean(xs.map((c) => c.hit)))} | ${pct(mean(xs.map((c) => c.flat)))} | ${pct(mean(xs.map((c) => c.flatNew)))} | ${pct(mean(xs.map((c) => c.board)))} |`);
  }
  say("", `By the kind of board the startup was played back on (squared miss, with the teams / the board alone / the plain curve at ${ROOM_SPREAD_WAS}):`, "",
    ...(["adp", "rooms", "value"] as const).map((k) => { const xs = calls.filter((c) => c.kind === k); return xs.length ? `- ${k === "adp" ? "a summer ADP with KeepTradeCut" : k === "rooms" ? "the user's other rooms with a value site" : "a value site alone"}: ${xs.length} calls, ${brier(xs, (c) => c.said).toFixed(4)} / ${brier(xs, (c) => c.board).toFixed(4)} / ${brier(xs, (c) => c.flat).toFixed(4)}; said ${pct(mean(xs.map((c) => c.said)))} gone, happened ${pct(mean(xs.map((c) => c.hit)))}.` : ""; }).filter(Boolean), "");
  say("By position (said with the teams / the board alone / happened):", "",
    ...ROOM_POSITIONS.map((p, code) => { const xs = calls.filter((c) => c.pos === code); return `- ${p}: ${xs.length} calls, ${pct(mean(xs.map((c) => c.said)))} / ${pct(mean(xs.map((c) => c.board)))} / ${pct(mean(xs.map((c) => c.hit)))}; squared miss ${brier(xs, (c) => c.said).toFixed(4)} / ${brier(xs, (c) => c.board).toFixed(4)}.`; }), "");
  say(`By depth (squared miss, with the teams / the board alone / the plain curve at ${ROOM_SPREAD_WAS}):`, "",
    ...([[1, 36], [37, 96], [97, 168], [169, 264]] as const).map(([lo, hi]) => { const xs = calls.filter((c) => c.t >= lo && c.t <= hi); return `- picks ${lo}–${hi}: ${xs.length} calls, ${brier(xs, (c) => c.said).toFixed(4)} / ${brier(xs, (c) => c.board).toFixed(4)} / ${brier(xs, (c) => c.flat).toFixed(4)}; said ${pct(mean(xs.map((c) => c.said)))}, happened ${pct(mean(xs.map((c) => c.hit)))}.`; }), "");

  say("## 4. The room's spread on Superflex dynasty startups alone", "", ...spreadLines);

  fs.mkdirSync(BACKTEST_DIR, { recursive: true });
  const report = path.join(BACKTEST_DIR, "startup-room.md");
  fs.writeFileSync(report, lines.join("\n") + "\n");
  console.log(`report: ${report}`);
  if (WRITE) {
    const round = (x: number) => Math.round(x * 10000) / 10000;
    const out: StartupRoomModel = {
      ...model, rank: round(model.rank), logRank: round(model.logRank), run: round(model.run), age: round(model.age),
      need: Object.fromEntries(ROOM_POSITIONS.map((p) => [p, model.need[p].map(round)])) as StartupRoomModel["need"],
      pick: { base: round(model.pick.base), have: round(model.pick.have), lean: round(model.pick.lean) }, late: round(model.late),
    };
    fs.writeFileSync(MODEL_FILE, JSON.stringify(out, null, 2) + "\n");
    console.log(`model: ${MODEL_FILE}`);
  } else console.log("model not written (pass --write)");
}

main().catch((err) => { console.error(err); process.exit(1); });
