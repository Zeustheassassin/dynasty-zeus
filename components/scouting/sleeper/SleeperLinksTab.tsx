"use client";
// Scouting → Sleeper Links (migration 110, lib/scouting/sleeperLink.ts): which
// Sleeper player each prospect is, so the Draft Hub finds him in Sleeper's
// drafts, FantasyCalc and ADP by id instead of by name. Sure matches link
// themselves each time Scouting opens (useSleeperLinks); this is where the
// user picks the doubtful ones, finds a miss by name, or says Not him.

import { useState } from "react";
import { POS_COLOR, STATUS_CLASSES } from "../../../lib/uiTheme";
import {
  candidateText, LINK_STATES, searchRookies,
  type LinkCandidate, type LinkRow, type LinkState, type SleeperRookie,
} from "../../../lib/scouting/sleeperLink";
import type { SleeperLinksState } from "./useSleeperLinks";

const MUTED = "border-slate-700 bg-slate-900 text-slate-400";
const BLUE = "border-blue-800 bg-blue-950/40 text-blue-300";

const STATE_BADGE: Record<LinkState, { label: string; cls: string; hint: string }> = {
  linked:  { label: "Linked",          cls: STATUS_CLASSES.good,     hint: "Linked to his Sleeper player" },
  pick:    { label: "To pick",         cls: STATUS_CLASSES.warning,  hint: "Sleeper lists someone who looks like him, but not for sure" },
  broken:  { label: "Link moved",      cls: STATUS_CLASSES.critical, hint: "The player you picked isn't on Sleeper's list by that name any more" },
  maybe:   { label: "No class on Sleeper", cls: MUTED,               hint: "Only a first-year player Sleeper gave no class (often no college) looks like him: never linked by itself" },
  waiting: { label: "Not listed yet",  cls: MUTED,                   hint: "Sleeper lists nobody like him yet" },
};

const ATTENTION = new Set<LinkState>(["broken", "pick", "maybe"]);
const btn = "rounded border border-slate-700 px-2 py-0.5 text-[11px] font-medium text-slate-300 hover:border-slate-500 hover:text-white disabled:opacity-40";
const pickBtn = "rounded bg-blue-600/80 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-blue-500 disabled:opacity-40";

function ago(iso: string, now: number): string {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (!Number.isFinite(m)) return "";
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

function RookieLine({ r }: { r: SleeperRookie }) {
  return (
    <span className="text-slate-200">
      {r.name} <span className={POS_COLOR[r.position] ?? "text-slate-400"}>{r.position}</span>
      <span className="text-slate-500"> · {r.team ?? "no team"} · id {r.player_id}</span>
    </span>
  );
}

interface Props {
  s: SleeperLinksState;
  /** The class picked when the tab opens: the one being scouted. */
  defaultYear: number;
}

export default function SleeperLinksTab({ s, defaultYear }: Props) {
  const years = [...s.plans.keys()];
  const [picked, setPicked] = useState<number | null>(null);
  const year = picked != null && s.plans.has(picked) ? picked : s.plans.has(defaultYear) ? defaultYear : years[years.length - 1] ?? null;
  const plan = year != null ? s.plans.get(year) ?? null : null;
  const [filter, setFilter] = useState<"attention" | "all">("attention");
  const [text, setText] = useState("");
  const [findFor, setFindFor] = useState<string | null>(null);
  const [findText, setFindText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  // The React Compiler memoizes this (a manual useMemo over plan can't be preserved).
  const q = text.trim().toLowerCase();
  const order = (r: LinkRow) => LINK_STATES.indexOf(r.state);
  const rows = (plan?.rows ?? [])
    .filter((r) => (filter === "all" || ATTENTION.has(r.state)) && (!q || `${r.prospect.name} ${r.prospect.school ?? ""}`.toLowerCase().includes(q)))
    .sort((a, b) => order(a) - order(b)
      || (a.prospect.overall_rank ?? Infinity) - (b.prospect.overall_rank ?? Infinity)
      || a.prospect.name.localeCompare(b.prospect.name));

  const act = async (id: string, f: () => Promise<boolean>) => {
    setBusy(id);
    const ok = await f();
    setBusy(null);
    if (ok) setFindFor(null);
  };

  const found = findFor && year != null && s.list ? searchRookies(findText, year, s.list.rookies, s.taken) : [];

  const candidate = (r: LinkRow, c: LinkCandidate) => (
    <li key={c.rookie.player_id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-0.5">
      <RookieLine r={c.rookie} />
      <span className="text-slate-500">{candidateText(c)}</span>
      <span className="ml-auto flex gap-1.5">
        <button className={pickBtn} disabled={busy != null} onClick={() => act(r.prospect.id, () => s.pick(r.prospect.id, c.rookie))}>This is him</button>
        <button className={btn} disabled={busy != null} onClick={() => act(r.prospect.id, () => s.notHim(r.prospect.id, c.rookie.player_id))}>Not him</button>
      </span>
    </li>
  );

  return (
    <div className="space-y-3 max-w-5xl mx-auto text-xs">
      <p className="text-slate-400">
        Which Sleeper player each prospect is, so the Draft Hub finds him in Sleeper&apos;s drafts, FantasyCalc and
        ADP by id instead of by name. Sleeper adds a class&apos;s rookies from about March, most of them on draft
        weekend and more for weeks after, so this re-checks every time Scouting opens: a rookie of his class with
        his name and his school (or birthday) links himself; anything less waits for you here.
      </p>

      {s.listError && <div className="rounded border border-amber-800 bg-amber-900/20 px-3 py-2 text-amber-300">{s.listError}</div>}
      {s.saveError && <div role="alert" className="rounded border border-red-800 bg-red-900/30 px-3 py-2 text-red-300">{s.saveError}</div>}

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-slate-400">
          Class
          <select
            value={year ?? ""}
            onChange={(e) => setPicked(Number(e.target.value))}
            disabled={!years.length}
            className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-slate-200"
          >
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <span className="text-slate-500">
          {s.list
            ? <>Sleeper read {ago(s.list.fetchedAt, now)}{plan ? <> · lists {plan.listed} of the {plan.classYear} class</> : null}</>
            : s.reading ? "Reading Sleeper's rookies…" : null}
        </span>
        <button onClick={s.recheck} disabled={s.reading} className={`${btn} ml-auto py-1`} title="Read Sleeper's list again now (otherwise it's at most an hour old)">
          {s.reading ? "Reading…" : "Re-check now"}
        </button>
      </div>

      {plan && (
        <div className="flex flex-wrap gap-1.5">
          <span className={`rounded border px-1.5 py-0.5 ${STATUS_CLASSES.good}`} title="Linked by the matcher / by you">
            Linked {plan.counts.linked} of {plan.rows.length}{plan.linkedBy.user ? ` (${plan.linkedBy.user} yours)` : ""}
          </span>
          {(["pick", "broken", "maybe", "waiting"] as const).map((st) => plan.counts[st] > 0 && (
            <span key={st} className={`rounded border px-1.5 py-0.5 ${STATE_BADGE[st].cls}`} title={STATE_BADGE[st].hint}>
              {STATE_BADGE[st].label} {plan.counts[st]}
            </span>
          ))}
        </div>
      )}

      {!s.list && !s.reading && !s.listError && <p className="text-slate-500">No prospects to link yet.</p>}
      {s.list && !years.length && <p className="text-slate-500">No prospects in a class Sleeper&apos;s list covers ({s.list.since} on).</p>}

      {plan && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {(["attention", "all"] as const).map((f) => (
              <button key={f} onClick={() => setFilter(f)}
                className={`rounded px-2 py-0.5 text-[11px] font-semibold ${filter === f ? "bg-blue-600/80 text-white" : "bg-slate-800 text-slate-300 hover:bg-slate-700"}`}>
                {f === "attention" ? "Needs a look" : "All"}
              </button>
            ))}
            <input
              value={text} onChange={(e) => setText(e.target.value)} placeholder="Search your prospects"
              aria-label="Search your prospects"
              className="ml-auto w-44 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-200"
            />
          </div>

          {rows.length === 0 && (
            <p className="text-slate-500">
              {filter === "attention"
                ? plan.listed ? "Nothing to look at: every prospect Sleeper lists is linked." : `Sleeper lists none of the ${plan.classYear} class yet.`
                : "No prospects match."}
            </p>
          )}

          <ul className="space-y-1.5">
            {rows.map((r) => {
              const p = r.prospect;
              const badge = STATE_BADGE[r.state];
              const finding = findFor === p.id;
              // A sure match the matcher found this visit may not have saved yet: its id is the row's.
              const linkedId = r.state === "linked" ? r.linked?.player_id ?? null : r.state === "broken" ? p.sleeper_id ?? null : null;
              return (
                <li key={p.id} className="rounded border border-slate-800 bg-slate-900/40 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {p.overall_rank != null && <span className="text-slate-500">OVR {p.overall_rank}</span>}
                    <span className="font-semibold text-slate-100">{p.name}</span>
                    <span className={POS_COLOR[p.position] ?? "text-slate-400"}>{p.position}</span>
                    <span className="text-slate-500">{p.school}</span>
                    <span title={badge.hint} className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${r.state === "linked" && r.by === "user" ? BLUE : badge.cls}`}>
                      {r.state === "linked" && r.by === "user" ? "Yours" : badge.label}
                    </span>
                    <span className="ml-auto flex gap-1.5">
                      {r.state !== "linked" && (
                        <button className={btn} onClick={() => { setFindFor(finding ? null : p.id); setFindText(finding ? "" : p.name.split(" ").slice(-1)[0] ?? ""); }}>
                          {finding ? "Close" : "Find on Sleeper"}
                        </button>
                      )}
                      {linkedId && (
                        <button className={btn} disabled={busy != null} onClick={() => act(p.id, () => s.notHim(p.id, linkedId))}
                          title="Unlink him and never offer this Sleeper player for him again">
                          Not him
                        </button>
                      )}
                      {(r.state === "linked" || r.state === "broken" || (p.sleeper_link?.not?.length ?? 0) > 0) && (
                        <button className={btn} disabled={busy != null} onClick={() => act(p.id, () => s.reset(p.id))}
                          title="Forget the link and anyone you ruled out; the matcher looks again">
                          Start over
                        </button>
                      )}
                    </span>
                  </div>
                  {r.linked && (
                    <p className="mt-0.5">
                      <span className="text-slate-500">{r.state === "broken" ? "Was: " : "Sleeper: "}</span>
                      <RookieLine r={r.linked} />
                      {r.fit && <span className="text-slate-500"> · {candidateText({ ...r.fit, rookie: r.linked })}</span>}
                    </p>
                  )}
                  {r.state === "broken" && !r.linked && (
                    <p className="mt-0.5 text-slate-500">Was id {p.sleeper_id}{p.sleeper_link?.name ? ` (${p.sleeper_link.name})` : ""}: Sleeper no longer lists it as a rookie.</p>
                  )}
                  {r.candidates.length > 0 && <ul className="mt-1 border-t border-slate-800 pt-1">{r.candidates.map((c) => candidate(r, c))}</ul>}
                  {finding && (
                    <div className="mt-1 border-t border-slate-800 pt-1">
                      <input
                        autoFocus value={findText} onChange={(e) => setFindText(e.target.value)}
                        placeholder="Name on Sleeper" aria-label={`Find ${p.name} on Sleeper`}
                        className="w-52 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-200"
                      />
                      <ul className="mt-1">
                        {found.map((rk) => (
                          <li key={rk.player_id} className="flex flex-wrap items-center gap-x-2 py-0.5">
                            <RookieLine r={rk} />
                            <span className="text-slate-500">{[rk.college ?? "no college", rk.birth_date ? `born ${rk.birth_date}` : null, rk.rookie_year == null ? "no class on Sleeper" : null].filter(Boolean).join(" · ")}</span>
                            <button className={`${pickBtn} ml-auto`} disabled={busy != null} onClick={() => act(p.id, () => s.pick(p.id, rk))}>This is him</button>
                          </li>
                        ))}
                        {findText.trim().length >= 2 && found.length === 0 && <li className="text-slate-500">Nobody by that name on Sleeper&apos;s {year} list (or already linked).</li>}
                      </ul>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
