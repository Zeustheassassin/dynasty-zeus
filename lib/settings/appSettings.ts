// ============================================================
// The Settings page's choices (stage R17 of the 2026-12-02 site revamp plan). Pure.
// ============================================================
// One small object per account, saved to `user_settings` (migration 130) and
// mirrored on the device (hooks/useAppSettings.ts), so a choice made on the
// computer holds on the phone. Anything read from storage goes through
// `normalizeSettings`: an unknown key, a kind that no longer exists or a value
// out of range falls back to the default instead of breaking a screen.
//
//   todoKindsOff     To-Do kinds the user switched off (the user's A-9). An item
//                    of a kind that is off is gone everywhere the list is read:
//                    To-Do, Home's Needs doing, the sidebar's dot, the stepper.
//   tankSwapMinGain  points a swap in a tanking league has to gain (R15a; was
//                    the device-only `todoTankSwapMinGain_v1`).
//   phoneSlots       the phone bar's two middle slots: Home and Leagues stay
//                    put, "season" follows the time of year (lib/siteNav.ts).
//   upkeepDone       Upkeep's Done marks: chore key -> when it was marked.
//   projectionSource the Consensus | Model switch (the user, 2026-12-09: "If its
//                    set to Model in one location i want it to be model in all
//                    locations"). The account's one pick: the lineup tools,
//                    the Simulator and its trade previews on every device,
//                    and the server's saved sims for the account's leagues
//                    (lib/server/simRun.ts). Null = the switch rule's pick.
//                    Was kept on each device (`dz.lineup.projectionSource`).
//   projectionSourceAt  when that pick last changed: a league whose saved
//                    odds are older is due a run (lib/helpers/simSchedule.ts).
//   startupCalls     the user's call on what a startup took (startup draft
//                    plan S2): draft id -> kickers | rookies, over
//                    what the picks say (lib/helpers/startupClass.ts). No
//                    entry = the picks' read.
//   startupRoomBoard the board the other teams of a startup are read on
//                    (the user, 2026-12-12: "can we make a toggle that turns
//                    it off and follows essentially fantasy calcs values"):
//                    "adp" = Sleeper's ADP mixed with FantasyCalc's order,
//                    "market" = FantasyCalc's order alone, moved by what his
//                    past startups say (lib/helpers/startupMarketBoard.ts).
//   todoTanking      not a choice: the leagues where the To-Do last read the
//                    user's team as tanking (its Direction's `tank`, his own
//                    lane call included), and when that set last changed.
//                    The app writes it (app/hooks/useTodoState.ts) once every
//                    league's Direction is read; the server's Sunday
//                    lineup-holes push (stage W9 of the 2026-12-12
//                    competitor sweep) reads it, so it leaves out the leagues
//                    the To-Do does without building Direction itself. Null =
//                    never read on any device.
//   losersBracketLeagues the leagues whose losers bracket (the toilet bowl)
//                    counts for something (the user, 2026-12-18: "99% of the
//                    time the bottom 6 team loser bracket doesnt mean anything
//                    but everyonce in a while the winner of the losers bracket
//                    gets an extra pick so i probably need to tell you what
//                    leagues that happens in"). In one of these a playoff
//                    week's lineup still counts while the user can win the
//                    losers bracket (lib/helpers/playoffBracket.ts
//                    playoffLineupWeek); everywhere else a team outside the
//                    winners bracket has no lineup to set. Sleeper gives a
//                    league a new id each season: a league counts when its
//                    own id or last season's is listed (losersBracketCounts),
//                    and the app moves the entry on to the new id.
//   dynastyWeights   the Big Board's Dynasty weights sliders (the user,
//                    2026-12-18: "The dynasty weights need to be consistant
//                    anywhere a user opens the account so same here as phone").
//                    Kept in each browser until then (`dynastyScoreWeights`);
//                    a device that holds moved sliders hands them to an
//                    account that has none (hooks/useAppSettings.ts). Null =
//                    never set on the account: the defaults.
//   archivedLeagues  not a choice made here: the leagues the account has
//                    archived in Sleeper, as the app last read them (the user,
//                    2026-12-19: "the only way you 'leave the league' is by
//                    archiving it"; lib/leagueArchive.ts). The app writes it
//                    (hooks/useArchivedLeagues.ts) from each league's member
//                    list; the server's own reads of the account's leagues
//                    (the crons, the saved sims, the grades) leave these out
//                    (lib/server/archivedLeagues.ts).
//   pastedInvites    the all-star invites the user pasted on Scouting →
//                    College status (2026-12-28: "this list of players that i
//                    have seen accept social media invites to allstar games"),
//                    one player in one game a line, read beside the games' own
//                    rosters (lib/scouting/allStarGames.ts). On the account so
//                    the ones still to settle are the same on every device.
// ============================================================
import type { ActionKind } from "../helpers/actionQueue";
import { TANK_SWAP_MIN_GAIN_DEFAULT } from "../helpers/actionQueue";
import type { LineupSource } from "../projections/lineupModel";
import type { SectionId } from "../siteNav";
import { isStartupClass, type StartupClass } from "../helpers/startupClass";
import { isRoomBoard, type RoomBoard } from "../helpers/startupMarketBoard";
import { DEFAULT_DYNASTY_WEIGHTS, WEIGHT_MIN, weightMax, type DynastyWeights } from "../scouting/dynastyScore";
import { normalizePastedInvites, samePastedInvites, type PastedInvite } from "../scouting/allStarGames";

/** A phone bar slot: a fixed section, or "season" (Gameday in season, Draft in draft season, Scouting otherwise). */
export type PhoneSlot = "season" | Exclude<SectionId, "home" | "leagues">;

/** The leagues the To-Do last read as tanking, and when that set last changed (ISO). */
export interface TodoTanking {
  leagues: string[];
  at: string;
}

export interface AppSettings {
  todoKindsOff: ActionKind[];
  tankSwapMinGain: number;
  phoneSlots: [PhoneSlot, PhoneSlot];
  upkeepDone: Record<string, string>;
  /** The account's Consensus | Model pick (null: the switch rule's), and when it last changed (ISO; null: never). */
  projectionSource: LineupSource | null;
  projectionSourceAt: string | null;
  /** The user's call on what each startup took, by draft id (none: the picks' read). */
  startupCalls: Record<string, StartupClass>;
  /** The board a startup's room is read on: Sleeper's ADP with FantasyCalc ("adp"), or FantasyCalc alone ("market"). */
  startupRoomBoard: RoomBoard;
  /** The To-Do's tanking leagues as last read (null: never). Written by the app, read by the Sunday push. */
  todoTanking: TodoTanking | null;
  /** League ids whose losers bracket counts (its winner gets a pick): a lineup there still matters in the playoffs. */
  losersBracketLeagues: string[];
  /** The Big Board's Dynasty weights, the same on every device (null: never set, the defaults). */
  dynastyWeights: DynastyWeights | null;
  /** League ids the account has archived in Sleeper, as last read: out of the app's league list. Written by the app. */
  archivedLeagues: string[];
  /** The all-star invites the user pasted (Scouting → College status), read beside the games' own rosters. */
  pastedInvites: PastedInvite[];
}

export const PHONE_SLOT_CHOICES: readonly PhoneSlot[] = ["season", "trade", "gameday", "draft", "scouting", "players", "management"];

export const DEFAULT_PHONE_SLOTS: [PhoneSlot, PhoneSlot] = ["trade", "season"];

export const DEFAULT_SETTINGS: AppSettings = {
  todoKindsOff: [],
  tankSwapMinGain: TANK_SWAP_MIN_GAIN_DEFAULT,
  phoneSlots: DEFAULT_PHONE_SLOTS,
  upkeepDone: {},
  projectionSource: null,
  projectionSourceAt: null,
  startupCalls: {},
  startupRoomBoard: "adp",
  todoTanking: null,
  losersBracketLeagues: [],
  dynastyWeights: null,
  archivedLeagues: [],
  pastedInvites: [],
};

/** Every To-Do kind, grouped the way the To-Do screen's tabs are, with what switching it off drops. */
export const TODO_KIND_CHOICES: readonly { kind: ActionKind; label: string; what: string }[] = [
  { kind: "lineup", label: "Lineup changes", what: "A better starter on your bench. Also lights the league's dot in the sidebar." },
  { kind: "emptySlot", label: "Empty starting slots", what: "A starting slot with nobody (or nobody who plays) in it. Also lights the dot and sends the Sunday-morning phone alert." },
  { kind: "pivotRisk", label: "Late risks", what: "A questionable starter in a late game with no later backup on your bench." },
  { kind: "irEligible", label: "Move to IR", what: "A player Sleeper lists as IR-eligible who isn't in an IR slot." },
  { kind: "irStale", label: "Off IR", what: "A player in an IR slot who is no longer eligible for it." },
  { kind: "overLimit", label: "Over the roster limit", what: "More players than the league allows." },
  { kind: "pickup", label: "Pickups", what: "A free agent the model sees breaking out, in a league you're pushing in." },
  { kind: "sellWindow", label: "Sell windows", what: "A player of yours in his usual sell window, where your team isn't pushing." },
  { kind: "offer", label: "Offers waiting", what: "An offer another owner sent that you logged and haven't answered." },
  { kind: "draftClock", label: "On the clock", what: "Your pick is up in a rookie draft. Also lights the dot." },
  { kind: "myDues", label: "Your dues", what: "Dues you owe in a league." },
  { kind: "commDues", label: "Dues owed to you (commissioner)", what: "Owners who owe dues in a league you run, traded picks included." },
  { kind: "commLineup", label: "Lineups not set (commissioner)", what: "Owners who left a starter out last week in a league you run." },
];

const ALL_KINDS = new Set<string>(TODO_KIND_CHOICES.map((c) => c.kind));
const SLOT_SET = new Set<string>(PHONE_SLOT_CHOICES);
/** Startup calls kept: far more than an account's startups in a few seasons (34 since 2024 on the user's). */
export const MAX_STARTUP_CALLS = 300;

/** Tanking leagues kept: more than an account's leagues (49 on the user's). */
export const MAX_TANKING_LEAGUES = 300;

/** Leagues whose losers bracket counts, kept: more than an account's leagues. */
export const MAX_LOSERS_BRACKET_LEAGUES = 300;

/** Archived leagues kept: more than an account's leagues. */
export const MAX_ARCHIVED_LEAGUES = 300;

/** A stored list of league ids, checked: Sleeper ids only, each once, sorted. */
function leagueIdList(raw: unknown, max: number): string[] {
  return Array.isArray(raw)
    ? [...new Set(raw.filter((id): id is string => typeof id === "string" && /^\d{1,25}$/.test(id)))].slice(0, max).sort()
    : [];
}

/** The remembered tanking set as stored, checked (null when absent or malformed). Read by the server too. */
export function normalizeTodoTanking(raw: unknown): TodoTanking | null {
  if (!isRecord(raw) || !Array.isArray(raw.leagues)) return null;
  const at = typeof raw.at === "string" && Number.isFinite(Date.parse(raw.at)) ? raw.at : null;
  if (!at) return null;
  const leagues = [...new Set(raw.leagues.filter((id): id is string => typeof id === "string" && /^\d{1,25}$/.test(id)))]
    .slice(0, MAX_TANKING_LEAGUES).sort();
  return { leagues, at };
}

/** Points a tanking swap can be asked for: 0 to 20. */
const MAX_TANK_GAIN = 20;

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

/** Settings read from storage (the account's row or the device's copy), each value checked; anything off is the default. */
export function normalizeSettings(raw: unknown): AppSettings {
  if (!isRecord(raw)) return { ...DEFAULT_SETTINGS, phoneSlots: [...DEFAULT_PHONE_SLOTS], upkeepDone: {}, startupCalls: {}, todoTanking: null, losersBracketLeagues: [], dynastyWeights: null, archivedLeagues: [], pastedInvites: [] };
  const projectionSource: LineupSource | null = raw.projectionSource === "model" || raw.projectionSource === "consensus" ? raw.projectionSource : null;
  const projectionSourceAt = typeof raw.projectionSourceAt === "string" && Number.isFinite(Date.parse(raw.projectionSourceAt)) ? raw.projectionSourceAt : null;
  const kinds = Array.isArray(raw.todoKindsOff)
    ? [...new Set(raw.todoKindsOff.filter((k): k is ActionKind => typeof k === "string" && ALL_KINDS.has(k)))]
    : [];
  const gainRaw = Number(raw.tankSwapMinGain);
  const tankSwapMinGain = Number.isFinite(gainRaw) && gainRaw >= 0 && gainRaw <= MAX_TANK_GAIN ? gainRaw : DEFAULT_SETTINGS.tankSwapMinGain;
  const slotsRaw = Array.isArray(raw.phoneSlots) ? raw.phoneSlots : [];
  const slotAt = (i: 0 | 1): PhoneSlot => {
    const v = slotsRaw[i];
    return typeof v === "string" && SLOT_SET.has(v) ? (v as PhoneSlot) : DEFAULT_PHONE_SLOTS[i];
  };
  let phoneSlots: [PhoneSlot, PhoneSlot] = [slotAt(0), slotAt(1)];
  // The same screen twice would waste a slot: the second goes back to its default (or the other default).
  if (phoneSlots[0] === phoneSlots[1]) {
    const second = DEFAULT_PHONE_SLOTS[1] !== phoneSlots[0] ? DEFAULT_PHONE_SLOTS[1] : DEFAULT_PHONE_SLOTS[0];
    phoneSlots = [phoneSlots[0], second];
  }
  const upkeepDone: Record<string, string> = {};
  if (isRecord(raw.upkeepDone)) {
    for (const [key, at] of Object.entries(raw.upkeepDone)) {
      if (typeof at === "string" && key.length <= 120 && Number.isFinite(Date.parse(at))) upkeepDone[key] = at;
    }
  }
  const startupCalls: Record<string, StartupClass> = {};
  if (isRecord(raw.startupCalls)) {
    for (const [draftId, call] of Object.entries(raw.startupCalls)) {
      if (Object.keys(startupCalls).length >= MAX_STARTUP_CALLS) break;
      if (/^\d{1,25}$/.test(draftId) && isStartupClass(call)) startupCalls[draftId] = call;
    }
  }
  const startupRoomBoard: RoomBoard = isRoomBoard(raw.startupRoomBoard) ? raw.startupRoomBoard : DEFAULT_SETTINGS.startupRoomBoard;
  const todoTanking = normalizeTodoTanking(raw.todoTanking);
  const losersBracketLeagues = leagueIdList(raw.losersBracketLeagues, MAX_LOSERS_BRACKET_LEAGUES);
  return {
    todoKindsOff: kinds, tankSwapMinGain, phoneSlots, upkeepDone, projectionSource, projectionSourceAt, startupCalls, startupRoomBoard, todoTanking,
    losersBracketLeagues,
    dynastyWeights: normalizeDynastyWeights(raw.dynastyWeights),
    archivedLeagues: leagueIdList(raw.archivedLeagues, MAX_ARCHIVED_LEAGUES),
    pastedInvites: normalizePastedInvites(raw.pastedInvites),
  };
}

/** The settings with the pasted all-star invites replaced. The same object back when they are the ones already held. */
export function withPastedInvites(s: AppSettings, invites: readonly PastedInvite[]): AppSettings {
  const next = normalizePastedInvites(invites);
  return samePastedInvites(s.pastedInvites, next) ? s : { ...s, pastedInvites: next };
}

const WEIGHT_KEYS = Object.keys(DEFAULT_DYNASTY_WEIGHTS) as (keyof DynastyWeights)[];

/** Stored Dynasty weights, checked: every slider present, each within its own range (a missing or odd one is its
 *  default). Null when there are none. */
export function normalizeDynastyWeights(raw: unknown): DynastyWeights | null {
  if (!isRecord(raw)) return null;
  const out = { ...DEFAULT_DYNASTY_WEIGHTS };
  for (const key of WEIGHT_KEYS) {
    const value = raw[key];
    if (typeof value === "number" && Number.isFinite(value)) out[key] = Math.min(weightMax(key), Math.max(WEIGHT_MIN, value));
  }
  return out;
}

export function sameDynastyWeights(a: DynastyWeights | null, b: DynastyWeights | null): boolean {
  if (a === null || b === null) return a === b;
  return WEIGHT_KEYS.every((key) => a[key] === b[key]);
}

/** The settings with the Dynasty weights set. The same object back when they are the ones already held. */
export function withDynastyWeights(s: AppSettings, weights: DynastyWeights): AppSettings {
  return sameDynastyWeights(s.dynastyWeights, weights) ? s : { ...s, dynastyWeights: { ...weights } };
}

type LeagueIds = { league_id: string; previous_league_id?: string | null };

/** Whether the league's losers bracket counts: its own id is listed, or last season's (the league renewed since). */
export function losersBracketCounts(s: Pick<AppSettings, "losersBracketLeagues">, league: LeagueIds): boolean {
  const listed = s.losersBracketLeagues;
  return listed.includes(String(league.league_id)) || (!!league.previous_league_id && listed.includes(String(league.previous_league_id)));
}

/** The settings with one league's losers bracket counting or not (its last season's id goes with it). The same object
 *  back when nothing changes. */
export function withLosersBracketLeague(s: AppSettings, league: LeagueIds, counts: boolean): AppSettings {
  const id = String(league.league_id);
  const previous = league.previous_league_id ? String(league.previous_league_id) : null;
  const rest = s.losersBracketLeagues.filter((held) => held !== id && held !== previous);
  const next = (counts ? [...rest, id] : rest).sort();
  const held = s.losersBracketLeagues;
  if (held.length === next.length && held.every((x, i) => x === next[i])) return s;
  return { ...s, losersBracketLeagues: next };
}

/** The settings with each listed league moved on to this season's id (Sleeper renews a league under a new one). The
 *  same object back when no listed league has renewed. */
export function withLosersBracketRenewed(s: AppSettings, leagues: readonly LeagueIds[]): AppSettings {
  let out = s;
  for (const league of leagues) {
    const previous = league.previous_league_id ? String(league.previous_league_id) : null;
    if (previous && out.losersBracketLeagues.includes(previous)) out = withLosersBracketLeague(out, league, true);
  }
  return out;
}

/** The settings with the leagues archived in Sleeper as just read. The same object back when the list is the one held. */
export function withArchivedLeagues(s: AppSettings, leagueIds: Iterable<string>): AppSettings {
  const next = leagueIdList([...leagueIds], MAX_ARCHIVED_LEAGUES);
  const held = s.archivedLeagues;
  if (held.length === next.length && held.every((id, i) => id === next[i])) return s;
  return { ...s, archivedLeagues: next };
}

/** The settings with one startup's call set (null: back to what its picks say). The same object back when nothing
 *  changes. */
export function withStartupCall(s: AppSettings, draftId: string, call: StartupClass | null): AppSettings {
  if ((s.startupCalls[draftId] ?? null) === call) return s;
  const startupCalls = { ...s.startupCalls };
  if (call) startupCalls[draftId] = call;
  else delete startupCalls[draftId];
  return { ...s, startupCalls };
}

/** The settings with the startup room's board changed. The same object back when it is the one already held. */
export function withStartupRoomBoard(s: AppSettings, board: RoomBoard): AppSettings {
  return s.startupRoomBoard === board ? s : { ...s, startupRoomBoard: board };
}

/** The settings with the Consensus | Model pick changed (null: back to the switch rule's), stamped `at`. The same
 *  object back when the pick is the one already held. */
export function withProjectionSource(s: AppSettings, source: LineupSource | null, at: number = Date.now()): AppSettings {
  return s.projectionSource === source ? s : { ...s, projectionSource: source, projectionSourceAt: new Date(at).toISOString() };
}

/** The settings with the To-Do's tanking leagues remembered, stamped `at`. The same object back when the set is the
 *  one already held (only a change is saved, and its time kept). */
export function withTodoTanking(s: AppSettings, leagues: Iterable<string>, at: number = Date.now()): AppSettings {
  const next = [...new Set(leagues)].sort();
  const held = s.todoTanking?.leagues ?? null;
  if (held && held.length === next.length && held.every((id, i) => id === next[i])) return s;
  return { ...s, todoTanking: { leagues: next, at: new Date(at).toISOString() } };
}

/** Whether the settings differ from the defaults (a device's copy worth saving to an account that has none). The
 *  remembered tanking set and the leagues archived in Sleeper are reads, not choices: they don't count. */
export function isDefaultSettings(s: AppSettings): boolean {
  return s.todoKindsOff.length === 0
    && s.tankSwapMinGain === DEFAULT_SETTINGS.tankSwapMinGain
    && s.phoneSlots[0] === DEFAULT_PHONE_SLOTS[0] && s.phoneSlots[1] === DEFAULT_PHONE_SLOTS[1]
    && Object.keys(s.upkeepDone).length === 0
    && s.projectionSource === null && s.projectionSourceAt === null
    && Object.keys(s.startupCalls).length === 0
    && s.startupRoomBoard === DEFAULT_SETTINGS.startupRoomBoard
    && s.losersBracketLeagues.length === 0
    && s.dynastyWeights === null
    && s.pastedInvites.length === 0;
}

/** The To-Do list without the kinds switched off. The same array back when nothing is off. */
export function withoutKindsOff<T extends { kind: ActionKind }>(items: T[], off: readonly ActionKind[]): T[] {
  if (off.length === 0) return items;
  const set = new Set(off);
  const kept = items.filter((i) => !set.has(i.kind));
  return kept.length === items.length ? items : kept;
}
