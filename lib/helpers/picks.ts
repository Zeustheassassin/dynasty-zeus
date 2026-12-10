// ============================================================
// Draft pick value helpers — key generation, value lookup,
// draft type detection, slot calculation, and FantasyCalc fetch.
// ============================================================

import { CURRENT_YEAR, YEARS, ROUNDS } from "./season";
import { getFcValuesRaw } from "../fcValuesStore";
import type { SleeperRoster, SleeperDraft, SleeperTradedPick, AugmentedPick } from "../types";
import type { LeagueStartupPicks } from "./kickerPicks";

/** Minimal pick shape needed for value key generation (subset of SleeperTradedPick). */
interface PickLike {
  season?: string | number;
  round?: number;
  slot?: string;
}

/** Minimal draft shape needed for snake detection (Sleeper's schema is inconsistent across endpoints). */
interface DraftLike {
  type?: string;
  settings?: { type?: string; draft_type?: string; [key: string]: unknown };
  metadata?: { type?: string; draft_type?: string; [key: string]: unknown };
}

/** FantasyCalc value entry from the /api/fc-values response. */
interface FcEntry {
  player?: { position?: string; name?: string; sleeperId?: string | number; maybeTeam?: string };
  value?: number;
  redraftValue?: number;
  trend30Day?: number;
  maybeTradeFrequency?: number;
}

/** Returns the FantasyCalc pick key for a traded/owned pick.
 *  A pick whose slot is set uses slot format ("2026-1.06"); a pick with no slot
 *  uses round format ("2027-1"). Until 2026-12-10 the slot counted only in the
 *  current season, which no pick outside it carried; a kicker pick does (startup
 *  draft plan S3: a January startup's picks are next season's by the app's
 *  calendar, and each stands for an exact place). */
export const getPickValueKey = (pick: PickLike): string => {
  if (pick?.slot && String(pick.slot).includes(".")) {
    return `${pick.season}-${pick.slot}`;
  }
  return `${pick?.season}-${pick?.round}`;
};

/** Looks up a pick's value from the pickValues map, falling back
 *  from the specific slot key to the round key if needed. */
export const getStoredPickValue = (
  pickValues: Record<string, number>,
  pick: PickLike
): number =>
  pickValues[getPickValueKey(pick)] ??
  pickValues[`${pick?.season}-${pick?.round}`] ??
  0;

/** Returns true when the draft type is identified as a snake draft
 *  (checks multiple field locations since Sleeper's schema is inconsistent). */
export const isSnakeDraft = (draft: DraftLike): boolean => {
  const typeCandidates = [
    draft?.type,
    draft?.settings?.type,
    draft?.settings?.draft_type,
    draft?.metadata?.type,
    draft?.metadata?.draft_type,
  ]
    .map((value) => String(value || "").toLowerCase())
    .filter(Boolean);

  return typeCandidates.some((value) => value.includes("snake"));
};

/** Calculates the draft slot position for a team in a given round,
 *  reversing direction in even rounds for snake drafts. */
export const getDraftRoundSlot = (
  draft: DraftLike,
  round: number,
  baseSlot: number,
  totalTeams: number
): number => {
  if (!baseSlot || baseSlot < 1 || totalTeams < 2) return baseSlot;
  if (!isSnakeDraft(draft)) return baseSlot;
  return round % 2 === 0 ? totalTeams - baseSlot + 1 : baseSlot;
};

/** The deepest rookie round the app builds picks for and prices. */
export const MAX_SUPPORTED_ROUNDS = 6;
const ALL_ROUNDS = Array.from({ length: MAX_SUPPORTED_ROUNDS }, (_, i) => i + 1);
/** A round count a rookie draft can have (a startup's 25 isn't one), else 0. */
const rookieSizedRounds = (raw: unknown): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= MAX_SUPPORTED_ROUNDS ? n : 0;
};

/** Rookie-draft rounds for a league's pick board: the loaded draft's own count, else the league's
 *  `draft_rounds` setting, else 4. The draft is only loaded by the Live Draft Board, which stays
 *  blank in Weeks 1–17 — without the league fallback every league read as 4 rounds then. A count
 *  outside 1–MAX_SUPPORTED_ROUNDS (a startup-sized draft) is skipped. */
export function rookieDraftRoundCount(
  draft: { settings?: { rounds?: number } | null; rounds?: number } | null | undefined,
  leagueSettings: { draft_rounds?: number } | null | undefined,
): number {
  for (const raw of [draft?.settings?.rounds ?? draft?.rounds, leagueSettings?.draft_rounds]) {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 1 && n <= MAX_SUPPORTED_ROUNDS) return n;
  }
  return 4;
}

/** Both modes build the same picks: every round the league's rookie draft has (leaguePickRounds).
 *  Until 2026-12-09 "overview" stopped at round 4, so a 5th-round pick was in the selected
 *  league's pool and in no all-leagues read. They differ in the slot label only. "perLeague"
 *  falls back to a padded-roster-id slot label and labels non-current-year picks with a bare
 *  round — used by loadRoster and useSpyState, which show one league's full pick board.
 *  "overview" falls back to a bare-round slot label and leaves non-current-year picks
 *  unlabeled — used by useLeagueOverview, which renders every league at once. */
export type PickPoolMode = "perLeague" | "overview";

/** The seasons a league still has picks for, earliest first: YEARS.length seasons from the current
 *  one, skipping any whose rookie draft is complete (those picks are spent). A startup-sized draft
 *  (>6 rounds) also retires that season if no separate rookie-sized draft exists for it — that
 *  pattern means rookies were consumed inside the startup itself and no follow-on rookie draft
 *  will fire.
 *
 *  `startup` (startup draft plan S3, lib/helpers/kickerPicks.ts) says which it was. A startup that
 *  took the season's rookies retires the season from the start, not only once it is finished: the
 *  user, 12/09, "if rookies are picked during the startup ... there will only be a singular draft
 *  for that league that year". A kicker startup never retires it: the kickers are the picks of the
 *  rookie draft that follows. Without `startup` the rule is the old one.
 *
 *  `leagueSeason` is the league's own season. A league renewed in January or February is a season
 *  ahead of the current one, and its draft list no longer holds the draft just finished (that sits
 *  under last season's league id), so the window starts at the league's season: it has no picks
 *  for a season before its own. */
export function pickSeasonWindow(
  drafts: SleeperDraft[], leagueSeason?: string | null, startup?: Pick<LeagueStartupPicks, "spent" | "kickerSeasons"> | null,
): string[] {
  const kickerSeasons = new Set(startup?.kickerSeasons ?? []);
  const seasonsWithRookieDraft = new Set(
    drafts
      .filter((d) => {
        if (!d?.season) return false;
        const rounds = d.settings?.rounds ?? d.rounds ?? 99;
        return rounds <= 6;
      })
      .map((d) => String(d.season))
  );
  const completedDraftSeasons = new Set<string>();
  drafts.forEach((d) => {
    if (d?.status !== "complete" || !d?.season) return;
    const rounds = d.settings?.rounds ?? d.rounds ?? 99;
    const season = String(d.season);
    if (rounds <= 6) completedDraftSeasons.add(season);
    else if (!seasonsWithRookieDraft.has(season) && !kickerSeasons.has(season)) completedDraftSeasons.add(season);
  });
  for (const season of startup?.spent ?? []) {
    if (!seasonsWithRookieDraft.has(season)) completedDraftSeasons.add(season);
  }
  const ownSeason = Number(leagueSeason);
  const baseYearNum = Math.max(Number(YEARS[0]), Number.isInteger(ownSeason) ? ownSeason : 0);
  const pickYearWindow: string[] = [];
  for (let offset = 0; pickYearWindow.length < YEARS.length; offset++) {
    const y = String(baseYearNum + offset);
    if (!completedDraftSeasons.has(y)) pickYearWindow.push(y);
  }
  return pickYearWindow;
}

/** How many picks one roster owns in each round of one season's rookie draft (index 0 = round 1).
 *  Counts every round the league drafts. */
export function ownedPicksByRound(
  rosters: Pick<SleeperRoster, "roster_id">[],
  tradedPicks: SleeperTradedPick[],
  season: string,
  rounds: number,
  ownerRosterId: number
): number[] {
  const owners = new Map<string, number>();
  for (let round = 1; round <= rounds; round++) {
    rosters.forEach((r) => owners.set(`${round}-${r.roster_id}`, r.roster_id));
  }
  tradedPicks.forEach((tp) => {
    const key = `${tp.round}-${tp.roster_id}`;
    if (String(tp.season) === season && owners.has(key)) owners.set(key, tp.owner_id);
  });
  const counts = Array.from({ length: rounds }, () => 0);
  owners.forEach((owner, key) => {
    if (owner === ownerRosterId) counts[Number(key.split("-")[0]) - 1]++;
  });
  return counts;
}

/** How many rookie rounds a league's pick pool holds: the most of this season's rookie draft, the
 *  league's own `draft_rounds` setting and the deepest traded pick, never fewer than
 *  ROUNDS.length and never more than MAX_SUPPORTED_ROUNDS. A startup-sized count (a 25-round
 *  draft) says nothing about the rookie draft and is left out: read as it stood, it kept rounds
 *  5 and 6 in a league that has neither, which cost nothing while those picks were worth 0. */
export function leaguePickRounds(
  tradedPicks: readonly Pick<SleeperTradedPick, "round">[],
  currentDraft: { settings?: { rounds?: number } | null; rounds?: number } | null | undefined,
  leagueDraftRounds?: number | null,
): number {
  const tradedMaxRound = tradedPicks.reduce((max, tp) => Math.max(max, Number(tp.round) || 0), 0);
  return Math.max(
    ROUNDS.length,
    rookieSizedRounds(currentDraft?.settings?.rounds ?? currentDraft?.rounds),
    rookieSizedRounds(leagueDraftRounds),
    Math.min(tradedMaxRound, MAX_SUPPORTED_ROUNDS),
  );
}

/** Builds a league's full pick pool (every roster's picks across the pick-year window), shared by
 *  the three client copies of this logic: useAppState.loadRoster, useSpyState.loadSpyLeagueCore,
 *  and useLeagueOverview. The season-window and traded-pick-application rules below are identical
 *  across all three callers; `mode` captures where they intentionally diverge (round depth and
 *  slot-label fallback) — see __tests__/hooks/pickWindowCopies.test.ts, which pins each
 *  difference per caller so a future edit here can't silently change one of them. */
export function buildLeaguePickPool(
  rosters: SleeperRoster[],
  tradedPicks: SleeperTradedPick[],
  drafts: SleeperDraft[],
  mode: PickPoolMode,
  /** The league's own season (pickSeasonWindow). */
  leagueSeason?: string | null,
  /** The league's `settings.draft_rounds`: its rookie rounds when this season's draft isn't in `drafts`. */
  leagueDraftRounds?: number | null,
  /** What the league's startups say (lib/helpers/kickerPicks.ts): a season its startup took the rookies of has no
   *  picks, and a season of live kicker picks is built from them: one pick for each kicker taken, at its exact
   *  place, held by whoever holds the kicker. */
  startup?: LeagueStartupPicks | null,
): AugmentedPick[] {
  const pickYearWindow = pickSeasonWindow(drafts, leagueSeason, startup);
  // The season's rookie draft, not its startup (Sleeper lists the newest first, so it was the startup's order and
  // round count until the rookie draft existed).
  const ofSeason = drafts.filter((d) => d.season === CURRENT_YEAR);
  const currentDraft = ofSeason.find((d) => rookieSizedRounds(d.settings?.rounds ?? d.rounds) > 0) ?? ofSeason[0];
  const leagueRounds = leaguePickRounds(tradedPicks, currentDraft, leagueDraftRounds);
  const live = startup?.live ?? null;

  const buildRounds = ALL_ROUNDS.filter((round) => round <= leagueRounds);
  const tempPicks: AugmentedPick[] = [];
  pickYearWindow.forEach((year) => {
    if (live && live.season === year) {
      // A pick here came from no team: `roster_id` is the roster numbered as its place in the round, which keeps
      // season-round-roster_id one key a pick, as everywhere else. `kicker` marks it; nothing reads that roster
      // as where the pick came from (pickViaLabel).
      const rosterIds = rosters.map((r) => Number(r.roster_id)).sort((a, b) => a - b);
      live.picks.forEach((k) => {
        if (k.round > MAX_SUPPORTED_ROUNDS) return;
        const place = rosterIds[k.inRound - 1] ?? k.inRound;
        tempPicks.push({
          season: year, round: k.round, roster_id: place,
          owner_id: k.holder, previous_owner_id: k.takenBy,
          slot: k.slot, kicker: { n: k.n, playerId: k.playerId, name: k.name },
        });
      });
      return;
    }
    rosters.forEach((r) => {
      buildRounds.forEach((round) => {
        tempPicks.push({
          season: year, round, roster_id: r.roster_id,
          owner_id: r.roster_id, previous_owner_id: r.roster_id,
        });
      });
    });
  });

  tradedPicks.forEach((tp) => {
    // Sleeper's traded picks for a season of live kicker picks are of picks it doesn't carry yet.
    if (live && live.season === tp.season) return;
    const match = tempPicks.find(
      (p) => p.season === tp.season && p.round === tp.round && p.roster_id === tp.roster_id
    );
    if (match) match.owner_id = tp.owner_id;
  });

  const rosterToUser: Record<number, string> = {};
  rosters.forEach((r) => { rosterToUser[r.roster_id] = r.owner_id; });
  const order = currentDraft?.draft_order || {};
  const totalDraftTeams = rosters.length || Number(currentDraft?.settings?.teams) || 0;

  tempPicks.forEach((pick) => {
    if (pick.kicker) return; // its slot is its own
    if (pick.season === CURRENT_YEAR) {
      const userId = rosterToUser[Number(pick.roster_id)];
      const baseSlot = Number(order[String(userId)] || 0);
      const slot = getDraftRoundSlot(currentDraft ?? {}, Number(pick.round), baseSlot, totalDraftTeams);
      if (slot) {
        pick.slot = `${pick.round}.${String(slot).padStart(2, "0")}`;
      } else if (mode === "perLeague") {
        pick.slot = `${pick.round}.${String(pick.roster_id).padStart(2, "0")}`;
      } else {
        pick.slot = `${pick.round}`;
      }
    } else if (mode === "perLeague") {
      pick.slot = `${pick.round}`;
    }
  });

  return tempPicks;
}

/** " (via Sam)" for a pick held by a team it didn't come from; for a kicker pick, the kicker who stands for it
 *  (" (K Harrison Butker)": the player to trade in Sleeper until the commissioner makes it a pick). */
export function pickViaLabel(
  pick: Pick<AugmentedPick, "roster_id" | "owner_id" | "kicker">, nameOfRoster: (rosterId: number) => string,
): string {
  if (pick.kicker) return ` (K ${pick.kicker.name})`;
  return pick.roster_id !== pick.owner_id ? ` (via ${nameOfRoster(pick.roster_id)})` : "";
}

/** Filters a league pick pool down to one owner's picks, sorted by season, round, then slot —
 *  the "my picks" view shared by loadRoster and useSpyState (useLeagueOverview doesn't call this;
 *  it keeps the full pool and lets its own caller filter/display differently). */
export function sortOwnerPicks(allPicks: AugmentedPick[], ownerRosterId: number): AugmentedPick[] {
  return allPicks
    .filter((p) => p.owner_id === ownerRosterId)
    .sort((a, b) => {
      if (a.season !== b.season) return Number(a.season) - Number(b.season);
      if (a.round !== b.round) return a.round - b.round;
      const aSlot = parseInt(a.slot?.split(".")[1] ?? "0", 10);
      const bSlot = parseInt(b.slot?.split(".")[1] ?? "0", 10);
      return aSlot - bSlot;
    });
}

/** Returns `players` with `.value` set from `values` (Sleeper ID -> FC value) for every player that
 *  has one. Non-mutating — the input map may already be held in React state — and only players whose
 *  value actually changes are cloned. Returns the SAME map when nothing changes, so re-applying
 *  identical values is a no-op for React. Merge-only: a player absent from `values` keeps whatever
 *  `.value` it already had. */
export const withFcValues = <P extends { value?: number }>(
  players: Record<string, P>,
  values: Record<string, number>
): Record<string, P> => {
  let merged: Record<string, P> | null = null;
  for (const id of Object.keys(values)) {
    const player = players[id];
    if (!player || player.value === values[id]) continue;
    merged ??= { ...players };
    merged[id] = { ...player, value: values[id] };
  }
  return merged ?? players;
};

/** Fetches dynasty values from the /api/fc-values proxy and normalises
 *  them into separate player and pick value maps keyed by Sleeper ID.
 *  Also returns raw trendData (trend30Day, tradeFrequency, redraftValue)
 *  for the market trends view — these are raw FC values, never league-adjusted.
 *  Throws when the proxy has no usable data (non-OK status, or an empty / non-array
 *  body) so callers never mistake an outage for "no player has a value" and cache that. */
export const fetchFantasyCalcValues = async (
  numQbs = 1,
  opts?: { force?: boolean }
): Promise<FantasyCalcValues> => {
  const data = await getFcValuesRaw((numQbs === 2 ? 2 : 1), true, opts);
  return parseFantasyCalcValues(data);
};

export interface FantasyCalcValues {
  playerValues: Record<string, number>;
  pickValues: Record<string, number>;
  trendData: import("../types").FcTrendEntry[];
}

/** FantasyCalc's raw dynasty response as player and pick value maps keyed by Sleeper id / pick key,
 *  plus the trend rows. Pure: the browser (fetchFantasyCalcValues) and the simulation-history cron
 *  (the user's Pick Values curve, which lays their own values over these) read FantasyCalc alike. */
export function parseFantasyCalcValues(data: readonly unknown[]): FantasyCalcValues {
  const playerValues: Record<string, number> = {};
  const slotPickValues: Record<string, number[]> = {};
  const pickBuckets: Record<string, number[]>     = {};
  const pickRoundValues: Record<string, number>   = {};
  const pickBandValues: Record<string, number>    = {};
  const trendData: import("../types").FcTrendEntry[] = [];

  const SKILL_POSITIONS = new Set(["QB", "RB", "WR", "TE"]);

  (data as FcEntry[]).forEach((entry) => {
    if (typeof entry.value !== "number" || entry.value <= 0) return;
    const value = entry.value;
    if (entry.player?.position === "PICK") {
      // Specific slot — e.g. "2026 Pick 1.04"
      const slotMatch = entry.player.name?.match(/^(\d{4}) Pick (\d+)\.(\d{1,2})$/);
      if (slotMatch) {
        const roundKey = `${slotMatch[1]}-${slotMatch[2]}`;
        const slotKey  = `${slotMatch[1]}-${slotMatch[2]}.${slotMatch[3].padStart(2, "0")}`;
        if (!slotPickValues[slotKey]) slotPickValues[slotKey] = [];
        slotPickValues[slotKey].push(value);
        if (!pickBuckets[roundKey]) pickBuckets[roundKey] = [];
        pickBuckets[roundKey].push(value);
        return;
      }
      // Named Early/Mid/Late band — e.g. "2027 1st (Early)". FantasyCalc only
      // publishes these for the nearest future draft class; must be checked
      // before the plain round regex below (which would otherwise ignore the
      // "(Early)" suffix and never match, but check order matters if that
      // pattern is ever loosened).
      const bandMatch = entry.player.name?.match(/^(\d{4})\s+(\d+)(?:st|nd|rd|th)\s+\((Early|Mid|Late)\)$/);
      if (bandMatch) {
        pickBandValues[`${bandMatch[1]}-${bandMatch[2]}-${bandMatch[3].toLowerCase()}`] = value;
        return;
      }
      // Future round — e.g. "2027 1st"
      const roundMatch = entry.player.name?.match(/^(\d{4})\s+(\d+)(?:st|nd|rd|th)$/);
      if (roundMatch) {
        pickRoundValues[`${roundMatch[1]}-${roundMatch[2]}`] = value;
      }
    } else {
      const sleeperId = entry.player?.sleeperId;
      if (sleeperId) {
        playerValues[String(sleeperId)] = value;
        // Collect market trend data for skill positions only
        const pos = entry.player?.position ?? "";
        if (SKILL_POSITIONS.has(pos)) {
          trendData.push({
            sleeperId: String(sleeperId),
            name: entry.player?.name ?? "",
            position: pos,
            team: entry.player?.maybeTeam ?? "",
            value,
            redraftValue: entry.redraftValue ?? 0,
            trend30Day: entry.trend30Day ?? 0,
            tradeFrequency: entry.maybeTradeFrequency ?? 0,
          });
        }
      }
    }
  });

  const pickValues: Record<string, number> = {};

  // Average multiple slot entries for the same slot key
  Object.entries(slotPickValues).forEach(([key, vals]) => {
    pickValues[key] = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  });

  // Average current-year round buckets
  Object.entries(pickBuckets).forEach(([key, vals]) => {
    pickValues[key] = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  });

  // Fill future-year first-round values from named picks
  Object.entries(pickRoundValues).forEach(([key, val]) => {
    if (!pickValues[key]) pickValues[key] = val;
  });

  // Named Early/Mid/Late band values (e.g. "2027-1-early") — applied directly,
  // no derivation needed since FantasyCalc publishes these outright for the
  // nearest future draft class.
  Object.entries(pickBandValues).forEach(([key, val]) => {
    pickValues[key] = val;
  });

  // Derive future-year 2nd/3rd/4th using current-year ratios
  const base1st = pickValues[`${CURRENT_YEAR}-1`];
  if (base1st) {
    Object.entries(pickRoundValues).forEach(([key]) => {
      const [year, roundStr] = key.split("-");
      if (roundStr !== "1") return;
      const yr1stVal = pickValues[key];
      [2, 3, 4].forEach((r) => {
        const rKey = `${year}-${r}`;
        if (!pickValues[rKey]) {
          const baseCurrentYear = pickValues[`${CURRENT_YEAR}-${r}`];
          if (baseCurrentYear) {
            pickValues[rKey] = Math.round(yr1stVal * (baseCurrentYear / base1st));
          }
        }
      });
    });
  }

  // Mirror the latest published year forward by one. FantasyCalc publishes
  // CURRENT_YEAR + 2 as its furthest future year; when a league's current
  // rookie draft has completed, the pick-year window extends to CURRENT_YEAR + 3
  // and those picks would otherwise have no value. Guard ensures FC values win
  // if/when they start publishing the further-out year.
  const latestFcYearPrefix = `${Number(CURRENT_YEAR) + 2}-`;
  const mirrorYearPrefix   = `${Number(CURRENT_YEAR) + 3}-`;
  Object.entries(pickValues).forEach(([key, val]) => {
    if (!key.startsWith(latestFcYearPrefix)) return;
    const mirroredKey = mirrorYearPrefix + key.slice(latestFcYearPrefix.length);
    if (!(mirroredKey in pickValues)) pickValues[mirroredKey] = val;
  });

  return { playerValues, pickValues, trendData };
}

// ── User pick-value overrides ────────────────────────────────────────────────
// The user can replace FantasyCalc's pick values with their own (Draft Hub → Pick Values),
// one set for every league. Overrides use the same keys as the pick value map: an exact slot
// ("2027-1.01") for the next rookie class, a whole round ("2028-1") for later classes.
// FantasyCalc stays the default for every key the user hasn't set.

export const PICK_OVERRIDE_KEY_RE = /^(\d{4})-(\d+)(?:\.(\d{2}))?$/;

/** Slots per round the editor and the expansion below work in — FantasyCalc's slot prices are
 *  12-team, and the app reads slot N the same way in every league size. */
export const PICK_VALUE_SLOTS = 12;

const padSlot = (slot: number) => String(slot).padStart(2, "0");

/** Which Early/Mid/Late band a slot falls in — the same thirds the pick cards use. */
export const pickBandForSlot = (slot: number, slots = PICK_VALUE_SLOTS): "early" | "mid" | "late" => {
  if (slot <= Math.ceil(slots / 3)) return "early";
  if (slot <= Math.ceil((slots * 2) / 3)) return "mid";
  return "late";
};

/** A value map's price for one exact slot: the published slot price, else the slot's
 *  Early/Mid/Late band, else the round. 0 when the map has none of the three. */
export const slotValueFrom = (
  values: Record<string, number>,
  season: string | number,
  round: number,
  slot: number,
  slots = PICK_VALUE_SLOTS,
): number =>
  values[`${season}-${round}.${padSlot(slot)}`] ??
  values[`${season}-${round}-${pickBandForSlot(slot, slots)}`] ??
  values[`${season}-${round}`] ??
  0;

/** Drops anything that isn't a well-formed key with a positive, finite value. */
export const cleanPickValueOverrides = (raw: unknown): Record<string, number> => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(value);
    if (PICK_OVERRIDE_KEY_RE.test(key) && Number.isFinite(n) && n > 0) out[key] = Math.round(n);
  }
  return out;
};

/**
 * A value map with overrides laid over it. With no overrides it returns `market` itself.
 *
 * A class with any slot override gets every slot of every round written out (the user's value
 * where set, otherwise the market price for that slot), and its Early/Mid/Late band and round
 * values are rebuilt from those slots. That keeps the three ways the app reads a pick — exact
 * slot (pick cards), band, round average (League Overview, direction, unknown-slot picks) —
 * agreeing with each other. A round override ("2028-1") replaces that round's value directly.
 */
const layOverrides = (
  market: Record<string, number>,
  overrides: Record<string, number>,
  slots = PICK_VALUE_SLOTS,
): Record<string, number> => {
  const keys = Object.keys(overrides);
  if (keys.length === 0) return market;
  const out = { ...market };

  const slotEdits = new Map<string, Set<number>>(); // season -> rounds with a slot override
  for (const key of keys) {
    const m = key.match(PICK_OVERRIDE_KEY_RE);
    if (!m || !m[3]) continue;
    if (!slotEdits.has(m[1])) slotEdits.set(m[1], new Set());
    slotEdits.get(m[1])!.add(Number(m[2]));
  }

  for (const [season, editedRounds] of slotEdits) {
    const marketRounds = Object.keys(market)
      .map((key) => key.match(PICK_OVERRIDE_KEY_RE))
      .filter((m): m is RegExpMatchArray => !!m && m[1] === season)
      .map((m) => Number(m[2]));
    const lastRound = Math.max(ROUNDS.length, ...marketRounds, ...editedRounds);
    for (let round = 1; round <= lastRound; round++) {
      const values = Array.from({ length: slots }, (_, i) =>
        overrides[`${season}-${round}.${padSlot(i + 1)}`] ?? slotValueFrom(market, season, round, i + 1, slots));
      if (values.every((v) => v <= 0)) continue;
      values.forEach((v, i) => { out[`${season}-${round}.${padSlot(i + 1)}`] = v; });
      const mean = (vals: number[]) => Math.round(vals.reduce((s, v) => s + v, 0) / vals.length);
      for (const band of ["early", "mid", "late"] as const) {
        const inBand = values.filter((_, i) => pickBandForSlot(i + 1, slots) === band);
        if (inBand.length > 0) out[`${season}-${round}-${band}`] = mean(inBand);
      }
      out[`${season}-${round}`] = mean(values);
    }
  }

  for (const key of keys) {
    const m = key.match(PICK_OVERRIDE_KEY_RE);
    if (m && !m[3]) out[key] = overrides[key];
  }
  return out;
};

// ── Rounds FantasyCalc doesn't price ─────────────────────────────────────────
// FantasyCalc prices rounds 1 to 4. A league that drafts five or six rounds has picks past
// them, and until 2026-12-09 those read as 0 everywhere (a trade for a 5th alone graded as
// lost by 100%). The user, that day: "a 5th round isnt in fantasycalc so it would have to be
// based on the curve i made with the other picks".
//
// So a round nobody priced is the curve carried on. In a class priced place by place (the
// next class) each pick falls from the one before it at the pace the last priced round fell:
// (4.12 / 3.12) ^ (1 / 12) a pick, x0.970 on the user's 2027 curve, so 5.01 = 655 and
// 5.12 = 467 after a 4.12 of 675. That is the rule the Rookie Big Board already used past
// 4.12 (leagueBoard.ts curveValueAt, confirmed 2026-11-27), now written into the map so every
// reader has it. A class priced by round only (the ones after it) takes its round before
// times the next class's step between the same two rounds.

const PRICED_KEY_RE = /^(\d{4})-(\d+)(?:\.\d{2}|-(?:early|mid|late))?$/;

/** The keys of `round` for every class priced through the round before it and not this one;
 *  null when there is none to add. */
const carriedRound = (values: Record<string, number>, round: number, slots: number): Record<string, number> | null => {
  const has = new Set<string>();
  const byPlace = new Map<string, boolean>(); // class priced in the round before -> by slot or band there
  for (const key of Object.keys(values)) {
    const m = key.match(PRICED_KEY_RE);
    if (!m || !(values[key] > 0)) continue;
    const r = Number(m[2]);
    if (r === round) has.add(m[1]);
    else if (r === round - 1) byPlace.set(m[1], (byPlace.get(m[1]) ?? false) || key !== `${m[1]}-${m[2]}`);
  }
  const seasons = [...byPlace.keys()].filter((season) => !has.has(season)).sort();
  if (seasons.length === 0) return null;

  const added: Record<string, number> = {};
  const mean = (vals: number[]) => Math.round(vals.reduce((s, v) => s + v, 0) / vals.length);
  for (const season of seasons) {
    if (!byPlace.get(season)) continue;
    const last = slotValueFrom(values, season, round - 1, slots, slots);
    const before = slotValueFrom(values, season, round - 2, slots, slots);
    if (!(last > 0)) continue;
    const pace = before > 0 ? Math.min(1, (last / before) ** (1 / slots)) : 1;
    const row = Array.from({ length: slots }, (_, i) => Math.round(last * pace ** (i + 1)));
    if (row.some((v) => !(v > 0))) continue;
    row.forEach((v, i) => { added[`${season}-${round}.${padSlot(i + 1)}`] = v; });
    for (const band of ["early", "mid", "late"] as const) {
      const inBand = row.filter((_, i) => pickBandForSlot(i + 1, slots) === band);
      if (inBand.length > 0) added[`${season}-${round}-${band}`] = mean(inBand);
    }
    added[`${season}-${round}`] = mean(row);
  }

  // The step between the two rounds on the nearest class that has both (the one priced by place).
  const at = (key: string) => added[key] ?? values[key] ?? 0;
  const anchor = [...new Set([...has, ...byPlace.keys()])].sort()
    .find((season) => at(`${season}-${round}`) > 0 && at(`${season}-${round - 1}`) > 0);
  const anchorStep = anchor ? at(`${anchor}-${round}`) / at(`${anchor}-${round - 1}`) : null;
  for (const season of seasons) {
    if (byPlace.get(season)) continue;
    const last = values[`${season}-${round - 1}`] ?? 0;
    const before = values[`${season}-${round - 2}`] ?? 0;
    const step = anchorStep ?? (before > 0 ? last / before : null);
    if (step == null) continue;
    const v = Math.round(last * Math.min(1, step));
    if (v > 0) added[`${season}-${round}`] = v;
  }
  return Object.keys(added).length > 0 ? added : null;
};

/**
 * A pick value map with the rounds past FantasyCalc's (5 and 6) carried on from its own curve.
 * Never changes a key the map already has; returns the map itself when there is nothing to add.
 * For a reader of the market's values alone: applyPickValueOverrides does this itself.
 */
export const extendPickRounds = (values: Record<string, number>, slots = PICK_VALUE_SLOTS): Record<string, number> => {
  let out = values;
  for (let round = ROUNDS.length + 1; round <= MAX_SUPPORTED_ROUNDS; round++) {
    const added = carriedRound(out, round, slots);
    if (added) out = { ...out, ...added };
  }
  return out;
};

/** The map every reader gets, and what each box of the Pick Values editor reads before the user
 *  sets it (`defaults`: FantasyCalc's price, or the curve carried on for a round it doesn't price). */
const buildPickValues = (
  market: Record<string, number>,
  overrides: Record<string, number>,
  slots: number,
): { values: Record<string, number>; defaults: Record<string, number> } => {
  const priced: Record<string, number> = {};
  const deep = new Map<number, Record<string, number>>();
  for (const [key, value] of Object.entries(overrides)) {
    const round = Number(key.match(PICK_OVERRIDE_KEY_RE)?.[2]);
    if (round > ROUNDS.length && round <= MAX_SUPPORTED_ROUNDS) deep.set(round, { ...deep.get(round), [key]: value });
    else priced[key] = value;
  }
  let values = layOverrides(market, priced, slots);
  let defaults = market;
  // One round at a time, so the 6th carries on from a 5th the user set.
  for (let round = ROUNDS.length + 1; round <= MAX_SUPPORTED_ROUNDS; round++) {
    const added = carriedRound(values, round, slots);
    if (added) {
      values = { ...values, ...added };
      defaults = { ...defaults, ...added };
    }
    values = layOverrides(values, deep.get(round) ?? {}, slots);
  }
  return { values, defaults };
};

/**
 * The pick value map every reader uses: FantasyCalc's with the user's own values laid over it
 * (layOverrides), and the rounds FantasyCalc doesn't price carried on from that curve
 * (carriedRound), each of them under the user's own value where they set one. With no
 * overrides and nothing to carry on it returns `market` itself.
 */
export const applyPickValueOverrides = (
  market: Record<string, number>,
  overrides: Record<string, number>,
  slots = PICK_VALUE_SLOTS,
): Record<string, number> => buildPickValues(market, overrides, slots).values;

/** What each pick reads before the user sets it: FantasyCalc's price, or, for a round it
 *  doesn't price, the user's curve carried on. The Pick Values editor's "back to" number. */
export const pickValueDefaults = (
  market: Record<string, number>,
  overrides: Record<string, number>,
  slots = PICK_VALUE_SLOTS,
): Record<string, number> => buildPickValues(market, overrides, slots).defaults;

/** Season-round keys ("2027-1") where the user set at least one exact slot — the pick cards
 *  read these rounds as the user's own slot-by-slot curve. */
export const userSlotCurveRounds = (overrides: Record<string, number>): Set<string> => {
  const rounds = new Set<string>();
  for (const key of Object.keys(overrides)) {
    const m = key.match(PICK_OVERRIDE_KEY_RE);
    if (m?.[3]) rounds.add(`${m[1]}-${m[2]}`);
  }
  return rounds;
};

/** The rookie class the Pick Values editor sets slot by slot: the earliest year FantasyCalc
 *  publishes slot or Early/Mid/Late prices for (its nearest class), else next year. */
export const nextPickValueClass = (market: Record<string, number>): string => {
  const years = Object.keys(market)
    .map((key) => key.match(/^(\d{4})-1(?:\.\d{2}|-early)$/)?.[1])
    .filter((y): y is string => !!y)
    .sort();
  return years[0] ?? String(Number(CURRENT_YEAR) + 1);
};
