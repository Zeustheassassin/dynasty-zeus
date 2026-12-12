"use client";
import { useMemo, useState } from "react";
import type { Prospect } from "../../../lib/types";
import {
  COMP_MIN_GAMES, COMP_MIN_POOL, COMP_MODEL, COMP_POSITIONS, COMP_QUALITY, buildCompPool, compGameTallies, compPlayers, compTier, pairUseMatch,
  prospectComps, qualityMeasures, qualityModel, type CompMatch, type CompPosition, type CompQualityRow, type CompTier, type CompTrait, type ProspectComps,
} from "../../../lib/scouting/playerComps";
import {
  PROJECTION_MIN, PROJECTION_MODEL, prospectProjection, type ProjectionMatch, type ProjectionTrait, type ProspectProjection,
} from "../../../lib/scouting/compProjection";
import type { RoleFit } from "../../../lib/scouting/roleFit";
import { UNDRAFTED_ROUND, draftRoundLabel } from "../../../lib/draftRound";
import { qualityGameTallies } from "../../../lib/scouting/compQuality";
import { useScoutingNav } from "../shared/ScoutingNav";
import { ReportCard, SectionTitle } from "./ReportParts";
import { useReportTheme } from "./reportTheme";
import type { OverviewData } from "./useProspectReport";

// The prospect page's "Closest prospects" card (player comps C2, 2026-12-11): which of the user's own charted
// prospects at the position is used most like this one (playerComps.ts). Under the Overview report.
// Since C3 each comp also says how good the two are at it, on the results that repeat between halves of a
// prospect's games (RB only on 2026-12-11); the match and the order stay on use.
// Since C4 the card opens on "projects like" (compProjection.ts): whose profile for the next level is most like his,
// from the role buckets the Big Board shows, among every class (the user: "These players have the most simular
// profiles for the next level"). "Used like" is the other view, one click away.

const TIER_PILL: Record<CompTier, string> = {
  Elite: "border-emerald-800 bg-emerald-950 text-emerald-300",
  Strong: "border-blue-800 bg-blue-950 text-blue-300",
  Moderate: "border-slate-700 bg-slate-800 text-slate-300",
  Loose: "border-slate-800 bg-slate-900 text-slate-500",
};
const TIER_BAR: Record<CompTier, string> = {
  Elite: "bg-emerald-400", Strong: "bg-blue-400", Moderate: "bg-slate-400", Loose: "bg-slate-600",
};
const POS_PLURAL: Record<CompPosition, string> = { QB: "QBs", RB: "RBs", WR: "WRs", TE: "TEs" };

const pct = (v: number) => `${Math.round(v * 100)}%`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Slot: 85% and 80% of snaps (pool 32%)". */
export function compTraitText(t: CompTrait): string {
  return `${t.label}: ${pct(t.his)} and ${pct(t.theirs)} of ${t.of} (pool ${pct(t.pool)})`;
}

const signed = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1)}`;

/** "Run success: +13.5 and +4.0 pts above expected (202 and 117 runs)": his number first, then the comp's. */
export function compResultText(r: CompQualityRow): string {
  const show = (v: number | null) => (v == null ? "too few" : r.kind === "above" ? signed(v) : pct(v));
  const reps = `(${r.hisReps} and ${r.theirReps} ${r.of})`;
  return r.kind === "above"
    ? `${r.label}: ${show(r.his)} and ${show(r.theirs)} pts above expected ${reps}`
    : `${r.label}: ${show(r.his)} and ${show(r.theirs)} ${reps}`;
}

const listed = (xs: readonly string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const POS_ONE: Record<CompPosition, string> = { QB: "quarterback", RB: "back", WR: "receiver", TE: "tight end" };

/**
 * What the card says about the "how good" side under the comps. With one: which results are read, and that they
 * sit beside the match. Without: that nothing tried repeats yet at the position. Exported for its test.
 */
export function compResultsNote(pos: CompPosition, on: boolean): string {
  const model = qualityModel(COMP_MODEL[pos]);
  if (on && model) {
    // Each result with how much of a gap in it is the player: spelled out on the first, a bare share after.
    const read = qualityMeasures(pos).filter((m) => model.measures[m.key]?.shown).map((m, i) => {
      const share = pct(model.measures[m.key].reliability);
      return `${m.label.toLowerCase()} (${i === 0 ? `at the usual sample about ${share} of a gap between two ${POS_ONE[pos]}s is the player, the rest luck` : share})`;
    });
    return `How good at it sits beside the match and never moves it. Only results that repeat between two halves of a ${POS_ONE[pos]}'s games are read, `
      + `his number first, then the comp's: ${listed(read)}. Each is pulled toward the pool for its sample before the two are compared: `
      + "results match 100 = the same level, 50 = as far apart as two of them usually are.";
  }
  const tried = COMP_QUALITY[pos].flatMap((g) => g.measures).filter((m) => !m.sliceOf).map((m) => m.label.toLowerCase());
  return `It reads how he is used, not how good he is: none of the results tried (${listed(tried)}) repeats between two halves of a ${POS_ONE[pos]}'s games `
    + "on the charting so far, so comparing two of them on those would mostly compare luck. It is measured again at each refit.";
}

/** "1st round, pick 8 (WAS)", "Undrafted", or null before his draft. */
export function draftText(p: Pick<Prospect, "draft_round" | "draft_pick" | "draft_team">): string | null {
  if (p.draft_round == null) return null;
  if (p.draft_round === UNDRAFTED_ROUND) return "Undrafted";
  return `${draftRoundLabel(p.draft_round)} round${p.draft_pick ? `, pick ${p.draft_pick}` : ""}${p.draft_team ? ` (${p.draft_team})` : ""}`;
}

/** A reading both sit clear of average on ("vs zone: +5.0 pts on 80 routes · +4.1 pts on 95 routes"), or one that
 *  sets them apart ("... against ..."): his first, then the comp's. */
export function projectionTraitText(t: ProjectionTrait, kind: "shared" | "differs"): string {
  return `${t.label}: ${t.his} ${kind === "shared" ? "·" : "against"} ${t.theirs}`;
}

/** The line under the title of the "projects like" view. Exported for its test. */
export function projectionIntro(pos: CompPosition, state: ProspectProjection): string {
  const n = POS_PLURAL[pos], min = PROJECTION_MIN[pos];
  switch (state.kind) {
    case "pool_small":
      return `Comps show once ${COMP_MIN_POOL} of your ${n} have role buckets on more than a thin sample (${state.pool} today).`;
    case "not_fitted":
      return PROJECTION_MODEL[pos]?.fit?.first != null
        ? `Not shown for ${n} yet: on the charting so far a ${POS_ONE[pos]}'s role buckets from half his games don't find his other half more often than a guess, `
          + `so a match would mostly rank luck (${state.pool} could be a comp). It is measured again at each refit (npx jiti scripts/model/fit-comp-projection.ts --refresh --write).`
        : `${state.pool} of your ${n} could be a comp: they show once the fit is run on them (npx jiti scripts/model/fit-comp-projection.ts --refresh --write).`;
    case "no_role":
      return `He needs role buckets first: ${min.n}+ charted ${min.unit}. ${state.pool} of your ${n} could be a comp.`;
    case "none":
      return `None of your ${state.pool} ${n} shares enough readings with him to compare.`;
    case "comps":
      return `His profile for the next level against your ${state.pool - (state.thin ? 0 : 1)} other ${n} with role buckets on more than a thin sample, every class, drafted or not. `
        + `He projects as ${state.role} on ${state.sample.n} ${state.sample.unit}. Match 100 = the same profile; 50 = as far apart as two of them usually are.`
        + (state.thin ? " His own sample is thin, so he reads near average on everything: a first look only." : "");
  }
}

/** What the "projects like" view says under the comps: what it reads, and how far to trust it. Exported for its test. */
export function projectionNote(pos: CompPosition): string {
  const model = PROJECTION_MODEL[pos];
  const read = model ? Object.values(model.measures).filter((m) => m.weight > 0) : [];
  const solid = read.reduce((sum, m) => sum + m.weight * m.reliability, 0);
  const check = model?.fit?.first != null && model.fit.chance != null
    ? ` Checked by profiling each ${POS_ONE[pos]} from half his games: his own other half is the closest of all ${pct(model.fit.first)} of the time (a guess: ${pct(model.fit.chance)}).`
    : "";
  return "It reads the role buckets the Big Board shows: his match at every role of the position, and the skills under them, each already pulled to average for its sample. "
    + "Where he lined up is left to Used like. A prospect on a thin sample can have comps but is never offered as one. "
    + `How far to trust it: at the usual sample about ${pct(solid)} of a gap between two ${POS_ONE[pos]}s is the players, the rest is which games were charted.${check} `
    + "A drafted comp shows where he was picked; how he has played in the NFL isn't on the card yet.";
}

/** The line under the title: what is compared, and with whom. Exported for its test. */
export function compsIntro(pos: CompPosition, state: ProspectComps): string {
  const n = POS_PLURAL[pos];
  switch (state.kind) {
    case "pool_small":
      return `Comps show once ${COMP_MIN_POOL} of your ${n} have ${COMP_MIN_GAMES} games charted in the app (${state.pool} today).`
        + (state.games < COMP_MIN_GAMES ? ` He has ${plural(state.games, "game")}.` : "");
    case "not_fitted":
      return `${state.pool} of your ${n} now have ${COMP_MIN_GAMES} games charted in the app: the comps show once the fit is run on them (npx jiti scripts/model/fit-player-comps.ts --refresh --write).`;
    case "needs_games":
      return `He needs ${COMP_MIN_GAMES} games charted in the app to have comps: he has ${state.games}, so ${plural(COMP_MIN_GAMES - state.games, "more game")}. `
        + `${state.pool} of your ${n} have enough.`;
    case "none":
      return `None of your ${state.pool} ${n} with ${COMP_MIN_GAMES}+ games shares enough charted plays with him to compare.`;
    case "comps":
      return `How he is used against your ${state.pool - 1} other ${n} with ${COMP_MIN_GAMES}+ games charted in the app (he has ${state.games}). `
        + "Match 100 = used the same way; 50 = as far apart as two of them usually are. A prospect's own two halves of games read about 80.";
  }
}

function CompCard({ c, prospect, subject, onOpen }: { c: CompMatch; prospect: Prospect | undefined; subject: string; onOpen?: (p: Prospect) => void }) {
  const t = useReportTheme();
  const name = prospect?.name ?? "Unknown prospect";
  const results = c.results && c.results.rows.length > 0 ? c.results : null;
  const facts = [prospect?.draft_class_year, prospect?.school, plural(c.games, "game")].filter(Boolean).join(" · ");
  const drove = c.groups[0];
  const title = [
    `${name}: match ${Math.round(c.match)} (${c.tier})`,
    ...c.groups.map((g) => `${g.label}: ${Math.round(g.match)}`),
    c.coverage < 0.999 ? `Compared on ${pct(c.coverage)} of the fingerprint: one of the two has too few plays for the rest.` : null,
  ].filter(Boolean).join("\n");
  return (
    <li className={`p-4 rounded-lg border flex flex-col gap-3 ${t.tile}`} title={title}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex flex-col gap-0.5">
          {prospect && onOpen
            ? <button type="button" onClick={() => onOpen(prospect)} className={`text-left font-semibold truncate hover:underline ${t.strong}`}>{name}</button>
            : <span className={`font-semibold truncate ${t.strong}`}>{name}</span>}
          <span className={`text-xs ${t.muted}`}>{facts}</span>
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          <span className={`text-3xl font-bold leading-none tabular-nums ${t.strong}`}>{Math.round(c.match)}</span>
          <span className={`px-2 py-0.5 rounded-full border text-[12px] font-semibold ${TIER_PILL[c.tier]}`}>{c.tier}</span>
        </div>
      </div>
      <div className="flex flex-col gap-1.5" aria-label="Match by part">
        {c.groups.map((g) => (
          <div key={g.key} className="grid grid-cols-[minmax(0,1fr)_64px_28px] items-center gap-2">
            <span className={`text-xs truncate ${g === drove ? t.body : t.muted}`}>{g.label}</span>
            <div className={`h-1.5 rounded overflow-hidden ${t.track}`}>
              <div className={`h-full ${TIER_BAR[compTier(g.match)]}`} style={{ width: `${Math.max(2, Math.min(100, g.match))}%` }} />
            </div>
            <span className={`text-xs text-right tabular-nums ${t.muted}`}>{Math.round(g.match)}</span>
          </div>
        ))}
      </div>
      {c.shared.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className={`text-[12px] font-semibold tracking-wider uppercase ${t.label}`}>Both, apart from the pool</span>
          {c.shared.map((s) => (
            <span key={`${s.mix}.${s.cat}`} className={`text-xs ${t.body}`}>
              <span aria-hidden="true" className={s.z > 0 ? t.pos : t.neg}>{s.z > 0 ? "▲" : "▼"} </span>
              {compTraitText(s)}
            </span>
          ))}
        </div>
      ) : (
        <span className={`text-xs ${t.muted}`}>Nothing both sit far from the pool on: close in the usual spots.</span>
      )}
      {results && (
        <div className="flex flex-col gap-1" aria-label="How good at it">
          <div className="flex items-baseline justify-between gap-2">
            <span className={`text-[12px] font-semibold tracking-wider uppercase ${t.label}`}>How good at it</span>
            {results.match != null && (
              <span
                className={`text-xs tabular-nums ${t.muted}`}
                title={"Results match: 100 = the same level, 50 = as far apart as two of them usually are. It doesn't move the match above."
                  + (results.coverage < 0.999 ? ` Compared on ${pct(results.coverage)} of the results: one of the two has too few reps for the rest.` : "")}
              >
                results match <span className={`font-semibold ${t.body}`}>{Math.round(results.match)}</span>
              </span>
            )}
          </div>
          {results.rows.map((r) => (
            <span key={r.key} className={`text-xs ${t.body}`} title={`${subject} first, then ${name}.`}>{compResultText(r)}</span>
          ))}
        </div>
      )}
    </li>
  );
}

function ProjectionCard({ c, prospect, subject, used, onOpen }: {
  c: ProjectionMatch; prospect: Prospect | undefined; subject: string; used: number | null; onOpen?: (p: Prospect) => void;
}) {
  const t = useReportTheme();
  const name = prospect?.name ?? "Unknown prospect";
  const facts = [prospect?.draft_class_year, prospect?.school, prospect ? draftText(prospect) : null, `${c.sample.n} ${c.sample.unit}`].filter(Boolean).join(" · ");
  const drove = c.groups[0];
  const title = [
    `${name}: match ${Math.round(c.match)} (${c.tier})`,
    ...c.groups.map((g) => `${g.label}: ${Math.round(g.match)}`),
    c.coverage < 0.999 ? `Compared on ${pct(c.coverage)} of the profile: one of the two has no reading for the rest.` : null,
  ].filter(Boolean).join("\n");
  return (
    <li className={`p-4 rounded-lg border flex flex-col gap-3 ${t.tile}`} title={title}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex flex-col gap-0.5">
          {prospect && onOpen
            ? <button type="button" onClick={() => onOpen(prospect)} className={`text-left font-semibold truncate hover:underline ${t.strong}`}>{name}</button>
            : <span className={`font-semibold truncate ${t.strong}`}>{name}</span>}
          <span className={`text-xs ${t.muted}`}>{facts}</span>
          <span className={`text-xs ${t.body}`}>Projects as <span className="font-semibold">{c.role}</span></span>
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          <span className={`text-3xl font-bold leading-none tabular-nums ${t.strong}`}>{Math.round(c.match)}</span>
          <span className={`px-2 py-0.5 rounded-full border text-[12px] font-semibold ${TIER_PILL[c.tier]}`}>{c.tier}</span>
        </div>
      </div>
      <div className="flex flex-col gap-1.5" aria-label="Match by part">
        {c.groups.map((g) => (
          <div key={g.key} className="grid grid-cols-[minmax(0,1fr)_64px_28px] items-center gap-2">
            <span className={`text-xs truncate ${g === drove ? t.body : t.muted}`}>{g.label}</span>
            <div className={`h-1.5 rounded overflow-hidden ${t.track}`}>
              <div className={`h-full ${TIER_BAR[compTier(g.match)]}`} style={{ width: `${Math.max(2, Math.min(100, g.match))}%` }} />
            </div>
            <span className={`text-xs text-right tabular-nums ${t.muted}`}>{Math.round(g.match)}</span>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-1" aria-label="Role match">
        <span className={`text-[12px] font-semibold tracking-wider uppercase ${t.label}`}>Role match</span>
        {c.roles.map((r) => (
          <span key={r.role} className={`text-xs tabular-nums ${t.body}`} title={`${subject} first, then ${name}.`}>{r.label}: {r.his}% and {r.theirs}%</span>
        ))}
      </div>
      {c.shared.length > 0 && (
        <div className="flex flex-col gap-1" aria-label="Both">
          <span className={`text-[12px] font-semibold tracking-wider uppercase ${t.label}`}>Both</span>
          {c.shared.map((s) => (
            <span key={s.key} className={`text-xs ${t.body}`} title={`${subject} first, then ${name}.`}>
              <span aria-hidden="true" className={s.side > 0 ? t.pos : t.neg}>{s.side > 0 ? "▲" : "▼"} </span>
              {projectionTraitText(s, "shared")}
            </span>
          ))}
        </div>
      )}
      {c.differs.length > 0 && (
        <div className="flex flex-col gap-1" aria-label="Where they part">
          <span className={`text-[12px] font-semibold tracking-wider uppercase ${t.label}`}>Where they part</span>
          {c.differs.map((s) => (
            <span key={s.key} className={`text-xs ${t.body}`} title={`${subject} first, then ${name}.`}>{projectionTraitText(s, "differs")}</span>
          ))}
        </div>
      )}
      {used != null && (
        <span className={`text-xs tabular-nums ${t.muted}`} title="How alike the two are used, on games charted in the app (the Used like view). It doesn't move the match above.">
          used like <span className={`font-semibold ${t.body}`}>{Math.round(used)}</span>
        </span>
      )}
    </li>
  );
}

type CompsView = "projects" | "used";
const VIEWS: readonly { key: CompsView; label: string }[] = [{ key: "projects", label: "Projects like" }, { key: "used", label: "Used like" }];

/**
 * "Closest prospects": his comps among the user's own charted prospects at his position. Two views:
 * - Projects like (the one it opens on, given `roleFits`): whose profile for the next level is most like his, from
 *   every prospect's role buckets, every class. Each card has the match and tier, the comp's role and where he was
 *   drafted, both players' match at the roles, what both do well or badly and where they part, and how alike the two
 *   are used.
 * - Used like: how he is used, from games charted in the app only (C2), with how good each is at it beside (C3).
 * A name opens that prospect's page. Without `roleFits` only Used like shows.
 */
export default function ClosestProspects({ prospectId, data, roleFits }: { prospectId: string; data: OverviewData; roleFits?: ReadonlyMap<string, RoleFit> }) {
  const t = useReportTheme();
  const nav = useScoutingNav();
  const { prospects, games, rbPlays, qbPlays, tePlays, gameRouteCells, gradingData, gameAlignment } = data;
  const prospect = prospects.find((p) => p.id === prospectId);
  const pos = prospect && (COMP_POSITIONS as readonly string[]).includes(prospect.position) ? prospect.position as CompPosition : null;

  const players = useMemo(() => {
    if (!pos) return null;
    const src = { rbPlays, qbPlays, tePlays, alignment: gameAlignment ?? [], routeCells: gameRouteCells, routeCounts: gradingData.routeCounts };
    // The "how good" tallies refit the position's difficulty models, so they are built only where a result is read.
    const side = qualityModel(COMP_MODEL[pos]);
    const shown = side && new Set(Object.entries(side.measures).filter(([, m]) => m.shown).map(([key]) => key));
    const results = shown ? qualityGameTallies(pos, { ...src, games, routeTagCells: gradingData.routeTagCells }, shown) : undefined;
    return compPlayers(pos, prospects, games, compGameTallies(pos, src), results);
  }, [pos, prospects, games, rbPlays, qbPlays, tePlays, gameAlignment, gameRouteCells, gradingData.routeCounts, gradingData.routeTagCells]);
  const state = useMemo(() => (pos && players ? prospectComps(pos, players, prospectId) : null), [pos, players, prospectId]);
  const projection = useMemo(() => (pos && roleFits ? prospectProjection(pos, roleFits, prospectId) : null), [pos, roleFits, prospectId]);
  const usePool = useMemo(() => (pos && players && projection?.kind === "comps" ? buildCompPool(pos, players) : null), [pos, players, projection]);
  const [picked, setPicked] = useState<CompsView>("projects");
  const view: CompsView = projection ? picked : "used";

  if (!prospect || !pos || !state) return null;
  const byId = new Map(prospects.map((p) => [p.id, p]));
  return (
    <ReportCard label={`${prospect.name}: closest prospects`}>
      <section className="px-6 py-5 flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionTitle title={`Closest prospects · ${view === "projects" ? "projects like him" : "used like him"}`} />
            {projection && (
              <div className="flex gap-1" role="group" aria-label="What the comps compare">
                {VIEWS.map((v) => (
                  <button
                    key={v.key}
                    type="button"
                    aria-pressed={view === v.key}
                    onClick={() => setPicked(v.key)}
                    className={`px-2.5 py-1 rounded-full border text-xs font-semibold ${view === v.key ? TIER_PILL.Strong : TIER_PILL.Loose}`}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className={`text-xs leading-relaxed ${t.muted}`}>{view === "projects" && projection ? projectionIntro(pos, projection) : compsIntro(pos, state)}</p>
        </div>
        {view === "projects" && projection?.kind === "comps" && (
          <ul className={`grid gap-3 ${t.layout.lg}`}>
            {projection.comps.map((c) => (
              <ProjectionCard
                key={c.id} c={c} prospect={byId.get(c.id)} subject={prospect.name} onOpen={nav?.step}
                used={usePool ? pairUseMatch(usePool, prospectId, c.id) : null}
              />
            ))}
          </ul>
        )}
        {view === "projects" && projection?.kind === "comps" && (
          <p className={`text-xs leading-relaxed ${t.muted}`}>{projectionNote(pos)}</p>
        )}
        {view === "used" && state.kind === "comps" && (
          <ul className={`grid gap-3 ${t.layout.lg}`}>
            {state.comps.map((c) => <CompCard key={c.id} c={c} prospect={byId.get(c.id)} subject={prospect.name} onOpen={nav?.step} />)}
          </ul>
        )}
        {view === "used" && state.kind === "comps" && (
          <p className={`text-xs leading-relaxed ${t.muted}`}>
            Every prospect charted in the app is class 2027 or later, so a comp says he is used like this other prospect, not what either
            turned into: there are no NFL results behind it yet. {compResultsNote(pos, state.results)}
            {pos === "RB" ? " A back's explosive and broken-tackle runs count as run style, in the match." : ""} Games from the April import
            aren&apos;t counted.
          </p>
        )}
      </section>
    </ReportCard>
  );
}
