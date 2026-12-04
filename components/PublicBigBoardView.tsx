"use client";
import { useMemo, useState } from "react";
import {
  boardSharePath, sharedFullSamples, SHARED_SAMPLE_UNIT, type SharedBoardResult, type SharedBoardRow,
} from "../lib/scouting/sharedBoard";
import { SAMPLE_TIERS } from "../lib/scouting/sampleTiers";
import { CHARTED_PLAYS } from "../lib/scouting/chartedCounts";
import { formatGrade, gradeColor, gradeTier, gradeTierRange, GRADE_TIERS } from "../lib/scouting/prospectGrade";
import { parseHeightInches } from "../lib/scouting/prospectAge";
import { ShareLinkButton } from "./shared/ShareLinkButton";
import { PublicHeader, PublicNotice, PublicPage } from "./shared/PublicPage";
import { CARD, CARD_PART, HEAD_ROW, TOOLBAR } from "./scouting/shared/look";
import { buttonClass } from "./ui/Button";

type SortKey =
  | "ovr" | "sample" | "name" | "games" | "snaps" | "plays" | "pre" | "post"
  | "posRank" | "pos" | "school" | "age" | "ht" | "wt";

// Most tape, best grade first; every other column opens ascending.
const BEST_FIRST = new Set<SortKey>(["sample", "games", "snaps", "plays", "pre", "post"]);

function sortValue(r: SharedBoardRow, key: SortKey): number | string | null {
  switch (key) {
    case "ovr": return r.ovr;
    case "sample": return r.sample?.pct ?? null;
    case "name": return r.name;
    case "games": return r.games;
    case "snaps": return r.snaps;
    case "plays": return r.plays;
    case "pre": return r.pre;
    case "post": return r.post;
    case "posRank": return r.posRank;
    case "pos": return r.pos || null;
    case "school": return r.school || null;
    case "age": return r.age;
    case "ht": return parseHeightInches(r.ht);
    case "wt": return r.wt;
  }
}

/** Sorted rows; a blank sinks to the bottom either way, ties keep OVR order. */
function sortRows(rows: readonly SharedBoardRow[], key: SortKey, dir: "asc" | "desc"): SharedBoardRow[] {
  return rows
    .map((r, i) => ({ r, i, v: sortValue(r, key) }))
    .sort((a, b) => {
      if (a.v == null || b.v == null) return a.v === b.v ? a.i - b.i : a.v == null ? 1 : -1;
      const c = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : String(a.v).localeCompare(String(b.v));
      return (dir === "asc" ? c : -c) || a.i - b.i;
    })
    .map(({ r }) => r);
}

// Same date on the server and in the browser (no hydration mismatch).
const UPDATED_FMT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });

function updatedText(iso: string): string | null {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : UPDATED_FMT.format(d);
}


interface PublicBigBoardViewProps {
  token: string;
  result: SharedBoardResult;
}

/** Read-only Big Board anyone can open from a shared link: one class, all positions. In the in-app Big Board's
 *  look (site revamp R18; follow-up F6): one card, a hairline between rows and column groups, the grade-tier and
 *  sample colours kept, their key behind Key. */
export default function PublicBigBoardView({ token, result }: PublicBigBoardViewProps) {
  if (result.status === "missing") {
    return <PublicPage><PublicNotice title="Board not found" body="This link doesn't point to a shared board. Ask whoever sent it for a fresh link." /></PublicPage>;
  }
  if (result.status === "error") {
    return <PublicPage><PublicNotice title="Couldn't load this board" body="The board didn't answer. Give it a moment and reload the page." /></PublicPage>;
  }
  return <Board token={token} classYear={result.board.classYear} rows={result.board.rows} updatedAt={result.board.updatedAt} />;
}

// The pinned columns: rank and sample always, the name too from a tablet up (on a phone it would leave too little
// room for the rest, the in-app board's rule).
const W_OVR = 60;
const W_SMP = 84;
const W_NAME = 200;
const L_SMP = W_OVR;
const L_NAME = W_OVR + W_SMP;
const PINNED = "sticky z-10 bg-card group-hover:bg-raised";
const PINNED_NAME = "z-10 bg-card group-hover:bg-raised sm:sticky";
const TD = "px-3 py-2.5 text-center whitespace-nowrap";

function Board({ token, classYear, rows, updatedAt }: { token: string; classYear: number; rows: SharedBoardRow[]; updatedAt: string }) {
  const [sortKey, setSortKey] = useState<SortKey>("ovr");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [keyOpen, setKeyOpen] = useState(false);
  const sorted = useMemo(() => sortRows(rows, sortKey, sortDir), [rows, sortKey, sortDir]);
  const full = useMemo(() => sharedFullSamples(rows), [rows]);
  const updated = updatedText(updatedAt);
  const notFull = rows.filter((r) => r.sample && r.sample.pct < 100).length;
  const redacted = rows.filter((r) => r.redacted).length;

  function toggleSort(k: SortKey) {
    if (k === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(k); setSortDir(BEST_FIRST.has(k) ? "desc" : "asc"); }
  }

  /** A column header: its button sorts. `pin` places a pinned column. */
  const th = (label: string, key: SortKey, opts: { title?: string; left?: boolean; pin?: { cls: string; left: number; width: number } } = {}) => {
    const active = sortKey === key;
    const { pin } = opts;
    return (
      <th
        key={key}
        scope="col"
        title={opts.title}
        style={pin ? { left: pin.left, minWidth: pin.width, width: pin.width } : undefined}
        aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
        className={`p-0 ${pin ? `${pin.cls} z-20 bg-card` : ""}`}
      >
        <button
          type="button"
          onClick={() => toggleSort(key)}
          className={`w-full whitespace-nowrap px-3 py-2.5 text-[12px] font-semibold uppercase tracking-[.06em] transition hover:text-white ${opts.left ? "text-left" : "text-center"} ${active ? "text-ink" : "text-ink-3"}`}
        >
          {label}{active ? (sortDir === "asc" ? "↑" : "↓") : ""}
        </button>
      </th>
    );
  };

  const sampleLine = (["QB", "RB", "WR", "TE"] as const).map((pos) => `${pos} ${full[pos]} ${SHARED_SAMPLE_UNIT[pos]}`).join(" · ");
  const playsList = (["QB", "RB", "WR", "TE"] as const).map((pos) => `${pos} ${CHARTED_PLAYS[pos].unit}`).join(", ");
  const playsTooltip = `Each position's own plays: ${playsList}.`;
  // The column groups, after the three pinned columns: a hairline opens each one.
  const bands = [
    { name: "Charted", span: 3 },
    { name: "Grade", span: 2 },
    { name: "Pos Rank", span: 1 },
    { name: "Identity", span: 6 },
  ];
  const bandTh = "whitespace-nowrap px-3 py-2 text-center text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3";

  return (
    <PublicPage footer={<>Ranks, grades and charting from the owner&apos;s own film study.</>}>
      <PublicHeader
        title={`${classYear} Big Board`}
        sub={<>{rows.length} prospect{rows.length === 1 ? "" : "s"} · all positions{updated && <> · updated {updated}</>}</>}
        action={<ShareLinkButton path={boardSharePath(token)} title={`${classYear} Big Board`} />}
      />

      <section aria-label="About the Sample column" className="mb-4 rounded-[9px] border border-gold/40 bg-gold/[.08] px-3.5 py-2.5 text-[13px] leading-relaxed text-ink-2">
        <p>
          <span className="font-semibold text-gold">Still being charted.</span>{" "}
          <span className="font-semibold text-ink">Sample</span> is how much of a full sample of tape has been charted for each player
          (a full sample: {sampleLine}). Anything under 100% means his evaluation isn&apos;t finished yet, so his rank and grade can still move.
          {notFull > 0 && <> {notFull} of {rows.length} aren&apos;t at a full sample yet.</>}
        </p>
        {redacted > 0 && (
          <p className="mt-1">
            <span className="italic text-ink">Redacted</span>: {redacted === 1 ? "one player is" : `${redacted} players are`} hidden on this link; the rank, sample and grades are real.
          </p>
        )}
      </section>

      <section aria-label={`${classYear} Big Board`} className={CARD}>
        <div className={TOOLBAR}>
          <span className="text-[13px] text-ink-3">Tap a column to sort it.</span>
          <span className="flex-1" />
          <button type="button" aria-expanded={keyOpen} onClick={() => setKeyOpen((o) => !o)} className={`${buttonClass("secondary")} ${keyOpen ? "bg-selected" : ""}`}>Key</button>
        </div>

        {keyOpen && (
          <div className={`${CARD_PART} grid gap-x-8 gap-y-5 [grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr))]`}>
            <div>
              <h2 className="text-[14px] font-semibold text-ink">Grade tiers (Pre and Post)</h2>
              <ul aria-label="Grade tiers" className="mt-2 space-y-1.5 text-[13px]">
                {GRADE_TIERS.map((t) => (
                  <li key={t.label} className="flex items-center gap-2 whitespace-nowrap">
                    <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-sm ${t.swatch}`} />
                    <span className={`font-semibold ${t.text}`}>{t.label}</span>
                    <span className="tabular-nums text-ink-3">{gradeTierRange(t)}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h2 className="text-[14px] font-semibold text-ink">Sample: how much of him is charted</h2>
              <ul aria-label="Sample colours" className="mt-2 space-y-1.5 text-[13px]">
                {SAMPLE_TIERS.map((t) => (
                  <li key={t.tier} className="flex items-center gap-2 whitespace-nowrap">
                    <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${t.dot}`} />
                    <span className="text-ink-2">{t.label}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h2 className="text-[14px] font-semibold text-ink">The columns</h2>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-3">
                OVR is his rank in the class, Pos Rank within his position. Games, Snaps and Thr/Run/Rt are what has been charted
                (Thr/Run/Rt is each position&apos;s own plays: {playsList}). Pre is the grade before the NFL draft, Post after it.
                An age with ~ is estimated from his high-school class.
              </p>
            </div>
          </div>
        )}

        {rows.length === 0 ? (
          <div className={`${CARD_PART} py-12 text-center text-[14px] text-ink-3`}>No prospects on this board yet.</div>
        ) : (
          // relative: the caption kept for screen readers must stay inside this scroll box on a phone.
          <div className="relative overflow-x-auto border-t border-line">
            <table className="w-full border-collapse text-[13px] text-ink-2" style={{ minWidth: "max-content" }}>
              <caption className="sr-only">{classYear} Big Board, {rows.length} prospects</caption>
              <colgroup>
                <col /><col /><col />
                {bands.flatMap((b) => Array.from({ length: b.span }, (_, j) => (
                  <col key={`${b.name}-${j}`} className={j === 0 ? "border-l border-line" : undefined} />
                )))}
              </colgroup>
              <thead>
                <tr className={HEAD_ROW}>
                  <th style={{ left: 0, minWidth: W_OVR }} className="sticky z-20 bg-card" />
                  <th style={{ left: L_SMP, minWidth: W_SMP }} className="sticky z-20 bg-card" />
                  <th style={{ left: L_NAME, minWidth: W_NAME }} className="z-20 bg-card sm:sticky" />
                  {bands.map((b) => <th key={b.name} colSpan={b.span} scope="colgroup" className={bandTh}>{b.name}</th>)}
                </tr>
                <tr className={HEAD_ROW}>
                  {th("OVR", "ovr", { title: "Overall rank in the class", pin: { cls: "sticky", left: 0, width: W_OVR } })}
                  {th("Sample", "sample", { title: `How much of a full sample is charted (${sampleLine})`, pin: { cls: "sticky", left: L_SMP, width: W_SMP } })}
                  {th("Name", "name", { left: true, pin: { cls: "sm:sticky", left: L_NAME, width: W_NAME } })}
                  {th("Games", "games", { title: "Games charted" })}
                  {th("Snaps", "snaps", { title: "Every play charted for him" })}
                  {th("Thr/Run/Rt", "plays", { title: playsTooltip })}
                  {th("Pre", "pre", { title: "Pre-draft grade (1–100)" })}
                  {th("Post", "post", { title: "Post-draft grade (1–100), once he's drafted" })}
                  {th("PosRk", "posRank", { title: "Rank within his position" })}
                  {th("Pos", "pos")}
                  {th("School", "school", { left: true })}
                  <th scope="col" className="whitespace-nowrap px-3 py-2.5 text-center text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Yr</th>
                  {th("Age", "age", { title: "~ = estimated from his high-school class" })}
                  {th("Ht", "ht")}
                  {th("Wt", "wt")}
                </tr>
              </thead>
              <tbody>
                {sorted.map((r, i) => (
                  <tr key={`${r.ovr ?? "u"}-${r.name}-${i}`} className="group border-b border-line transition last:border-b-0 hover:bg-raised">
                    <td style={{ left: 0, minWidth: W_OVR, width: W_OVR }} className={`${PINNED} ${TD}`}>
                      <span className={`font-display text-[18px] font-semibold leading-none tabular-nums ${r.ovr != null ? "text-ink" : "text-ink-3"}`}>
                        {r.ovr != null ? `#${r.ovr}` : "—"}
                      </span>
                    </td>
                    <SampleCell row={r} />
                    <td style={{ left: L_NAME, minWidth: W_NAME, width: W_NAME }} title={r.redacted ? "Hidden on this link" : undefined}
                      className={`${PINNED_NAME} whitespace-nowrap px-3 py-2.5 text-left text-[14px] font-semibold ${r.redacted ? "italic text-ink-3" : "text-ink"}`}>
                      {r.name}
                    </td>
                    <CountCell v={r.games} />
                    <CountCell v={r.snaps} />
                    <CountCell v={r.plays} />
                    <GradeCell g={r.pre} />
                    <GradeCell g={r.post} />
                    <td className={`${TD} tabular-nums text-ink-3`}>{r.posRank != null ? `#${r.posRank}` : "—"}</td>
                    <td className={`${TD} font-semibold`}>{r.pos}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-left">{r.school || "—"}</td>
                    <td className={`${TD} tabular-nums`}>{classYear}</td>
                    <td className={`${TD} tabular-nums`} title={r.ageEst ? "Estimated from his high-school class" : undefined}>
                      {r.age != null ? `${r.ageEst ? "~" : ""}${r.age}` : "—"}
                    </td>
                    <td className={`${TD} tabular-nums`}>{r.ht ?? "—"}</td>
                    <td className={`${TD} tabular-nums`}>{r.wt ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </PublicPage>
  );
}

/** The sample dot with its percent of a full sample beside it: green at a full sample. */
function SampleCell({ row }: { row: SharedBoardRow }) {
  const s = row.sample;
  const style = { left: L_SMP, minWidth: W_SMP, width: W_SMP };
  const cls = `${PINNED} ${TD}`;
  if (!s) return <td style={style} className={`${cls} text-ink-3`}>—</td>;
  const t = SAMPLE_TIERS.find((x) => x.tier === s.tier) ?? SAMPLE_TIERS[SAMPLE_TIERS.length - 1];
  const unit = SHARED_SAMPLE_UNIT[row.pos as keyof typeof SHARED_SAMPLE_UNIT] ?? "plays";
  const title = s.n >= s.full ? `Full sample: ${s.n} ${unit} (full at ${s.full})` : `${s.n} of ${s.full} ${unit} charted`;
  return (
    <td style={style} className={cls} title={title}>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${t.dot}`} />
        <span className={`tabular-nums ${s.pct >= 100 ? "font-semibold text-good" : "text-ink-2"}`}>{s.pct}%</span>
        <span className="sr-only">{title}</span>
      </span>
    </td>
  );
}

function CountCell({ v }: { v: number | null }) {
  return <td className={`${TD} tabular-nums ${v ? "" : "text-ink-3"}`}>{v ?? ""}</td>;
}

/** A grade in its tier's colour (the in-app board's grade hues). */
function GradeCell({ g }: { g: number | null }) {
  const tier = gradeTier(g);
  return (
    <td className={TD} title={tier ? `${tier.label} (${gradeTierRange(tier)})` : undefined}>
      <span className={`font-semibold tabular-nums ${tier ? gradeColor(g) : "text-ink-3"}`}>{formatGrade(g)}</span>
    </td>
  );
}
