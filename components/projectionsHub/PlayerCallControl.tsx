"use client";
// ============================================================
// The user's call on one player for a week ahead (stage 11 of the
// 2026-11-29 prediction-model plan; migration 118): plays / sits, takes a
// teammate's role, more / less work, saved for this week or through a later
// one, with a note. The cron applies it on its next hourly run and saves the
// line with it apart from the model's own ("model + your calls").
// ============================================================
import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseclient";
import { callBadge, callFromRow, PLAY_CALLS, USAGE_CALLS, type PlayCall } from "../../lib/projections/playerCalls";
import type { HubPlayer } from "../../lib/projections/hubRows";
import type { ProjectionCallsApi } from "../../hooks/useProjectionCalls";

export interface Teammate {
  gsis: string;
  name: string;
  /** Out this week in the model's own run (the usual case for a role call). */
  out?: boolean;
  /** Not on the week's list at all (Sleeper's roster: a long injury). */
  off?: boolean;
}

interface Props {
  player: HubPlayer;
  /** His nflverse id (from the model's row, or its "not projected to play" list). */
  gsis: string;
  week: number;
  teammates: Teammate[];
  api: ProjectionCallsApi;
  /** When the week's latest model save was taken (a call made after it is waiting for the next one). */
  latestSaveAt: string | null;
  /** The rest of his position on his team in Sleeper's directory (a teammate out long enough to be off the week's list,
   *  like a season-ending injury: his role can still be called). Their nflverse ids are looked up on open. */
  roster?: Array<{ sleeperId: string; name: string }>;
}

const PLAY_LABEL: Record<PlayCall | "model", string> = { model: "Model's call", plays: "Plays", sits: "Sits" };

export default function PlayerCallControl(props: Props) {
  const { api, gsis, roster, teammates } = props;
  const [more, setMore] = useState<Teammate[]>([]);
  // His roster-mates the week's list doesn't have: their nflverse ids (nfl_player_ids), so a role call can name them.
  const wanted = (roster ?? []).map((r) => r.sleeperId).sort().join(",");
  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    (async () => {
      const ids = wanted.split(",");
      const { data, error } = await supabase.from("nfl_player_ids").select("gsis_id, sleeper_id").in("sleeper_id", ids);
      if (cancelled || error) return;
      const nameOf = new Map((roster ?? []).map((r) => [r.sleeperId, r.name]));
      setMore(((data ?? []) as { gsis_id: string; sleeper_id: string }[]).map((r) => ({ gsis: r.gsis_id, name: nameOf.get(r.sleeper_id) ?? r.gsis_id, off: true })));
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `wanted` is the roster's ids
  }, [wanted]);

  if (api.missing) {
    return <p className="text-[12px] text-amber-400">Calls need migration 118 (supabase/migrations/118_projection_player_calls.sql in the Supabase SQL editor).</p>;
  }
  const listed = new Set(teammates.map((t) => t.gsis));
  const all = [...teammates, ...more.filter((t) => t.gsis !== gsis && !listed.has(t.gsis))];
  const row = api.calls.get(gsis) ?? null;
  // The form starts from the saved call (or the model's) and starts over when the saved call changes.
  return <CallForm key={`${gsis}|${row?.updated_at ?? "none"}|${api.throughWeek.get(gsis) ?? ""}`} {...props} teammates={all} />;
}

function CallForm({ player, gsis, week, teammates, api, latestSaveAt }: Props) {
  const row = api.calls.get(gsis) ?? null;
  const [play, setPlay] = useState<PlayCall | "model">(row?.play === "plays" || row?.play === "sits" ? row.play : "model");
  const [roleOf, setRoleOf] = useState(row?.role_of_gsis ?? "");
  const [usage, setUsage] = useState(row?.usage != null ? String(row.usage) : "");
  const [through, setThrough] = useState(api.throughWeek.get(gsis) ?? week);
  const [note, setNote] = useState(row?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const sits = play === "sits";
  const isQb = player.pos === "QB";
  const roleName = teammates.find((t) => t.gsis === roleOf)?.name ?? row?.role_of_name ?? null;
  const draft = callFromRow({ player_gsis: gsis, play: play === "model" ? null : play, role_of_gsis: sits || isQb ? null : roleOf || null, role_of_name: roleName, usage: sits || !usage ? null : Number(usage) });
  const pending = row && (!latestSaveAt || Date.parse(latestSaveAt) < Date.parse(row.updated_at ?? ""));
  const savedCall = row ? callFromRow(row) : null;

  const onSave = async () => {
    if (!draft) {
      setMsg("Pick plays / sits, a role or more / less work first (or clear the call).");
      return;
    }
    setBusy(true);
    setMsg(null);
    const err = await api.save({
      player_gsis: gsis, player_sleeper_id: player.sleeperId, player_name: player.name, team: player.team, position: player.pos,
      play: draft.play ?? null, role_of_gsis: draft.roleOf?.gsis ?? null, role_of_name: draft.roleOf?.name ?? null, usage: draft.usage ?? null,
      note: note.trim() || null,
    }, sits || play === "plays" ? week : through);
    setBusy(false);
    setMsg(err ? `Couldn't save: ${err}` : "Saved. The model applies it on its next hourly run (about :50 past the hour).");
  };
  const onClear = async (alsoLater: boolean) => {
    setBusy(true);
    setMsg(null);
    const err = await api.clear(gsis, alsoLater);
    setBusy(false);
    setMsg(err ? `Couldn't clear: ${err}` : "Cleared. The next hourly run saves the week without it.");
  };

  const select = "bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-white focus:outline-none focus:border-blue-500";
  const lastWeek = api.throughWeek.get(gsis) ?? week;

  return (
    <div className="rounded-lg border border-violet-900/60 bg-violet-950/20 px-3 py-2 space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold text-violet-300">Your call, week {week}</span>
        {savedCall ? (
          <>
            <span className="rounded border border-violet-700 px-1.5 text-[12px] font-semibold text-violet-200">{callBadge(savedCall)}</span>
            {lastWeek > week && <span className="text-[12px] text-slate-400">through week {lastWeek}</span>}
            <span className={`text-[12px] ${pending ? "text-amber-400" : "text-emerald-400"}`}>
              {pending ? "waiting for the next save" : "in the latest save"}
            </span>
          </>
        ) : (
          <span className="text-[12px] text-slate-500">none: the model&apos;s own line</span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-300">
        <div className="flex rounded overflow-hidden border border-slate-700" role="radiogroup" aria-label="Plays or sits">
          {(["model", ...PLAY_CALLS] as const).map((p) => (
            <button key={p} role="radio" aria-checked={play === p} onClick={() => setPlay(p)}
              className={`px-2 py-0.5 ${play === p ? "bg-violet-700 text-white" : "bg-slate-900 text-slate-400 hover:text-white"}`}>{PLAY_LABEL[p]}</button>
          ))}
        </div>
        {!isQb && !sits && (
          <label className="flex items-center gap-1.5">
            Takes the role of
            <select value={roleOf} onChange={(e) => setRoleOf(e.target.value)} className={select} aria-label="Takes the role of">
              <option value="">nobody (his own)</option>
              {teammates.map((t) => <option key={t.gsis} value={t.gsis}>{t.name}{t.out ? " (out)" : t.off ? " (not on this week's list)" : ""}</option>)}
            </select>
          </label>
        )}
        {!sits && (
          <label className="flex items-center gap-1.5">
            Work
            <select value={usage} onChange={(e) => setUsage(e.target.value)} className={select} aria-label="More or less work">
              <option value="">the model&apos;s</option>
              {USAGE_CALLS.map((u) => <option key={u} value={u}>{u < 1 ? "less" : "more"} (×{u})</option>)}
            </select>
          </label>
        )}
        {!sits && play !== "plays" && (
          <label className="flex items-center gap-1.5">
            Through
            <select value={through} onChange={(e) => setThrough(Number(e.target.value))} className={select} aria-label="Through week">
              {Array.from({ length: 18 - week + 1 }, (_, i) => week + i).map((w) => <option key={w} value={w}>{w === week ? "this week only" : `week ${w}`}</option>)}
            </select>
          </label>
        )}
      </div>
      <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Why (optional, shown with the call)" aria-label="Why"
        className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-blue-500" />
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={onSave} disabled={busy} className="rounded bg-violet-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-violet-600 disabled:opacity-50">Save call</button>
        {row && <button onClick={() => onClear(false)} disabled={busy} className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:text-white disabled:opacity-50">Clear this week</button>}
        {row && lastWeek > week && (
          <button onClick={() => onClear(true)} disabled={busy} className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:text-white disabled:opacity-50">Clear through week {lastWeek}</button>
        )}
        {msg && <span className="text-[12px] text-slate-400">{msg}</span>}
      </div>
      <p className="text-[12px] text-slate-500">
        Plays / sits count this week only; a role or more / less work can run through a later week. The model&apos;s own line never moves:
        the line with your calls is saved beside it and graded on its own (Accuracy → Model + your calls). A role = his teammate&apos;s share of
        the targets and carries, snaps, routes and alignment at the teammate&apos;s depth, his own catch rate and yards a touch.
      </p>
    </div>
  );
}
