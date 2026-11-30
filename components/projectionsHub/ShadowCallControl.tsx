"use client";
// ============================================================
// CB shadow call (Projections Hub, stage 7 of the 2026-11-29 prediction-
// model plan): for a WR in a week ahead, the user names the opposing corner
// who follows him. PFF has no corner-vs-receiver data, so this is the
// user's call; the projection-model cron reads it on its next save and
// keeps the line with it apart from the model's own (the reasons show both).
// ============================================================
import { useEffect, useState } from "react";
import type { HubPlayer } from "../../lib/projections/hubRows";
import type { CornerOption, ShadowCallRow } from "../../hooks/useShadowCalls";

export interface ShadowCallsApi {
  calls: Map<string, ShadowCallRow>;
  missing: boolean;
  cornersFor: (defense: string) => Promise<CornerOption[]>;
  save: (call: Omit<ShadowCallRow, "updated_at">) => Promise<string | null>;
  clear: (receiverGsis: string) => Promise<string | null>;
}

interface ShadowCallControlProps {
  player: HubPlayer;
  shadows: ShadowCallsApi;
}

export default function ShadowCallControl({ player, shadows }: ShadowCallControlProps) {
  const defense = player.opponent;
  const { missing, cornersFor } = shadows;
  const call = player.gsis ? shadows.calls.get(player.gsis) ?? null : null;
  const [corners, setCorners] = useState<CornerOption[] | null>(null);
  const [choice, setChoice] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!defense || missing || player.pos !== "WR") return;
    let cancelled = false;
    cornersFor(defense)
      .then((list) => { if (!cancelled) setCorners(list); })
      .catch((err: unknown) => { if (!cancelled) setMessage(`Couldn't read ${defense}'s corners: ${err instanceof Error ? err.message : String(err)}`); });
    return () => { cancelled = true; };
  }, [defense, missing, cornersFor, player.pos]);

  if (!player.gsis || !defense || player.pos !== "WR") return null;
  if (missing) {
    return <p className="text-[11px] text-slate-500">CB shadow calls need migration 114 (supabase/migrations/114_projection_shadow_calls.sql).</p>;
  }

  const onSave = async () => {
    const c = corners?.find((x) => String(x.pffId) === choice);
    if (!c) return;
    setBusy(true);
    const err = await shadows.save({
      receiver_gsis: player.gsis!, receiver_sleeper_id: player.sleeperId, receiver_name: player.name, offense: player.team,
      defense, corner_pff_id: c.pffId, corner_name: c.name,
    });
    setBusy(false);
    setMessage(err ? `Couldn't save: ${err}` : `Saved: ${c.name} follows ${player.name}. The model's next save (within the hour) adds the line with it.`);
  };
  const onClear = async () => {
    setBusy(true);
    const err = await shadows.clear(player.gsis!);
    setBusy(false);
    setMessage(err ? `Couldn't clear: ${err}` : "Cleared. The model's next save leaves it out.");
  };

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2 space-y-1.5">
      <div className="text-xs font-semibold text-slate-400">CB shadow (your call)</div>
      {call ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
          <span><span className="text-amber-300">{call.corner_name ?? `PFF #${call.corner_pff_id}`}</span> ({call.defense}) follows him this week.</span>
          <button onClick={onClear} disabled={busy} className="px-2 py-0.5 rounded border border-slate-700 text-slate-300 hover:text-white disabled:opacity-50">Clear</button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <select value={choice} onChange={(e) => setChoice(e.target.value)} aria-label={`Corner following ${player.name}`} disabled={!corners || busy}
            className="bg-slate-800 border border-slate-700 text-xs text-white rounded px-2 py-1 focus:outline-none focus:border-blue-500 max-w-[18rem]">
            <option value="">{corners ? `${defense} corner who follows him…` : "Loading corners…"}</option>
            {(corners ?? []).map((c) => (
              <option key={c.pffId} value={c.pffId}>
                {c.name} · {c.season}: {c.games} g, {c.coverage} coverage snaps, {(100 * c.outsideShare).toFixed(0)}% outside
              </option>
            ))}
          </select>
          <button onClick={onSave} disabled={!choice || busy} className="px-2 py-1 rounded bg-blue-600 text-xs text-white hover:bg-blue-500 disabled:opacity-50">Save call</button>
        </div>
      )}
      <p className="text-[11px] text-slate-500">
        The corner&apos;s coverage numbers (targets, yards and catches allowed, pulled toward an average outside corner) replace {defense}&apos;s outside and slot tilts for him.
        Kept apart from the model&apos;s own line, which the report card grades.
      </p>
      {message && <p className="text-[11px] text-slate-400" role="status">{message}</p>}
    </div>
  );
}
