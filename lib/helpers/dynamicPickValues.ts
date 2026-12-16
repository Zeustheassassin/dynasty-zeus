import { CURRENT_YEAR, getStoredPickValue, sum } from "./index";
import { slotKey, slotOddsFromRead } from "./direction/pickSlots";
import type { LeagueDirections } from "./direction/leagueDirection";
import type { AugmentedPick, DynamicPickValue, LeagueSimulation, SimulationTeamRow, SleeperRoster } from "../types";

/**
 * What each pick in the selected league is worth given where its team is likely to finish: the Simulator's slot
 * odds for the next class, Direction's projected slots for the classes after it, priced on the user's pick values.
 * Keyed `season-round-roster_id`. Moved whole out of useAppState (follow-up F8, 2026-12-04); the hook memoizes it.
 */
export function buildDynamicPickValues({
  leagueId, playoffTeams, selectedLeagueSimulation, rosters, allPicks, pickFcValues, userCurveRounds, selectedLeagueDirections,
}: {
  leagueId: string | undefined;
  /** The league's `settings.playoff_teams`, as Sleeper sends it. */
  playoffTeams: number | undefined;
  selectedLeagueSimulation: LeagueSimulation | null;
  rosters: SleeperRoster[];
  allPicks: AugmentedPick[];
  pickFcValues: Record<string, number>;
  /** Rounds the user priced slot by slot (`season-round`). */
  userCurveRounds: ReadonlySet<string>;
  selectedLeagueDirections: LeagueDirections | null;
}): Record<string, DynamicPickValue> {
  if (!leagueId || !selectedLeagueSimulation) return {} as Record<string, DynamicPickValue>;
  // Always prefer the live sim for the currently selected league — it's always current.
  // Fall back to the frozen committed snapshot only when the live sim lacks the row
  // (shouldn't happen for the selected league, but keeps the fallback path safe).
  const getProjection = (rosterId: number): SimulationTeamRow | undefined =>
    selectedLeagueSimulation.rowByRosterId.get(rosterId);

  const totalTeams = rosters.length || 12;
  const slots = Array.from({ length: totalTeams }, (_, idx) => idx + 1);
  // The class the Simulator's finish decides (the one after the season in play).
  const simClass = (selectedLeagueDirections?.season ?? Number(CURRENT_YEAR)) + 1;

  // Rank-based slot assignment: sort all rosters by their mean expected slot
  // (worst team = lowest mean slot = gets slot 1, best = slot N).
  const rosterRankSlot = (() => {
    const entries = rosters.map((r) => {
      const proj = getProjection(Number(r.roster_id));
      const rawSlots = slots.map((slot: number) => proj?.slotProbabilities?.[slot] ?? (1 / totalTeams));
      const slotTotal = sum(rawSlots) || 1;
      const normSlots = rawSlots.map((p: number) => p / slotTotal);
      const meanSlot = normSlots.reduce((t: number, p: number, idx: number) => t + p * (idx + 1), 0);
      return { rosterId: Number(r.roster_id), meanSlot };
    }).sort((a, b) => a.meanSlot - b.meanSlot); // ascending: lowest mean slot = worst team
    return new Map(entries.map((e, idx) => [e.rosterId, idx + 1]));
  })();

  const bucketForSlot = (slot: number) => {
    const earlyCut = Math.ceil(totalTeams / 3);
    const midCut = Math.ceil((totalTeams * 2) / 3);
    if (slot <= earlyCut) return "early";
    if (slot <= midCut) return "mid";
    return "late";
  };
  // FantasyCalc only publishes exact per-slot pick prices for a season once
  // that season's draft slots are knowable, and Early/Mid/Late band prices
  // only for the nearest future draft class — so band/slot values must be
  // looked up on the pick's OWN season, never anchored to CURRENT_YEAR
  // (which has no pick values left once that season's rookie draft has
  // already happened).
  const getBandValue = (season: string, round: number, bucket: "early" | "mid" | "late") => {
    const published = pickFcValues[`${season}-${round}-${bucket}`];
    if (published) return published;
    const roundValue = pickFcValues[`${season}-${round}`] || 0;
    const multiplier = bucket === "early" ? 1.2 : bucket === "mid" ? 1 : 0.8;
    return Math.round(roundValue * multiplier);
  };

  return Object.fromEntries(
    allPicks.map((pick) => {
      const key = `${pick.season}-${pick.round}-${pick.roster_id}`;
      const slotSet = String(pick.slot || "").includes(".");
      const lockedRead = () => {
        const slot = Number(String(pick.slot).split(".")[1] || 0);
        const bucket = bucketForSlot(slot) as "early" | "mid" | "late";
        const exactValue = getStoredPickValue(pickFcValues, pick);
        return [key, {
          bucket,
          label: `${bucket[0].toUpperCase()}${bucket.slice(1)} slot locked in`,
          expectedValue: exactValue,
          expectedSlot: slot,
          floorValue: exactValue,
          ceilingValue: exactValue,
          probabilities: {
            early: bucket === "early" ? 1 : 0,
            mid: bucket === "mid" ? 1 : 0,
            late: bucket === "late" ? 1 : 0,
          },
          slotProbabilities: slots.map((currentSlot) => currentSlot === slot ? 1 : 0),
          likelySlots: [{ slot, probability: 1 }],
        }];
      };
      // A kicker pick (startup draft plan S3) stands for an exact place whatever the season, and came from no team:
      // nobody's finish moves it, and `roster_id` names no team to look up.
      if (pick.kicker && slotSet) return lockedRead();
      const rosterProjection = getProjection(Number(pick.roster_id));
      const fallback = getStoredPickValue(pickFcValues, pick);
      if (!rosterProjection) {
        const midFallback = fallback;
        const floorValue = Math.round(midFallback * 0.85);
        const ceilingValue = Math.round(midFallback * 1.15);
        return [key, {
          bucket: "mid",
          label: "Mid outcome most likely",
          expectedValue: midFallback,
          expectedSlot: Math.round((totalTeams + 1) / 2),
          floorValue,
          ceilingValue,
          probabilities: { early: 0.2, mid: 0.6, late: 0.2 },
          likelySlots: [],
        }];
      }

      if (String(pick.season) === CURRENT_YEAR && slotSet) return lockedRead();

      // A class past the next one is drafted off a later season's finish, not this one's: its slot comes from
      // Direction's projection of that season (each team's lineup strength then, Finder rework stages 20-21).
      const projected = Number(pick.season) > simClass ? selectedLeagueDirections?.pickSlots.get(slotKey(pick.season, pick.roster_id)) : undefined;
      const rawSlotProbabilities = projected
        ? slotOddsFromRead(projected, totalTeams)
        : slots.map((slot) => rosterProjection.slotProbabilities?.[slot] ?? (1 / totalTeams));
      const slotTotal = sum(rawSlotProbabilities) || 1;
      const slotProbabilities = rawSlotProbabilities.map((probability) => probability / slotTotal);
      const slotValues = slots.map((slot) => {
        const bucket = bucketForSlot(slot) as "early" | "mid" | "late";
        const exactSlotValue = pickFcValues[`${pick.season}-${pick.round}.${String(slot).padStart(2, "0")}`];
        if (exactSlotValue) return exactSlotValue;
        return getBandValue(String(pick.season), Number(pick.round), bucket);
      });
      const bucketProbabilities = slotProbabilities.reduce((acc: Record<string, number>, probability, idx) => {
        const bucket = bucketForSlot(idx + 1);
        acc[bucket] = (acc[bucket] || 0) + probability;
        return acc;
      }, { early: 0, mid: 0, late: 0 });
      // Rank-based slot: integer 1–N where 1 = worst team in league (picks first).
      const expectedSlot = projected
        ? Math.min(totalTeams, Math.max(1, Math.round(projected.slot)))
        : rosterRankSlot.get(Number(pick.roster_id)) ?? Math.round((totalTeams + 1) / 2);
      // Linear interpolation between the floor and ceiling slot values.
      // FantasyCalc has a huge slot-1 premium that makes raw per-slot values non-linear —
      // users expect slot 2 to be close to the range top, not halfway down. Interpolating
      // gives a fair expected value that scales evenly from worst team (slot 1 = ceiling)
      // to best team (slot N = floor).
      // A round the user priced slot by slot (Draft Hub → Pick Values) is their own curve, so
      // read it straight: the pick's odds of each slot times the user's value there.
      const ceilingValue = Math.max(...slotValues);
      const floorValue = Math.min(...slotValues);
      const expectedValue = userCurveRounds.has(`${pick.season}-${pick.round}`)
        ? Math.round(slotProbabilities.reduce((s, probability, idx) => s + probability * slotValues[idx], 0))
        : totalTeams <= 1
        ? ceilingValue
        : Math.round(ceilingValue - (ceilingValue - floorValue) * (expectedSlot - 1) / (totalTeams - 1));
      const likelySlots = slotProbabilities
        .map((probability, idx) => ({ slot: idx + 1, probability }))
        .sort((a, b) => b.probability - a.probability)
        .slice(0, 3);
      const bestBucket = (Object.entries(bucketProbabilities).sort((a, b) => b[1] - a[1])[0]?.[0] || "mid") as "early" | "mid" | "late";
      // Derive finish range directly from slotProbabilities so it is always
      // consistent with expectedSlot and expectedValue — never stale.
      // slot k+1 is read as finishing (totalTeams - k)th, so
      // P(finish j) = slotProbabilities[totalTeams - j] (0-based). Slots follow playoff
      // results for playoff teams and reverse max PF outside them (simulation.ts), so this
      // is the draft-position range rather than the regular-season finish.
      let cumFinish = 0;
      let floorFinishPos = totalTeams;
      let ceilFinishPos = totalTeams;
      let floorFound = false;
      for (let finishPos = 1; finishPos <= totalTeams; finishPos++) {
        cumFinish += slotProbabilities[totalTeams - finishPos] || 0;
        if (!floorFound && cumFinish >= 0.2) { floorFinishPos = finishPos; floorFound = true; }
        if (cumFinish >= 0.8) { ceilFinishPos = finishPos; break; }
      }
      const derivedFinishRange = `${floorFinishPos}-${ceilFinishPos}`;
      // A slot the sim always lands on is set (12/16, the user: from the fantasy playoffs "1.01 thru 1.06 is locked",
      // reverse Max PF among the teams that missed them, with no regular-season points left to move it).
      const certain = likelySlots[0] && likelySlots[0].probability >= 0.999 ? likelySlots[0].slot : null;
      return [key, {
        bucket: bestBucket,
        label: certain != null
          ? `${pick.round}.${String(certain).padStart(2, "0")} locked in`
          : `${bestBucket[0].toUpperCase()}${bestBucket.slice(1)} most likely`,
        expectedValue,
        expectedSlot,
        floorValue: Math.min(...slotValues),
        ceilingValue: Math.max(...slotValues),
        probabilities: {
          early: Math.round((bucketProbabilities.early || 0) * 100) / 100,
          mid: Math.round((bucketProbabilities.mid || 0) * 100) / 100,
          late: Math.round((bucketProbabilities.late || 0) * 100) / 100,
        },
        bandValues: {
          early: getBandValue(String(pick.season), Number(pick.round), "early"),
          mid: getBandValue(String(pick.season), Number(pick.round), "mid"),
          late: getBandValue(String(pick.season), Number(pick.round), "late"),
        },
        slotProbabilities,
        likelySlots,
        projectedFinish: rosterProjection.projectedFinish,
        finishRange: derivedFinishRange,
        issuerName: rosterProjection.ownerName,
        issuerPlayoffOdds: (() => {
          const playoffTeamCount = Number(playoffTeams || Math.ceil(totalTeams / 2));
          return Math.round(slotProbabilities.slice(totalTeams - playoffTeamCount).reduce((s, p) => s + p, 0) * 100);
        })(),
      }];
    })
  ) as Record<string, DynamicPickValue>;
}
