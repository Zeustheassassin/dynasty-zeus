"use client";
// ============================================================
// Analysis → NFL report card (stage 18 of the 2026-11-29 prediction-model
// plan): a drafted class's board against its players' first three NFL seasons
// (final after year 3). The grading is lib/scouting/reportCard.ts; the seasons
// load in hooks/useScoutingReportCard.ts.
// ============================================================

import { useMemo, useState } from "react";
import type { Prospect } from "../../../lib/types";
import {
  buildReportCard, reportCardClasses, REPORT_YEARS, FINISH_MIN_GAMES, PAIR_MIN_GAP, CALL_MIN_GAP, MIN_POSITION_N,
  type BoardCall, type CardPlayer, type PlayerSeason, type RaterGrade,
} from "../../../lib/scouting/reportCard";
import { useScoutingReportCard } from "../../../hooks/useScoutingReportCard";
import { ROOKIE_MODEL } from "../../../hooks/useRookieProjections";
import { formatGrade, gradeTier } from "../../../lib/scouting/prospectGrade";
import { TIER_META } from "../../../lib/draft/playerTier";

const th = "px-2 py-1 text-left font-medium text-slate-500 whitespace-nowrap";
const td = "px-2 py-1 whitespace-nowrap text-slate-300";
const num = (v: number | null | undefined, dp = 2) => (v == null ? "—" : v.toFixed(dp));
const signed = (v: number, dp = 0) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(dp)}`;
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((100 * a) / b)}%` : "—");
const rColor = (r: number | null) => (r == null ? "text-slate-500" : r >= 0.3 ? "text-emerald-400" : r >= 0.1 ? "text-emerald-300/80" : r <= -0.1 ? "text-red-400" : "text-slate-300");

type SortKey = "ovr" | "name" | "pick" | "dynasty" | "points" | "over" | "hit";

interface Props {
  prospects: Prospect[];
  onSelectProspect?: (p: Prospect) => void;
}

function seasonCell(s: PlayerSeason | null, started: boolean, pos: string) {
  if (!started) return <span className="text-slate-600">—</span>;
  if (!s) return <span className="text-slate-500">0 g</span>;
  return (
    <span title={`${s.games} games, ${s.points.toFixed(1)} points${s.finish != null ? `, ${pos}${s.finish} by points a game` : ""}${s.partial ? " (season under way)" : ""}`}>
      {s.games} g · {s.ppg.toFixed(1)}{s.finish != null && <span className="text-slate-400"> · {pos}{s.finish}</span>}
    </span>
  );
}

function RaterTable({ raters }: { raters: RaterGrade[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-xs">
        <thead>
          <tr>
            <th className={th}>Score</th>
            <th className={`${th} text-right`}>Players</th>
            <th className={`${th} text-right`} title="Spearman rank correlation with NFL points so far, within each position (n-weighted)">Order vs points</th>
            <th className={`${th} text-right`} title="Spearman with points over his pick: does it see who beats his draft slot? About 0 for the draft order itself">Beats his pick</th>
            <th className={`${th} text-right`} title={`Pairs at a position this score and the draft order rank differently (points ${PAIR_MIN_GAP}+ apart): how often its pick of the two scored more`}>Pairs won vs the draft</th>
          </tr>
        </thead>
        <tbody>
          {raters.map((g) => {
            const byPos = Object.entries(g.byPos).map(([pos, v]) => `${pos} ${v!.n}: ${v!.r == null ? `under ${MIN_POSITION_N}` : `${v!.r.toFixed(2)} / ${num(v!.rPick)}`}`).join(" · ");
            const isDraft = g.rater.key === "draft";
            return (
              <tr key={g.rater.key} className={`border-t border-slate-800 ${isDraft ? "bg-slate-800/40" : ""}`}>
                <td className={td} title={g.rater.detail}>{g.rater.label}{isDraft && <span className="ml-1 text-slate-500">(the bar)</span>}</td>
                <td className={`${td} text-right`}>{g.n}</td>
                <td className={`${td} text-right ${rColor(g.r)}`} title={byPos}>{num(g.r)}</td>
                <td className={`${td} text-right ${rColor(g.rPick)}`} title={byPos}>{num(g.rPick)}</td>
                <td className={`${td} text-right`}>
                  {isDraft ? <span className="text-slate-500">—</span> : g.pairs === 0 ? <span className="text-slate-500">none</span> : (
                    <span className={g.won / g.pairs >= 0.5 ? "text-emerald-400" : "text-amber-300"}>{g.won} of {g.pairs} ({pct(g.won, g.pairs)})</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CallList({ title, calls, higher, onOpen }: { title: string; calls: BoardCall[]; higher: boolean; onOpen: (id: string) => void }) {
  return (
    <div className="min-w-[18rem] flex-1">
      <h4 className="mb-1 font-medium text-slate-300">{title}</h4>
      {calls.length === 0 ? <p className="text-slate-500">None {CALL_MIN_GAP}+ places apart.</p> : (
        <ul className="space-y-1">
          {calls.map(({ player: c, gap, right }) => (
            <li key={c.id} className="flex flex-wrap items-baseline gap-x-2">
              <button type="button" className="font-medium text-slate-100 hover:underline" onClick={() => onOpen(c.id)}>{c.name}</button>
              <span className="text-slate-500">{c.pos} · yours {c.pos}{c.boardRank}, drafted {c.pos}{c.draftRank} ({c.pick == null ? "undrafted" : `pick ${c.pick}`}) · {higher ? "+" : "−"}{Math.abs(gap)}</span>
              <span className={right ? "text-emerald-400" : "text-red-400"}>
                {signed(c.overPick)} vs his pick · {right ? "your way" : "the draft's way"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function ReportCardTab({ prospects, onSelectProspect }: Props) {
  const classes = useMemo(() => reportCardClasses(prospects, new Date()), [prospects]);
  const [picked, setPicked] = useState<number | null>(null);
  const classYear = picked != null && classes.includes(picked) ? picked : classes[0] ?? null;
  const [draftedOnly, setDraftedOnly] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "ovr", desc: false });
  const userId = prospects[0]?.user_id ?? null;
  const load = useScoutingReportCard(classYear, userId);

  const card = useMemo(
    () => (classYear == null || !load.data ? null : buildReportCard(prospects, classYear, load.data.pools, ROOKIE_MODEL, { draftedOnly })),
    [prospects, classYear, load.data, draftedOnly],
  );
  const byId = useMemo(() => new Map(prospects.map((p) => [p.id, p])), [prospects]);
  const open = (id: string) => { const p = byId.get(id); if (p && onSelectProspect) onSelectProspect(p); };

  const rows = useMemo(() => {
    if (!card) return [];
    const val = (c: CardPlayer): number | string => {
      switch (sort.key) {
        case "name": return c.name;
        case "pick": return c.pick ?? 999;
        case "dynasty": return c.board.dynasty ?? -99;
        case "points": return c.points;
        case "over": return c.overPick;
        case "hit": return c.hitChance;
        default: return c.board.ovr ?? 9999;
      }
    };
    return [...card.players].sort((a, b) => {
      const x = val(a), y = val(b);
      const d = typeof x === "string" ? x.localeCompare(y as string) : x - (y as number);
      return sort.desc ? -d : d;
    });
  }, [card, sort]);

  const header = (key: SortKey, label: string, title?: string, right = false) => (
    <th className={`${th} ${right ? "text-right" : ""} cursor-pointer select-none hover:text-slate-300`} title={title} aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : "none"}
      onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key === "points" || key === "over" || key === "hit" || key === "dynasty" }))}>
      {label}{sort.key === key ? (sort.desc ? " ↓" : " ↑") : ""}
    </th>
  );

  if (classes.length === 0) {
    return <p className="text-sm text-slate-500">No drafted class to grade yet: a class gets a report card once its NFL draft is over and its picks are applied (Post-Draft tab).</p>;
  }

  return (
    <div className="space-y-5 text-xs">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-slate-500">Class:</span>
        {classes.map((y) => (
          <button key={y} type="button" onClick={() => setPicked(y)}
            className={`px-3 py-1 rounded-full border transition ${classYear === y ? "bg-blue-600 border-blue-500 text-white" : "border-slate-600 text-slate-400 hover:text-white"}`}>
            {y}
          </button>
        ))}
        <label className="ml-2 flex items-center gap-1.5 text-slate-400">
          <input type="checkbox" checked={draftedOnly} onChange={(e) => setDraftedOnly(e.target.checked)} />
          Drafted players only
        </label>
      </div>

      {load.missing && (
        <p className="rounded border border-amber-800 bg-amber-950/30 px-3 py-1.5 text-amber-300">
          Run supabase/migrations/121_scouting_report_card.sql in the Supabase SQL editor: the report card reads the NFL seasons through it.
        </p>
      )}
      {load.error && <p className="rounded border border-red-800 bg-red-900/30 px-3 py-1.5 text-red-300" role="alert">The NFL seasons couldn&apos;t be read: {load.error}</p>}
      {load.loading && <p className="text-slate-500">Reading the NFL seasons…</p>}

      {card && (
        <>
          <section aria-label="Status">
            <p className={`font-semibold ${card.status.final ? "text-emerald-400" : "text-slate-200"}`}>{card.classYear} class · {card.status.label}</p>
            <p className="mt-0.5 max-w-4xl text-slate-500">
              {card.players.length} players graded{card.unlinked > 0 ? ` (${card.unlinked} with no Sleeper link, counted as 0 points)` : ""}. Points are default scoring, Sleeper&apos;s weekly lines; a hit is a top-12 QB / TE or top-24 RB / WR finish by points a game with {FINISH_MIN_GAMES}+ games, in his first {REPORT_YEARS} seasons.
            </p>
            {card.fromRecord < card.players.length && (
              <p className="mt-1 max-w-4xl rounded border border-slate-700 bg-slate-800/50 px-3 py-1.5 text-slate-300">
                {card.fromRecord === 0
                  ? `The ${card.classYear} class has no draft-eve record (it was drafted before the record existed), so its scores are read as they stand today. It was also charted after its draft, so this is a reading, not a fair test of the board (F15). From the 2027 class on, the board is frozen at round 1.`
                  : `${card.players.length - card.fromRecord} of ${card.players.length} have no draft-eve record and are read as they stand today.`}
              </p>
            )}
          </section>

          <section aria-label="The board against the draft">
            <h3 className="mb-1 text-sm font-semibold text-slate-200">The board against the draft</h3>
            <p className="mb-2 max-w-4xl text-slate-500">
              Capital buys playing time, so in year 1 raw points lean toward the draft order; &ldquo;beats his pick&rdquo; asks what each score knows beyond it. Within a position; hover a number for each position&apos;s (order / beats his pick).
            </p>
            <RaterTable raters={card.raters} />
          </section>

          <section aria-label="By Pre grade tier">
            <h3 className="mb-1 text-sm font-semibold text-slate-200">By Pre grade tier</h3>
            <div className="overflow-x-auto">
              <table className="min-w-full">
                <thead>
                  <tr>
                    <th className={th}>Tier</th>
                    <th className={`${th} text-right`}>Players</th>
                    <th className={`${th} text-right`}>Hits so far</th>
                    <th className={`${th} text-right`} title="The sum of each player's hit chance from his pick alone, over the 3 years">Picks expect (3 yrs)</th>
                    <th className={`${th} text-right`}>Points each</th>
                    <th className={`${th} text-right`} title="What players taken at their picks score over the same stretch">Their picks say</th>
                  </tr>
                </thead>
                <tbody>
                  {card.tiers.map((t) => (
                    <tr key={t.label} className="border-t border-slate-800">
                      <td className={`${td} ${t.text}`}>{t.label}</td>
                      <td className={`${td} text-right`}>{t.n}</td>
                      <td className={`${td} text-right`}>{t.hits}</td>
                      <td className={`${td} text-right`}>{t.expectedHits.toFixed(1)}</td>
                      <td className={`${td} text-right`}>{t.points.toFixed(1)}</td>
                      <td className={`${td} text-right`}>{t.expected.toFixed(1)} <span className={t.points >= t.expected ? "text-emerald-400" : "text-red-400"}>({signed(t.points - t.expected)})</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-label="Your biggest calls">
            <h3 className="mb-1 text-sm font-semibold text-slate-200">Your biggest calls</h3>
            <p className="mb-2 max-w-4xl text-slate-500">Places at his position within the graded class: yours by Dynasty (else OVR), the draft&apos;s by pick. A call goes your way when he&apos;s over his pick (you had him higher) or under it (you had him lower){card.status.final ? "" : ", so far"}.</p>
            <div className="flex flex-wrap gap-6">
              <CallList title="You had him higher" calls={card.calls.higher} higher onOpen={open} />
              <CallList title="You had him lower" calls={card.calls.lower} higher={false} onOpen={open} />
            </div>
          </section>

          <section aria-label="Players">
            <h3 className="mb-1 text-sm font-semibold text-slate-200">Players</h3>
            <div className="overflow-x-auto">
              <table className="min-w-full">
                <thead>
                  <tr>
                    {header("ovr", "OVR")}
                    {header("name", "Player")}
                    {header("pick", "Drafted")}
                    {header("dynasty", "Dynasty", "Dynasty Score (draft-eve record, else today)", true)}
                    <th className={th}>Pre</th>
                    {card.status.seasons.map((s, k) => <th key={s} className={th} title={`${s}: games · points a game · finish`}>Yr {k + 1}</th>)}
                    {header("points", "Points", "Default-scoring points so far", true)}
                    {header("over", "vs pick", "Points so far − what his pick says over the same stretch", true)}
                    {header("hit", "Hit chance", "His pick's chance of a hit within 3 years", true)}
                    <th className={th} title="A top finish so far">Hit</th>
                    <th className={th} title="Your Draft History outcome tier">DH tier</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => {
                    const tier = gradeTier(c.board.pre);
                    const dh = c.sleeperId ? load.data?.tiers[`${card.classYear}_${c.sleeperId}`] : undefined;
                    return (
                      <tr key={c.id} className="border-t border-slate-800">
                        <td className={td}>{c.board.ovr ?? "—"}</td>
                        <td className={td}>
                          <button type="button" className="text-slate-100 hover:underline" onClick={() => open(c.id)}>{c.name}</button>
                          <span className="ml-1 text-slate-500">{c.pos}{c.team ? ` · ${c.team}` : ""}</span>
                          {!c.sleeperId && <span className="ml-1 text-amber-400" title="No Sleeper link: his NFL seasons can't be read (counted as 0)">no link</span>}
                        </td>
                        <td className={td} title={c.pickEstimated ? "Only his round was saved: the middle of the round" : undefined}>
                          {c.pick == null ? "Undrafted" : `${c.round != null ? `R${c.round} · ` : ""}${c.pickEstimated ? "~" : ""}${c.pick}`}
                        </td>
                        <td className={`${td} text-right`}>{num(c.board.dynasty)}</td>
                        <td className={`${td} ${tier?.text ?? "text-slate-500"}`} title={tier?.label}>{formatGrade(c.board.pre)}</td>
                        {card.status.seasons.map((s, k) => <td key={s} className={td}>{seasonCell(c.seasons[k], k < card.status.started, c.pos)}</td>)}
                        <td className={`${td} text-right`}>{c.points.toFixed(1)}</td>
                        <td className={`${td} text-right ${c.overPick >= 0 ? "text-emerald-400" : "text-red-400"}`} title={`His pick says ${c.expected.toFixed(1)} so far`}>{signed(c.overPick, 1)}</td>
                        <td className={`${td} text-right`}>{Math.round(100 * c.hitChance)}%</td>
                        <td className={td}>{c.hit ? <span className="text-emerald-400" title={`Best finish ${c.pos}${c.bestFinish}`}>✓ {c.pos}{c.bestFinish}</span> : <span className="text-slate-600">—</span>}</td>
                        <td className={td}>{dh ? <span className={TIER_META[dh].text} title={TIER_META[dh].label}>{TIER_META[dh].glyph}</span> : <span className="text-slate-600">—</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <details className="max-w-4xl text-slate-400">
            <summary className="cursor-pointer text-slate-300">How this is graded</summary>
            <ul className="mt-1.5 list-disc space-y-1 pl-5">
              <li>The board: what it said going into the draft. Each prospect&apos;s OVR, position rank, Pre grade, consensus rank, Dynasty, Dynasty+ and AE Score are copied on every save until round 1 (the fourth Thursday of April, 8 pm ET), then frozen. A class drafted before that record existed is read as it stands today.</li>
              <li>The bar: his draft pick. The rookie model (fitted on the {ROOKIE_MODEL.trainedOn[0]}–{ROOKIE_MODEL.trainedOn[ROOKIE_MODEL.trainedOn.length - 1]} classes) gives what a player taken there, at his age, scores in each of his first three seasons and his chance of a hit. A season under way counts the share of its 18 weeks that are in; only his round saved = the middle of the round; undrafted = past the last pick.</li>
              <li>Order vs points: Spearman rank correlation between a score and NFL points so far, position by position (a position needs {MIN_POSITION_N}+ players), weighted by players. Beats his pick: the same against points over his pick.</li>
              <li>Pairs won vs the draft: every pair at a position that a score and the draft order rank differently, where the two scored {PAIR_MIN_GAP}+ points apart; the score wins when its pick of the two scored more.</li>
              <li>Finishes rank everyone at the position by points a game with {FINISH_MIN_GAMES}+ games (a share of {FINISH_MIN_GAMES} while a season is under way). Year 3 over = the final grade.</li>
              <li>Not yet: NFL results feeding the scouting weights (later, once classes charted before their draft have final grades).</li>
            </ul>
          </details>
        </>
      )}
    </div>
  );
}
