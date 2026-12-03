"use client";
// ============================================================
// Play-callers (stage 8 of the 2026-11-29 prediction-model plan): who calls
// each offense's plays this season, the table the model follows a caller's
// tendencies across teams with. Built-in rows (lib/projections/playCallers.ts)
// marked "check" are the ones I wasn't sure of; "?" = a caller I don't know.
// "Looks right" saves a row as it is; Edit corrects it; "Change from week"
// adds a mid-season hand-off. Saved rows win over the built-in table on the
// projection-model cron's next run. Data: hooks/usePlayCallers.ts
// (migration 115).
// ============================================================
import { useState } from "react";
import { buttonClass } from "../ui/Button";
import type { CallerRole } from "../../lib/projections/playCallers";
import { usePlayCallers, type CallerEdit, type TeamCallers } from "../../hooks/usePlayCallers";

const ROLES: CallerRole[] = ["HC", "OC", "other"];

function statusOf(r: TeamCallers["rows"][number]): { text: string; cls: string } {
  if (r.saved) return { text: "you saved", cls: "bg-emerald-900/50 text-emerald-300" };
  if (r.caller === "?") return { text: "who calls plays?", cls: "bg-amber-900/50 text-amber-300" };
  if (!r.sure) return { text: "check", cls: "bg-amber-900/40 text-amber-300" };
  return { text: "built in", cls: "bg-slate-800 text-slate-400" };
}

function EditRow({ initial, onSave, onCancel, busy }: { initial: CallerEdit; onSave: (e: CallerEdit) => void; onCancel: () => void; busy: boolean }) {
  const [e, setE] = useState(initial);
  const input = "bg-slate-800 border border-slate-700 text-sm text-white rounded px-2 py-1 focus:outline-none focus:border-blue-500";
  return (
    <div className="flex flex-wrap items-center gap-2 py-1">
      <label className="text-xs text-slate-400">From week
        <input type="number" min={1} max={18} value={e.fromWeek} onChange={(ev) => setE({ ...e, fromWeek: Math.max(1, Math.min(18, Number(ev.target.value) || 1)) })}
          className={`${input} w-16 ml-1`} aria-label="From week" />
      </label>
      <input value={e.caller === "?" ? "" : e.caller} placeholder="Play-caller's name" onChange={(ev) => setE({ ...e, caller: ev.target.value })}
        className={`${input} w-48`} aria-label="Play-caller" />
      <select value={e.role} onChange={(ev) => setE({ ...e, role: ev.target.value as CallerRole })} className={input} aria-label="Role">
        {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
      </select>
      <input value={e.mentor ?? ""} placeholder="Worked under (optional)" onChange={(ev) => setE({ ...e, mentor: ev.target.value })}
        className={`${input} w-44`} aria-label="Mentor" />
      <button disabled={busy} onClick={() => onSave(e)} className={buttonClass("primary", "sm")}>Save</button>
      <button disabled={busy} onClick={onCancel} className="text-xs px-2 py-1 rounded bg-slate-700 text-slate-200">Cancel</button>
    </div>
  );
}

export default function PlayCallersPanel({ season, week }: { season: number; week: number | null }) {
  const { teams, missing, error, loading, save, undo } = usePlayCallers(season);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const run = async (fn: () => Promise<string | null>) => {
    setBusy(true);
    const err = await fn();
    setBusy(false);
    setMessage(err ? `Couldn't save: ${err}` : null);
    if (!err) setEditing(null);
  };

  const checks = teams.reduce((n, t) => n + t.rows.filter((r) => !r.saved && (!r.sure || r.caller === "?")).length, 0);

  if (loading) return <div className="h-64 rounded-2xl bg-slate-800/30 animate-pulse" />;
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-400">
        Who calls each offense&apos;s plays in {season}. The model follows a play-caller&apos;s pass rate, pace and efficiency from team to team, and treats a new one as a fresh start.
        Teams with no row use the head coach. {checks > 0 ? `${checks} row${checks === 1 ? "" : "s"} to check.` : "Nothing left to check."}
      </p>
      {missing && (
        <div className="rounded-xl border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-sm text-amber-300">
          Migration 115 isn&apos;t applied yet, so this table is read-only (the built-in rows). Run supabase/migrations/115_weather_and_play_callers.sql in the Supabase SQL editor to save corrections.
        </div>
      )}
      {error && <p className="text-sm text-red-400">Couldn&apos;t read saved rows: {error}</p>}
      {message && <p className="text-sm text-red-400">{message}</p>}
      <div className="rounded-2xl border border-slate-800 divide-y divide-slate-800">
        {teams.map((t) => {
          const rows = t.rows.length ? t.rows : [null];
          return (
            <div key={t.team} className="px-3 py-2">
              {rows.map((r) => {
                const id = `${t.team}|${r?.fromWeek ?? 1}`;
                const shown = r ?? { caller: t.headCoach ?? "?", role: "HC" as CallerRole, fromWeek: 1, mentor: null, note: null, saved: false, sure: true };
                const status = r ? statusOf(r) : { text: "head coach (default)", cls: "bg-slate-800 text-slate-400" };
                const edit: CallerEdit = { team: t.team, fromWeek: shown.fromWeek, caller: shown.caller, role: shown.role, mentor: shown.mentor ?? null, note: shown.note ?? null };
                return (
                  <div key={id}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      <span className="w-10 font-semibold text-white">{t.team}</span>
                      <span className="text-slate-500 text-xs w-44 truncate" title="nflverse's head coach">HC {t.headCoach ?? "–"}</span>
                      <span className="text-slate-200">
                        {shown.caller === "?" ? <em className="text-amber-300">unknown</em> : shown.caller}
                        <span className="text-slate-500 text-xs"> · {shown.role}{shown.fromWeek > 1 ? ` · from week ${shown.fromWeek}` : ""}{shown.mentor ? ` · under ${shown.mentor}` : ""}</span>
                      </span>
                      <span className={`text-[12px] px-1.5 py-0.5 rounded ${status.cls}`}>{status.text}</span>
                      {!missing && (
                        <span className="ml-auto flex gap-2">
                          {!shown.saved && shown.caller !== "?" && (
                            <button disabled={busy} onClick={() => run(() => save(edit))} className="text-xs text-emerald-300 hover:underline disabled:opacity-50">Looks right</button>
                          )}
                          <button disabled={busy} onClick={() => setEditing(editing === id ? null : id)} className="text-xs text-blue-300 hover:underline">Edit</button>
                          <button disabled={busy} onClick={() => setEditing(editing === `${t.team}|new` ? null : `${t.team}|new`)} className="text-xs text-slate-400 hover:underline">Change from week…</button>
                          {r?.saved && (
                            <button disabled={busy} onClick={() => run(() => undo(t.team, r.fromWeek))} className="text-xs text-slate-400 hover:underline"
                              title={r.builtIn ? "Back to the built-in row" : "Remove this row"}>Undo</button>
                          )}
                        </span>
                      )}
                    </div>
                    {editing === id && <EditRow initial={edit} busy={busy} onCancel={() => setEditing(null)} onSave={(e) => run(() => save(e))} />}
                  </div>
                );
              })}
              {editing === `${t.team}|new` && (
                <EditRow busy={busy} onCancel={() => setEditing(null)} onSave={(e) => run(() => save(e))}
                  initial={{ team: t.team, fromWeek: week ?? 1, caller: "", role: "OC", mentor: null, note: null }} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
