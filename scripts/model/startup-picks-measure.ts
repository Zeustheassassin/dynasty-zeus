// ============================================================
// Startup picks on the user's real startups (startup draft plan S7,
// 2026-12-10). Nothing is written to the database or to Sleeper. It measures
// the two numbers the startup pick value chart (lib/helpers/startupPicks.ts)
// can't take from anywhere else:
//
//   1. the room's spread   how far the same player goes from one startup to
//                          the next, in logs of the pick number: the spread of
//                          a room around the usual order, by depth of the
//                          draft. The chart reads "who is still there at pick
//                          N" off it (ROOM_SPREAD).
//   2. the package         how rooms price startup picks against each other:
//                          every completed trade of startup picks alone, each
//                          pick valued at the market's Nth best (FantasyCalc,
//                          today's values in a 12-team Superflex league: the
//                          shape of the curve, not the players), and the k of
//                          (Σ vᵏ)^(1/k) at which the middle uneven trade comes
//                          out even (the engine's packageK is 1.45 on players
//                          and rookie picks).
// ============================================================
//   npx jiti scripts/model/startup-picks-measure.ts [--from=2024] [--refresh]
//
// Reads: the account's Sleeper link (psql, read-only), Sleeper's public API
// (the user's drafts a season, then each finished startup's draft, picks and
// leg-1 transactions: kept under .model-data/startup-picks/ so a second run
// reads nothing), and production's /api/fc-values and /api/players for the
// market's curve. The report goes to .model-data/backtest/startup-picks.md
// (git-ignored: it names leagues).
// ============================================================
import fs from "node:fs";
import path from "node:path";
import { nflDraftStart } from "../../lib/helpers/draftClass";
import { draftRounds, draftSlotFor, isStartupDraft, type ListedDraft } from "../../lib/helpers/myDrafts";
import { parseFantasyCalcValues, getStoredPickValue } from "../../lib/helpers/picks";
import { leagueValues } from "../../lib/helpers/scoringValue";
import { packageValue } from "../../lib/helpers/valueEngine/packageValue";
import { hubSeason } from "../../lib/projections/hubRows";
import type { SleeperDraftPick, SleeperLeague, SleeperPlayer, SleeperTransaction } from "../../lib/types";
import { ROOM_SPREAD, plainPickOrder, startupPickModel } from "../../lib/helpers/startupPicks";
import { BACKTEST_DIR, MODEL_DATA, dbUrl, queryJson } from "./history";

const SLEEPER = "https://api.sleeper.app/v1";
const PROD = "https://dynasty-zeus.vercel.app";
const CACHE = path.join(MODEL_DATA, "startup-picks");

const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const FROM = Number(flag("from") ?? 2024);
const REFRESH = args.includes("--refresh");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function sleeper<T>(route: string, keep: string | null): Promise<T | null> {
  const file = keep ? path.join(CACHE, `${keep}.json`) : null;
  if (file && !REFRESH && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  await sleep(120);
  const res = await fetch(`${SLEEPER}${route}`);
  if (!res.ok) return null;
  const data = (await res.json()) as T;
  if (file) { fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(file, JSON.stringify(data)); }
  return data;
}

const median = (xs: readonly number[]): number => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };
const quantile = (xs: readonly number[], q: number): number => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN; };
const sd = (xs: readonly number[]): number => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1)); };
const int = (x: number) => Math.round(x).toLocaleString("en-US");

interface Startup {
  draft: ListedDraft & { slot_to_roster_id?: Record<string, number> | null; last_picked?: number | null };
  picks: SleeperDraftPick[];
  trades: SleeperTransaction[];
  kickers: boolean;
  teams: number;
}

async function main() {
  const lines: string[] = [];
  const say = (...text: string[]) => { for (const t of text) { lines.push(t); console.log(t); } };

  const url = dbUrl();
  const ids = queryJson<{ sleeper_user_id: string }>(url, `select coalesce(json_agg(t), '[]') from (select distinct sleeper_user_id from user_sleeper_links where sleeper_user_id is not null) t`).map((r) => r.sleeper_user_id);
  const thisSeason = hubSeason();
  const seasons = Array.from({ length: thisSeason - FROM + 1 }, (_, i) => FROM + i);

  // The account's Sleeper user with the most startups (the visual QA account has none).
  let listed: ListedDraft[] = [];
  for (const id of ids) {
    const all: ListedDraft[] = [];
    for (const s of seasons) all.push(...((await sleeper<ListedDraft[]>(`/user/${id}/drafts/nfl/${s}`, `drafts-${id}-${s}`)) ?? []));
    const startups = all.filter((d) => isStartupDraft(d) && d.status === "complete" && String(d.type ?? "").toLowerCase() !== "auction");
    if (startups.length > listed.length) listed = startups;
  }

  const startups: Startup[] = [];
  for (const d of listed) {
    const draft = await sleeper<Startup["draft"]>(`/draft/${d.draft_id}`, `draft-${d.draft_id}`);
    const picks = await sleeper<SleeperDraftPick[]>(`/draft/${d.draft_id}/picks`, `picks-${d.draft_id}`);
    const trades = await sleeper<SleeperTransaction[]>(`/league/${d.league_id}/transactions/1`, `tx1-${d.league_id}`);
    if (!draft || !Array.isArray(picks) || picks.length === 0) continue;
    const teams = Number(draft.settings?.teams) || 0;
    const ks = picks.filter((p) => p.metadata?.position === "K").length;
    startups.push({ draft, picks, trades: Array.isArray(trades) ? trades.filter((t) => t.type === "trade" && t.status === "complete") : [], kickers: teams > 0 && ks >= 2 * teams, teams });
  }
  say("# Startup picks on the user's real startups", "",
    `Run ${new Date().toISOString()}. Finished snake startups since ${FROM}: ${startups.length} (${startups.filter((s) => s.kickers).length} took kicker picks). Teams: ${[...new Set(startups.map((s) => s.teams))].join(", ")}.`, "");

  // ── 1. The room's spread ────────────────────────────────────
  // The same player in two startups of the same season, kind and size that began within GAP_DAYS of each other: the
  // difference of the logs of his two pick numbers. One room's spread around the usual order is that ÷ √2.
  const GAP_DAYS = 30;
  const BANDS: [number, number][] = [[1, 12], [13, 36], [37, 72], [73, 120], [121, 180], [181, 400]];
  const diffs: { mean: number; d: number }[] = [];
  const rootDiffs: { mean: number; d: number }[] = [];
  let pairs = 0;
  for (let i = 0; i < startups.length; i++) {
    for (let j = i + 1; j < startups.length; j++) {
      const a = startups[i], b = startups[j];
      if (String(a.draft.season) !== String(b.draft.season) || a.kickers !== b.kickers || a.teams !== b.teams) continue;
      if (Math.abs(Number(a.draft.start_time) - Number(b.draft.start_time)) > GAP_DAYS * 86_400_000) continue;
      // Both in the same part of the year against the NFL draft (a rookie's place moves across it).
      const cut = nflDraftStart(Number(a.draft.season)).getTime();
      if ((Number(a.draft.start_time) < cut) !== (Number(b.draft.start_time) < cut)) continue;
      pairs++;
      const at = new Map(a.picks.filter((p) => p.player_id && p.metadata?.position !== "K").map((p) => [String(p.player_id), Number(p.pick_no)]));
      for (const p of b.picks) {
        const x = at.get(String(p.player_id));
        if (!x || !p.player_id || p.metadata?.position === "K") continue;
        const y = Number(p.pick_no);
        diffs.push({ mean: Math.sqrt(x * y), d: Math.log(x) - Math.log(y) });
        rootDiffs.push({ mean: (x + y) / 2, d: (x - y) / Math.sqrt((x + y) / 2) });
      }
    }
  }
  say("## 1. The room's spread", "",
    `Pairs of startups of the same season, kind and size that began within ${GAP_DAYS} days of each other: ${pairs}; players taken in both: ${int(diffs.length)}. One room's spread = the spread of the difference ÷ √2, in logs of the pick number (0.25 = a player usually taken 40th goes between about 31st and 51st two times in three).`, "",
    "| Usual pick | Players | Spread (sd) | Spread (from the middle half) | Past 1.645 spreads either way (5% each if it is a bell) |", "| --- | --- | --- | --- | --- |");
  const spreadOf = (xs: readonly number[]) => ({ s: sd(xs) / Math.SQRT2, robust: ((quantile(xs, 0.75) - quantile(xs, 0.25)) / 1.349) / Math.SQRT2 });
  for (const [lo, hi] of BANDS) {
    const xs = diffs.filter((x) => x.mean >= lo && x.mean < hi + 1).map((x) => x.d);
    if (xs.length < 20) continue;
    const { s, robust } = spreadOf(xs);
    const line = 1.645 * robust * Math.SQRT2;
    say(`| ${lo} to ${hi} | ${xs.length} | ${s.toFixed(3)} | ${robust.toFixed(3)} | ${(100 * xs.filter((d) => d > line).length / xs.length).toFixed(1)}% / ${(100 * xs.filter((d) => d < -line).length / xs.length).toFixed(1)}% |`);
  }
  // The same in picks: the difference ÷ the square root of the usual pick (a spread that grows as the root of the pick).
  say("", "The same difference in picks ÷ √(the usual pick) (one room = ÷ √2):", "",
    "| Usual pick | One room's spread ÷ √pick (middle half) | 5th | 10th | 25th | 75th | 90th | 95th percentile of the difference ÷ √pick |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const [lo, hi] of BANDS) {
    const xs = rootDiffs.filter((x) => x.mean >= lo && x.mean < hi + 1).map((x) => x.d);
    if (xs.length < 20) continue;
    const robust = ((quantile(xs, 0.75) - quantile(xs, 0.25)) / 1.349) / Math.SQRT2;
    say(`| ${lo} to ${hi} | ${robust.toFixed(2)} | ${[0.05, 0.1, 0.25, 0.75, 0.9, 0.95].map((q) => quantile(xs, q).toFixed(2)).join(" | ")} |`);
  }
  say("");
  const all = spreadOf(diffs.map((x) => x.d));
  say(`| every pick | ${diffs.length} | ${all.s.toFixed(3)} | ${all.robust.toFixed(3)} | |`, "");

  // How often a player is still there: the chance read off a spread against what happened. For each pair, draft A's
  // pick numbers stand in for "the usual order"; in draft B, was the player A took at pick x still there at pick n?
  const CHECK: [number, number][] = [[0.5, 0.7], [0.7, 0.85], [0.85, 1], [1, 1.15], [1.15, 1.4], [1.4, 2]];
  const phi = (z: number) => { const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2); const e = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2); return z >= 0 ? (1 + e) / 2 : (1 - e) / 2; };
  for (const spread of [0.2, 0.25, 0.3, 0.35]) {
    const cells = CHECK.map(() => ({ n: 0, there: 0, said: 0 }));
    for (let i = 0; i < startups.length; i++) for (let j = 0; j < startups.length; j++) {
      const a = startups[i], b = startups[j];
      if (i === j || String(a.draft.season) !== String(b.draft.season) || a.kickers !== b.kickers || a.teams !== b.teams) continue;
      if (Math.abs(Number(a.draft.start_time) - Number(b.draft.start_time)) > GAP_DAYS * 86_400_000) continue;
      const inB = new Map(b.picks.filter((p) => p.player_id).map((p) => [String(p.player_id), Number(p.pick_no)]));
      for (const p of a.picks) {
        if (!p.player_id || p.metadata?.position === "K") continue;
        const x = Number(p.pick_no), y = inB.get(String(p.player_id));
        if (y == null || x < 6) continue;
        // One room against another: the difference of two rooms has √2 the spread of one around the usual order.
        CHECK.forEach(([lo, hi], c) => {
          const n = Math.round(x * (lo + hi) / 2);
          if (n < 2) return;
          cells[c].n++;
          if (y >= n) cells[c].there++;
          cells[c].said += 1 - phi((Math.log(n - 0.5) - Math.log(x)) / (spread * Math.SQRT2));
        });
      }
    }
    say(`Still there at a pick, spread ${spread} (said / happened, by the pick as a share of where the other room took him): ${CHECK.map(([lo, hi], c) => `${lo}–${hi}× ${cells[c].n ? `${Math.round(100 * cells[c].said / cells[c].n)}% / ${Math.round(100 * cells[c].there / cells[c].n)}%` : "–"}`).join("; ")}.`);
  }
  // The same check for a spread that grows as the root of the usual pick: c × √pick picks, as a bell and as a logistic
  // curve (fatter tails) of the same middle half.
  for (const c of [1.0, 1.2, 1.4, 1.6]) for (const shape of ["bell", "logistic"] as const) {
    const cells = CHECK.map(() => ({ n: 0, there: 0, said: 0 }));
    const bands = BANDS.map(() => ({ n: 0, there: 0, said: 0 }));
    for (let i = 0; i < startups.length; i++) for (let j = 0; j < startups.length; j++) {
      const a = startups[i], b = startups[j];
      if (i === j || String(a.draft.season) !== String(b.draft.season) || a.kickers !== b.kickers || a.teams !== b.teams) continue;
      if (Math.abs(Number(a.draft.start_time) - Number(b.draft.start_time)) > GAP_DAYS * 86_400_000) continue;
      const inB = new Map(b.picks.filter((p) => p.player_id).map((p) => [String(p.player_id), Number(p.pick_no)]));
      for (const p of a.picks) {
        if (!p.player_id || p.metadata?.position === "K") continue;
        const x = Number(p.pick_no), y = inB.get(String(p.player_id));
        if (y == null || x < 6) continue;
        CHECK.forEach(([lo, hi], k) => {
          const n = Math.round(x * (lo + hi) / 2);
          if (n < 2) return;
          const z = (n - 0.5 - x) / (c * Math.sqrt(x) * Math.SQRT2);
          // A logistic curve with the bell's middle half: scale = spread × 1.349 / 2.197.
          const gone = shape === "bell" ? phi(z) : 1 / (1 + Math.exp(-z * 2.197 / 1.349));
          cells[k].n++; cells[k].said += 1 - gone; if (y >= n) cells[k].there++;
          const bi = BANDS.findIndex(([blo, bhi]) => x >= blo && x <= bhi);
          if (bi >= 0 && (k === 1 || k === 2 || k === 3 || k === 4)) { bands[bi].n++; bands[bi].said += Math.abs((1 - gone) - (y >= n ? 1 : 0)) ** 2; }
        });
      }
    }
    say(`Root spread ${c} × √pick, ${shape} (said / happened): ${CHECK.map(([lo, hi], k) => `${lo}–${hi}× ${cells[k].n ? `${Math.round(100 * cells[k].said / cells[k].n)}% / ${Math.round(100 * cells[k].there / cells[k].n)}%` : "–"}`).join("; ")}. Squared miss near the pick, by band: ${bands.map((b) => (b.n ? (b.said / b.n).toFixed(3) : "–")).join(" ")}.`);
  }
  say("");

  // The best of a board still there. One room's order stands in for the user's board (A), another room drafts (B):
  // at B's Nth pick, where on A's order is the best player B has left? Against what the shipped model says for a
  // board that is itself one room's order (so the spread between the two is √2 of one room's).
  {
    const AT = [6, 12, 24, 36, 48, 72, 96, 144, 192];
    const seen = AT.map(() => [] as number[]);
    const said = AT.map(() => [] as number[]);
    let done = 0;
    for (let i = 0; i < startups.length && done < 60; i++) for (let j = 0; j < startups.length && done < 60; j++) {
      const a = startups[i], b = startups[j];
      if (i === j || String(a.draft.season) !== String(b.draft.season) || a.kickers !== b.kickers || a.teams !== b.teams) continue;
      if (Math.abs(Number(a.draft.start_time) - Number(b.draft.start_time)) > GAP_DAYS * 86_400_000) continue;
      const order = (s: Startup) => s.picks.filter((p) => p.player_id && p.metadata?.position !== "K").sort((x, y) => Number(x.pick_no) - Number(y.pick_no)).map((p) => String(p.player_id));
      const boardA = order(a), roomB = order(b);
      if (boardA.length < 200 || roomB.length < 200) continue;
      done++;
      const rows = boardA.map((id, n) => ({
        key: id, kind: "player" as const, playerId: id, name: id, pos: "WR", team: null, age: null, market: 0, model: null, own: null,
        blend: 1_000_000 - (n + 1) * 1000, basis: "both" as const, gap: null, adp: n + 1, rank: n + 1, posRank: n + 1, marketRank: null, modelRank: null, taken: false,
      }));
      const m = startupPickModel({ rows, teams: a.teams, order: plainPickOrder(1, 200), made: new Set(), myRosterIds: new Set(), spread: ROOM_SPREAD * Math.SQRT2 });
      const gone = new Set<string>();
      let at = 0;
      for (let n = 1; n <= 192; n++) {
        const k = AT.indexOf(n);
        if (k >= 0) {
          while (at < boardA.length && gone.has(boardA[at])) at++;
          seen[k].push(at + 1);
          said[k].push((1_000_000 - m.picks[n - 1].yours) / 1000);
        }
        gone.add(roomB[n - 1]);
      }
    }
    const mean = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / Math.max(1, xs.length);
    say(`The best of one room's order (the board) still there at another room's Nth pick, ${done} pairs: where on the board he sits, said by the model / happened (mean; middle).`, "",
      "| Pick | Said | Happened (mean) | Happened (middle) |", "| --- | --- | --- | --- |",
      ...AT.map((n, k) => `| ${n} | ${mean(said[k]).toFixed(1)} | ${mean(seen[k]).toFixed(1)} | ${median(seen[k])} |`), "");
  }

  // ── 2. How rooms price startup picks ────────────────────────
  // The market's curve: today's FantasyCalc values as a 12-team Superflex league prices them, with the rookie picks at
  // FantasyCalc's own price, best first. The value of startup pick N is the Nth of it.
  const directory = (await (await fetch(`${PROD}/api/players`)).json()) as { players: Record<string, SleeperPlayer> };
  const fcData = async (dynasty: boolean) => (await (await fetch(`${PROD}/api/fc-values?numQbs=2${dynasty ? "" : "&isDynasty=false"}`)).json()) as { player?: { sleeperId?: string; position?: string }; value: number }[];
  const toVals = (data: Awaited<ReturnType<typeof fcData>>) => { const v: Record<string, number> = {}; for (const e of data) if (e.player?.sleeperId && e.player.position !== "PICK") v[String(e.player.sleeperId)] = e.value; return v; };
  const fcRaw = await fcData(true);
  const sample = (await sleeper<SleeperLeague>(`/league/${startups.find((s) => s.kickers)?.draft.league_id ?? startups[0]?.draft.league_id}`, null)) as SleeperLeague;
  const lv = leagueValues({ dynasty: toVals(fcRaw), redraft: toVals(await fcData(false)), players: directory.players, league: sample, rosterCount: 12, next: null });
  const marketPicks = parseFantasyCalcValues(fcRaw).pickValues;
  const cls = String(thisSeason + 1);
  const curve = [
    ...Object.entries(lv.dynasty).filter(([id, v]) => v > 0 && ["QB", "RB", "WR", "TE"].includes(directory.players[id]?.position ?? "")).map(([, v]) => v),
    ...Array.from({ length: 48 }, (_, i) => getStoredPickValue(marketPicks, { season: cls, round: Math.ceil((i + 1) / 12), slot: `${Math.ceil((i + 1) / 12)}.${String((i % 12) + 1).padStart(2, "0")}` })),
  ].filter((v) => v > 0).sort((a, b) => b - a);
  const valueAt = (pickNo: number) => curve[Math.min(curve.length, Math.max(1, pickNo)) - 1] ?? 0;
  say("## 2. How rooms price startup picks", "",
    `The market's curve (today's FantasyCalc values as ${sample?.name ?? "a 12-team Superflex league"} prices them, rookie picks at FantasyCalc's price, ${curve.length} deep): pick 1 ${int(valueAt(1))}, 12 ${int(valueAt(12))}, 24 ${int(valueAt(24))}, 48 ${int(valueAt(48))}, 96 ${int(valueAt(96))}, 144 ${int(valueAt(144))}, 240 ${int(valueAt(240))}, 300 ${int(valueAt(300))}.`, "");

  type Pair = [number[], number[]];
  const tradePairs: Pair[] = [];
  const picksOf: { nos: [number[], number[]]; league: string; total: number }[] = [];
  let seen = 0, mixed = 0, unplaced = 0, madeAlready = 0;
  for (const s of startups) {
    const { draft, teams } = s;
    const rounds = draftRounds(draft) ?? 0;
    const slotOf = new Map<number, number>();
    for (const [slot, rid] of Object.entries(draft.slot_to_roster_id ?? {})) slotOf.set(Number(rid), Number(slot));
    const pickNoOf = (round: number, original: number): number | null => {
      const slot = slotOf.get(original);
      if (!slot || round < 1 || round > rounds) return null;
      for (let inRound = 1; inRound <= teams; inRound++) if (draftSlotFor(round, inRound, teams, draft) === slot) return (round - 1) * teams + inRound;
      return null;
    };
    const madeAt = new Map(s.picks.map((p) => [Number(p.pick_no), Number((p as { picked_at?: number }).picked_at) || 0]));
    const end = Number(draft.last_picked) || 0;
    for (const t of s.trades) {
      // Made before the startup's last pick: only then is a pick of the season a startup pick.
      const when = Number(t.status_updated ?? t.created);
      if (!end || when > end) continue;
      const ofSeason = (t.draft_picks ?? []).filter((p) => String(p.season) === String(draft.season));
      if (ofSeason.length === 0) continue;
      seen++;
      const players = Object.keys(t.adds ?? {}).length;
      const other = (t.draft_picks ?? []).length - ofSeason.length;
      if (players > 0 || other > 0 || (t.roster_ids ?? []).length !== 2) { mixed++; continue; }
      const [x, y] = t.roster_ids;
      const sides: [number[], number[]] = [[], []];
      let ok = true;
      for (const p of ofSeason) {
        const no = pickNoOf(Number(p.round), Number(p.roster_id));
        if (no == null) { ok = false; break; }
        // Sleeper gives picked_at only on some drafts; with none, the trade's time against the draft's end is all there is.
        const made = madeAt.get(no) ?? 0;
        if (made && made < when) { ok = false; madeAlready++; break; }
        // owner_id receives it: what `x` gives is what `y` now owns.
        if (Number(p.owner_id) === y) sides[0].push(no); else if (Number(p.owner_id) === x) sides[1].push(no); else { ok = false; break; }
      }
      if (!ok || sides[0].length === 0 || sides[1].length === 0) { unplaced++; continue; }
      tradePairs.push([sides[0].map(valueAt), sides[1].map(valueAt)]);
      picksOf.push({ nos: sides, league: String(draft.league_id), total: rounds * teams });
    }
  }
  const uneven = tradePairs.filter(([x, y]) => x.length !== y.length);
  /** The middle uneven trade's many-piece package ÷ few-piece package, in logs, at k. */
  const leanAt = (pairsIn: readonly Pair[], k: number) => median(pairsIn.map(([x, y]) => { const [many, few] = x.length > y.length ? [x, y] : [y, x]; return Math.log(packageValue(many, k) / packageValue(few, k)); }));
  const evenK = (pairsIn: readonly Pair[]): number => { let lo = 1, hi = 4; for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (leanAt(pairsIn, mid) > 0) lo = mid; else hi = mid; } return (lo + hi) / 2; };
  const apart = (k: number) => tradePairs.map(([x, y]) => Math.exp(Math.abs(Math.log(packageValue(x, k) / packageValue(y, k)))));
  say(`Trades made before a startup's last pick that hold a pick of its season: ${seen}. Of startup picks alone, two teams, every pick placed and not yet made: **${tradePairs.length}** (${mixed} also held a player or another season's pick; ${unplaced} couldn't be placed; ${madeAlready} of those held a pick already made).`, "",
    `Different piece counts: ${uneven.length}. Shapes: ${Object.entries(tradePairs.reduce<Record<string, number>>((m, [x, y]) => { const k = `${Math.min(x.length, y.length)} for ${Math.max(x.length, y.length)}`; m[k] = (m[k] ?? 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}: ${n}`).join(", ")}.`, "");
  if (uneven.length >= 10) {
    say(`**The k at which the middle uneven trade comes out even: ${evenK(uneven).toFixed(2)}** (the engine's packageK, on players and rookie picks: 1.45; 1 = the plain sum).`, "",
      "| k | Many pieces ÷ few pieces, middle uneven trade | Bigger ÷ smaller package, every trade: middle | 75th | 90th |", "| --- | --- | --- | --- | --- |",
      ...[1, 1.2, 1.45, 1.7, 2, 2.5].map((k) => `| ${k} | ${Math.exp(leanAt(uneven, k)).toFixed(2)} | ${median(apart(k)).toFixed(2)} | ${quantile(apart(k), 0.75).toFixed(2)} | ${quantile(apart(k), 0.9).toFixed(2)} |`), "");
    const early = uneven.filter((_, i) => Math.min(...picksOf[tradePairs.indexOf(uneven[i])].nos.flat()) <= 60), late = uneven.filter((p) => !early.includes(p));
    say(`By the earliest pick in the trade: in the first 60 picks ${early.length} trades, even at k ${early.length >= 8 ? evenK(early).toFixed(2) : "–"}; later ${late.length}, even at k ${late.length >= 8 ? evenK(late).toFixed(2) : "–"}.`, "");
  }
  // Over the last pick: a startup pick's value less what is still free once the draft is done (the curve's value one
  // pick past the draft's last), so the last round is worth next to nothing, as rooms trade it.
  const totals = picksOf.map((p) => p.total);
  const net = (share: number): Pair[] => picksOf.map((p) => { const r = share * valueAt(p.total + 1); return [p.nos[0].map((n) => Math.max(1, valueAt(n) - r)), p.nos[1].map((n) => Math.max(1, valueAt(n) - r))] as Pair; });
  say(`Drafts' last picks: ${[...new Set(totals)].sort((a, b) => a - b).join(", ")}; the curve one pick past them: ${[...new Set(totals)].sort((a, b) => a - b).map((t) => int(valueAt(t + 1))).join(", ")}.`, "",
    "| Each pick valued at | Even at k: every uneven trade | first 60 picks | later | Many ÷ few at k = 1.45: first 60 | later | Bigger ÷ smaller at 1.45, every trade: middle | 90th |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const share of [0, 0.5, 0.75, 1, 1.1]) {
    const ps = net(share);
    const un = ps.filter(([x, y]) => x.length !== y.length);
    const isEarly = (pr: Pair) => Math.min(...picksOf[ps.indexOf(pr)].nos.flat()) <= 60;
    const e = un.filter(isEarly), l = un.filter((pr) => !isEarly(pr));
    const ap = ps.map(([x, y]) => Math.exp(Math.abs(Math.log(packageValue(x, 1.45) / packageValue(y, 1.45)))));
    say(`| the curve less ${share} × what is left after the draft | ${evenK(un).toFixed(2)} | ${evenK(e).toFixed(2)} | ${evenK(l).toFixed(2)} | ${Math.exp(leanAt(e, 1.45)).toFixed(2)} | ${Math.exp(leanAt(l, 1.45)).toFixed(2)} | ${median(ap).toFixed(2)} | ${quantile(ap, 0.9).toFixed(2)} |`);
  }
  say("");
  // Depth: under the value of pick `from`, a value v counts as v0 × (v ÷ v0)^(1 + q) (v0 = the curve at `from`). The q
  // at which the uneven trades past `from` come out even at the engine's k.
  const K = 1.45;
  const deep = (from: number, q: number): Pair[] => { const v0 = valueAt(from); const h = (v: number) => (v >= v0 ? v : v0 * Math.pow(v / v0, 1 + q)); return picksOf.map((p) => [p.nos[0].map((n) => h(valueAt(n))), p.nos[1].map((n) => h(valueAt(n)))] as Pair); };
  const firstOf = (i: number) => Math.min(...picksOf[i].nos.flat());
  say("| Depth from pick | q that evens the trades past it | Many ÷ few at k 1.45: first 60 picks | 61 to 150 | 151 on | Bigger ÷ smaller, every trade: middle | 75th | 90th |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const from of [24, 36, 48, 60, 84]) {
    const leanPast = (q: number) => { const ps = deep(from, q); return leanAt(ps.filter(([x, y], i) => x.length !== y.length && firstOf(i) > 60), K); };
    let lo = 0, hi = 3; for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (leanPast(mid) > 0) lo = mid; else hi = mid; }
    for (const q of [...new Set([Math.round(((lo + hi) / 2) * 100) / 100, 0.5, 0.75, 1])]) {
      const ps = deep(from, q);
      const band = (a: number, b: number) => { const xs = ps.filter(([x, y], i) => x.length !== y.length && firstOf(i) >= a && firstOf(i) <= b); return xs.length >= 6 ? `${Math.exp(leanAt(xs, K)).toFixed(2)} (${xs.length})` : "–"; };
      const ap = ps.map(([x, y]) => Math.exp(Math.abs(Math.log(packageValue(x, K) / packageValue(y, K)))));
      say(`| ${from} (${int(valueAt(from))}) | ${q} | ${band(1, 60)} | ${band(61, 150)} | ${band(151, 9999)} | ${median(ap).toFixed(2)} | ${quantile(ap, 0.75).toFixed(2)} | ${quantile(ap, 0.9).toFixed(2)} |`);
    }
  }
  say("");
  // One for one: does the later pick's side get nothing? (A sanity read of the data: a 1-for-1 of picks is rare.)
  const even = tradePairs.filter(([x, y]) => x.length === y.length);
  say(`Same piece count both sides: ${even.length}; bigger ÷ smaller on the plain sum, middle ${even.length ? median(even.map(([x, y]) => { const a = x.reduce((p, q) => p + q, 0), b = y.reduce((p, q) => p + q, 0); return Math.max(a, b) / Math.min(a, b); })).toFixed(2) : "–"}.`, "",
    "A few of them (pick numbers, the side with fewer picks first):", "",
    ...picksOf.slice(0, 16).map((p) => { const [few, many] = p.nos[0].length <= p.nos[1].length ? p.nos : [p.nos[1], p.nos[0]]; return `- ${few.sort((a, b) => a - b).join(" + ")} for ${many.sort((a, b) => a - b).join(" + ")} (${few.map((n) => int(valueAt(n))).join(" + ")} for ${many.map((n) => int(valueAt(n))).join(" + ")})`; }), "");

  fs.mkdirSync(BACKTEST_DIR, { recursive: true });
  const report = path.join(BACKTEST_DIR, "startup-picks.md");
  fs.writeFileSync(report, lines.join("\n") + "\n");
  console.log(`report: ${report}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
