"use client";
import { memo, useEffect, useState } from "react";
import {
  getProjectionKickoffAt,
  computeSuggestedLineup,
  isGameStartedState,
  getProjectionVolatility,
  getOpponentProjectedScore,
  getLineupRange,
  getMatchupLean,
  resolveGameState,
  getLineupAvailabilityChecks,
  getLatePivotRisks,
  getLineupSlotEligiblePositions,
  getFlexSlotMoves,
  isFlexSlot,
  lineupSlotLabel,
  getEarlyLockDay,
  formatDayTime,
  gameFractionRemaining,
  isInjuryExcludedFromLineup,
  projectionScoringKey,
  DEFAULT_SCORING,
  type LineupAvailability,
  type InjuryNewsFlag,
} from "../../lib/helpers";
import { liveChance } from "../../lib/projections/lineupChance";
import { bestWinLineup, drawsRange, playedRange, remainingDraws, winChance, type DrawRange } from "../../lib/projections/lineupSim";
import type { LineupProjections } from "../../app/hooks/useLineupProjections";
import ProjectionSourceToggle from "../shared/ProjectionSourceToggle";
import { useLeague } from "../../lib/LeagueContext";
import { useValues } from "../../lib/ValuesContext";
import { useMyRoster } from "../../lib/RosterContext";
import { sleeperApi } from "../../lib/sleeperApi";
import type { ProjectionRow, SleeperNFLState, SleeperPlayer, SleeperMatchup, TeamGameState } from "../../lib/types";

interface StartersTabProps {
  projectionData: ProjectionRow[];
  nflState: SleeperNFLState | null;
  /** Real per-team NFL game state (see useNflSchedule), keyed by team
   *  abbreviation — used to lock the Lineup Coach's swap-in candidates once
   *  their game has actually started, since projection sources don't
   *  reliably populate per-player kickoff timestamps. */
  scheduleByTeam: Record<string, TeamGameState>;
  /** ESPN-fresh statuses, this week's ESPN news reads, and the user's own
   *  Out/In calls (built in useAppState — the League Overview dot reads the
   *  same object, so the two can't disagree). */
  availability: LineupAvailability;
  /** Stage 12: consensus or the model (the toggle; with the model, `projectionData` holds its rows and the week's
   *  simulated games give real ranges and the win chance). */
  lineupProjections: LineupProjections;
}

/** A model-mode "best win chance" lineup is offered only when it beats the most-points one by this much. */
const MIN_WIN_GAIN = 0.01;
const pct = (x: number) => `${Math.round(100 * x)}%`;

const DAY_LETTER = { Wed: "W", Thu: "T", Fri: "F", Sat: "S" } as const;

const NEWS_LEAN_LABEL: Record<InjuryNewsFlag["lean"], string> = {
  "likely-out": "Likely out",
  uncertain: "Uncertain",
  "likely-in": "Likely plays",
};
const NEWS_LEAN_CLASSES: Record<InjuryNewsFlag["lean"], string> = {
  "likely-out": "text-red-300 bg-red-500/10 border-red-800",
  uncertain: "text-amber-300 bg-amber-500/10 border-amber-800",
  "likely-in": "text-emerald-300 bg-emerald-500/10 border-emerald-800",
};

function StartersTab({ projectionData, nflState, scheduleByTeam, availability, lineupProjections: lp }: StartersTabProps) {
  // ESPN's fresher injury statuses over Sleeper's up-to-24h-old map.
  const players = availability.players;
  const { news, overrides, setOverride } = availability;
  const { selectedLeague, users } = useLeague();
  const { myRoster: roster } = useMyRoster();
  const { leagueAdjustedRedraftValues: redraftValues } = useValues();

  // "Lean Volatile" toggle: swaps the Suggested Lineup's slot-fill criterion
  // from median consensus to ceiling, so the user can preview a higher-
  // variance lineup when the matchup read below says they're an underdog.
  // With the model (stage 12) the same switch reads "Best win chance": the
  // lineup with the best chance to beat this week's opponent on the
  // simulated games.
  const [leanVolatile, setLeanVolatile] = useState(false);
  // Tagged with the request it answers so a switch to a different league/week
  // while a fetch is in flight can't have the OLD league's opponent flash up
  // once that stale call resolves — derived `oppMatchup` below only trusts a
  // result whose tag still matches the current inputs. `mine` (stage 12): the
  // user's own matchup row, whose points so far the model's win chance reads.
  const [oppMatchupResult, setOppMatchupResult] = useState<{ key: string; matchup: SleeperMatchup | null; mine: SleeperMatchup | null } | null>(null);

  const week = nflState?.week;
  const isInSeason = nflState?.season_type === "regular";
  const leagueId = selectedLeague?.league_id;
  const rosterId = roster?.roster_id;
  const matchupRequestKey = isInSeason && leagueId && week && rosterId != null
    ? `${leagueId}:${week}:${rosterId}`
    : null;

  // This week's opponent, for the "favored by X / underdog by X" matchup
  // read below. Self-contained (not the Gameday Hub's gamedayMatchups state,
  // which is scoped to whatever week that tab is viewing) so this tab's data
  // can't be clobbered by — or silently stale relative to — a different week
  // picked elsewhere.
  useEffect(() => {
    if (!matchupRequestKey || !leagueId || !week || rosterId == null) return;
    let cancelled = false;
    sleeperApi.getLeagueMatchups(leagueId, week)
      .then((matchups) => {
        if (cancelled) return;
        const mine = (matchups || []).find((m) => Number(m.roster_id) === Number(rosterId));
        const opp = mine?.matchup_id
          ? (matchups || []).find(
              (m) => m.matchup_id === mine.matchup_id && Number(m.roster_id) !== Number(rosterId)
            ) ?? null
          : null;
        setOppMatchupResult({ key: matchupRequestKey, matchup: opp, mine: mine ?? null });
      })
      .catch(() => { if (!cancelled) setOppMatchupResult({ key: matchupRequestKey, matchup: null, mine: null }); });
    return () => { cancelled = true; };
  }, [matchupRequestKey, leagueId, week, rosterId]);

  const oppMatchup = oppMatchupResult?.key === matchupRequestKey ? oppMatchupResult.matchup : null;
  const myMatchup = oppMatchupResult?.key === matchupRequestKey ? oppMatchupResult.mine : null;

  if (!selectedLeague || !roster) return (
    <p className="text-sm text-slate-500">Select a league from Rosters &amp; Rules first.</p>
  );

  const projectionBySleeperId = new Map(
    projectionData.map((row) => [String(row.sleeperId), row])
  );
  const hasKickoffData = projectionData.some((row) => getProjectionKickoffAt(row));

  // The model (stage 12): `projectionData` holds its rows, each his line given he plays (in this league's scoring);
  // the coach ranks and shows expected points = line × his chance to play.
  const modelOn = isInSeason && lp.active === "model";
  const chanceOf = (id: string) => {
    const proj = projectionBySleeperId.get(String(id));
    return proj?.model ? liveChance(proj.model, lp.chanceAt) : 1;
  };
  const playerScore = (id: string) => {
    if (isInSeason) {
      const proj = projectionBySleeperId.get(String(id));
      if (!proj) return 0;
      return proj.model ? Math.round(proj.fpts * liveChance(proj.model, lp.chanceAt) * 10) / 10 : proj.fpts;
    }
    return redraftValues[id] ?? 0;
  };

  const playerKickoffAt = (id: string) => {
    if (!isInSeason) return null;
    const proj = projectionBySleeperId.get(String(id));
    return proj ? getProjectionKickoffAt(proj) : null;
  };

  // Real game-state check (Live/Final vs Upcoming) for the Lineup Coach's
  // lock-out rule — mirrors Gameday Hub's resolveGameState, falling back to
  // the same kickoff-timestamp heuristic only when a team is missing from
  // scheduleByTeam (the ESPN scoreboard fetch hasn't loaded). A team missing
  // from a full scoreboard is on bye ("No game"), which never locks.
  const playerGameState = (id: string) =>
    resolveGameState(players[id]?.team, scheduleByTeam, playerKickoffAt(id)).state;
  const playerIsLocked = (id: string) => isInSeason && isGameStartedState(playerGameState(id));
  const playerIsOnBye = (id: string) => isInSeason && playerGameState(id) === "No game";

  // Only meaningful in-season, where projectionData carries each active
  // source's own fpts — offseason redraft values have no per-source spread.
  const playerVolatility = (id: string) => {
    if (!isInSeason) return null;
    return getProjectionVolatility(projectionBySleeperId.get(String(id)));
  };

  // Falls back to the consensus score for a player without enough source
  // spread to have a real ceiling — same fallback getLineupRange uses.
  const playerCeiling = (id: string) => playerVolatility(id)?.ceiling ?? playerScore(id);

  // What the slot-fill loop below sorts candidates by: consensus score
  // normally, ceiling when the user has toggled "Lean Volatile" — the
  // DISPLAYED score for whoever gets picked always stays consensus (below),
  // so the two modes stay directly comparable point-for-point.
  const playerRankScore = (id: string) => (isInSeason && leanVolatile ? playerCeiling(id) : playerScore(id));

  const positions: string[] = selectedLeague.roster_positions?.filter((p: string) => !["BN","IR","TAXI"].includes(p)) ?? [];
  const myPlayerIds: string[] = roster.players ?? [];
  const taxiIds = new Set<string>((roster.taxi ?? []).map((id) => String(id)));
  const eligiblePlayerIds = myPlayerIds.filter((id) => !taxiIds.has(String(id)));

  // Out/In calls and ESPN news reads only mean anything for a real week.
  const { isExcludedFn, isRiskFn, isUnavailableFn } = getLineupAvailabilityChecks(availability);

  // Real kickoff from the schedule (projection timestamps are unreliable).
  const scheduledKickoff = (id: string) =>
    resolveGameState(players[id]?.team, scheduleByTeam, playerKickoffAt(id)).kickoffAt;
  // Same as the League Overview dot / To-Do run: schedule kickoffs, so the coach's FLEX shuffle
  // knows who plays first.
  const hasScheduleKickoffs = isInSeason && (Object.keys(scheduleByTeam).length > 0 || hasKickoffData);

  const coachInput = {
    rosterPositions: positions,
    starters: roster.starters,
    playerIds: eligiblePlayerIds,
    players,
    scoreFn: playerScore,
    rankScoreFn: modelOn ? playerScore : playerRankScore,
    kickoffFn: isInSeason ? scheduledKickoff : playerKickoffAt,
    hasKickoffData: hasScheduleKickoffs,
    isLockedFn: playerIsLocked,
    isExcludedFn: isInSeason ? isExcludedFn : undefined,
    isByeFn: playerIsOnBye,
  };
  const mostPoints = computeSuggestedLineup(coachInput);

  // ── The model's simulated games (stage 12): real ranges and the win chance ──
  // Each player's points in every simulated game as this lineup would count them: his game ahead → his own draws
  // scaled to his expected points (0 when the coach treats him as out); under way → his points so far + what's left,
  // the spread narrowing as it runs out; over → his points. Draws line up by simulated game across both rosters.
  const draws = modelOn ? lp.draws : null;
  const leagueScoring = selectedLeague.scoring_settings ?? DEFAULT_SCORING;
  const scoringKey = projectionScoringKey(leagueScoring);
  const sims = draws?.sims ?? 0;
  const drawSetOf = (id: string) => (draws ? draws.points(id, leagueScoring, scoringKey) : null);
  const simCache = new Map<string, Float32Array>();
  const simPoints = (id: string, actual: number): Float32Array => {
    const key = `${id}|${actual}`;
    const hit = simCache.get(key);
    if (hit) return hit;
    const state = playerGameState(id);
    let out: Float32Array;
    if (state === "No game") out = new Float32Array(sims);
    else if (state === "Final") out = new Float32Array(sims).fill(actual);
    else if (state === "Live") {
      const f = gameFractionRemaining(scheduleByTeam[players[id]?.team ?? ""]) ?? 0.5;
      const line = projectionBySleeperId.get(id)?.fpts ?? 0;
      out = remainingDraws(drawSetOf(id), Math.max(line * f, 0), f, sims);
      for (let s = 0; s < out.length; s++) out[s] += actual;
    } else {
      const p = players[id];
      const out0 = p && (isInjuryExcludedFromLineup(p) || isExcludedFn(id));
      out = out0 ? new Float32Array(sims) : remainingDraws(drawSetOf(id), playerScore(id), 1, sims);
    }
    simCache.set(key, out);
    return out;
  };
  const myActual = (id: string) => Number(myMatchup?.players_points?.[id] ?? 0);
  const oppActual = (id: string) => Number(oppMatchup?.players_points?.[id] ?? 0);
  const sumDraws = (ids: readonly string[], actualOf: (id: string) => number) => {
    const total = new Float32Array(sims);
    for (const id of ids) {
      const d = simPoints(id, actualOf(id));
      for (let s = 0; s < sims; s++) total[s] += d[s];
    }
    return total;
  };
  const oppStarterIds = (oppMatchup?.starters ?? []).map(String).filter((id) => id && id !== "0");
  const oppDraws = draws && oppMatchup ? sumDraws(oppStarterIds, oppActual) : null;
  const lineupIds = (rows: { player: SleeperPlayer | null }[]) => rows.map((r) => r.player?.player_id).filter((id): id is string => !!id);

  // The lineup with the best chance to win: one-player changes from the most-points lineup on the same simulated
  // games, starters whose game has kicked off staying put, nobody the coach treats as out or on bye coming in.
  const winSearch = (() => {
    if (!draws || !oppDraws) return null;
    const isPinned = (id: string | undefined) => !!id && roster.starters?.includes(id) && playerIsLocked(id);
    const open = mostPoints.lineup.map((r, i) => ({ r, i })).filter(({ r }) => !isPinned(r.player?.player_id));
    const fixed = sumDraws(mostPoints.lineup.filter((r) => isPinned(r.player?.player_id)).map((r) => r.player!.player_id), myActual);
    const candidates = eligiblePlayerIds
      .filter((id) => players[id] && !playerIsLocked(id) && !playerIsOnBye(id) && !isInjuryExcludedFromLineup(players[id]) && !isExcludedFn(id))
      .map((id) => ({ id, position: players[id].position }));
    for (const { r } of open) if (r.player && !candidates.some((c) => c.id === r.player!.player_id)) candidates.push({ id: r.player.player_id, position: r.player.position });
    return bestWinLineup({
      slots: open.map(({ r }) => r.slot), start: open.map(({ r }) => r.player?.player_id ?? null), candidates,
      drawsOf: (id) => simPoints(id, myActual(id)), fixed, opp: oppDraws,
    });
  })();
  const winSet = winSearch && winSearch.win - winSearch.startWin >= MIN_WIN_GAIN ? new Set(winSearch.ids.filter((x): x is string => !!x)) : null;
  const winMode = modelOn && leanVolatile && !!winSet;
  const coach = winMode
    ? computeSuggestedLineup({ ...coachInput, rankScoreFn: (id: string) => (winSet!.has(id) ? 10_000 : 0) + playerScore(id) })
    : mostPoints;
  const { lineup, swaps, currentLineupScore, suggestedLineupScore } = coach;
  const lineupDraws = draws ? sumDraws(lineupIds(lineup), myActual) : null;
  const lineupRange: DrawRange | null = lineupDraws ? drawsRange(lineupDraws) : null;
  const currentDraws = draws ? sumDraws(lineupIds(coach.currentStarterRows), myActual) : null;
  const winNow = lineupDraws && oppDraws ? winChance(lineupDraws, oppDraws) : null;
  const winCurrent = currentDraws && oppDraws ? winChance(currentDraws, oppDraws) : null;
  const oppMean = oppDraws ? drawsRange(oppDraws).mean : null;
  // His bust – boom given he plays, in this league's scoring (the hub's range).
  const playerRange = (id: string) => {
    const set = drawSetOf(id);
    return set ? playedRange(set) : null;
  };
  const lineupDelta = suggestedLineupScore - currentLineupScore;

  // A Thursday/Friday/Saturday starter sitting in FLEX: the flex locks with him at kickoff. Same
  // moves the To-Do hub lists (lineupStatus.ts).
  const earlyLockDayOf = (id: string) => {
    if (!isInSeason || playerIsLocked(id)) return null;
    const kickoffAt = scheduledKickoff(id);
    return kickoffAt == null ? null : getEarlyLockDay(kickoffAt);
  };
  const flexMoves = hasScheduleKickoffs ? getFlexSlotMoves(coach, (id) => earlyLockDayOf(id) != null) : [];

  // Questionable-type starters whose inactive call is still to come, with the
  // bench players who'd still be swappable when it lands.
  const pivotRisks = isInSeason
    ? getLatePivotRisks({
        lineup,
        playerIds: eligiblePlayerIds,
        players,
        scoreFn: playerScore,
        kickoffFn: scheduledKickoff,
        isRiskFn,
        isUnavailableFn,
      })
    : [];

  // Rostered players with something to say this week: an ESPN news read or
  // the user's own call. Starters first, then by projection.
  const rosterIdSet = new Set(eligiblePlayerIds);
  const availabilityIds = isInSeason
    ? Array.from(new Set([...Object.keys(news), ...Object.keys(overrides)]))
        .filter((id) => rosterIdSet.has(id) && players[id])
        .sort((a, b) => playerScore(b) - playerScore(a))
    : [];

  const startingIds = new Set(
    lineup.map((r) => r.player?.player_id).filter((id): id is string => !!id)
  );
  const benchPlayers = myPlayerIds
    .filter((id) => !startingIds.has(id) && !taxiIds.has(String(id)))
    .map((id) => players[id])
    .filter((p): p is SleeperPlayer => !!p)
    .sort((a, b) => playerScore(b.player_id) - playerScore(a.player_id));

  const taxiPlayers = myPlayerIds
    .filter((id) => taxiIds.has(String(id)))
    .map((id) => players[id])
    .filter((p): p is SleeperPlayer => !!p)
    .sort((a, b) => playerScore(b.player_id) - playerScore(a.player_id));

  // Why a replaced starter shouldn't play, when it's about availability.
  const availabilityReason = (current: SleeperPlayer | null) => {
    if (!current) return null;
    const id = current.player_id;
    if (playerIsOnBye(id)) return `${current.full_name} is on bye`;
    if (overrides[id] === "OUT") return `${current.full_name} is marked out this week`;
    const tag = String(current.injury_status || current.status || "");
    if (/\bout\b|\bir\b|doubtful|inactive|suspended/i.test(tag)) return `${current.full_name} is ${tag.toLowerCase()}`;
    if (overrides[id] !== "IN" && news[id]?.lean === "likely-out") return `ESPN news: ${current.full_name} is unlikely to play`;
    return null;
  };

  // The model's chance to play, when it's short of sure (his line if he plays alongside).
  const chanceReason = (p: SleeperPlayer | null) => {
    if (!modelOn || !p) return null;
    const c = chanceOf(p.player_id);
    const line = projectionBySleeperId.get(p.player_id)?.fpts;
    return c < 0.97 && line != null ? `${p.full_name} plays ${pct(c)} (${line.toFixed(1)} if he plays)` : null;
  };

  const lineupCoachNotes = swaps.map(({ slot, suggested, current, delta }) => {
    const volatility = playerVolatility(suggested.player_id);
    const reasonParts = [
      winMode && delta <= 0
        ? "Fewer expected points, a better chance to win this matchup"
        : delta > 0
        ? `${isInSeason ? (modelOn ? "Expected points improve" : "Projection improves") : "Redraft score improves"} by ${delta.toFixed(1)}`
        : `${isInSeason ? "Projection" : "Redraft score"} is safer for this slot`,
      availabilityReason(current),
      chanceReason(current),
      chanceReason(suggested),
      volatility?.level === "volatile"
        ? `wide range across sources (${volatility.floor.toFixed(1)}–${volatility.ceiling.toFixed(1)})`
        : null,
      isFlexSlot(slot)
        ? `${suggested.full_name} is the strongest remaining ${slot === "SUPER_FLEX" ? "flex-eligible" : "flex"} fit`
        : `${suggested.full_name} grades best at ${lineupSlotLabel(slot)}`,
    ].filter(Boolean);
    return { slot, suggested, current, delta, reason: reasonParts.join(" • ") };
  });

  // Floor/ceiling range for the suggested lineup as shown — reflects
  // whichever slot-fill mode (balanced/volatile) is currently active.
  // With the model the simulated games give the real one (lineupRange above).
  const suggestedRange = isInSeason && !modelOn
    ? getLineupRange(
        lineup.map((row) => (row.player ? projectionBySleeperId.get(row.player.player_id) ?? null : null))
      )
    : null;

  const oppName = oppMatchup ? (users[String(oppMatchup.roster_id)] || `Team ${oppMatchup.roster_id}`) : null;
  const oppProjectedScore = isInSeason && oppMatchup
    ? modelOn ? oppMean : getOpponentProjectedScore(oppMatchup, projectionBySleeperId)
    : null;
  // With the model both sides read as expected finals (points so far + what's still to come), so a lineup whose games
  // are over doesn't read as 0 against an opponent's actual points.
  const matchupLean = oppProjectedScore != null
    ? getMatchupLean(modelOn && lineupRange ? lineupRange.mean : suggestedLineupScore, oppProjectedScore)
    : null;

  // User's framing: favored -> protect the lead (stick with balanced);
  // underdog -> a lineup that's still projected to lose doesn't help, so
  // leaning into variance is the justified play. Phrased against whichever
  // mode is currently active so it reads as live feedback, not a fixed tip.
  const matchupAdvice = (() => {
    if (!matchupLean) return null;
    if (matchupLean.lean === "neutral") return "Close matchup — either lineup is defensible.";
    if (matchupLean.lean === "favored") {
      return leanVolatile
        ? "You're favored — the balanced lineup may protect the lead better."
        : "Favored — the balanced lineup fits.";
    }
    return leanVolatile
      ? "Underdog — leaning volatile fits."
      : "Underdog — a volatile lineup could close the gap.";
  })();

  const renderStatusBadge = (status: string | null | undefined) => {
    const s = status ? String(status).toLowerCase() : "";
    if (/out|inactive|suspended|covid|nfi|pup|\bir\b/.test(s)) return <span className="text-[12px] font-semibold text-red-400 shrink-0">OUT</span>;
    if (s === "doubtful") return <span className="text-[12px] font-semibold text-orange-400 shrink-0">D</span>;
    if (s === "questionable") return <span className="text-[12px] font-semibold text-amber-400 shrink-0">Q</span>;
    return null;
  };

  // Only flags the extremes (wide or tight spread across sources) — a
  // player in between gets no badge, so most rows stay unmarked.
  // With the model: his chance to play when short of sure, his bust – boom
  // range given he plays, a call badge, or why the model has no line.
  const renderVolatilityBadge = (id: string) => {
    if (modelOn) return renderModelBadges(id);
    const v = playerVolatility(id);
    if (!v || v.level === "neutral") return null;
    const isVolatile = v.level === "volatile";
    return (
      <span
        title={`${v.sourceCount}-source range: ${v.floor.toFixed(1)}–${v.ceiling.toFixed(1)}`}
        className={`text-[12px] font-semibold px-1 rounded shrink-0 ${
          isVolatile ? "text-amber-400 bg-amber-500/10" : "text-sky-400 bg-sky-500/10"
        }`}
      >
        {isVolatile ? "VOLATILE" : "SAFE"}
      </span>
    );
  };

  const renderModelBadges = (id: string) => {
    const proj = projectionBySleeperId.get(id);
    const p = players[id];
    if (!proj) {
      // Only while his game is ahead: once it kicks off his points come from the matchup, not a projection.
      if (!p || !["QB", "RB", "WR", "TE"].includes(p.position) || playerGameState(id) !== "Upcoming") return null;
      const why = lp.modelWeek?.ruledOut.get(id);
      return (
        <span title={why ? `The model has him out: ${why}` : "Not on the model's list this week, so it counts him as 0"}
          className="text-[12px] font-semibold px-1 rounded border border-slate-700 text-slate-400 shrink-0">
          {why ? "OUT (model)" : "no line"}
        </span>
      );
    }
    const c = chanceOf(id);
    const r = playerRange(id);
    return (
      <>
        {proj.model?.call && (
          <span title={`Your call in the Projections Hub: ${proj.model.call}`} className="text-[12px] font-semibold px-1 rounded border border-violet-800 text-violet-300 shrink-0">
            CALL
          </span>
        )}
        {c < 0.97 && (
          <span title={`Plays ${pct(c)} of the time (the model's chance to play); ${proj.fpts.toFixed(1)} if he plays, shown as ${(proj.fpts * c).toFixed(1)} expected`}
            className={`text-[12px] font-semibold tabular-nums shrink-0 ${c < 0.5 ? "text-rose-400" : c < 0.8 ? "text-amber-400" : "text-slate-400"}`}>
            {pct(c)}
          </span>
        )}
        {r && (
          <span title={`If he plays: bust ${r.p20.toFixed(1)} · median ${r.p50.toFixed(1)} · boom ${r.p80.toFixed(1)} (20th / 50th / 80th percentile of the simulated games)`}
            className="text-[12px] tabular-nums text-slate-500 shrink-0">
            {Math.round(r.p20)}–{Math.round(r.p80)}
          </span>
        )}
      </>
    );
  };

  // This week's ESPN news read, hidden once the user has made their own call.
  const renderNewsBadge = (id: string) => {
    const flag = news[id];
    if (!isInSeason || !flag || overrides[id]) return null;
    return (
      <span
        title={`${NEWS_LEAN_LABEL[flag.lean]}: ${flag.comment}`}
        className={`text-[12px] font-semibold px-1 rounded border shrink-0 ${NEWS_LEAN_CLASSES[flag.lean]}`}
      >
        NEWS
      </span>
    );
  };

  // Per-week "treat as out" toggle — applies in every league until Sleeper's
  // week rolls over. Hidden once the player's game has started (his slot is
  // locked either way).
  const renderOutToggle = (player: SleeperPlayer) => {
    if (!isInSeason || playerIsLocked(player.player_id)) return null;
    // Nothing to mark out: he has no game. The tag explains the "—" score.
    if (playerIsOnBye(player.player_id)) {
      return <span className="text-[12px] font-semibold px-1 rounded border border-slate-700 text-slate-400 shrink-0">BYE</span>;
    }
    const isOut = overrides[player.player_id] === "OUT";
    return (
      <button
        type="button"
        aria-pressed={isOut}
        aria-label={isOut
          ? `${player.full_name} is marked out for week ${week} — undo`
          : `Mark ${player.full_name} out for week ${week} in every league`}
        title={isOut ? "Marked out this week in every league — click to undo" : "Mark out this week in every league"}
        onClick={() => setOverride(player.player_id, isOut ? null : "OUT")}
        className={`text-[12px] font-semibold px-1.5 py-0.5 rounded border shrink-0 transition ${
          isOut ? "bg-red-900/60 border-red-700 text-red-300" : "border-slate-700 text-slate-500 hover:text-slate-300"
        }`}
      >
        Out
      </button>
    );
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500 mb-1">
        {isInSeason
          ? <>Week {week} starters based on <span className="text-slate-300 font-medium">{modelOn ? "the model's projections (with your calls)" : "consensus projections"}</span></>
          : <>Offseason starters based on <span className="text-slate-300 font-medium">redraft rankings</span></>
        }
        {" — "}<span className="text-slate-300">{selectedLeague.name}</span>
      </p>
      {isInSeason && <ProjectionSourceToggle lp={lp} />}
      {isInSeason && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <div className="text-[12px] uppercase tracking-wide text-slate-500">Matchup</div>
              <div className="mt-0.5 text-xs text-slate-200">
                {oppProjectedScore != null && oppName ? (
                  <>
                    vs <span className="text-slate-300 font-medium">{oppName}</span>, projected {oppProjectedScore.toFixed(1)}
                    {matchupLean && matchupLean.lean !== "neutral" && (
                      <span className={`ml-1 font-semibold ${matchupLean.lean === "favored" ? "text-emerald-400" : "text-amber-400"}`}>
                        — {matchupLean.lean === "favored" ? "favored" : "underdog"} by {Math.abs(matchupLean.margin).toFixed(1)}
                      </span>
                    )}
                    {matchupLean && matchupLean.lean === "neutral" && (
                      <span className="ml-1 text-slate-400">— close matchup</span>
                    )}
                  </>
                ) : (
                  <span className="text-slate-500">Opponent projection unavailable this week.</span>
                )}
              </div>
              {suggestedRange && (
                <div className="mt-1 text-[12px] text-slate-500">
                  Suggested lineup range: <span className="text-slate-300">{suggestedRange.floor.toFixed(1)}–{suggestedRange.ceiling.toFixed(1)}</span>
                </div>
              )}
              {lineupRange && (
                <div className="mt-1 text-[12px] text-slate-500" title="20th / 50th / 80th percentile of the suggested lineup's total over the model's simulated games (teammates and opponents moving together)">
                  Suggested lineup: <span className="text-slate-300">{lineupRange.mean.toFixed(1)}</span> expected final · bust{" "}
                  <span className="text-slate-300">{lineupRange.p20.toFixed(1)}</span> · boom <span className="text-slate-300">{lineupRange.p80.toFixed(1)}</span>
                </div>
              )}
              {winNow != null && (
                <div className="mt-1 text-[12px] text-slate-500">
                  Win chance: <span className={`font-semibold ${winNow >= 0.5 ? "text-emerald-400" : "text-amber-400"}`}>{pct(winNow)}</span> with the suggested lineup
                  {winCurrent != null && Math.abs(winCurrent - winNow) >= 0.005 && <> ({pct(winCurrent)} as you&apos;re set now)</>}
                  {modelOn && winSearch && winSet && !winMode && (
                    <> · best win chance {pct(winSearch.win)} with another lineup</>
                  )}
                </div>
              )}
              {!modelOn && matchupAdvice && (
                <div className="mt-1 text-[12px] text-slate-500">{matchupAdvice}</div>
              )}
              {modelOn && oppMatchup && !winSet && winNow != null && (
                <div className="mt-1 text-[12px] text-slate-500">The most-points lineup is also your best chance to win this week.</div>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setLeanVolatile(false)}
                className={`text-[12px] font-semibold px-2 py-1 rounded-full border transition ${
                  !leanVolatile || (modelOn && !winSet) ? "bg-sky-900 border-sky-700 text-sky-300" : "bg-slate-800 border-slate-700 text-slate-500 hover:text-slate-300"
                }`}
              >
                {modelOn ? "Most points" : "Balanced"}
              </button>
              <button
                type="button"
                onClick={() => setLeanVolatile(true)}
                disabled={modelOn && !winSet}
                title={modelOn
                  ? winSet ? "The lineup with the best chance to beat this opponent on the simulated games" : "No lineup beats the most-points one's win chance by a point or more"
                  : undefined}
                className={`text-[12px] font-semibold px-2 py-1 rounded-full border transition disabled:opacity-40 disabled:cursor-not-allowed ${
                  winMode || (!modelOn && leanVolatile) ? "bg-amber-900 border-amber-700 text-amber-300" : "bg-slate-800 border-slate-700 text-slate-500 hover:text-slate-300"
                }`}
              >
                {modelOn ? "Best win chance" : "Lean Volatile"}
              </button>
            </div>
          </div>
        </div>
      )}
      {(pivotRisks.length > 0 || availabilityIds.length > 0) && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
          <div className="border-b border-slate-800 pb-2 mb-2">
            <div className="text-[12px] uppercase tracking-wide text-slate-500">Availability</div>
            <div className="mt-0.5 text-[12px] text-slate-500">
              ESPN injury news and your own calls for week {week}. A call applies in every league until the week ends.
            </div>
          </div>
          <div className="space-y-2.5">
            {pivotRisks.map((risk) => {
              const noPivot = risk.pivots.length === 0;
              const slotPositions = getLineupSlotEligiblePositions(risk.slot).join("/");
              return (
                <div
                  key={`risk-${risk.player.player_id}`}
                  className={`text-xs rounded-lg border p-2 ${noPivot ? "border-amber-800 bg-amber-500/5" : "border-slate-800"}`}
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className={`text-[12px] font-semibold uppercase tracking-wide ${noPivot ? "text-amber-400" : "text-slate-500"}`}>
                      {noPivot ? "Late-game risk" : "Late-game backup"}
                    </span>
                    <span className="text-slate-200 font-medium">{risk.player.full_name}</span>
                    {renderStatusBadge(risk.player.injury_status || risk.player.status)}
                    <span className="text-[12px] text-slate-500">
                      {lineupSlotLabel(risk.slot)} · kicks off {formatDayTime(risk.kickoffAt)}
                    </span>
                    {noPivot && <span className="ml-auto">{renderOutToggle(risk.player)}</span>}
                  </div>
                  <div className="mt-1 text-[12px] text-slate-400">
                    {noPivot ? (
                      <>
                        Inactives come out around {formatDayTime(risk.decisionAt)}. None of your bench {slotPositions}s
                        will still be unlocked by then, so if he sits this slot scores 0. Mark him out to have the coach
                        start someone safe now.
                      </>
                    ) : (
                      <>
                        If he&apos;s inactive (around {formatDayTime(risk.decisionAt)}),{" "}
                        {risk.pivots.slice(0, 2).map((p) => p.full_name).join(" or ")} will still be swappable.
                      </>
                    )}
                  </div>
                </div>
              );
            })}
            {availabilityIds.map((id) => {
              const player = players[id];
              const flag = news[id];
              const override = overrides[id];
              const postedAt = flag?.date ? Date.parse(flag.date) : null;
              return (
                <div key={`avail-${id}`} className="text-xs">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-slate-200 font-medium">{player.full_name}</span>
                    {renderStatusBadge(player.injury_status || player.status)}
                    {override === "OUT" && (
                      <span className="text-[12px] font-semibold px-1 rounded border text-red-300 bg-red-500/10 border-red-800">MARKED OUT</span>
                    )}
                    {override === "IN" && (
                      <span className="text-[12px] font-semibold px-1 rounded border text-emerald-300 bg-emerald-500/10 border-emerald-800">STARTING ANYWAY</span>
                    )}
                    {!override && flag && (
                      <span className={`text-[12px] font-semibold px-1 rounded border ${NEWS_LEAN_CLASSES[flag.lean]}`}>
                        {NEWS_LEAN_LABEL[flag.lean].toUpperCase()}
                      </span>
                    )}
                    <span className="text-[12px] text-slate-500">{player.team}</span>
                    <span className="ml-auto">
                      {override ? (
                        <button
                          type="button"
                          onClick={() => setOverride(id, null)}
                          aria-label={`Undo your call on ${player.full_name} for week ${week}`}
                          className="text-[12px] font-semibold px-2 py-0.5 rounded-full border border-slate-700 text-slate-400 hover:text-slate-200 transition"
                        >
                          Undo
                        </button>
                      ) : flag?.lean === "likely-out" ? (
                        <button
                          type="button"
                          onClick={() => setOverride(id, "IN")}
                          aria-label={`Start ${player.full_name} anyway this week`}
                          className="text-[12px] font-semibold px-2 py-0.5 rounded-full border border-slate-700 text-slate-400 hover:text-slate-200 transition"
                        >
                          Start anyway
                        </button>
                      ) : (
                        renderOutToggle(player)
                      )}
                    </span>
                  </div>
                  {flag && (
                    <div className="mt-0.5 text-[12px] text-slate-400">
                      &ldquo;{flag.comment}&rdquo; <span className="text-slate-600">ESPN, {formatDayTime(postedAt)}</span>
                      {!override && flag.lean === "likely-out" && (
                        <span className="text-slate-500"> — the coach is treating him as out.</span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
        <div className="border-b border-slate-800 pb-2 mb-2 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[12px] uppercase tracking-wide text-slate-500">Lineup Coach</div>
            <div className="mt-0.5 text-xs text-slate-200">
              {lineupCoachNotes.length === 0 && flexMoves.length === 0
                ? "Your current lineup already matches the coach recommendation."
                : [
                    lineupCoachNotes.length > 0
                      ? `The coach would make ${lineupCoachNotes.length} swap${lineupCoachNotes.length === 1 ? "" : "s"}${lineupDelta > 0 ? ` for roughly +${lineupDelta.toFixed(1)}` : ""}`
                      : "The coach would",
                    flexMoves.length > 0
                      ? `${lineupCoachNotes.length > 0 ? "and " : ""}move ${flexMoves.length} early-game player${flexMoves.length === 1 ? "" : "s"} out of the flex`
                      : null,
                  ].filter(Boolean).join(" ") + "."}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-x-4 text-right whitespace-nowrap">
            <div>
              <div className="text-[12px] uppercase tracking-wide text-slate-500">Current</div>
              <div className="text-slate-200 font-medium text-xs">{currentLineupScore.toFixed(1)}</div>
            </div>
            <div>
              <div className="text-[12px] uppercase tracking-wide text-slate-500">Suggested</div>
              <div className={`font-medium text-xs ${lineupDelta > 0 ? "text-emerald-400" : "text-slate-200"}`}>
                {suggestedLineupScore.toFixed(1)}
              </div>
            </div>
          </div>
        </div>
        {(lineupCoachNotes.length > 0 || flexMoves.length > 0) && (
          <div className="space-y-2">
            {flexMoves.map((move) => {
              const day = earlyLockDayOf(move.player.player_id);
              const from = lineupSlotLabel(move.fromSlot);
              return (
                <div key={`flex-${move.player.player_id}`} className="text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[12px] uppercase tracking-wide text-slate-500 w-16 shrink-0">{from}</span>
                    <span className="text-slate-200 font-medium">{move.player.full_name}</span>
                    <span className="text-slate-600">→</span>
                    <span className="text-slate-200 font-medium">{lineupSlotLabel(move.toSlot)}</span>
                    {day && <span className="text-[12px] font-bold text-sky-400">{DAY_LETTER[day]}</span>}
                  </div>
                  <div className="mt-0.5 text-[12px] text-slate-500 pl-[4.5rem]">
                    Plays {formatDayTime(scheduledKickoff(move.player.player_id))}, and Sleeper locks the {from} with him in it
                    {move.swapWith
                      ? ` • swap him with ${move.swapWith.full_name} so the ${from} holds a later game`
                      : ` • keep the ${from} for a later game`}
                  </div>
                </div>
              );
            })}
            {lineupCoachNotes.map((note) => (
              <div key={`${note.slot}-${note.suggested.player_id}-${note.current?.player_id || "empty"}`} className="text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12px] uppercase tracking-wide text-slate-500 w-16 shrink-0">{lineupSlotLabel(note.slot)}</span>
                  <span className="text-slate-200">{note.current?.full_name || "Empty slot"}</span>
                  <span className="text-slate-600">→</span>
                  <span className="text-slate-200 font-medium">{note.suggested.full_name}</span>
                  <span className={`font-medium ${note.delta > 0 ? "text-emerald-400" : "text-slate-500"}`}>
                    {note.delta > 0 ? "+" : ""}{note.delta.toFixed(1)}
                  </span>
                </div>
                <div className="mt-0.5 text-[12px] text-slate-500 pl-[4.5rem]">{note.reason}</div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
        <div className="border-b border-slate-800 pb-2 mb-2">
          <div className="text-[12px] uppercase tracking-wide text-slate-500">Suggested Lineup</div>
        </div>
        <div className="space-y-0.5">
          {lineup.map(({ slot, player, score }, index) => (
            <div key={`${slot}-${index}`} className="flex items-center gap-2 text-xs py-0.5">
              <span className="text-[12px] uppercase tracking-wide text-slate-500 w-16 shrink-0">{lineupSlotLabel(slot)}</span>
              {player ? (
                <>
                  <span className="text-slate-200 flex-1 truncate">{player.full_name}</span>
                  {renderStatusBadge(player.injury_status || player.status)}
                  {renderNewsBadge(player.player_id)}
                  {renderVolatilityBadge(player.player_id)}
                  <span className="text-[12px] text-slate-500 shrink-0">{player.team}</span>
                  <span className="text-emerald-400 font-medium shrink-0 w-12 text-right">{score > 0 ? score.toFixed(1) : "—"}</span>
                  {renderOutToggle(player)}
                </>
              ) : (
                <span className="text-slate-600 italic flex-1">Empty</span>
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
          <div className="border-b border-slate-800 pb-2 mb-2">
            <div className="text-xs text-slate-400">Bench: <span className="font-semibold text-emerald-400">{benchPlayers.length}</span></div>
          </div>
          <div className="space-y-0.5">
            {benchPlayers.length === 0 ? (
              <div className="text-[12px] text-slate-600 italic">No bench players</div>
            ) : (
              benchPlayers.map((player) => {
                const score = playerScore(player.player_id);
                return (
                  <div key={player.player_id} className="flex items-center gap-2 text-xs py-0.5">
                    <span className="text-[12px] uppercase text-slate-500 w-7 shrink-0">{player.position}</span>
                    <span className="text-slate-200 flex-1 truncate">{player.full_name}</span>
                    {renderStatusBadge(player.injury_status || player.status)}
                    {renderNewsBadge(player.player_id)}
                    {renderVolatilityBadge(player.player_id)}
                    <span className="text-[12px] text-slate-500 shrink-0">{player.team}</span>
                    <span className="text-emerald-400 font-medium shrink-0 w-12 text-right">{score > 0 ? score.toFixed(1) : "—"}</span>
                    {renderOutToggle(player)}
                  </div>
                );
              })
            )}
          </div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
          <div className="border-b border-slate-800 pb-2 mb-2">
            <div className="text-xs text-slate-400">Taxi: <span className="font-semibold text-emerald-400">{taxiPlayers.length}</span></div>
          </div>
          <div className="space-y-0.5">
            {taxiPlayers.length === 0 ? (
              <div className="text-[12px] text-slate-600 italic">No taxi players</div>
            ) : (
              taxiPlayers.map((player) => {
                const score = playerScore(player.player_id);
                return (
                  <div key={player.player_id} className="flex items-center gap-2 text-xs py-0.5">
                    <span className="text-[12px] uppercase text-slate-500 w-7 shrink-0">{player.position}</span>
                    <span className="text-slate-200 flex-1 truncate">{player.full_name}</span>
                    {renderVolatilityBadge(player.player_id)}
                    <span className="text-[12px] text-slate-500 shrink-0">{player.team}</span>
                    <span className="text-emerald-400 font-medium shrink-0 w-12 text-right">{score > 0 ? score.toFixed(1) : "—"}</span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default memo(StartersTab);
