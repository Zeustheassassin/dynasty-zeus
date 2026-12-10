// ============================================================
// Kicker picks as real picks (startup draft plan S3, 2026-12-10). Pure.
// ============================================================
// In a startup before the NFL draft the Nth kicker taken is pick N of the
// rookie draft that follows (S2, lib/helpers/startupClass.ts). Until Sleeper
// itself carries that rookie draft's picks, the league's picks for the season
// ARE the kickers: this file says who holds each one, and when Sleeper's own
// picks take over. buildLeaguePickPool (picks.ts) builds the season from it,
// so rosters, Direction, the Finder and the Calculator all read kicker picks
// as picks.
//
// Who holds kicker pick N (the user, 12/10: "If a kicker is traded during the
// startup assume that the pick follows him"):
//   1. the roster that has the kicker now;
//   2. else (he was dropped, or the rosters aren't filled yet) the last team a
//      trade sent him to, when the league's trades were read;
//   3. else the team that took him.
// A team that drops its kicker keeps the pick.
//
// When Sleeper carries the picks. Measured 12/10 on three of the user's kicker
// startups (Dyenasty 2.0, The Colosseum, Pass the Pigskin; Sleeper, read-only):
//   - The rookie draft appears 3 to 6 minutes after the startup's last pick,
//     long before anyone has put the kicker picks into it, so "a rookie draft
//     exists" says nothing.
//   - Kickers are dropped by their owners from minutes to 17 days after the
//     startup (4 by a commissioner four months on), so "the kickers are gone"
//     says nothing either. None of 147 was traded; all 72 trades made during
//     the three startups were of startup picks.
//   - The commissioner's edit (the draft order, and each pick handed to the
//     kicker's team) leaves no transaction and no time stamp.
// So the test is whether Sleeper's rookie picks agree with the kickers: with
// each team still on its own picks 2, 3 and 5 of 48 did (4 to 10%); with the
// kicker picks put in and every later trade made, at the rookie draft itself,
// 36, 29 and 34 of 48 still did (60 to 75%). KICKER_AGREEMENT sits between.
// A rookie draft that has started is Sleeper's whatever the count.
// ============================================================

import type { SleeperDraft, SleeperDraftPick, SleeperRoster, SleeperTradedPick, SleeperTransaction } from "../types";
import { draftPickOrder, draftStage, isStartupDraft, type ListedDraft } from "./myDrafts";
import { readStartup, type KickerPick, type StartupClass, type StartupReadInput } from "./startupClass";

/** The share of the kicker picks Sleeper's rookie draft must put on the kicker's team to count as carrying them. */
export const KICKER_AGREEMENT = 0.3;

/** How the holder is known: he rosters the kicker, a trade sent the kicker to him, or he took him. */
export type KickerHeld = "rostered" | "traded" | "taken";

export interface HeldKickerPick extends KickerPick {
  slot: string;
  round: number;
  inRound: number;
  /** The roster holding the pick. */
  holder: number;
  held: KickerHeld;
}

/** What a kicker pick carries on the league's pick (AugmentedPick.kicker). */
export interface KickerPickTag {
  /** 1 = the first kicker taken. */
  n: number;
  playerId: string;
  name: string;
}

export interface LiveKickerPicks {
  season: string;
  draftId: string;
  teams: number;
  /** The rookie draft's rounds. */
  rounds: number;
  /** One for each kicker taken that stands for a pick, in order. */
  picks: HeldKickerPick[];
}

/** What a league's startups say about its rookie picks (buildLeaguePickPool, pickSeasonWindow). */
export interface LeagueStartupPicks {
  /** Seasons whose rookies went inside the startup: the league has no rookie picks for them. */
  spent: string[];
  /** Seasons a kicker startup was held for: a finished startup doesn't retire them. */
  kickerSeasons: string[];
  /** The season whose picks are the kickers', until Sleeper carries them; null when none is. */
  live: LiveKickerPicks | null;
  /** A kicker stands for a pick, no roster has him and the league's trades weren't given: read them and ask again. */
  wantsTrades: boolean;
}

type RosterLike = Pick<SleeperRoster, "roster_id" | "owner_id" | "co_owners"> & { players?: readonly string[] | null };
type TradeLike = Pick<SleeperTransaction, "type" | "status" | "adds"> & { status_updated?: number | null; created?: number | null };

/** Every kicker that stands for a pick, with the roster that holds it. */
export function kickerHolders(
  kickers: readonly KickerPick[],
  rosters: readonly Pick<RosterLike, "roster_id" | "players">[],
  trades?: readonly TradeLike[] | null,
): HeldKickerPick[] {
  const rosteredBy = new Map<string, number>();
  for (const r of rosters) for (const id of r.players ?? []) rosteredBy.set(String(id), Number(r.roster_id));
  const tradedTo = new Map<string, number>();
  const done = [...(trades ?? [])]
    .filter((t) => t.type === "trade" && t.status === "complete")
    .sort((a, b) => Number(a.status_updated ?? a.created ?? 0) - Number(b.status_updated ?? b.created ?? 0));
  for (const t of done) for (const [playerId, rosterId] of Object.entries(t.adds ?? {})) tradedTo.set(String(playerId), Number(rosterId));

  const out: HeldKickerPick[] = [];
  for (const k of kickers) {
    if (!k.slot || k.round == null || k.inRound == null) continue;
    const rostered = rosteredBy.get(k.playerId);
    const traded = tradedTo.get(k.playerId);
    const [holder, held]: [number, KickerHeld] = rostered != null
      ? [rostered, rostered === k.takenBy ? "taken" : "rostered"]
      : traded != null && traded !== k.takenBy ? [traded, "traded"] : [k.takenBy, "taken"];
    out.push({ ...k, slot: k.slot, round: k.round, inRound: k.inRound, holder, held });
  }
  return out;
}

/** The share of the kicker picks Sleeper's rookie draft has on the roster that holds the kicker's (0 with no order). */
export function kickerAgreement(
  held: readonly Pick<HeldKickerPick, "n" | "holder">[],
  rookieDraft: ListedDraft,
  rosters: readonly RosterLike[],
  tradedPicks: readonly Pick<SleeperTradedPick, "season" | "round" | "roster_id" | "owner_id">[],
): number {
  if (held.length === 0) return 0;
  const owner = new Map(draftPickOrder(rookieDraft, rosters, tradedPicks).map((p) => [p.pickNo, p.ownerRosterId]));
  return held.filter((k) => owner.get(k.n) === k.holder).length / held.length;
}

/** Sleeper's own rookie picks stand for the season: the rookie draft has started, or it puts the kicker picks on
 *  the kickers' teams. Never while the startup is still going. */
export function sleeperCarriesPicks(input: {
  startup: Pick<ListedDraft, "status">;
  rookieDraft: ListedDraft | null | undefined;
  held: readonly Pick<HeldKickerPick, "n" | "holder">[];
  rosters: readonly RosterLike[];
  tradedPicks: readonly Pick<SleeperTradedPick, "season" | "round" | "roster_id" | "owner_id">[];
}): boolean {
  const { rookieDraft } = input;
  if (!rookieDraft) return false;
  if (draftStage(rookieDraft.status) !== "pre") return true;
  if (draftStage(input.startup.status) !== "done") return false;
  // A startup that took no kicker at all: nothing to stand in for Sleeper's picks.
  if (input.held.length === 0) return true;
  return kickerAgreement(input.held, rookieDraft, input.rosters, input.tradedPicks) >= KICKER_AGREEMENT;
}

/** The league's startups whose picks have to be read to know its rookie picks: every startup of a season whose rookie
 *  draft isn't finished. */
export function startupsToRead<D extends Pick<SleeperDraft, "draft_id" | "season" | "status" | "settings" | "rounds">>(drafts: readonly D[]): D[] {
  const done = new Set(drafts.filter((d) => d?.season && !isStartupDraft(d) && draftStage(d.status) === "done").map((d) => String(d.season)));
  return drafts.filter((d) => d?.draft_id && d.season && isStartupDraft(d) && !done.has(String(d.season)));
}

export interface LeagueStartupInput {
  league: StartupReadInput["league"];
  drafts: readonly SleeperDraft[];
  rosters: readonly RosterLike[];
  /** The league's traded picks (the rookie draft's, once Sleeper carries it). */
  tradedPicks: readonly Pick<SleeperTradedPick, "season" | "round" | "roster_id" | "owner_id">[];
  /** Each startup's picks by draft id (startupsToRead). A startup not in it is read on its timing alone. */
  picksByDraft: Readonly<Record<string, readonly SleeperDraftPick[] | undefined>>;
  /** The league's trades (Sleeper's leg 1 holds the whole offseason), to follow a kicker traded and then dropped. */
  trades?: readonly TradeLike[] | null;
  /** The user's calls (AppSettings.startupCalls). */
  calls?: Readonly<Record<string, StartupClass>> | null;
  now?: number;
}

/** What the league's startups say about its rookie picks. */
export function leagueStartupPicks(input: LeagueStartupInput): LeagueStartupPicks {
  const out: LeagueStartupPicks = { spent: [], kickerSeasons: [], live: null, wantsTrades: false };
  for (const startup of startupsToRead(input.drafts)) {
    const season = String(startup.season);
    const read = readStartup({
      draft: startup, league: input.league, picks: input.picksByDraft[startup.draft_id] ?? [],
      call: input.calls?.[startup.draft_id] ?? null, now: input.now,
    });
    if (read.kind === "rookies") { out.spent.push(season); continue; }
    out.kickerSeasons.push(season);
    if (out.live) continue;
    const held = kickerHolders(read.kickers, input.rosters, input.trades);
    const rookieDraft = input.drafts.find((d) => String(d.season) === season && !isStartupDraft(d));
    if (sleeperCarriesPicks({ startup, rookieDraft, held, rosters: input.rosters, tradedPicks: input.tradedPicks })) continue;
    out.live = { season, draftId: startup.draft_id, teams: read.teams, rounds: read.rookieRounds, picks: held };
    if (!input.trades) {
      const rostered = new Set(input.rosters.flatMap((r) => (r.players ?? []).map(String)));
      out.wantsTrades = held.some((k) => !rostered.has(k.playerId));
    }
  }
  return out;
}

/** Fetchers for readLeagueStartup: the browser's (sleeperApi) or the server's (a paced fetch). */
export interface StartupFetchers {
  /** A draft's picks. `live`: the draft is under way. Throws or returns null when it can't be read. */
  draftPicks: (draftId: string, live: boolean) => Promise<readonly SleeperDraftPick[] | null>;
  /** The league's transactions for one leg; null when they can't be read. */
  transactions: (leagueId: string, leg: number) => Promise<readonly TradeLike[] | null>;
}

/** Sleeper files the whole offseason, when kicker startups are held, under leg 1 (season.ts recentTransactionLegs). */
export const KICKER_TRADES_LEG = 1;

// A finished draft's picks never change: read once for the page's (or the run's) life.
const donePicks = new Map<string, readonly SleeperDraftPick[]>();

/** For tests. */
export const clearStartupPicksMemo = (): void => donePicks.clear();

/**
 * One league's startups read from Sleeper: null when the league has none to read (nearly every league: no call is
 * made). A league with one costs its picks (once, when the startup is finished) and, only while a kicker that
 * stands for a pick is on no roster, the league's offseason trades. Throws when a startup's picks can't be read, so
 * a failed read is never taken as "no kicker taken".
 */
export async function readLeagueStartup(
  input: Omit<LeagueStartupInput, "picksByDraft" | "trades"> & { leagueId: string },
  fetchers: StartupFetchers,
): Promise<LeagueStartupPicks | null> {
  const startups = startupsToRead(input.drafts);
  if (startups.length === 0) return null;
  const picksByDraft: Record<string, readonly SleeperDraftPick[]> = {};
  await Promise.all(startups.map(async (d) => {
    const memo = donePicks.get(d.draft_id);
    if (memo) { picksByDraft[d.draft_id] = memo; return; }
    const stage = draftStage(d.status);
    if (stage === "pre") { picksByDraft[d.draft_id] = []; return; }
    const picks = await fetchers.draftPicks(d.draft_id, stage === "live");
    if (!Array.isArray(picks)) throw new Error(`startup ${d.draft_id}: picks unreadable`);
    picksByDraft[d.draft_id] = picks;
    if (stage === "done" && picks.length > 0) donePicks.set(d.draft_id, picks);
  }));
  const first = leagueStartupPicks({ ...input, picksByDraft });
  if (!first.wantsTrades) return first;
  const trades = await fetchers.transactions(input.leagueId, KICKER_TRADES_LEG);
  // Unreadable trades: the kickers stay with the teams that took them (or roster them), and it asks again next time.
  return Array.isArray(trades) ? leagueStartupPicks({ ...input, picksByDraft, trades }) : first;
}

/**
 * The season's rookie draft among a league's drafts: its rookie-sized draft when it has one; else a startup that
 * took the season's rookies (it was the rookie draft); else null (a kicker startup's rookie draft isn't made yet).
 * Sleeper lists a league's drafts newest first, so before S3 "the season's draft" was the startup until the rookie
 * draft existed, and by position only after.
 */
export function seasonRookieDraft<D extends Pick<SleeperDraft, "season" | "settings" | "rounds">>(
  drafts: readonly D[], season: string, startup?: Pick<LeagueStartupPicks, "kickerSeasons"> | null,
): D | null {
  const ofSeason = drafts.filter((d) => String(d?.season) === season);
  return ofSeason.find((d) => !isStartupDraft(d)) ?? (startup?.kickerSeasons.includes(season) ? null : ofSeason[0] ?? null);
}
