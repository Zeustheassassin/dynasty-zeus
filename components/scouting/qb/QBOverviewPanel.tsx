"use client";
import { Fragment, useMemo, type ReactNode } from "react";
import type {
  QBPlay,
  QBSnapPosition,
  QBPlayType,
  QBTiming,
  QBAccuracy,
  QBIntType,
  QBDepthZone,
  RouteType,
  ScoutingGame,
} from "../../../lib/types";
import { ROUTE_TYPES } from "../shared/chartingConstants";
import { splitByRouteVariant } from "../../../lib/scouting/routeVariants";
import { pct, fmtPct } from "../shared/chartingTypes";
import { computeQBAAEBreakdown } from "../../../lib/scouting/aboveExpected";
import { countsInSample } from "../../../lib/scouting/sampleGames";
import PlayerNotesList from "../PlayerNotesList";
import { BoardEmpty, StatTiles, SubRowName } from "../shared/boardParts";
import { BLURB, HEAD_ROW, ROW, SectionCard, TABLE, TABLE_BOX, TD, TH } from "../shared/look";
import {
  SNAP_POSITIONS,
  PLAY_TYPES,
  TIMINGS,
  ACCURACIES,
  PLATFORM_BREAKDOWN,
  PRESSURES,
  PRESSURE_HANDLINGS,
  DEPTH_ROWS,
  INT_TYPES,
  onTargetColor,
  type PlatformBreakdownKey,
} from "./qbConstants";

interface Props {
  plays: QBPlay[];
  leaguePlays: QBPlay[];
  /** This prospect's games: their seasons weight the AAE breakdown. `plays` are
   *  his sample's (the board leaves out a set-aside imported game's), and so is
   *  the Games count. */
  games: ScoutingGame[];
  loading?: boolean;
}

export default function QBOverviewPanel({ plays, leaguePlays, games, loading }: Props) {
  const gamesCount = games.filter(countsInSample).length;
  const aaeBreakdown = useMemo(
    () => computeQBAAEBreakdown(plays, leaguePlays, games),
    [plays, leaguePlays, games],
  );

  const stats = useMemo(() => {
    const totalPlays    = plays.length;
    const runPlays      = plays.filter((p) => p.play_type === "run");
    const passRpoPlays  = plays.filter((p) => p.play_type !== "run");
    const thrownPlays   = passRpoPlays.filter((p) => p.timing !== "scramble" && p.timing !== "sack" && p.timing !== "throw_away");
    const gradedThrows  = thrownPlays.filter((p) => p.accuracy !== "tipped_ball");
    const scramblePlays = passRpoPlays.filter((p) => p.timing === "scramble");

    const snapCounts = (["shotgun", "pistol", "under_center"] as QBSnapPosition[]).reduce((acc, s) => {
      acc[s] = plays.filter((p) => p.snap_position === s).length;
      return acc;
    }, {} as Record<QBSnapPosition, number>);

    const typeCounts = (["run", "rpo", "pass"] as QBPlayType[]).reduce((acc, t) => {
      acc[t] = plays.filter((p) => p.play_type === t).length;
      return acc;
    }, {} as Record<QBPlayType, number>);

    const timingCounts = (["first_option", "second_option", "checkdown", "extended_play", "scramble", "sack", "throw_away"] as QBTiming[]).reduce((acc, t) => {
      acc[t] = passRpoPlays.filter((p) => p.timing === t).length;
      return acc;
    }, {} as Record<QBTiming, number>);

    const accCounts = (["on_target", "high", "low", "in_front", "behind", "tipped_ball"] as QBAccuracy[]).reduce((acc, a) => {
      acc[a] = thrownPlays.filter((p) => p.accuracy === a).length;
      return acc;
    }, {} as Record<QBAccuracy, number>);
    const onTargetPct = pct(accCounts.on_target, gradedThrows.length);
    const compTracked   = thrownPlays.filter((p) => p.completion !== null).length;
    const caughtPlays   = thrownPlays.filter((p) => p.completion === "caught").length;
    const incompletePlays = thrownPlays.filter((p) => p.completion === "incomplete").length;
    const intPlays      = thrownPlays.filter((p) => p.completion === "interception").length;
    const catchPct      = pct(caughtPlays, compTracked);
    const intPct        = pct(intPlays, compTracked);
    const intTypeCounts = Object.fromEntries(
      INT_TYPES.map(({ key }) => [key, thrownPlays.filter((p) => p.int_type === key).length]),
    ) as Record<QBIntType, number>;
    // Tipped picks charted as the receiver's fault (a record; no grade reads it).
    const intReceiverFault = thrownPlays.filter((p) => p.int_receiver_fault === true).length;

    const touchTracked = gradedThrows.filter((p) => p.touch != null);
    const touchCorrect = touchTracked.filter((p) => p.touch === "correct").length;
    const touchPct = pct(touchCorrect, touchTracked.length);

    type DepthTier = "short" | "mid" | "deep";
    const tierOf = (z: QBDepthZone | null | undefined): DepthTier | null =>
      !z ? null : z.startsWith("short_") ? "short" : z.startsWith("mid_") ? "mid" : "deep";
    type ScoringAccuracy = Exclude<QBAccuracy, "tipped_ball">;
    const SCORING_ACCURACIES: ScoringAccuracy[] = ["on_target", "high", "low", "in_front", "behind"];
    const accByDepth = SCORING_ACCURACIES.reduce((acc, a) => {
      acc[a] = { short: 0, mid: 0, deep: 0 };
      return acc;
    }, {} as Record<ScoringAccuracy, Record<DepthTier, number>>);
    const depthTierTotals: Record<DepthTier, number> = { short: 0, mid: 0, deep: 0 };
    for (const pl of gradedThrows) {
      if (!pl.accuracy || pl.accuracy === "tipped_ball") continue;
      const tier = tierOf(pl.depth_zone);
      if (!tier) continue;
      accByDepth[pl.accuracy][tier]++;
      depthTierTotals[tier]++;
    }

    type ZoneStat = { count: number; onTarget: number; onTargetPct: number | null };
    const zoneStat = (key: QBDepthZone): ZoneStat => {
      const zp = gradedThrows.filter((p) => p.depth_zone === key);
      const ot = zp.filter((p) => p.accuracy === "on_target").length;
      return { count: zp.length, onTarget: ot, onTargetPct: pct(ot, zp.length) };
    };
    const zoneStats = (["deep_left","deep_center","deep_right","mid_left","mid_center","mid_right","short_left","short_center","short_right"] as QBDepthZone[])
      .reduce((acc, k) => { acc[k] = zoneStat(k); return acc; }, {} as Record<QBDepthZone, ZoneStat>);

    type RouteStat = { total: number; onTarget: number; man: number; manOT: number; zone: number; zoneOT: number };
    const routeStat = (rp: QBPlay[]): RouteStat => {
      const manP  = rp.filter((p) => p.coverage === "man");
      const zoneP = rp.filter((p) => p.coverage === "zone");
      return {
        total: rp.length,
        onTarget: rp.filter((p) => p.accuracy === "on_target").length,
        man: manP.length,
        manOT: manP.filter((p) => p.accuracy === "on_target").length,
        zone: zoneP.length,
        zoneOT: zoneP.filter((p) => p.accuracy === "on_target").length,
      };
    };
    // Each route with its sub-routes under it (data collection only), and the
    // throws charted before sub-routes as "Not split" once any are split.
    type SubRouteStat = RouteStat & { key: string; label: string; yards?: string };
    const routeStats: Partial<Record<RouteType, RouteStat & { subs: SubRouteStat[] }>> = {};
    for (const rt of ROUTE_TYPES) {
      const rp = gradedThrows.filter((p) => p.route_type === rt);
      if (rp.length === 0) continue;
      const { splits, unsplit } = splitByRouteVariant(rt, rp);
      const subs: SubRouteStat[] = splits.map((sp) => ({ key: sp.spec.key, label: sp.spec.label, yards: sp.spec.yards, ...routeStat(sp.plays) }));
      if (splits.length > 0 && unsplit.length > 0) subs.push({ key: "unsplit", label: "Not split", ...routeStat(unsplit) });
      routeStats[rt] = { ...routeStat(rp), subs };
    }

    const manP  = gradedThrows.filter((p) => p.coverage === "man");
    const zoneP = gradedThrows.filter((p) => p.coverage === "zone");
    const cvgStats = {
      man:  { count: manP.length,  onTarget: manP.filter((p) => p.accuracy === "on_target").length },
      zone: { count: zoneP.length, onTarget: zoneP.filter((p) => p.accuracy === "on_target").length },
    };

    const platformBreakdown = PLATFORM_BREAKDOWN.reduce((acc, { key }) => {
      acc[key] = { n: 0, ot: 0 };
      return acc;
    }, {} as Record<PlatformBreakdownKey, { n: number; ot: number }>);
    for (const pl of gradedThrows) {
      let k: PlatformBreakdownKey | null = null;
      if (pl.platform === "on_platform")  k = "on_platform";
      else if (pl.platform === "off_platform") k = "off_platform";
      else if (pl.platform === "on_the_run") {
        if (pl.platform_side === "strong_side") k = "on_the_run_strong_side";
        else if (pl.platform_side === "cross_body")  k = "on_the_run_cross_body";
      }
      if (!k) continue;
      platformBreakdown[k].n++;
      if (pl.accuracy === "on_target") platformBreakdown[k].ot++;
    }
    const platformCharted = PLATFORM_BREAKDOWN.reduce((s, { key }) => s + platformBreakdown[key].n, 0);
    const platformMissing = gradedThrows.length - platformCharted;

    const PRESSURE_KEYS = ["clean", "mid", "backside", "front_side"] as const;
    type PressureKey = (typeof PRESSURE_KEYS)[number];
    const pressureBreakdown = PRESSURE_KEYS.reduce((acc, k) => {
      acc[k] = { total: 0, sacks: 0, throwAways: 0, scrambles: 0, gradedThrows: 0, onTarget: 0 };
      return acc;
    }, {} as Record<PressureKey, { total: number; sacks: number; throwAways: number; scrambles: number; gradedThrows: number; onTarget: number }>);
    for (const pl of passRpoPlays) {
      if (!pl.pressure) continue;
      const b = pressureBreakdown[pl.pressure];
      b.total++;
      if (pl.timing === "sack") b.sacks++;
      else if (pl.timing === "throw_away") b.throwAways++;
      else if (pl.timing === "scramble") b.scrambles++;
      else if (pl.accuracy != null && pl.accuracy !== "tipped_ball") {
        b.gradedThrows++;
        if (pl.accuracy === "on_target") b.onTarget++;
      }
    }
    const pressureCharted = PRESSURE_KEYS.reduce((s, k) => s + pressureBreakdown[k].total, 0);
    const pressureMissing = passRpoPlays.length - pressureCharted;

    const HANDLING_KEYS = ["step_up", "bail_front_side", "bail_backside", "backpedal"] as const;
    type HandlingKey = (typeof HANDLING_KEYS)[number];
    const handlingBreakdown = HANDLING_KEYS.reduce((acc, k) => {
      acc[k] = { total: 0, gradedThrows: 0, onTarget: 0 };
      return acc;
    }, {} as Record<HandlingKey, { total: number; gradedThrows: number; onTarget: number }>);
    const pressuredPlays = passRpoPlays.filter((p) => p.pressure && p.pressure !== "clean");
    for (const pl of pressuredPlays) {
      if (!pl.pressure_handling) continue;
      const b = handlingBreakdown[pl.pressure_handling];
      b.total++;
      if (pl.timing !== "sack" && pl.timing !== "scramble" && pl.timing !== "throw_away" && pl.accuracy != null && pl.accuracy !== "tipped_ball") {
        b.gradedThrows++;
        if (pl.accuracy === "on_target") b.onTarget++;
      }
    }
    const handlingCharted = HANDLING_KEYS.reduce((s, k) => s + handlingBreakdown[k].total, 0);
    const handlingMissing = pressuredPlays.length - handlingCharted;

    return {
      totalPlays, runPlays: runPlays.length, passRpo: passRpoPlays.length,
      thrown: thrownPlays.length, graded: gradedThrows.length, scrambles: scramblePlays.length,
      snapCounts, typeCounts, timingCounts, accCounts, onTargetPct,
      compTracked, caughtPlays, incompletePlays, intPlays, catchPct, intPct, intTypeCounts, intReceiverFault,
      touchTracked: touchTracked.length, touchCorrect, touchPct,
      accByDepth, depthTierTotals,
      zoneStats, routeStats, cvgStats,
      platformBreakdown, platformCharted, platformMissing,
      pressureBreakdown, pressureCharted, pressureMissing,
      handlingBreakdown, handlingCharted, handlingMissing, pressuredPlaysCount: pressuredPlays.length,
    };
  }, [plays]);

  if (loading) {
    return <BoardEmpty>Loading…</BoardEmpty>;
  }
  if (stats.totalPlays === 0) {
    return <BoardEmpty>No plays charted yet. Go to &quot;Chart Game&quot; to start logging.</BoardEmpty>;
  }

  const ot = (v: number | null, extra?: ReactNode) => (
    <span className={`font-semibold ${onTargetColor(v)}`}>{fmtPct(v)} on target{extra}</span>
  );

  return (
    <div className="space-y-4">
      {/* Summary */}
      <StatTiles label="His charting in numbers" stats={[
        { label: "Total Plays", value: stats.totalPlays },
        { label: "Runs", value: stats.runPlays },
        { label: "Pass/RPO", value: stats.passRpo },
        { label: "Throws", value: stats.thrown },
        { label: "Scrambles", value: stats.scrambles },
        { label: "Games", value: gamesCount },
      ]} />

      {/* Snap Position + Play Type side by side */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {([
          { id: "qb-snap", title: "Snap Position", rows: SNAP_POSITIONS.map(({ key, label }) => ({ key, label, n: stats.snapCounts[key] })) },
          { id: "qb-play-type", title: "Play Type", rows: PLAY_TYPES.map(({ key, label }) => ({ key, label, n: stats.typeCounts[key] })) },
        ]).map((box) => (
          <SectionCard key={box.id} id={box.id} title={box.title}>
            <div className="space-y-2.5 border-t border-line px-4 py-4">
              {box.rows.map(({ key, label, n }) => {
                const p2 = pct(n, stats.totalPlays);
                return (
                  <div key={key} className="flex items-center gap-3 text-[13px]">
                    <span className="w-24 flex-shrink-0 text-ink-2">{label}</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-selected">
                      <div className="h-full rounded-full bg-ink-3" style={{ width: `${p2 ?? 0}%` }} />
                    </div>
                    <span className="w-20 flex-shrink-0 text-right tabular-nums text-ink">
                      {n} <span className="text-ink-3">({fmtPct(p2)})</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </SectionCard>
        ))}
      </div>

      {/* Timing */}
      {stats.passRpo > 0 && (
        <SectionCard id="qb-timing" title="Timing" count={`${stats.passRpo} pass/RPO plays`}>
          <StatTiles inCard label="Timing" stats={TIMINGS.map(({ key, label }) => ({
            label, value: stats.timingCounts[key], tone: key === "sack" && stats.timingCounts[key] > 0 ? "bad" as const : null,
            note: fmtPct(pct(stats.timingCounts[key], stats.passRpo)),
          }))} />
        </SectionCard>
      )}

      {/* Accuracy + Catch% */}
      {stats.thrown > 0 && (
        <SectionCard id="qb-accuracy" title="Accuracy"
          count={<>{stats.graded} graded throws{stats.accCounts.tipped_ball > 0 && <> + {stats.accCounts.tipped_ball} tipped</>}</>}
          note={
            <span className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
              {stats.onTargetPct !== null && (
                <span className={`font-semibold ${onTargetColor(stats.onTargetPct)}`}>{stats.onTargetPct}% on target</span>
              )}
              {stats.compTracked > 0 && (
                <span className={`font-semibold ${stats.catchPct !== null && stats.catchPct >= 60 ? "text-good" : stats.catchPct !== null && stats.catchPct >= 50 ? "text-gold" : "text-bad"}`}>
                  {fmtPct(stats.catchPct)} catch rate
                  <span className="ml-1 font-normal text-ink-3">({stats.compTracked} tracked)</span>
                </span>
              )}
              {stats.touchTracked > 0 && (
                <span className={`font-semibold ${stats.touchPct !== null && stats.touchPct >= 80 ? "text-good" : stats.touchPct !== null && stats.touchPct >= 65 ? "text-gold" : "text-bad"}`}>
                  {fmtPct(stats.touchPct)} touch
                  <span className="ml-1 font-normal text-ink-3">({stats.touchCorrect}/{stats.touchTracked} correct)</span>
                </span>
              )}
              {stats.intPlays > 0 && (
                <span className="font-semibold text-bad">
                  {stats.intPlays} INT{stats.intPlays !== 1 ? "s" : ""}
                  {stats.intPct !== null && <span className="ml-1 font-normal">({stats.intPct}%)</span>}
                </span>
              )}
            </span>
          }>
          <StatTiles inCard label="Accuracy" stats={ACCURACIES.filter(({ key }) => key !== "tipped_ball").map(({ key, label }) => ({
            label, value: stats.accCounts[key], tone: key === "on_target" ? "good" as const : "bad" as const,
            note: fmtPct(pct(stats.accCounts[key], stats.graded)),
          }))} />

          {(stats.depthTierTotals.short + stats.depthTierTotals.mid + stats.depthTierTotals.deep) > 0 && (
            <>
              <div className={TABLE_BOX}>
                <table className={TABLE}>
                  <thead>
                    <tr className={HEAD_ROW}>
                      <th className={TH}>By Depth</th>
                      {(["short", "mid", "deep"] as const).map((tier) => (
                        <th key={tier} className={`${TH} text-right`}>
                          {tier === "short" ? "Short (U10)" : tier === "mid" ? "Mid (10–20)" : "Deep (20+)"}
                          <span className="ml-1.5 font-normal normal-case tracking-normal">{stats.depthTierTotals[tier]}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {ACCURACIES.filter(({ key }) => key !== "tipped_ball").map(({ key, label }) => {
                      const row = stats.accByDepth[key as Exclude<QBAccuracy, "tipped_ball">];
                      const isOnTarget = key === "on_target";
                      return (
                        <tr key={key} className={ROW}>
                          <td className={`${TD} font-semibold ${isOnTarget ? "text-good" : "text-ink"}`}>{label}</td>
                          {(["short", "mid", "deep"] as const).map((tier) => {
                            const n = row[tier];
                            const p2 = pct(n, stats.depthTierTotals[tier]);
                            return (
                              <td key={tier} className={`${TD} text-right tabular-nums ${n === 0 ? "text-ink-3" : isOnTarget ? "text-good" : "text-bad"}`}>
                                {n}
                                {n > 0 && <span className="ml-1 font-normal text-ink-3">({fmtPct(p2)})</span>}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className={`border-t border-line px-4 py-2.5 ${BLURB}`}>Percentages are within each depth tier — e.g., 30% high in &quot;Mid&quot; means 30% of mid-depth throws were high.</p>
            </>
          )}

          {stats.compTracked > 0 && (
            <>
              <StatTiles inCard label="Results" stats={[
                { label: "Caught", value: stats.caughtPlays, tone: "good", note: `of ${stats.compTracked}` },
                { label: "Incomplete", value: stats.incompletePlays },
                { label: "INT", value: stats.intPlays, tone: stats.intPlays > 0 ? "bad" : null },
                { label: "Catch%", value: <span className={onTargetColor(stats.catchPct)}>{fmtPct(stats.catchPct)}</span> },
              ]} />
              {stats.intPlays > 0 && (
                <StatTiles inCard label="Interceptions by type" stats={INT_TYPES.map(({ key, label }) => ({
                  label, value: stats.intTypeCounts[key] || "—",
                  note: key === "tipped" && stats.intReceiverFault > 0 ? <span className="text-good">{stats.intReceiverFault} receiver&apos;s fault</span> : undefined,
                }))} />
              )}
            </>
          )}
        </SectionCard>
      )}

      {/* Platform breakdown */}
      {stats.platformCharted > 0 && (
        <SectionCard id="qb-platform" title="Platform"
          count={<>{stats.platformCharted} of {stats.graded} graded throws charted{stats.platformMissing > 0 && <span className="text-gold"> · {stats.platformMissing} missing platform data</span>}</>}
          note={`Share % uses all ${stats.graded} graded throws as the denominator, so the four buckets may sum to less than 100% when older plays lack platform data. On-target % is within each bucket.`}>
          <StatTiles inCard label="Platform" stats={PLATFORM_BREAKDOWN.map(({ key, label }) => {
            const b = stats.platformBreakdown[key];
            return {
              label, value: b.n,
              note: <>{fmtPct(pct(b.n, stats.graded))} of throws<br />{ot(pct(b.ot, b.n))}</>,
            };
          })} />
        </SectionCard>
      )}

      {/* Pressure breakdown */}
      {stats.pressureCharted > 0 && (
        <SectionCard id="qb-pressure" title="Pressure"
          count={<>{stats.pressureCharted} of {stats.passRpo} pass/RPO plays charted{stats.pressureMissing > 0 && <span className="text-gold"> · {stats.pressureMissing} missing pressure data</span>}</>}
          note={`Share % uses all ${stats.passRpo} pass/RPO plays as the denominator. On-target % is within each pressure bucket, computed from graded throws only (sacks, throw-aways, scrambles, and tipped balls excluded).`}>
          <StatTiles inCard label="Pressure" stats={PRESSURES.map(({ key, label }) => {
            const b = stats.pressureBreakdown[key];
            return {
              label, value: b.total,
              note: (
                <>
                  {fmtPct(pct(b.total, stats.passRpo))} of pass/RPO<br />
                  {ot(pct(b.onTarget, b.gradedThrows), <span className="font-normal text-ink-3"> ({b.gradedThrows} graded)</span>)}<br />
                  <span className={b.sacks > 0 ? "text-bad" : undefined}>{b.sacks} sacks</span> · {b.throwAways} T.A. · {b.scrambles} scr.
                </>
              ),
            };
          })} />
        </SectionCard>
      )}

      {/* Pressure Handling breakdown */}
      {stats.handlingCharted > 0 && (
        <SectionCard id="qb-handling" title="Pressure Handling"
          count={<>{stats.handlingCharted} of {stats.pressuredPlaysCount} pressured plays charted{stats.handlingMissing > 0 && <span className="text-gold"> · {stats.handlingMissing} missing handling data</span>}</>}
          note="Only pressured plays are included (Clean Pocket excluded). Share % is within charted-handling plays so the buckets sum to 100%. On-target % is within each bucket, graded throws only.">
          <StatTiles inCard label="Pressure handling" stats={PRESSURE_HANDLINGS.map(({ key, label }) => {
            const b = stats.handlingBreakdown[key];
            return {
              label, value: b.total,
              note: <>{fmtPct(pct(b.total, stats.handlingCharted))} of handled<br />{ot(pct(b.onTarget, b.gradedThrows), <span className="font-normal text-ink-3"> ({b.gradedThrows} graded)</span>)}</>,
            };
          })} />
        </SectionCard>
      )}

      {/* Per-Dimension AAE Breakdown */}
      {stats.graded > 0 && (
        <SectionCard id="qb-aae" title="AAE Breakdown" count={`vs league baseline, by dimension · ${aaeBreakdown.ratedPasses} graded throws`}
          action={aaeBreakdown.total !== null ? (
            <span className={`font-display text-[22px] font-bold tabular-nums ${aaeBreakdown.total > 0 ? "text-good" : aaeBreakdown.total < 0 ? "text-bad" : "text-ink-2"}`}>
              {aaeBreakdown.total > 0 ? "+" : ""}{aaeBreakdown.total.toFixed(2)} pp
            </span>
          ) : (
            <span className="text-[13px] text-ink-3">no comparable league data yet</span>
          )}
          note="Each dimension compares this QB's on-target% to the league baseline weighted by his mix in that dimension. Null (&quot;—&quot;) means no plays had that dimension filled, or no league plays exist yet for those buckets. The overall AAE up top judges each throw against throws like it: a league model stacks every tag on the play (including Pressure Handling, which has no row of its own), so a deep ball thrown cross-body under pressure is expected to be harder than any one of those alone. It isn't simply the mean of these rows.">
          <div className={TABLE_BOX}>
            <table className={TABLE}>
              <thead>
                <tr className={HEAD_ROW}>
                  <th className={TH}>Dimension</th>
                  <th className={`${TH} text-right`}>AAE</th>
                  <th className={`${TH} text-right`}>Plays</th>
                </tr>
              </thead>
              <tbody>
                {aaeBreakdown.dims.map(({ key, label, aae, n }) => {
                  const isLowN = n > 0 && n < 5;
                  return (
                    <tr key={key} className={ROW}>
                      <td className={`${TD} text-ink`}>{label}</td>
                      <td className={`${TD} text-right font-semibold tabular-nums ${aae === null ? "text-ink-3" : aae > 0 ? "text-good" : aae < 0 ? "text-bad" : "text-ink-2"}`}>
                        {aae === null ? "—" : `${aae > 0 ? "+" : ""}${aae.toFixed(1)} pp`}
                      </td>
                      <td className={`${TD} text-right tabular-nums ${isLowN ? "text-gold" : "text-ink-3"}`} title={isLowN ? "Low sample — interpret cautiously" : undefined}>
                        {n}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* Depth Zone Grid */}
      {stats.thrown > 0 && (
        <SectionCard id="qb-depth" title="Accuracy by Depth & Location" note="Att · On-Target%">
          <div className={TABLE_BOX}>
            <table className={`${TABLE} min-w-[320px]`}>
              <thead>
                <tr className={HEAD_ROW}>
                  <th className={TH}>Depth</th>
                  {["Left", "Center", "Right"].map((l) => (
                    <th key={l} className={`${TH} text-center`}>{l}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {DEPTH_ROWS.map(({ label, depths }) => (
                  <tr key={label} className={ROW}>
                    <td className={`${TD} whitespace-nowrap text-ink`}>{label}</td>
                    {depths.map(({ key }) => {
                      const z = stats.zoneStats[key];
                      return (
                        <td key={key} className={`${TD} text-center`}>
                          {z.count > 0 ? (
                            <div>
                              <div className="tabular-nums text-ink-3">{z.count} att</div>
                              <div className={`font-semibold tabular-nums ${onTargetColor(z.onTargetPct)}`}>
                                {fmtPct(z.onTargetPct)}
                              </div>
                            </div>
                          ) : (
                            <span className="text-ink-3">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* Route Type × Coverage accuracy */}
      {Object.keys(stats.routeStats).length > 0 && (
        <SectionCard id="qb-routes" title="Accuracy by Route Type & Coverage" note="Att · On-Target%. M = Man coverage, Z = Zone coverage, OT% = on-target percentage.">
          <div className={TABLE_BOX}>
            <table className={`${TABLE} min-w-[500px]`}>
              <thead>
                <tr className={HEAD_ROW}>
                  <th className={TH}>Route</th>
                  <th className={`${TH} text-right`}>Total</th>
                  <th className={`${TH} text-right`}>OT%</th>
                  <th className={`${TH} border-l border-line text-right`}>Man</th>
                  <th className={`${TH} text-right`}>M OT%</th>
                  <th className={`${TH} border-l border-line text-right`}>Zone</th>
                  <th className={`${TH} text-right`}>Z OT%</th>
                </tr>
              </thead>
              <tbody>
                {ROUTE_TYPES
                  .filter((rt) => stats.routeStats[rt])
                  .sort((a, b) => (stats.routeStats[b]?.total ?? 0) - (stats.routeStats[a]?.total ?? 0))
                  .map((rt) => {
                    const rs = stats.routeStats[rt]!;
                    const otPct   = pct(rs.onTarget, rs.total);
                    const manOTPct  = pct(rs.manOT,  rs.man);
                    const zoneOTPct = pct(rs.zoneOT, rs.zone);
                    return (
                      <Fragment key={rt}>
                      <tr className={ROW}>
                        <td className={`${TD} font-semibold capitalize text-ink`}>{rt}</td>
                        <td className={`${TD} text-right tabular-nums`}>{rs.total}</td>
                        <td className={`${TD} text-right font-semibold tabular-nums ${onTargetColor(otPct)}`}>{fmtPct(otPct)}</td>
                        <td className={`${TD} text-right tabular-nums`}>{rs.man || "—"}</td>
                        <td className={`${TD} text-right tabular-nums ${onTargetColor(manOTPct)}`}>{rs.man > 0 ? fmtPct(manOTPct) : "—"}</td>
                        <td className={`${TD} text-right tabular-nums`}>{rs.zone || "—"}</td>
                        <td className={`${TD} text-right tabular-nums ${onTargetColor(zoneOTPct)}`}>{rs.zone > 0 ? fmtPct(zoneOTPct) : "—"}</td>
                      </tr>
                      {rs.subs.map((sub) => (
                        <tr key={`${rt}-${sub.key}`} className={ROW}>
                          <td className={TD}><SubRowName extra={sub.yards}>{sub.label}</SubRowName></td>
                          <td className={`${TD} text-right tabular-nums`}>{sub.total}</td>
                          <td className={`${TD} text-right tabular-nums`}>{fmtPct(pct(sub.onTarget, sub.total))}</td>
                          <td className={`${TD} text-right tabular-nums`}>{sub.man || "—"}</td>
                          <td className={`${TD} text-right tabular-nums`}>{sub.man > 0 ? fmtPct(pct(sub.manOT, sub.man)) : "—"}</td>
                          <td className={`${TD} text-right tabular-nums`}>{sub.zone || "—"}</td>
                          <td className={`${TD} text-right tabular-nums`}>{sub.zone > 0 ? fmtPct(pct(sub.zoneOT, sub.zone)) : "—"}</td>
                        </tr>
                      ))}
                      </Fragment>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* Coverage summary */}
      {stats.thrown > 0 && (stats.cvgStats.man.count > 0 || stats.cvgStats.zone.count > 0) && (
        <SectionCard id="qb-coverage" title="Accuracy by Coverage">
          <div className={TABLE_BOX}>
            <table className={TABLE}>
              <thead>
                <tr className={HEAD_ROW}>
                  <th className={TH}>Coverage</th>
                  <th className={`${TH} text-right`}>Throws</th>
                  <th className={`${TH} text-right`}>On Target</th>
                  <th className={`${TH} text-right`}>On Target%</th>
                </tr>
              </thead>
              <tbody>
                {(["man", "zone"] as const).map((cvg) => {
                  const c = stats.cvgStats[cvg];
                  const otPct = pct(c.onTarget, c.count);
                  return (
                    <tr key={cvg} className={ROW}>
                      <td className={`${TD} font-semibold capitalize text-ink`}>vs. {cvg}</td>
                      <td className={`${TD} text-right tabular-nums`}>{c.count}</td>
                      <td className={`${TD} text-right tabular-nums`}>{c.onTarget || "—"}</td>
                      <td className={`${TD} text-right font-semibold tabular-nums ${onTargetColor(otPct)}`}>{fmtPct(otPct)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* Play Notes */}
      <PlayerNotesList
        totalPlays={stats.totalPlays}
        notes={plays.map((p) => p.play_notes).filter((n): n is string => !!(n?.trim()))}
      />
    </div>
  );
}
