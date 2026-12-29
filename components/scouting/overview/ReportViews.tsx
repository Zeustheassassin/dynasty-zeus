"use client";
import type { ReactNode } from "react";
import type { ProspectWithStats } from "../../../lib/types";
import type { CompositePos } from "../../../lib/scouting/aeComposite";
import { gapDockLine, PRIME_END_AGE } from "../../../lib/scouting/dynastyScore";
import { draftCapitalLabel, draftRoundLabel, UNDRAFTED_ROUND } from "../../../lib/draftRound";
import { landingLines } from "../../../lib/scouting/landingSpot";
import { teamLandingTotal } from "../../../lib/scouting/teamLanding";
import { formatGrade } from "../../../lib/scouting/prospectGrade";
import { roleFitTooltip, roleInfo, roleLabel } from "../../../lib/scouting/roleFit";
import { poolRankText } from "../../../lib/scouting/roleStanding";
import { PFF_GRADE } from "../../../lib/scouting/readyToChart";
import { measuredFact } from "../../../lib/scouting/measuredSize";
import {
  classConsensusAt, consensusStatus, notOnConsensusTitle, projectedCapitalLabel, projectedUndraftedLabel,
} from "../../../lib/scouting/consensusBoard";
import { consensusMarkLines, consensusMarks, consensusMoveText } from "../../../lib/scouting/consensusHistory";
import { aeScoreMissingReason, dynastyScores, scorePieces, type AEKey } from "../../../lib/scouting/prospectScores";
import type { OverviewPage } from "../../../lib/scouting/overviewStats";
import { COLLEGE_ZONE_ACCURACY, COLLEGE_ZONE_SHARE, type QBFullSeasons } from "../../../lib/scouting/qbStyle";
import { ChipLegend, ColumnSection, MainSection, ReportCard, ScoreTile, SectionTitle, type Ranks } from "./ReportParts";
import { useReportTheme } from "./reportTheme";
import type { UseProspectReportReturn } from "./useProspectReport";

// The report's pages, drawn from useProspectReport: one view a screen tab.

const signed = (v: number, dp: number) => `${v >= 0 ? "+" : ""}${v.toFixed(dp)}`;
const toneOf = (v: number): "pos" | "neg" => (v >= 0 ? "pos" : "neg");

// The position's own AE metrics and PFF grade, beside the AE Score.
const AE_TILES: Record<CompositePos, { key: AEKey; label: string; what: string }[]> = {
  WR: [
    { key: "csae", label: "cSAE", what: "open % vs expected, core routes" },
    { key: "sae", label: "SAE", what: "open % vs expected, all routes" },
  ],
  QB: [{ key: "aae", label: "AAE", what: "accuracy vs expected, per throw" }],
  RB: [{ key: "srae", label: "SRAE", what: "run success vs expected" }],
  TE: [
    { key: "te_saer", label: "TE-SAER", what: "open % vs expected, routes" },
    { key: "te_saeb", label: "TE-SAEB", what: "block wins vs expected" },
  ],
};

function anyChip(page: OverviewPage, ranks: Ranks, id: string): boolean {
  return [...page.main, ...page.columns].some((s) => s.stats.some((st) => ranks.get(st.key)?.has(id)));
}

// ── Header ───────────────────────────────────────────────────

function ReportHeader({ kicker, p, facts, actions, report }: {
  kicker: string; p: ProspectWithStats; facts: string[]; actions?: ReactNode; report: UseProspectReportReturn;
}) {
  const t = useReportTheme();
  const fit = report.scores.roleFits.get(p.id);
  const hasGrade = p.pre_draft_grade != null || p.post_draft_grade != null;
  return (
    <div className="px-6 pt-6 pb-5 flex flex-wrap justify-between gap-4">
      <div className="min-w-0 flex flex-col gap-1.5">
        <div className={`text-[12px] font-semibold tracking-[0.12em] ${t.label}`}>{kicker}</div>
        {/* His name is the page's header card just above (site revamp R18): the report's own title is kept for
            screen readers. */}
        <h2 className="sr-only">{p.name}</h2>
        <div className={`text-sm ${t.muted}`}>{facts.join(" · ")}</div>
      </div>
      <div className="flex flex-wrap items-start gap-2">
        {fit && (
          <span className={`px-2.5 py-1.5 rounded-full border text-[13px] font-semibold ${t.pill.role}`} title={roleFitTooltip(fit)}>
            Projects {roleLabel(fit)}
            {fit.usedAs && fit.usedAs !== fit.best ? ` · used as ${roleInfo(fit.usedAs).label}` : ""}
          </span>
        )}
        {hasGrade && (
          <span className={`px-2.5 py-1.5 rounded-full border text-[13px] ${t.pill.grade}`}>
            Pre {formatGrade(p.pre_draft_grade)} · Post {formatGrade(p.post_draft_grade)}
          </span>
        )}
        {p.draft_round != null && (
          <span className={`px-2.5 py-1.5 rounded-full border text-[13px] font-semibold ${t.pill.round}`}>
            {p.draft_round === UNDRAFTED_ROUND ? "Undrafted" : `${draftRoundLabel(p.draft_round)} round${p.draft_pick ? `, pick ${p.draft_pick}` : ""}`}
            {p.draft_team ? ` · ${p.draft_team}` : ""}
          </span>
        )}
        {actions}
      </div>
    </div>
  );
}

/** Class · position · school · size · age, then the page's own facts. */
function bioFacts(p: ProspectWithStats, report: UseProspectReportReturn, more: string[]): string[] {
  const age = report.scores.ages.get(p.id);
  return [
    String(p.draft_class_year), p.position, p.school,
    p.height || null, p.weight ? `${p.weight} lb` : null,
    measuredFact(p),
    p.forty_time != null
      ? `${Number(p.forty_time).toFixed(2)} 40${p.forty_source === "pro_day" ? " (pro day)" : ""}`
      : p.forty_projected != null ? `~${Number(p.forty_projected).toFixed(2)} 40 (projected)` : null,
    age ? `Age ${age.estimated ? "~" : ""}${age.years.toFixed(1)}` : null,
    ...more,
  ].filter((x): x is string => !!x);
}

// ── Scores ───────────────────────────────────────────────────

function ScoreStrip({ p, pos, report }: { p: ProspectWithStats; pos: CompositePos; report: UseProspectReportReturn }) {
  const { scores, views, weights, prospects } = report;
  const sc = views.get(p.id) ?? null;
  // Rank among the scored prospects of his draft class at his position.
  const peers = prospects.filter((x) => x.position === pos && x.draft_class_year === p.draft_class_year && views.has(x.id));
  const rank = sc ? 1 + peers.filter((x) => views.get(x.id)!.score > sc.score).length : null;

  const tiles: ReactNode[] = [];
  if (sc) {
    const primaryKey = scores.composite.positions[pos].metrics[0]?.key;
    const trust = sc.components.find((c) => c.key === primaryKey)?.reliability;
    const lines = [`#${rank} of ${peers.length} · ${p.draft_class_year} ${pos}s`];
    const extra = [
      trust != null ? `Trust ${Math.round(trust * 100)}%` : null,
      sc.atDraft ? `at draft ${signed(sc.atDraft.score, 2)}` : null,
    ].filter(Boolean).join(" · ");
    if (extra) lines.push(extra);
    const title = [
      `${signed(sc.score, 2)} true-talent SDs vs the average charted ${pos}`,
      ...sc.components.map((c) =>
        `${c.label} ${c.text ?? signed(c.ae, c.perPlayer ? 2 : 1)} · ${Math.round(c.reliability * 100)}% taken as real → ` +
        (c.banded && c.contribution != null ? `${c.via ?? ""}, your table adds ${signed(c.contribution, 2)}` : c.contribution != null ? `${signed(c.z, 2)}, field time (${c.via ?? "snaps"}) adds ${signed(c.contribution, 2)}` : c.additive ? `adds ${signed(c.weight * c.z, 2)}` : signed(c.z, 2))),
      ...(sc.alignment ? [`Alignment: ${sc.alignment.label} → ${signed(sc.alignment.value, 2)}`] : []),
      ...(sc.traits ? [`Trait grades: ${sc.traits.label} → ${signed(sc.traits.value, 2)}`] : []),
      ...(sc.baseline ? [`${pos} baseline → ${signed(sc.baseline, 2)}`] : []),
      "Breakdown has it piece by piece.",
    ].join("\n");
    tiles.push(<ScoreTile key="ae" primary label="AE SCORE" value={signed(sc.score, 2)} tone={toneOf(sc.score)} lines={lines} title={title} />);
  } else {
    tiles.push(<ScoreTile key="ae" primary label="AE SCORE" value="—" tone="dim" lines={["Not scored yet", aeScoreMissingReason(scores.composite, pos)]} />);
  }

  // Each class's last consensus upload, read off the whole board: scoring him alone can't tell "left off it" from "joined since".
  const consensusAt = classConsensusAt(prospects);
  const d = sc ? dynastyScores([p], new Map([[p.id, sc]]), scores.hsClass, weights, { landing: scores.landing, rushing: scores.rushing, roleFits: scores.roleFits, consensusAt }).get(p.id) : undefined;
  const cs = consensusStatus(p, consensusAt);
  // His consensus rank's move since the last kept upload and the first (consensusHistory.ts, migration 139).
  const marks = d?.projected ? consensusMarks(report.consensus, p, d.projected.rank)
    : d?.projectedUndrafted ? consensusMarks(report.consensus, p, null) : null;
  const moveLine = marks?.last && marks.last.kind !== "same" ? [consensusMoveText(marks.last)] : [];
  const moveTitle = consensusMarkLines(marks);
  if (d) {
    const size = d.flags.reduce((s, f) => s + f.value, 0);
    const parts = [
      d.window != null ? `age ${signed(weights.age * d.window, 2)}` : "age unknown",
      ...(d.flags.length ? [`size ${signed(weights.size * size, 2)}`] : []),
      ...(d.speed?.value ? [`speed ${signed(weights.speed * d.speed.value, 2)}`] : []),
      ...(d.lightInside ? [`light inside ${signed(weights.lightInside * d.lightInside.value, 2)}`] : []),
      ...(d.rushing ? [`rushing ${signed(weights.rushing * d.rushing.value, 2)}`] : []),
    ];
    const ageTitle = d.rookieAge
      ? `Age ${d.rookieAge.years.toFixed(1)} as a rookie${d.rookieAge.estimated ? " (est. from HS class)" : ""}; ${pos} primes end at ${PRIME_END_AGE[pos]}`
      : "Age unknown";
    tiles.push(<ScoreTile key="dyn" label="DYNASTY" value={signed(d.dynasty, 2)} tone={toneOf(d.dynasty)} lines={[parts.join(" · ")]}
      title={[`AE Score ${signed(d.aeScore, 2)}`, ageTitle, ...d.flags.map((f) => `Size: ${f.label}`), ...(d.speed ? [`Speed: ${d.speed.label}`] : []), ...(d.lightInside ? [`Red flag: ${d.lightInside.label}`] : []), ...(d.rushing ? [`Rushing: ${d.rushing.label}`] : []), "Weighted by the Big Board's Dynasty sliders."].join("\n")} />);
    // The tape-vs-draft dock (dynastyScore.ts capitalGapDock): on the tile's line when it takes something off, in words in its title.
    const gapLine = gapDockLine(d, weights);
    const gapPart = d.gapDock ? [`gap ${signed(d.gapDock, 2)}`] : [];
    tiles.push(d.plus != null && d.draftCapital != null && p.draft_round != null
      ? <ScoreTile key="plus" label="DYNASTY+" value={signed(d.plus, 2)} tone={toneOf(d.plus)} lines={[`${p.draft_round === UNDRAFTED_ROUND ? "Undrafted" : p.draft_pick ? `pick ${p.draft_pick}` : `${draftRoundLabel(p.draft_round)} rd avg`} capital ${signed(weights.draft * d.draftCapital, 2)}`, ...gapPart, ...(d.landing?.competition?.value ? [`competition ${signed(weights.landing * d.landing.competition.value, 2)}`] : []), ...(d.landing?.standing?.value ? [`role standing ${signed(weights.role * d.landing.standing.value, 2)}`] : []), ...(teamLandingTotal(d.landing?.team, weights) ? [`team ${signed(teamLandingTotal(d.landing?.team, weights), 2)}`] : [])]}
          title={[`Draft capital from the ${draftCapitalLabel(p.draft_round, p.draft_pick, p.position)}, × the Big Board's Draft slider (${weights.draft}).`, ...(gapLine ? [gapLine] : []), ...landingLines(d.landing, p.draft_class_year, weights)].join("\n")} />
      : d.plus != null && d.draftCapital != null && d.projected
      // Projected from his consensus big board rank (consensusBoard.ts): capital only until his real pick.
      ? <ScoreTile key="plus" label="DYNASTY+ (PROJ)" value={signed(d.plus, 2)} tone={toneOf(d.plus)}
          lines={[[`consensus #${d.projected.rank}`, `capital ${signed(weights.draft * d.draftCapital, 2)}`, ...gapPart].join(" · "), ...moveLine]}
          title={[`Projected: draft capital from his ${projectedCapitalLabel(d.projected.rank, p.position, p.consensus_at)}, × the Big Board's Draft slider (${weights.draft}).`, ...moveTitle, ...(gapLine ? [gapLine] : []), "Capital only: the landing spot waits for his real pick, which replaces this."].join("\n")} />
      : d.plus != null && d.draftCapital != null && d.projectedUndrafted
      // Left off his class's consensus upload: projected undrafted (NC), the user's 2026-11-27 call.
      ? <ScoreTile key="plus" label="DYNASTY+ (NC)" value={signed(d.plus, 2)} tone={toneOf(d.plus)}
          lines={[["not on consensus", `undrafted capital ${signed(weights.draft * d.draftCapital, 2)}`, ...gapPart].join(" · "), ...moveLine]}
          title={[`Projected: ${projectedUndraftedLabel(p.consensus_at)}, so the undrafted capital (${signed(d.draftCapital, 2)}) × the Big Board's Draft slider (${weights.draft}).`, ...moveTitle, ...(gapLine ? [gapLine] : []), "His real round replaces this."].join("\n")} />
      : cs && cs.kind !== "ranked"
      ? <ScoreTile key="plus" label="DYNASTY+" value="—" tone="dim" lines={["not checked against consensus"]}
          title={notOnConsensusTitle(cs, p.draft_class_year)} />
      : <ScoreTile key="plus" label="DYNASTY+" value="—" tone="dim" lines={["shows once a round is set"]} />);
  } else {
    tiles.push(<ScoreTile key="dyn" label="DYNASTY" value="—" tone="dim" lines={["needs an AE Score"]} />);
  }

  for (const a of AE_TILES[pos]) {
    const v = scores.aeMaps[a.key].get(p.id) ?? null;
    tiles.push(<ScoreTile key={a.key} label={a.label.toUpperCase()} value={v == null ? "—" : signed(v, 1)} tone={v == null ? "dim" : toneOf(v)} lines={[v == null ? "under the sample floor" : a.what]} />);
  }
  const g = PFF_GRADE[pos];
  const grade = scores.pffVals.get(p.id)?.[g.key] ?? null;
  const pffGames = scores.pffVals.get(p.id)?.pff_g ?? null;
  tiles.push(<ScoreTile key="pff" label={g.label.toUpperCase()} value={grade == null ? "—" : grade.toFixed(1)} tone={grade == null ? "dim" : "plain"} lines={[grade == null ? "not imported yet" : `${pffGames} game${pffGames === 1 ? "" : "s"}`]} />);

  const t = useReportTheme();
  return <div className={`px-6 pb-6 grid gap-3 break-inside-avoid ${t.layout.strip}`}>{tiles}</div>;
}

// ── Dynasty by role (WR) ─────────────────────────────────────

/**
 * His Dynasty Score if he played X, Z or Slot (roleDynasty.ts): his separation
 * read the way each role weighs it. A pre-draft read apart from Dynasty and
 * Dynasty+; nothing ranks or sorts on it.
 */
function RoleDynastyRow({ p, report }: { p: ProspectWithStats; report: UseProspectReportReturn }) {
  const t = useReportTheme();
  const rd = report.roleDynasty.get(p.id);
  if (!rd || rd.roles.length === 0) return null;
  const fit = report.scores.roleFits.get(p.id);
  return (
    <section className={`px-6 pb-6 pt-5 flex flex-col gap-3 border-t break-inside-avoid ${t.divider}`}>
      <SectionTitle title="Dynasty by role · if he played it" />
      <div className={`text-xs ${t.muted}`}>
        His Dynasty Score ({signed(rd.dynasty, 2)}) with his separation read the way each role weighs it. Target data, alignment,
        age and size stay the same. Separate from Dynasty and Dynasty+: nothing ranks or sorts on it.
      </div>
      <div className={`grid gap-3 ${t.layout.strip}`}>
        {rd.roles.map((e) => {
          const label = roleInfo(e.role).label;
          const tags = [
            fit?.best === e.role ? "projects here" : null,
            fit?.usedAs === e.role ? "used here in college" : null,
            e.pendingWhy ? "thin sample" : null,
          ].filter(Boolean);
          const lines = [
            `${poolRankText(e.inClass)} · ${p.draft_class_year} WRs`,
            `${label} skill ${e.skill} (avg ${Math.round(e.poolSkill)})`,
            ...(tags.length ? [tags.join(" · ")] : []),
          ];
          const title = [
            `As ${label}: ${signed(e.score, 2)}`,
            `Dynasty ${signed(rd.dynasty, 2)}, minus his separation (${signed(rd.ownSeparation, 2)}), plus his separation at ${label} (${signed(e.separation, 2)})`,
            `${label} skill ${e.skill} vs the ${rd.pool}-WR pool's ${Math.round(e.poolSkill)}: ${signed(e.z, 2)} SDs`,
            ...e.drivers,
            ...(e.sizeNote ? [`Size: ${e.sizeNote}`] : []),
            ...(e.pendingWhy ? [`Thin sample: ${e.pendingWhy}`] : []),
          ].join("\n");
          return <ScoreTile key={e.role} label={`AS ${label.toUpperCase()}`} value={signed(e.score, 2)} tone={toneOf(e.score)} lines={lines} title={title} />;
        })}
      </div>
    </section>
  );
}

// ── QB: where he throws ──────────────────────────────────────

const FIELD_ROWS = [
  { band: "deep", label: "Deep 20+" },
  { band: "medium", label: "Intermediate 10–19" },
  { band: "short", label: "Short 0–9" },
  { band: "behind_los", label: "Behind the line" },
] as const;
const FIELD_COLS = [
  { side: "left", label: "Left" },
  { side: "center", label: "Middle" },
  { side: "right", label: "Right" },
] as const;

/** A tint for his share against college QBs': green more, red fewer, by how far off. */
function shareTint(share: number, college: number): string {
  const ratio = college > 0 ? share / college : 1;
  const strength = Math.min(1, Math.abs(Math.log2(ratio)) / 1.5);
  if (strength < 0.08) return "transparent";
  const a = (0.08 + 0.32 * strength).toFixed(2);
  return ratio >= 1 ? `rgba(16, 185, 129, ${a})` : `rgba(239, 68, 68, ${a})`;
}

/**
 * Where a QB throws over PFF's full college seasons (qbStyle.ts): each zone's
 * share of his attempts and his accuracy there, against college QBs'
 * (2024–25 FBS seasons with 200+ attempts). Middle is between the numbers.
 */
function FieldUsage({ full }: { full: QBFullSeasons }) {
  const t = useReportTheme();
  const span = full.seasons.length === 1 ? `${full.seasons[0]}` : `${full.seasons[0]}–${full.seasons[full.seasons.length - 1]}`;
  const attempts = Object.values(full.zones).reduce((a, z) => a + z.attempts, 0);
  return (
    <section className={`px-6 pb-6 pt-5 flex flex-col gap-3 border-t break-inside-avoid ${t.divider}`}>
      <SectionTitle title={`Where he throws · PFF full seasons, ${span}`} />
      <div className={`text-xs ${t.muted}`} title={full.teams}>
        {attempts} attempts ({full.teams}). Each zone: his share of attempts (college QBs in brackets) and his accuracy there.
        Green = more than college QBs throw there, red = fewer. Middle = between the numbers.
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm border-separate border-spacing-1">
          <thead>
            <tr className={`text-xs ${t.label}`}>
              <th className="text-left font-semibold w-36" />
              {FIELD_COLS.map((c) => <th key={c.side} className="font-semibold pb-1">{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {FIELD_ROWS.map((r) => (
              <tr key={r.band}>
                <td className={`text-xs font-semibold pr-2 ${t.label}`}>{r.label}</td>
                {FIELD_COLS.map((c) => {
                  const zone = `${c.side}_${r.band}`;
                  const z = full.zones[zone];
                  const college = COLLEGE_ZONE_SHARE[zone];
                  const collegeAcc = COLLEGE_ZONE_ACCURACY[zone];
                  return (
                    <td key={zone} className={`rounded px-2 py-2 text-center border ${t.divider}`} style={{ background: shareTint(z.share, college) }}
                      title={`${c.label}, ${r.label.toLowerCase()}: ${z.attempts} of ${attempts} attempts (${z.share.toFixed(1)}%; college QBs ${college}%). Accuracy ${z.accuracy == null ? "—" : `${z.accuracy.toFixed(1)}%`} on ${z.aimed} aimed (college QBs ${collegeAcc}%).`}>
                      <div className={`font-bold tabular-nums ${t.strong}`}>{z.share.toFixed(1)}%<span className={`ml-1 text-[12px] font-normal ${t.muted}`}>({college})</span></div>
                      <div className={`text-[12px] tabular-nums ${t.muted}`}>acc {z.accuracy == null ? "—" : `${Math.round(z.accuracy)}%`} ({Math.round(collegeAcc)})</div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ── Page 1: Overview ─────────────────────────────────────────

/** Page 1: the scores, then the numbers that say what he is. */
export function OverviewView({ report, actions }: { report: UseProspectReportReturn; actions?: ReactNode }) {
  const t = useReportTheme();
  const { p, pos, pages, ranks } = report;
  const page = p ? pages.get(p.id) : undefined;
  if (!p || !pos || !page) return null;
  return (
    <ReportCard label={`${p.name} player report`}>
      <ReportHeader kicker="PLAYER REPORT" p={p} facts={bioFacts(p, report, page.meta)} actions={actions} report={report} />
      <ScoreStrip p={p} pos={pos} report={report} />
      <RoleDynastyRow p={p} report={report} />
      {page.main.map((s) => <MainSection key={s.key} section={s} ranks={ranks} id={p.id} />)}
      {pos === "QB" && report.scores.qbFull.get(p.id) && <FieldUsage full={report.scores.qbFull.get(p.id)!} />}
      {page.columns.length > 0 && (
        <div className={`border-t grid ${t.layout.band} ${t.divider}`}>
          {page.columns.map((s) => <ColumnSection key={s.key} section={s} ranks={ranks} id={p.id} />)}
        </div>
      )}
      <ChipLegend show={anyChip(page, ranks, p.id)} pos={pos} />
    </ReportCard>
  );
}

// ── AE Score, piece by piece ─────────────────────────────────

/** How the AE Score adds up: each piece's number, trust, weight and what it adds. */
export function ScorePiecesView({ report }: { report: UseProspectReportReturn }) {
  const t = useReportTheme();
  const { p, pos, views, scores } = report;
  if (!p || !pos) return null;
  const sc = views.get(p.id);
  const pc = scores.composite.positions[pos];
  const pieces = sc && !sc.lockedAt ? scorePieces(sc, pc) : [];
  const biggest = Math.max(0.01, ...pieces.map((x) => Math.abs(x.add)));
  return (
    <ReportCard label={`${p.name} AE Score piece by piece`}>
      <section className="px-6 py-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <SectionTitle title="AE Score, piece by piece" />
          {sc && <span className={`text-sm ${t.muted}`}>AE Score <span className={`font-bold ${sc.score >= 0 ? t.pos : t.neg}`}>{signed(sc.score, 2)}</span></span>}
        </div>
        {!sc ? (
          <div className={`text-sm ${t.muted}`}>Not scored yet: {aeScoreMissingReason(scores.composite, pos)}.</div>
        ) : sc.lockedAt ? (
          <div className={`text-sm ${t.muted}`}>This is his draft-day score ({new Date(sc.lockedAt).toLocaleDateString()}); there is no live score to break down.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[600px]">
              <thead>
                <tr className={`border-b text-xs text-right ${t.divider} ${t.label}`}>
                  <th className="text-left font-semibold pb-2 pr-3">Piece</th>
                  <th className="font-semibold pb-2 px-3">His number</th>
                  <th className="font-semibold pb-2 px-3">Trust</th>
                  <th className="font-semibold pb-2 px-3">Weight</th>
                  <th className="text-left font-semibold pb-2 pl-3 w-[32%]">Adds</th>
                </tr>
              </thead>
              <tbody>
                {pieces.map((x) => (
                  <tr key={x.key} className={`border-b ${t.rowRule}`}>
                    <td className={`py-2.5 pr-3 font-medium ${t.body}`}>{x.label}</td>
                    <td className={`py-2.5 px-3 text-right tabular-nums ${t.body}`}>{x.value}</td>
                    <td className={`py-2.5 px-3 text-right tabular-nums ${t.muted}`}>{x.trust == null ? "—" : `${Math.round(x.trust * 100)}%`}</td>
                    <td className={`py-2.5 px-3 text-right tabular-nums ${t.muted}`}>{x.weight ?? "—"}</td>
                    <td className="py-2.5 pl-3">
                      <div className="flex items-center gap-2.5">
                        <div className={`flex-1 h-2 rounded overflow-hidden ${t.track}`}>
                          <div className={`h-full ${x.add >= 0 ? t.fill.chart : "bg-red-500"}`} style={{ width: `${(Math.abs(x.add) / biggest) * 100}%` }} />
                        </div>
                        <span className={`w-14 text-right font-semibold tabular-nums ${x.add >= 0 ? t.pos : t.neg}`}>{signed(x.add, 2)}</span>
                      </div>
                    </td>
                  </tr>
                ))}
                <tr>
                  <td className={`pt-3 pr-3 font-bold ${t.strong}`} colSpan={4}>AE Score</td>
                  <td className={`pt-3 pl-3 text-right font-bold tabular-nums ${sc.score >= 0 ? t.pos : t.neg}`}>{signed(sc.score, 2)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
        {sc?.atDraft && <div className={`text-xs ${t.muted}`}>At the draft: {signed(sc.atDraft.score, 2)} (saved {new Date(sc.atDraft.lockedAt).toLocaleDateString()}).</div>}
        {sc && (
          <div className={`text-xs leading-relaxed ${t.muted}`}>
            Each piece&apos;s number is pulled toward the average by how far its sample is trusted, then put in true-talent spreads
            for the position. A piece adds its weight times that, over the summed weights. Opponent strength is already taken out of
            the AE numbers it applies to.
          </div>
        )}
      </section>
    </ReportCard>
  );
}

// ── Production ───────────────────────────────────────────────

/** Every production number over his games, with where each ranks. */
export function ProductionView({ report }: { report: UseProspectReportReturn }) {
  const t = useReportTheme();
  const { p, pos, production, productionRanks } = report;
  const page = p ? production.get(p.id) : undefined;
  if (!p || !pos || !page) return null;
  const has = page.meta.length > 0;
  return (
    <ReportCard label={`${p.name} production`}>
      <ReportHeader kicker="PRODUCTION" p={p} facts={bioFacts(p, report, page.meta)} report={report} />
      {has ? (
        page.main.map((s) => <MainSection key={s.key} section={s} ranks={productionRanks} id={p.id} />)
      ) : (
        <div className={`border-t px-6 py-8 text-sm ${t.divider} ${t.muted}`}>
          No production numbers for his games yet: link and import them in Scouting → PFF Links.
        </div>
      )}
      {has && <ChipLegend show={anyChip(page, productionRanks, p.id)} pos={pos} />}
    </ReportCard>
  );
}
