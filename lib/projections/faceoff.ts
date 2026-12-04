// ============================================================
// The start / sit face-off (follow-up F2, 2026-12-04): each finished week,
// in each of the user's leagues, the model's best lineup against the
// consensus's best lineup from the same roster, both scored with the real
// points. Pure and client-safe: saved rows in, one result per league-week out.
// ============================================================
// The user: "I want the model to be able to learn from its mistakes as
// quickly as possible … have them face off."
//
// How a side sets its lineup (the same for both, so only the projections
// differ): the week is replayed kickoff by kickoff. Just before each kickoff
// the side builds its best lineup from what it said at that moment, and the
// players in that game are locked: in the lineup or on the bench. Players in
// later games stay open and are judged again at the next kickoff with the
// newer numbers. That is what following the Lineup Coach through a week does,
// and it is where a mid-week chance to play matters: a Sunday player at 55%
// on Thursday night can lose his spot to a Thursday player for good.
//
//   model      his line from the newest save before that kickoff × his chance
//              to play as the lineup tools read it then (lineupChance.ts); no
//              line in that save = 0
//   consensus  the app's blend (blend.ts) of each outside source's newest
//              save before that kickoff, scored with the league's rules
//   ruled out  whoever that model save listed as ruled out (the app's injury
//              tags at the time) counts 0 for both sides, like the coach
//
// Two kinds of week:
//   live   the model was saved before every kickoff of the week: the record
//          that counts
//   retro  the weeks before the model went live: its line is the one made
//          afterwards from the games before it, with who played known. Both
//          sides then pick only from players who played (the consensus is not
//          charged for a late scratch the retro model was told about). A
//          practice round, shown apart.
//
// Only QB / RB / WR / TE slots and their flexes are faced off (the model has
// no line for kickers, defenses or IDP). Real points are Sleeper's own for the
// league (the matchup's players_points); a missing one is scored from the
// saved stat line.
//
// Known simplification: a locked starter only has to fit the lineup with the
// others, not sit in the exact slot he was locked in (the coach moves early
// players out of the flex for the same reason). The same for both sides.
// ============================================================

import { computeLeagueFpts } from "../helpers/scoring";
import { FLEX_SLOT_POSITIONS, getLineupSlotEligiblePositions, lineupSlotLabel, pickLineupSlots } from "../helpers/lineup";
import { blendSourceProjections, PROJ_SOURCES, type BlendSourceInput, type ProjSourceId } from "./blend";
import { liveChance } from "./lineupChance";
import { isReportPosition, REPORT_POSITIONS, type ReportPosition } from "./reportCard";
import { actualPlayed } from "./weekFinals";

/** The stored result's layout: a row saved with an older one is rebuilt. */
export const FACEOFF_VERSION = 1;
/** Fantasy seasons end with week 17. */
export const FACEOFF_LAST_WEEK = 17;

export type FaceoffKind = "live" | "retro";

// ── Saved rows in ────────────────────────────────────────────

export interface FaceoffGame {
  game_id: string;
  kickoff_at: string | null;
  home_team: string;
  away_team: string;
}

export interface FaceoffRunMeta {
  id: string;
  kind: string;
  taken_at: string;
}

export interface FaceoffSnapMeta {
  id: string;
  kind: string;
  label: string;
  taken_at: string;
  /** Per source: { rows, matched } (a bare count on old saves; absent or { skipped } = not saved). */
  sources: Record<string, unknown> | null;
}

export interface FaceoffModelRow {
  run_id: string;
  sleeper_id: string | null;
  name: string | null;
  position: string;
  team: string;
  kickoff_at: string | null;
  stats: Record<string, number> | null;
  p_play?: number | null;
}

export interface FaceoffSnapRow {
  snapshot_id: string;
  source: string;
  sleeper_id: string | null;
  name: string | null;
  position: string;
  team: string | null;
  fpts: number | null;
  stats: Record<string, number> | null;
}

export interface FaceoffActual {
  sleeper_id: string;
  position: string;
  team: string | null;
  stats: Record<string, number> | null;
}

// ── Which saves a week needs ─────────────────────────────────

export interface FaceoffPlan {
  kind: FaceoffKind;
  /** The week's kickoffs, earliest first (ms). */
  windows: number[];
  /** Per kickoff: the model save its lines come from (retro weeks: the retro save throughout). */
  modelRun: string[];
  /** Per kickoff: each outside source's save. */
  outside: Array<Partial<Record<ProjSourceId, string>>>;
  /** The saves to read. */
  runIds: string[];
  snapIds: string[];
  lastKickoff: number;
}

const SOURCE_IDS: readonly ProjSourceId[] = PROJ_SOURCES.map((s) => s.id);

const ms = (iso: string | null | undefined): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};

function snapHas(snap: FaceoffSnapMeta, source: string): boolean {
  const v = snap.sources?.[source];
  if (typeof v === "number") return v > 0;
  return !!v && typeof v === "object" && Number((v as { rows?: unknown }).rows) > 0;
}

/**
 * The saves one week's face-off reads, or null when the week can't be faced off: no kickoffs, no model line for it
 * (neither a live save before every kickoff nor a retro save), or a kickoff with no outside source saved.
 */
export function planFaceoffWeek(
  games: readonly Pick<FaceoffGame, "kickoff_at">[], runs: readonly FaceoffRunMeta[], snaps: readonly FaceoffSnapMeta[]
): FaceoffPlan | null {
  const windows = [...new Set(games.map((g) => ms(g.kickoff_at)).filter((t): t is number => t != null))].sort((a, b) => a - b);
  if (windows.length === 0) return null;

  const timed = <T extends { taken_at: string }>(list: readonly T[]) =>
    list.map((x) => ({ x, at: ms(x.taken_at) ?? 0 })).sort((a, b) => a.at - b.at);
  const newestBefore = <T,>(list: ReadonlyArray<{ x: T; at: number }>, at: number): T | null => {
    let best: T | null = null;
    for (const e of list) if (e.at < at) best = e.x;
    return best;
  };

  const live = timed(runs.filter((r) => r.kind !== "retro"));
  const retro = timed(runs.filter((r) => r.kind === "retro")).pop()?.x ?? null;
  const liveRuns = windows.map((w) => newestBefore(live, w));
  let kind: FaceoffKind;
  let modelRun: string[];
  if (liveRuns.every((r) => r != null)) {
    kind = "live";
    modelRun = liveRuns.map((r) => r!.id);
  } else if (retro) {
    kind = "retro";
    modelRun = windows.map(() => retro.id);
  } else return null;

  const outside: FaceoffPlan["outside"] = windows.map(() => ({}));
  for (const source of SOURCE_IDS) {
    const saves = timed(snaps.filter((s) => s.kind !== "backfill" && snapHas(s, source)));
    const backfill = snaps.find((s) => s.kind === "backfill" && s.label === `backfill:${source}` && snapHas(s, source)) ?? null;
    windows.forEach((w, i) => {
      // The newest save before the kickoff; a week from before the saves began reads the after-the-week fetch.
      const pick = newestBefore(saves, w) ?? backfill;
      if (pick) outside[i][source] = pick.id;
    });
  }
  if (outside.some((o) => Object.keys(o).length === 0)) return null;

  return {
    kind, windows, modelRun, outside,
    runIds: [...new Set(modelRun)],
    snapIds: [...new Set(outside.flatMap((o) => Object.values(o)))],
    lastKickoff: windows[windows.length - 1],
  };
}

// ── The week's saved rows, indexed ───────────────────────────

export interface FaceoffPlayerInfo {
  name: string;
  pos: ReportPosition;
  /** His game's kickoff that week (null: a bye, or no team known). */
  kickoffAt: number | null;
}

export interface FaceoffBook {
  plan: FaceoffPlan;
  info: ReadonlyMap<string, FaceoffPlayerInfo>;
  /** Save → Sleeper id → his row. */
  modelRows: ReadonlyMap<string, ReadonlyMap<string, FaceoffModelRow>>;
  runTakenAt: ReadonlyMap<string, number>;
  /** Save → source → Sleeper id → his row. */
  snapRows: ReadonlyMap<string, ReadonlyMap<string, ReadonlyMap<string, FaceoffSnapRow>>>;
  /** Model save → who it had ruled out. */
  ruledOut: ReadonlyMap<string, ReadonlySet<string>>;
  actuals: ReadonlyMap<string, FaceoffActual>;
}

export interface FaceoffBookInput {
  plan: FaceoffPlan;
  games: readonly FaceoffGame[];
  runs: readonly FaceoffRunMeta[];
  modelRows: readonly FaceoffModelRow[];
  snapRows: readonly FaceoffSnapRow[];
  /** Each live save's ruled-out list (projection_model_runs.inputs.ruledOut). */
  ruledOut: ReadonlyMap<string, ReadonlyArray<{ sleeperId?: string | null }>>;
  actuals: readonly FaceoffActual[];
}

/** Position by who knows the player best: Sleeper's own lines first (the league's positions are Sleeper's). */
const INFO_SOURCES: readonly string[] = ["sleeper", "espn", "numberfire", "fantasypros"];

export function buildFaceoffBook(input: FaceoffBookInput): FaceoffBook {
  const { plan } = input;
  const kickoffOfTeam = new Map<string, number>();
  for (const g of input.games) {
    const k = ms(g.kickoff_at);
    if (k == null) continue;
    kickoffOfTeam.set(g.home_team, k);
    kickoffOfTeam.set(g.away_team, k);
  }

  const modelRows = new Map<string, Map<string, FaceoffModelRow>>();
  for (const r of input.modelRows) {
    if (!r.sleeper_id) continue;
    let byPlayer = modelRows.get(r.run_id);
    if (!byPlayer) modelRows.set(r.run_id, (byPlayer = new Map()));
    byPlayer.set(r.sleeper_id, r);
  }
  const snapRows = new Map<string, Map<string, Map<string, FaceoffSnapRow>>>();
  for (const r of input.snapRows) {
    if (!r.sleeper_id) continue;
    let bySource = snapRows.get(r.snapshot_id);
    if (!bySource) snapRows.set(r.snapshot_id, (bySource = new Map()));
    let byPlayer = bySource.get(r.source);
    if (!byPlayer) bySource.set(r.source, (byPlayer = new Map()));
    byPlayer.set(r.sleeper_id, r);
  }
  const actuals = new Map(input.actuals.map((a) => [a.sleeper_id, a]));

  // Who each player is: his position (Sleeper's first), a name, and his kickoff from the schedule.
  const seen = new Map<string, { name: string | null; pos: string | null; team: string | null; kickoff: number | null }>();
  const note = (id: string, name: string | null, pos: string | null, team: string | null, kickoff: number | null = null) => {
    const s = seen.get(id);
    if (!s) seen.set(id, { name, pos, team, kickoff });
    else {
      s.name ??= name;
      s.pos ??= pos;
      s.team ??= team;
      s.kickoff ??= kickoff;
    }
  };
  for (const a of input.actuals) note(a.sleeper_id, null, a.position, null);
  for (const source of INFO_SOURCES) {
    for (const bySource of snapRows.values()) for (const [id, r] of bySource.get(source) ?? []) note(id, r.name, r.position, r.team);
  }
  for (const byPlayer of modelRows.values()) for (const [id, r] of byPlayer) note(id, r.name, r.position, r.team, ms(r.kickoff_at));
  // A team from his real line last: it is his team when the line was saved, which a later trade can change.
  for (const a of input.actuals) note(a.sleeper_id, null, null, a.team);

  const info = new Map<string, FaceoffPlayerInfo>();
  for (const [id, s] of seen) {
    if (!isReportPosition(s.pos)) continue;
    info.set(id, { name: s.name ?? id, pos: s.pos, kickoffAt: (s.team ? kickoffOfTeam.get(s.team) : undefined) ?? s.kickoff ?? null });
  }

  return {
    plan, info, modelRows, snapRows, actuals,
    runTakenAt: new Map(input.runs.map((r) => [r.id, ms(r.taken_at) ?? 0])),
    ruledOut: new Map([...input.ruledOut].map(([run, list]) => [run, new Set(list.map((o) => o.sleeperId).filter((id): id is string => !!id))])),
  };
}

// ── One league-week ──────────────────────────────────────────

export interface FaceoffLeagueInput {
  /** The league's roster_positions. */
  slots: readonly string[];
  scoring: Record<string, number>;
  /** The user's players that week (the matchup's `players`). */
  roster: readonly string[];
  /** What the owner started, in starting-slot order (the matchup's `starters`). */
  starters: readonly (string | null | undefined)[];
  /** Sleeper's real points per player for the league (the matchup's `players_points`). */
  points: Readonly<Record<string, number | null | undefined>> | null | undefined;
  /** The taxi squad: left out unless the owner started the player that week. */
  taxi?: ReadonlySet<string>;
}

/** One side of a call: the player, his real points, and what each side said of him when the call was made. */
export interface FaceoffPick {
  id: string;
  /** Real points. */
  pts: number;
  /** The model's expected points (line × chance). */
  me: number;
  /** The model's line given he plays (null: no line). */
  ml: number | null;
  /** The model's chance he plays (null: no line). */
  mp: number | null;
  /** The consensus's points. */
  ce: number;
  /** The owner started him. */
  u?: true;
}

/** A slot the two sides filled differently (a side left it empty: null). */
export interface FaceoffDiff {
  slot: string;
  m: FaceoffPick | null;
  c: FaceoffPick | null;
}

export interface FaceoffSide {
  /** Real points of the lineup. */
  pts: number;
  /** What the side expected of it. */
  exp: number;
  ids: string[];
}

export interface FaceoffResult {
  /** Starting slots faced off (QB / RB / WR / TE and their flexes). */
  slots: number;
  m: FaceoffSide;
  c: FaceoffSide;
  /** What the owner started in those slots. */
  u: { pts: number; ids: string[] };
  /** The most real points the roster could have scored in them. */
  best: number;
  d: FaceoffDiff[];
  /** Every player named above: [name, position]. */
  who: Record<string, [string, string]>;
}

const NOT_STARTING = new Set(["BN", "IR", "TAXI"]);
const REPORT_SET: ReadonlySet<string> = new Set(REPORT_POSITIONS);
const round1 = (x: number) => Math.round(x * 10) / 10;
const round2 = (x: number) => Math.round(x * 100) / 100;
const isEmptyId = (id: string | null | undefined): id is null | undefined => !id || id === "0";

/** A starting slot the face-off covers: every position it takes is one the model projects. */
export const isFaceoffSlot = (slot: string): boolean =>
  !NOT_STARTING.has(slot) && getLineupSlotEligiblePositions(slot).every((p) => REPORT_SET.has(p));

interface Cand {
  id: string;
  pos: ReportPosition;
  kickoffAt: number;
}

interface View {
  exp: number;
  /** 2 = plays, 1 = ruled out (the coach starts him only when nobody else fits). */
  tier: number;
}

/**
 * One side's lineup for the week, replayed kickoff by kickoff: before each one the best lineup is built from the
 * players still open (plus everyone already locked in), and that game's players are locked in or out.
 */
export function replayLineup(slots: readonly string[], cands: readonly Cand[], view: (id: string, at: number) => View): Cand[] {
  const kickoffs = [...new Set(cands.map((c) => c.kickoffAt))].sort((a, b) => a - b);
  const lockedIn: Cand[] = [];
  const decided = new Set<string>();
  for (const at of kickoffs) {
    const open = cands.filter((c) => !decided.has(c.id)).map((c) => ({ c, v: view(c.id, at) }))
      .sort((a, b) => b.v.tier - a.v.tier || b.v.exp - a.v.exp || (a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0));
    const order = [...lockedIn, ...open.map((o) => o.c)];
    const chosen = new Set(pickLineupSlots(slots, order, (c) => c.pos).filter((i) => i >= 0).map((i) => order[i].id));
    for (const c of cands) {
      if (c.kickoffAt !== at) continue;
      decided.add(c.id);
      if (chosen.has(c.id)) lockedIn.push(c);
    }
  }
  return lockedIn;
}

/** The narrowest flex of the league that takes both positions, as the app names it (FLEX when none does). */
function sharedSlotLabel(slots: readonly string[], a: string, b: string): string {
  const fits = Object.entries(FLEX_SLOT_POSITIONS)
    .filter(([slot, pos]) => slots.includes(slot) && (pos as readonly string[]).includes(a) && (pos as readonly string[]).includes(b))
    .sort((x, y) => x[1].length - y[1].length)[0];
  return lineupSlotLabel(fits ? fits[0] : "FLEX");
}

/** One league-week's face-off, or null when there is nothing to face off (no covered slot, or nobody to start). */
export function faceoffLeagueWeek(book: FaceoffBook, input: FaceoffLeagueInput): FaceoffResult | null {
  const { plan } = book;
  const starting = input.slots.filter((s) => !NOT_STARTING.has(s));
  const coveredAt = starting.map((s, i) => (isFaceoffSlot(s) ? i : -1)).filter((i) => i >= 0);
  const slots = coveredAt.map((i) => starting[i]);
  if (slots.length === 0) return null;

  const owner = coveredAt.map((i) => input.starters[i]).filter((id): id is string => !isEmptyId(id)).map(String);
  const ownerSet = new Set(owner);

  const real = (id: string): number => {
    const p = input.points?.[id];
    if (typeof p === "number" && Number.isFinite(p)) return round2(p);
    const a = book.actuals.get(id);
    const pos = book.info.get(id)?.pos;
    return a?.stats && pos ? round2(computeLeagueFpts(a.stats, input.scoring, pos)) : 0;
  };
  const played = (id: string) => {
    const a = book.actuals.get(id);
    return !!a?.stats && actualPlayed(a.stats);
  };

  // Who a side can start: on the roster, a position the model projects, with a game that week, off the taxi squad.
  // A retro week: only who played (the retro model was told; the consensus is given the same).
  const cands: Cand[] = [];
  for (const id of new Set(input.roster.map(String))) {
    const who = book.info.get(id);
    if (!who || who.kickoffAt == null) continue;
    if (input.taxi?.has(id) && !ownerSet.has(id)) continue;
    if (plan.kind === "retro" && !played(id)) continue;
    cands.push({ id, pos: who.pos, kickoffAt: who.kickoffAt });
  }
  if (cands.length === 0 && owner.length === 0) return null;
  const posOf = new Map(cands.map((c) => [c.id, c.pos]));

  // The saves a moment reads: those of the last kickoff at or before it.
  const windowAt = (at: number): number => {
    let i = 0;
    for (let k = 0; k < plan.windows.length; k++) if (plan.windows[k] <= at) i = k;
    return i;
  };
  const isOut = (id: string, w: number) => plan.kind === "live" && (book.ruledOut.get(plan.modelRun[w])?.has(id) ?? false);

  const modelSays = (id: string, at: number): { exp: number; line: number | null; chance: number | null } => {
    const w = windowAt(at);
    const run = plan.modelRun[w];
    const row = book.modelRows.get(run)?.get(id);
    const pos = posOf.get(id) ?? book.info.get(id)?.pos;
    if (!row || !pos) return { exp: 0, line: null, chance: null };
    const line = round1(computeLeagueFpts(row.stats ?? {}, input.scoring, pos));
    if (plan.kind === "retro") return { exp: line, line, chance: 1 };
    // Read the moment before the kickoff, as someone setting the lineup then would.
    const chance = liveChance(
      { pPlay: row.p_play ?? 1, kickoffAt: book.info.get(id)?.kickoffAt ?? null, savedAt: book.runTakenAt.get(run) ?? 0, fixedChance: false },
      plan.windows[w] - 1
    );
    return { exp: isOut(id, w) ? 0 : round1(line * chance), line, chance };
  };
  const consensusSays = (id: string, at: number): number => {
    const w = windowAt(at);
    const pos = posOf.get(id) ?? book.info.get(id)?.pos;
    if (!pos || isOut(id, w)) return 0;
    const perSource: Partial<Record<ProjSourceId, BlendSourceInput>> = {};
    for (const source of SOURCE_IDS) {
      const snap = plan.outside[w][source];
      const row = snap ? book.snapRows.get(snap)?.get(source)?.get(id) : undefined;
      if (row) perSource[source] = { stats: row.stats ?? {}, fpts: row.fpts };
    }
    return blendSourceProjections(perSource, pos, input.scoring)?.fpts ?? 0;
  };

  const tier = (id: string, at: number) => (isOut(id, windowAt(at)) ? 1 : 2);
  const model = replayLineup(slots, cands, (id, at) => ({ exp: modelSays(id, at).exp, tier: tier(id, at) }));
  const consensus = replayLineup(slots, cands, (id, at) => ({ exp: consensusSays(id, at), tier: tier(id, at) }));

  const side = (lineup: readonly Cand[], exp: (c: Cand) => number): FaceoffSide => ({
    pts: round2(lineup.reduce((s, c) => s + real(c.id), 0)),
    exp: round1(lineup.reduce((s, c) => s + exp(c), 0)),
    ids: lineup.map((c) => c.id),
  });
  const m = side(model, (c) => modelSays(c.id, c.kickoffAt).exp);
  const c = side(consensus, (x) => consensusSays(x.id, x.kickoffAt));

  // The slots the sides filled differently: same position against same position first (each side's own order),
  // then whatever is left (a flex one side gave to another position).
  const inModel = new Set(m.ids), inConsensus = new Set(c.ids);
  const byExp = (list: Cand[], exp: (x: Cand) => number) => list.map((x) => ({ x, e: exp(x) })).sort((a, b) => b.e - a.e || (a.x.id < b.x.id ? -1 : 1)).map((o) => o.x);
  const mOnly = byExp(model.filter((x) => !inConsensus.has(x.id)), (x) => modelSays(x.id, x.kickoffAt).exp);
  const cOnly = byExp(consensus.filter((x) => !inModel.has(x.id)), (x) => consensusSays(x.id, x.kickoffAt));
  const pairs: Array<[Cand | null, Cand | null]> = [];
  const mLeft: Cand[] = [], cTaken = new Set<string>();
  for (const a of mOnly) {
    const b = cOnly.find((x) => x.pos === a.pos && !cTaken.has(x.id));
    if (b) {
      cTaken.add(b.id);
      pairs.push([a, b]);
    } else mLeft.push(a);
  }
  const cLeft = cOnly.filter((x) => !cTaken.has(x.id));
  for (let i = 0; i < Math.max(mLeft.length, cLeft.length); i++) pairs.push([mLeft[i] ?? null, cLeft[i] ?? null]);

  const pick = (x: Cand, at: number): FaceoffPick => {
    const says = modelSays(x.id, at);
    return { id: x.id, pts: real(x.id), me: says.exp, ml: says.line, mp: says.chance == null ? null : round2(says.chance), ce: consensusSays(x.id, at), ...(ownerSet.has(x.id) ? { u: true as const } : {}) };
  };
  const d: FaceoffDiff[] = pairs.map(([a, b]) => {
    // The call was made when the first of the two locked: both are read at that kickoff.
    const at = Math.min(a?.kickoffAt ?? Infinity, b?.kickoffAt ?? Infinity);
    return {
      slot: a && b ? (a.pos === b.pos ? a.pos : sharedSlotLabel(slots, a.pos, b.pos)) : (a ?? b)!.pos,
      m: a ? pick(a, at) : null,
      c: b ? pick(b, at) : null,
    };
  }).sort((x, y) => ((x.m?.pts ?? 0) - (x.c?.pts ?? 0)) - ((y.m?.pts ?? 0) - (y.c?.pts ?? 0)));

  // Hindsight: the roster's best real points in the same slots.
  const byReal = cands.map((x) => ({ x, r: real(x.id) })).sort((a, b) => b.r - a.r);
  const best = round2(pickLineupSlots(slots, byReal, (o) => o.x.pos).reduce((s, i) => s + (i >= 0 ? Math.max(0, byReal[i].r) : 0), 0));

  const who: Record<string, [string, string]> = {};
  for (const id of new Set([...m.ids, ...c.ids, ...owner])) {
    const i = book.info.get(id);
    who[id] = [i?.name ?? id, i?.pos ?? ""];
  }

  return { slots: slots.length, m, c, u: { pts: round2(owner.reduce((s, id) => s + real(id), 0)), ids: owner }, best, d, who };
}

// ── Reading the saved face-offs (the hub's tab) ──────────────

export interface FaceoffWeekRow {
  leagueId: string;
  leagueName: string;
  season: number;
  week: number;
  kind: FaceoffKind;
  result: FaceoffResult;
}

export interface FaceoffRecord {
  /** League-weeks faced off. */
  n: number;
  /** The model's lineup outscored the consensus's / was outscored / the same points. */
  w: number;
  l: number;
  t: number;
  /** League-weeks where the two lineups were the same players. */
  same: number;
  model: number;
  consensus: number;
  yours: number;
  best: number;
  /** Model − consensus, real points. */
  gap: number;
}

export function faceoffRecord(rows: readonly FaceoffWeekRow[]): FaceoffRecord {
  const out: FaceoffRecord = { n: 0, w: 0, l: 0, t: 0, same: 0, model: 0, consensus: 0, yours: 0, best: 0, gap: 0 };
  for (const { result: r } of rows) {
    out.n++;
    if (r.m.pts > r.c.pts) out.w++;
    else if (r.m.pts < r.c.pts) out.l++;
    else out.t++;
    if (r.d.length === 0) out.same++;
    out.model += r.m.pts;
    out.consensus += r.c.pts;
    out.yours += r.u.pts;
    out.best += r.best;
  }
  for (const k of ["model", "consensus", "yours", "best"] as const) out[k] = round2(out[k]);
  out.gap = round2(out.model - out.consensus);
  return out;
}

/** Why the model went the other way: it sat the consensus's player for his chance to play, it had no line for him, or
 *  it simply had its own player higher; "empty" when a side left the slot open. */
export type FaceoffWhy = "chance" | "no_line" | "line" | "empty";

export function faceoffWhy(d: FaceoffDiff): FaceoffWhy {
  if (!d.m || !d.c) return "empty";
  if (d.c.ml == null) return "no_line";
  // His line alone would have won him the spot; his chance to play (or the model's player's) decided it.
  if (d.c.ml >= (d.m.ml ?? 0) && d.c.me < d.m.me) return "chance";
  return "line";
}

/** One call the two sides split on, counted once however many leagues it came up in. */
export interface FaceoffCall {
  key: string;
  week: number;
  kind: FaceoffKind;
  slot: string;
  m: (FaceoffPick & { name: string; pos: string }) | null;
  c: (FaceoffPick & { name: string; pos: string }) | null;
  /** The model's player − the consensus's, real points, averaged over the leagues. */
  gap: number;
  why: FaceoffWhy;
  /** The leagues it came up in. */
  leagues: string[];
  /** In how many of them the owner started the model's player / the consensus's. */
  youModel: number;
  youConsensus: number;
}

export function faceoffCalls(rows: readonly FaceoffWeekRow[]): FaceoffCall[] {
  // Each league scores the same two players a little differently: a call's numbers are the leagues' average.
  const NUMBERS = ["pts", "me", "ml", "ce"] as const;
  const add = (into: FaceoffPick | null, p: FaceoffPick | null) => {
    if (!into || !p) return;
    for (const k of NUMBERS) if (into[k] != null && p[k] != null) into[k] = into[k]! + p[k]!;
  };
  const calls = new Map<string, FaceoffCall>();
  for (const row of rows) {
    for (const d of row.result.d) {
      const key = `${row.season}|${row.week}|${d.m?.id ?? "-"}|${d.c?.id ?? "-"}`;
      const hit = calls.get(key);
      if (hit) {
        add(hit.m, d.m);
        add(hit.c, d.c);
        hit.leagues.push(row.leagueName);
        if (d.m?.u) hit.youModel++;
        if (d.c?.u) hit.youConsensus++;
        continue;
      }
      const named = (p: FaceoffPick | null) => (p ? { ...p, name: row.result.who[p.id]?.[0] ?? p.id, pos: row.result.who[p.id]?.[1] ?? "" } : null);
      calls.set(key, {
        key, week: row.week, kind: row.kind, slot: d.slot, m: named(d.m), c: named(d.c), gap: 0, why: faceoffWhy(d),
        leagues: [row.leagueName], youModel: d.m?.u ? 1 : 0, youConsensus: d.c?.u ? 1 : 0,
      });
    }
  }
  return [...calls.values()].map((call) => {
    const n = call.leagues.length;
    for (const p of [call.m, call.c]) {
      if (!p) continue;
      p.pts = round2(p.pts / n);
      for (const k of ["me", "ml", "ce"] as const) if (p[k] != null) p[k] = round1(p[k]! / n);
    }
    return { ...call, gap: round2((call.m?.pts ?? 0) - (call.c?.pts ?? 0)) };
  });
}

export interface FaceoffTally {
  n: number;
  won: number;
  lost: number;
  /** Real points, model − consensus, summed over the calls. */
  gap: number;
}

/** The model's record on a set of calls (a call it won = its player outscored the consensus's). */
export function tallyCalls(calls: readonly FaceoffCall[]): FaceoffTally {
  const out: FaceoffTally = { n: calls.length, won: 0, lost: 0, gap: 0 };
  for (const c of calls) {
    if (c.gap > 0) out.won++;
    else if (c.gap < 0) out.lost++;
    out.gap += c.gap;
  }
  out.gap = round2(out.gap);
  return out;
}
