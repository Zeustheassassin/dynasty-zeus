// ============================================================
// Offline: a league as it stood on a date (every team's players, picks,
// values, Direction label and odds), a trade seen from the side that has
// to say yes, and today's Trade Finder acceptance terms worked out on that
// trade (stage 19 of the 2026-11-30 Finder rework plan).
//
// The terms are transcribed from components/tradeHub/finderPipeline.ts as
// it stood on 2026-12-01 (the pipeline computes them inside one closure over
// live React state, so they can't be called from a script); the classifiers
// and gates they use are the real exports. What a past date can't give back
// is left out and named in the report: injury status that day, the user's
// dispositions and tags, cross-league habits, usage stats, depth charts.
// ============================================================

import { getRosterDirectionProfile, getTradePartnerFit } from "../../lib/helpers/direction/roster";
import { classifyOppDirection, getAdjustedDirectionBucket, CONTENDER_BUCKETS, SELLER_BUCKETS } from "../../lib/helpers/direction/scoring";
import type { OppAcceptanceClass } from "../../lib/helpers/direction/scoring";
import {
  isOldProducerBuy, isFutureInsulationAsset, isBalanced, computeTradeFairness, fairnessScore, isFairEnough,
  isNonProducer, LOW_VALUE_FLOOR, MID_VALUE_CEILING,
} from "../../components/tradeHub/FinderScoring";
import type { TradeSide } from "../../components/tradeHub/FinderScoring";
import { computeStarDiscounts } from "../../components/tradeHub/calculatorUtils";
import type { SleeperPlayer, RosterDirectionProfile } from "../../lib/types";
import { ageAt, SEASON } from "./finderData";
import type { DirPlayer, LeagueHistory, Market, Odds, OwnedPick } from "./finderData";

const DAY = 86_400_000;

export interface Asset {
  kind: "player" | "pick";
  id: string;
  name: string;
  position: string; // QB / RB / WR / TE / PICK
  value: number;
  redraft: number;
  age: number;
  round?: number;
  season?: number;
}

export interface TeamSnap {
  rosterId: number;
  /** Skill players, most valuable first (market value that day). */
  players: Asset[];
  picks: Array<OwnedPick & { value: number }>;
  playerValue: number;
  pickValue: number;
  profile: RosterDirectionProfile | null;
  odds: Odds | null;
  rawBucket: string;
  bucket: string;
  cls: OppAcceptanceClass;
  /** Position → rank in the league by that position's total value (1 = strongest). */
  posRank: Record<string, number>;
  /** Position → the top player's share of the position's value. */
  concentration: Record<string, number>;
  firsts: number;
}

export interface Snap {
  at: number;
  leagueId: string;
  n: number;
  superflex: boolean;
  teams: Map<number, TeamSnap>;
  rosterOf: Map<string, number>;
  /** The 32nd most valuable QB that day: at or above it a QB is "capable" (the QB room rule's line). */
  qbCut: number;
}

const asPlayer = (a: Pick<Asset, "position" | "age">): SleeperPlayer => ({ position: a.position, age: a.age } as unknown as SleeperPlayer);
export const isVet = (a: Asset): boolean => a.kind === "player" && isOldProducerBuy(asPlayer(a));
export const isYoung = (a: Asset): boolean => a.kind === "player" && isFutureInsulationAsset(asPlayer(a));

/** The league on a date. `oddsOf` is the saved weekly odds lookup (null before late July). */
export function snapshot(
  league: LeagueHistory, at: number, market: Market, directory: Record<string, DirPlayer>,
  oddsOf: (leagueId: string, rosterId: number, at: number) => Odds | null,
  /** Players known to sit on a roster at that moment (an offer names them), wherever the rebuild put them. */
  place: ReadonlyArray<readonly [string, number]> = [],
): Snap {
  const rosters = league.rostersAt(at);
  for (const [pid, rid] of place) {
    for (const set of rosters.values()) set.delete(pid);
    rosters.get(rid)?.add(pid);
  }
  const picks = league.picksAt(at);
  const dyn: Record<string, number> = {}, red: Record<string, number> = {};
  const players: Record<string, { player_id: string; position: string; age: number }> = {};
  const rosterOf = new Map<string, number>();
  for (const [rid, set] of rosters) {
    for (const pid of set) {
      rosterOf.set(pid, rid);
      const p = directory[pid];
      if (!p) continue;
      players[pid] = { player_id: pid, position: p.position, age: ageAt(p, at) };
      dyn[pid] = market.dyn(pid, at);
      red[pid] = market.red(pid, at);
    }
  }
  const pickValues: Record<string, number> = {};
  const valuedPicks = picks.map((p) => {
    const slot = p.slot ? Number(p.slot.split(".")[1]) : undefined;
    const value = market.pick(p.season, p.round, at, { slot });
    pickValues[p.slot && Number(p.season) === SEASON ? `${p.season}-${p.slot}` : `${p.season}-${p.round}`] = value;
    return { ...p, value };
  });
  const rosterList = [...rosters].map(([rid, set]) => ({ roster_id: rid, players: [...set].filter((pid) => players[pid]), settings: {} }));
  const teams = new Map<number, TeamSnap>();
  for (const r of rosterList) {
    const profile = getRosterDirectionProfile({
      rosterId: r.roster_id, rosters: rosterList, ownedPicks: valuedPicks, players, pickValues,
      redraftValues: red, dynastyValueForPlayer: (id: string) => dyn[id] ?? 0,
    }) as RosterDirectionProfile | null;
    const odds = oddsOf(league.id, r.roster_id, at);
    const rawBucket = profile?.bucket ?? "";
    const bucket = rawBucket ? getAdjustedDirectionBucket(rawBucket, profile, odds?.playoff ?? 50, !!odds) : "";
    const assets: Asset[] = r.players.map((pid) => ({
      kind: "player" as const, id: pid, name: directory[pid]?.full_name ?? pid, position: players[pid].position,
      value: dyn[pid] ?? 0, redraft: red[pid] ?? 0, age: players[pid].age,
    })).sort((a, b) => b.value - a.value);
    const own = valuedPicks.filter((p) => Number(p.owner_id) === r.roster_id);
    const concentration: Record<string, number> = {};
    for (const pos of ["QB", "RB", "WR", "TE"]) {
      const at = assets.filter((a) => a.position === pos);
      const total = at.reduce((s, a) => s + a.value, 0);
      concentration[pos] = total > 0 ? (at[0]?.value ?? 0) / total : 0;
    }
    teams.set(r.roster_id, {
      rosterId: r.roster_id, players: assets, picks: own,
      playerValue: assets.reduce((s, a) => s + a.value, 0), pickValue: own.reduce((s, p) => s + p.value, 0),
      profile, odds, rawBucket, bucket, cls: classifyOppDirection(bucket, odds?.playoff ?? 50),
      posRank: Object.fromEntries((profile?.positionRanks ?? []).map((pr) => [pr.pos, pr.rank])),
      concentration, firsts: own.filter((p) => p.round === 1).length,
    });
  }
  return { at, leagueId: league.id, n: rosterList.length, superflex: league.isSuperflex, teams, rosterOf, qbCut: market.positionCut("QB", 32, at) };
}

/** A trade from the side that decides: what it would get and what it would give. */
export interface Deal {
  leagueId: string;
  at: number;
  decider: number;
  proposer: number;
  gets: Asset[];
  gives: Asset[];
}

const sum = (xs: readonly number[]) => xs.reduce((s, v) => s + v, 0);
const rss = (xs: readonly number[]) => Math.sqrt(xs.reduce((s, v) => s + v * v, 0));
const top = (xs: readonly number[]) => (xs.length ? Math.max(...xs) : 0);

/** A package's value when the best piece counts for more: (Σ vᵏ)^(1/k); k = 1 is the plain sum. */
export const packageValue = (values: readonly number[], k: number): number =>
  values.length ? Math.pow(values.reduce((s, v) => s + Math.pow(Math.max(v, 0), k), 0), 1 / k) : 0;

/** What can be read off the trade and the two rosters (all from the decider's side; + = good for the decider). */
export function dealFeatures(deal: Deal, snap: Snap | null): Record<string, number> {
  const g = deal.gets.map((a) => a.value), v = deal.gives.map((a) => a.value);
  const sumGets = sum(g), sumGives = sum(v);
  const big = Math.max(sumGets, sumGives, 1);
  const rssGets = rss(g), rssGives = rss(v);
  const topGets = top(g), topGives = top(v);
  const out: Record<string, number> = {
    sumGets, sumGives,
    gapPct: (sumGets - sumGives) / big,
    rssGapPct: (rssGets - rssGives) / Math.max(rssGets, rssGives, 1),
    topGets, topGives,
    topRatio: topGives > 0 ? topGets / topGives : 0,
    bestToDecider: topGets > topGives ? 1 : 0,
    nGets: g.length, nGives: v.length, pieces: g.length + v.length,
    picksGets: deal.gets.filter((a) => a.kind === "pick").length,
    picksGives: deal.gives.filter((a) => a.kind === "pick").length,
    firstsGets: deal.gets.filter((a) => a.kind === "pick" && a.round === 1).length,
    firstsGives: deal.gives.filter((a) => a.kind === "pick" && a.round === 1).length,
    vetsGets: deal.gets.filter(isVet).length, vetsGives: deal.gives.filter(isVet).length,
    youngGets: deal.gets.filter(isYoung).length, youngGives: deal.gives.filter(isYoung).length,
    redraftNet: sum(deal.gets.map((a) => a.redraft)) - sum(deal.gives.map((a) => a.redraft)),
    lowPiece: [...g, ...v].some((x) => x > 0 && x < LOW_VALUE_FLOOR) ? 1 : 0,
  };
  const team = snap?.teams.get(deal.decider);
  if (snap && team) {
    const mine = deal.gives.filter((a) => a.kind === "player");
    const ranks = mine.map((a) => team.players.findIndex((p) => p.id === a.id) + 1).filter((r) => r > 0);
    out.onRoster = mine.length ? ranks.length / mine.length : 1;
    out.askBestRank = ranks.length ? Math.min(...ranks) : 0;
    out.askTop3Count = ranks.filter((r) => r <= 3).length;
    out.askTop8Count = ranks.filter((r) => r <= 8).length;
    out.askShare = sumGives / Math.max(1, team.playerValue + team.pickValue);
    out.askYoungCore = mine.some((a) => {
      const r = team.players.findIndex((p) => p.id === a.id) + 1;
      return r > 0 && r <= 8 && a.age > 0 && a.age <= 24;
    }) ? 1 : 0;
    const weakCut = Math.ceil(snap.n * 0.6), strongCut = Math.ceil(snap.n * 0.3);
    out.getsAtWeak = deal.gets.filter((a) => a.kind === "player" && a.value >= 1500 && (team.posRank[a.position] ?? 0) >= weakCut).length;
    out.getsAtStrong = deal.gets.filter((a) => a.kind === "player" && a.value >= 2000 && (team.posRank[a.position] ?? 99) <= strongCut).length;
    out.givesFromStrong = deal.gives.filter((a) => a.kind === "player" && a.value >= 2000 && (team.posRank[a.position] ?? 99) <= strongCut).length;
    out.givesFromWeak = deal.gives.filter((a) => a.kind === "player" && a.value >= 1500 && (team.posRank[a.position] ?? 0) >= weakCut).length;
    out.dynRank = team.profile?.dynRank ?? 0;
    out.redRank = team.profile?.redRank ?? 0;
    out.hasOdds = team.odds ? 1 : 0;
    out.playoffOdds = team.odds?.playoff ?? -1;
    out.titleOdds = team.odds?.title ?? -1;
    out.seller = team.cls.isSeller ? 1 : 0;
    out.buyer = team.cls.isBuyer ? 1 : 0;
    out.firstsOwned = team.firsts;
    const qbs = team.players.filter((p) => p.position === "QB" && p.value >= snap.qbCut).length;
    out.capableQbs = qbs;
    out.getsQb = deal.gets.filter((a) => a.position === "QB").length;
    out.givesQb = deal.gives.filter((a) => a.position === "QB").length;
  }
  return out;
}

// ── Today's Finder terms, on this trade ──────────────────────

export interface TermInputs {
  deal: Deal;
  snap: Snap;
  /** Trades the decider made in this league in the 30 days before the offer. */
  tradeCount30d: number;
}

/** oppDirectionScore (finderPipeline.ts), with its parts. Injury emergency fills and the cheap-starter QB
 *  exemption need that day's injury report and depth chart, so they're left out. */
export function oppDirectionTerms({ deal, snap }: TermInputs): Record<string, number> {
  const team = snap.teams.get(deal.decider);
  if (!team) return { oppDirectionScore: 0 };
  const cls = team.cls;
  const getsPlayers = deal.gets.filter((a) => a.kind === "player");
  const getsPicks = deal.gets.filter((a) => a.kind === "pick");
  const givesPlayers = deal.gives.filter((a) => a.kind === "player");
  const givesPicks = deal.gives.filter((a) => a.kind === "pick");
  const getsRedraft = sum(getsPlayers.map((a) => a.redraft)), givesRedraft = sum(givesPlayers.map((a) => a.redraft));
  const getsYoung = getsPlayers.filter(isYoung).length, getsVets = getsPlayers.filter(isVet).length;
  const givesVets = givesPlayers.filter(isVet).length, givesYoung = givesPlayers.filter(isYoung).length;
  const givesNonProducers = givesPlayers.filter((a) => isNonProducer({ value: a.value }, a.redraft)).length;
  const winNowGivesEasily = givesPicks.length * 3 + givesNonProducers * 4;
  const byRound = (list: Asset[], a: number, b: number, c: number) =>
    list.reduce((s, p) => s + (p.round === 1 ? a : p.round === 2 ? b : c), 0);

  let direction = 0;
  if (cls.isHopeless) {
    direction += byRound(getsPicks, 16, 10, 6) + getsYoung * 9 - getsVets * 10 + givesVets * 8 - byRound(givesPicks, 12, 8, 4) - givesYoung * 8;
    if (getsVets > 0 && getsPicks.length === 0 && getsYoung === 0) direction -= 12;
  } else if (cls.isRebuild) {
    direction += byRound(getsPicks, 12, 7, 4) + getsYoung * 7 - getsVets * 7 + givesVets * 5 - byRound(givesPicks, 8, 5, 2) - givesYoung * 5;
    if (getsVets > 0 && getsPicks.length === 0 && getsYoung === 0) direction -= 9;
  } else if (cls.isElite) {
    direction += Math.min((getsRedraft - givesRedraft) / 40, 12) - byRound(getsPicks, 12, 8, 5) + winNowGivesEasily + getsVets * 5 - getsYoung * 6;
    if (getsPlayers.length === 0 && getsPicks.length > 0) direction -= 14;
  } else if (cls.isContender) {
    direction += Math.min((getsRedraft - givesRedraft) / 50, 8) - byRound(getsPicks, 8, 5, 3) + winNowGivesEasily - getsYoung * 3 + getsVets * 4;
    if (getsPlayers.length === 0 && getsPicks.length > 0) direction -= 10;
  } else if (cls.isFading) {
    direction += Math.min((getsRedraft - givesRedraft) / 55, 6) - byRound(getsPicks, 6, 4, 2) + getsVets * 2 - givesVets * 3;
  } else {
    direction += Math.min((getsRedraft - givesRedraft) / 70, 4) - byRound(getsPicks, 4, 2, 1) + getsYoung * 2;
  }
  if (givesPicks.length === 0 && (cls.isRebuild || cls.isHopeless)) direction += 3;

  let need = 0;
  const ranks = team.profile?.positionRanks ?? [];
  if (ranks.length > 0) {
    const weak = new Set(ranks.filter((pr) => pr.rank >= Math.ceil(snap.n * 0.6)).map((pr) => pr.pos));
    const strong = new Set(ranks.filter((pr) => pr.rank <= Math.ceil(snap.n * 0.3)).map((pr) => pr.pos));
    for (const p of getsPlayers) {
      if (!weak.has(p.position) || p.value < 1500) continue;
      const conc = team.concentration[p.position] ?? 0;
      need += 7 + (conc > 0.65 ? 4 : conc > 0.5 ? 2 : 0);
    }
    need -= getsPlayers.filter((p) => strong.has(p.position) && p.value >= 2000).length * 3;
    need -= givesPlayers.filter((p) => strong.has(p.position) && p.value >= 2000).length * 4;
  }

  let qbDemand = 0;
  if (snap.superflex && ranks.length > 0) {
    const qbRank = ranks.find((pr) => pr.pos === "QB")?.rank ?? snap.n;
    if (qbRank >= Math.ceil(snap.n * 0.5)) {
      if (getsPlayers.some((p) => p.position === "QB")) qbDemand += 9;
      if (givesPlayers.some((p) => p.position === "QB")) qbDemand -= 8;
    }
  }

  let qbDepth = 0;
  {
    const qbValues = team.players.filter((p) => p.position === "QB" && p.value > 0).map((p) => p.value).sort((a, b) => b - a);
    const slots = snap.superflex ? 2 : 1;
    const factor = Math.min(1, top(deal.gives.map((a) => a.value)) / 2500);
    const qbsIn = getsPlayers.filter((p) => p.position === "QB");
    const qbsBack = givesPlayers.filter((p) => p.position === "QB").length;
    if (qbsIn.length > qbsBack) {
      for (const qb of qbsIn) {
        const above = qbValues.filter((x) => x > qb.value).length;
        if (above >= slots) qbDepth -= Math.round(qb.value * 0.5 * (above - slots + 1) * factor);
      }
    }
  }

  return {
    oppDirection: direction, oppNeed: need, oppQbDemand: qbDemand, oppQbDepth: qbDepth,
    oppDirectionScore: Math.round((direction + need + qbDemand + qbDepth) * 1.25),
  };
}

/** The user's side of the fair mark, the way the pipeline decides it. */
function userSide(team: TeamSnap | undefined): TradeSide {
  if (!team) return "neutral";
  const odds = team.odds?.playoff ?? 50;
  const hasSim = !!team.odds;
  const stockpiled = (team.profile?.dynRank ?? 99) <= Math.ceil((team.profile?.n ?? 12) * 0.33) && team.firsts >= 5;
  const tanking = hasSim && odds < 50 && !stockpiled;
  const push = ["Elite", "True Contender"].includes(team.bucket) && odds >= 70;
  const winNow = !tanking && (push || CONTENDER_BUCKETS.includes(team.bucket) || (odds >= 50 && !SELLER_BUCKETS.includes(team.bucket)));
  return winNow ? "winNow" : tanking || SELLER_BUCKETS.includes(team.bucket) ? "rebuild" : "neutral";
}

/** Every acceptance-side term that can be rebuilt for a past offer, plus the gates. The "user" of the
 *  pipeline is the proposer here. */
export function finderTerms(input: TermInputs): Record<string, number> {
  const { deal, snap, tradeCount30d } = input;
  const dir = oppDirectionTerms(input);
  const decider = snap.teams.get(deal.decider), proposer = snap.teams.get(deal.proposer);
  // From the proposer's side: it gives what the decider gets.
  const giveVals = deal.gets.map((a) => a.value), recvVals = deal.gives.map((a) => a.value);
  const total = giveVals.length + recvVals.length;
  const formatBonus = total === 2 ? 12 : total === 3 ? 9 : giveVals.length === 2 && recvVals.length === 2 ? 7 : total === 4 ? -2 : total === 5 ? -10 : -18;

  const pickParams = (picks: Asset[]) => {
    if (picks.length === 0) return { threshold: 0.78, scale: 1.0 };
    const best = Math.min(...picks.map((p) => Number(p.round)));
    return best === 1 ? { threshold: 0.78, scale: 1.0 } : best === 2 ? { threshold: 0.83, scale: 0.75 }
      : best === 3 ? { threshold: 0.87, scale: 1.0 } : { threshold: 0.91, scale: 1.5 };
  };
  let starPremium = 0;
  if (giveVals.length && recvVals.length) {
    const topGive = top(giveVals), topRecv = top(recvVals);
    const rp = pickParams(deal.gives.filter((a) => a.kind === "pick")), gp = pickParams(deal.gets.filter((a) => a.kind === "pick"));
    if (topGive >= 2000 && recvVals.length >= 2 && topRecv / topGive < rp.threshold) {
      starPremium -= Math.round(rp.scale * Math.min((rp.threshold - topRecv / topGive) / 0.25, 1) * 22);
    }
    if (topRecv >= 2000 && giveVals.length >= 2 && topGive / topRecv < gp.threshold) {
      starPremium -= Math.round(gp.scale * Math.min((gp.threshold - topGive / topRecv) / 0.25, 1) * 22);
    }
  }

  const star = computeStarDiscounts(giveVals, recvVals);
  const giveAdj = Math.max(0, sum(giveVals) + star.onGive), recvAdj = Math.max(0, sum(recvVals) + star.onReceive);
  const oppSide: TradeSide = decider && (decider.cls.isElite || decider.cls.isContender) ? "winNow"
    : decider && (decider.cls.isRebuild || decider.cls.isHopeless) ? "rebuild" : "neutral";
  const fairness = computeTradeFairness({
    net: recvAdj - giveAdj, giveTotal: giveAdj, receiveTotal: recvAdj,
    redraftGive: sum(deal.gets.filter((a) => a.kind === "player").map((a) => a.redraft)),
    redraftReceive: sum(deal.gives.filter((a) => a.kind === "player").map((a) => a.redraft)),
    user: userSide(proposer), opp: oppSide,
  });

  const fit = getTradePartnerFit({ myProfile: proposer?.profile, oppProfile: decider?.profile, tradeCount30d });
  const partnerFit = fit.fitScore * 0.65 + Math.min(tradeCount30d, 3) * 1.5;
  // Its two halves apart: the roster match (positions, buyer vs seller, picks to deal) and the recent-trades count.
  const partnerFitRoster = getTradePartnerFit({ myProfile: proposer?.profile, oppProfile: decider?.profile, tradeCount30d: 0 }).fitScore * 0.65;

  const band = [...deal.gets, ...deal.gives].filter((a) => a.kind === "player" && a.value >= LOW_VALUE_FLOOR && a.value < MID_VALUE_CEILING).length;
  const midValuePenalty = -Math.min(8, band * 4);

  // Gates. oppDirOk: a hopeless team handed a 1st plus only vets; a buyer asked for players for picks only.
  const getsPlayers = deal.gets.filter((a) => a.kind === "player"), getsPicks = deal.gets.filter((a) => a.kind === "pick");
  const givesPlayers = deal.gives.filter((a) => a.kind === "player"), givesPicks = deal.gives.filter((a) => a.kind === "pick");
  let oppDirOk = 1;
  if (decider?.cls.isHopeless && getsPicks.some((p) => p.round === 1) && getsPlayers.length > 0 && getsPlayers.every(isVet)
      && givesPicks.length === 0 && givesPlayers.filter(isYoung).length === 0) oppDirOk = 0;
  if (decider && (decider.cls.isElite || decider.cls.isContender) && givesPlayers.length > 0 && getsPlayers.length === 0 && givesPicks.length === 0) oppDirOk = 0;

  let balancerOk = 1;
  const playerVals = (list: Asset[]) => list.filter((a) => a.kind === "player").map((a) => a.value);
  for (const [side, other, flip] of [[deal.gets, deal.gives, false], [deal.gives, deal.gets, true]] as Array<[Asset[], Asset[], boolean]>) {
    const ps = playerVals(side);
    if (ps.length < 2) continue;
    side.forEach((a, i) => {
      if (a.kind !== "player" || a.value >= LOW_VALUE_FLOOR) return;
      const rest = side.filter((_, j) => j !== i).map((x) => x.value), oth = other.map((x) => x.value);
      if (!(flip ? isBalanced(oth, rest) : isBalanced(rest, oth))) balancerOk = 0;
    });
  }

  return {
    ...dir,
    formatBonus, starPremium,
    fairnessScore: fairnessScore(fairness), fairGap: fairness.gap, fairNetPct: fairness.netPct,
    fairEnough: isFairEnough(fairness) ? 1 : 0,
    partnerFit, partnerFitRoster, partnerRecentTrades: partnerFit - partnerFitRoster, midValuePenalty,
    balanced: isBalanced(giveVals, recvVals) ? 1 : 0,
    oppDirOk, balancerOk,
    acceptFloorOk: dir.oppDirectionScore >= -10 ? 1 : 0,
    proposerWinNow: userSide(proposer) === "winNow" ? 1 : 0,
    proposerRebuild: userSide(proposer) === "rebuild" ? 1 : 0,
    userWindowOk: userSide(proposer) === "winNow" || !givesPlayers.some(isVet) ? 1 : 0,
  };
}

/** How many trades a roster completed in a league in the days before a date, leaving out any with `notWith`
 *  (an accepted offer logged after the fact must not count as the owner's own earlier activity). */
export function tradesBefore(
  league: LeagueHistory, tradeTimes: ReadonlyMap<string, Array<{ at: number; rosters: number[] }>>,
  rosterId: number, at: number, days: number, notWith?: number,
): number {
  return (tradeTimes.get(league.id) ?? []).filter((t) => t.at < at && t.at >= at - days * DAY && t.rosters.includes(rosterId)
    && (notWith == null || !t.rosters.includes(notWith))).length;
}
