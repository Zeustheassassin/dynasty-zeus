"use client";
// ============================================================
// One player's lines side by side (Projections Hub v0): the model + Vegas,
// the model alone, the after-the-games retro, RotoWire, ESPN, the app's
// consensus and the real line, then the model's reasons (its latest live
// save that had him), and for a WR in a week ahead, the CB shadow call
// (stage 7). Weeks ahead: his simulated range in the league's scoring
// (stage 10) and the user's call on him (stage 11: plays / sits, a
// teammate's role, more / less work; "Yours" = the line with every call).
// ============================================================
import { useEffect, useState } from "react";
import { blendStats, type HubPlayer, type LineSource } from "../../lib/projections/hubRows";
import { DUD_MIN_PROJECTION, type PlayerRange } from "../../lib/projections/gameSim";
import ShadowCallControl, { type ShadowCallsApi } from "./ShadowCallControl";
import PlayerCallControl, { type Teammate } from "./PlayerCallControl";
import type { ProjectionCallsApi } from "../../hooks/useProjectionCalls";

const STAT_ROWS: Array<{ key: string; label: string }> = [
  { key: "pass_att", label: "Pass att" }, { key: "pass_cmp", label: "Completions" }, { key: "pass_yd", label: "Pass yds" },
  { key: "pass_td", label: "Pass TD" }, { key: "pass_int", label: "INT" },
  { key: "rush_att", label: "Carries" }, { key: "rush_yd", label: "Rush yds" }, { key: "rush_td", label: "Rush TD" },
  { key: "rec_tgt", label: "Targets" }, { key: "rec", label: "Receptions" }, { key: "rec_yd", label: "Rec yds" }, { key: "rec_td", label: "Rec TD" },
  { key: "fum_lost", label: "Fumbles lost" },
];

const COLUMNS: Array<{ id: LineSource | "blend"; label: string }> = [
  { id: "model", label: "Model" }, { id: "model_calls", label: "Yours" }, { id: "model_alone", label: "No Vegas" }, { id: "model_retro", label: "Retro" },
  { id: "sleeper", label: "RotoWire" }, { id: "espn", label: "ESPN" }, { id: "blend", label: "Consensus" }, { id: "actual", label: "Actual" },
];

const fmtStat = (key: string, v: number | undefined) => {
  if (v == null) return "–";
  return /_yd$/.test(key) ? v.toFixed(0) : /_td$|_int$|fum_lost/.test(key) ? v.toFixed(2) : v.toFixed(1);
};

interface PlayerDetailProps {
  player: HubPlayer;
  week: number;
  scoring: Record<string, number>;
  loadReasons: (week: number, sleeperId: string) => Promise<{ reasons: string[]; takenAt: string } | null>;
  /** The week's CB shadow calls (weeks ahead only). */
  shadows?: ShadowCallsApi;
  /** His simulated range in this scoring (weeks ahead; null: the model has no line for him). */
  range?: PlayerRange | null;
  /** Stage 11 (weeks ahead): the call control. */
  calls?: { api: ProjectionCallsApi; gsis: string; teammates: Teammate[]; latestSaveAt: string | null; roster?: Array<{ sleeperId: string; name: string }> };
  /** Stage 11: open his player page. */
  onOpenPage?: () => void;
}

export default function PlayerDetail({ player, week, scoring, loadReasons, shadows, range, calls, onOpenPage }: PlayerDetailProps) {
  const [reasons, setReasons] = useState<{ reasons: string[]; takenAt: string } | null | "loading">("loading");

  useEffect(() => {
    let cancelled = false;
    loadReasons(week, player.sleeperId).then((r) => { if (!cancelled) setReasons(r); });
    return () => { cancelled = true; };
  }, [loadReasons, week, player.sleeperId]);

  const consensus = blendStats(player, scoring);
  const lineOf = (id: LineSource | "blend") => (id === "blend" ? consensus : player.lines[id]?.stats ?? null);
  // "Yours" only where it differs from the model's own (a finished week has it for everyone).
  const yoursDiffers = !!player.lines.model_calls && JSON.stringify(player.lines.model_calls.stats) !== JSON.stringify(player.lines.model?.stats ?? null);
  const columns = COLUMNS.filter((c) => lineOf(c.id) != null && (c.id !== "model_calls" || yoursDiffers));
  const rows = STAT_ROWS.filter((r) => columns.some((c) => (lineOf(c.id)?.[r.key] ?? 0) !== 0));

  return (
    <div className="px-3 py-3 bg-slate-950/60 border-t border-slate-800 space-y-3">
      {rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="text-xs text-slate-300 min-w-[420px]">
            <thead>
              <tr className="text-slate-500">
                <th className="text-left font-medium pr-4 py-1">Stat</th>
                {columns.map((c) => <th key={c.id} className="text-right font-medium px-2 py-1">{c.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-t border-slate-800/60">
                  <td className="pr-4 py-1 text-slate-400">{r.label}</td>
                  {columns.map((c) => (
                    <td key={c.id} className={`text-right px-2 py-1 tabular-nums ${c.id === "model" ? "text-sky-300" : c.id === "model_calls" ? "text-violet-300" : c.id === "actual" ? "text-white" : ""}`}>
                      {fmtStat(r.key, lineOf(c.id)?.[r.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[12px] text-slate-500 mt-1">Consensus stat line = RotoWire and ESPN weighted the way the app blends them.</p>
        </div>
      ) : (
        <p className="text-xs text-slate-500">No stat lines saved for him this week.</p>
      )}

      {range && (
        <div className="text-xs text-slate-300">
          <span className="font-semibold text-slate-400">Range, given he plays: </span>
          bust <span className="tabular-nums text-rose-300">{range.p20.toFixed(1)}</span> · median <span className="tabular-nums text-white">{range.p50.toFixed(1)}</span> ·
          boom <span className="tabular-nums text-emerald-300">{range.p80.toFixed(1)}</span> · average <span className="tabular-nums text-sky-300">{range.mean.toFixed(1)}</span>
          <span className="text-slate-500"> · </span>spike ({range.spikeLine.toFixed(1)}+) <span className="tabular-nums">{Math.round(range.spike * 100)}%</span> ·{" "}
          {range.dud != null && range.dudLine != null
            ? <>dud (under {range.dudLine.toFixed(1)}) <span className="tabular-nums">{Math.round(range.dud * 100)}%</span></>
            : <span className="text-slate-500">dud not rated (projected under {DUD_MIN_PROJECTION})</span>}
          <p className="text-[12px] text-slate-500 mt-0.5">
            From 1,000 simulated games in this scoring: 1 game in 5 lands under the bust line and 1 in 5 over the boom line. A spike is 1.5× his projection or more (at least 15 points); a dud is under half of it. Teammates and opponents move together (a shootout lifts both pass games), and who else might sit is drawn too.
          </p>
        </div>
      )}

      {calls && <PlayerCallControl player={player} gsis={calls.gsis} week={week} teammates={calls.teammates} api={calls.api} latestSaveAt={calls.latestSaveAt} roster={calls.roster} />}
      {shadows && <ShadowCallControl player={player} shadows={shadows} />}
      {onOpenPage && (
        <button onClick={onOpenPage} className="text-xs text-blue-400 hover:text-blue-300">Player page: his season, role and every week graded →</button>
      )}

      <div>
        <div className="text-xs font-semibold text-slate-400 mb-1">Why the model has him here</div>
        {reasons === "loading" ? (
          <p className="text-xs text-slate-500">Loading…</p>
        ) : reasons && reasons.reasons.length > 0 ? (
          <>
            <ul className="text-xs text-slate-300 space-y-0.5 list-disc pl-4">
              {reasons.reasons.map((r, i) => <li key={i}>{r}</li>)}
            </ul>
            <p className="text-[12px] text-slate-500 mt-1">From the model&apos;s save of {new Date(reasons.takenAt).toLocaleString()}.</p>
          </>
        ) : (
          <p className="text-xs text-slate-500">
            {player.lines.model ? "No reasons saved for this line." : "The model has no live line for him this week (not projected to play, or the week was before the shadow run)."}
          </p>
        )}
      </div>
    </div>
  );
}
