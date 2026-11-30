"use client";
// ============================================================
// The week's game context (stage 8 of the 2026-11-29 prediction-model plan):
// for each offense in the model's latest save, the weather it read (the
// forecast a week or less out, the stadium's climate beyond), the starting
// QB when the model used another than nflverse lists (a backup), the
// play-caller, and what each moved in the offense's projection.
// Read from projection_model_runs.teams / inputs (the projection-model cron).
// ============================================================
import { useState } from "react";
import type { TeamRunSummary } from "../../lib/projections/modelRun";
import { effectText } from "../../lib/projections/teamContext";
import { weatherLine } from "../../lib/projections/weather";
import type { RunInfo } from "../../hooks/useProjectionsHub";

export default function GameContextList({ run }: { run: RunInfo }) {
  const [open, setOpen] = useState(false);
  const teams = (run.teams ?? []).filter((t): t is TeamRunSummary & { context: NonNullable<TeamRunSummary["context"]> } => !!t.context);
  if (teams.length === 0) return null;
  const starters = new Map((run.inputs.qbStarters ?? []).map((q) => [`${q.gameId}|${q.team}`, q]));
  const notable = teams.filter((t) => t.context.weather || starters.has(`${t.gameId}|${t.team}`) || effectText(t.context.effects.caller));
  const note = run.inputs.context;
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/40">
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="w-full text-left px-3 py-2 text-xs text-slate-300">
        {open ? "▾" : "▸"} Weather, starting QBs and play-callers ({notable.length} offense{notable.length === 1 ? "" : "s"} with something to note)
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-1.5 text-xs">
          {note && note.weatherTable === false && (
            <p className="text-amber-300">Migration 115 isn&apos;t applied, so no forecasts are saved: every outdoor game reads its stadium&apos;s climate.</p>
          )}
          {notable.map((t) => {
            const qb = starters.get(`${t.gameId}|${t.team}`);
            const weather = effectText(t.context.effects.weather);
            const qbFx = effectText(t.context.effects.qb);
            const caller = effectText(t.context.effects.caller);
            return (
              <div key={`${t.gameId}|${t.team}`} className="text-slate-400">
                <span className="font-semibold text-slate-200">{t.team}</span> <span className="text-slate-600">vs {t.opponent}</span>
                {t.context.weather && <span> · {weatherLine(t.context.weather)}{weather ? ` → ${weather}` : ""}</span>}
                {qb && <span> · QB {qb.toName ?? qb.to} starts{qb.fromName ? ` (nflverse lists ${qb.fromName})` : ""}{qbFx ? ` → ${qbFx}` : ""}</span>}
                {!qb && qbFx && <span> · QB {qbFx}</span>}
                {caller && t.context.caller && <span> · play-caller {t.context.caller}{t.context.callerNew >= 0.5 ? " (new)" : ""} → {caller}</span>}
              </div>
            );
          })}
          <p className="text-slate-600 pt-1">Weather data by Open-Meteo.com (forecast a week or less out; past that, the stadium&apos;s typical weather for the week, 2014–2025).</p>
        </div>
      )}
    </div>
  );
}
