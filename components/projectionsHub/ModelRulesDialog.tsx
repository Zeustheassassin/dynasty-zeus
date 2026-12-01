"use client";
// ============================================================
// Projections Hub → Model rules (stage 11 of the 2026-11-29 prediction-
// model plan; the user's Q7: every coefficient shown in a rules popout).
// Every number the projection runs on, read from the shipped model files
// and the code's constants (lib/projections/modelRules.ts), so it can't
// drift from what the cron runs. Loaded only when opened (next/dynamic).
// ============================================================
import { useMemo, useState } from "react";
import { modelRules, type ModelFiles, type RuleTable } from "../../lib/projections/modelRules";
import type { TeamLayerModel } from "../../lib/projections/teamLayer";
import type { PlayerLayerModel } from "../../lib/projections/playerLayer";
import teamLayerJson from "../../lib/projections/models/teamLayer.json";
import playerLayerJson from "../../lib/projections/models/playerLayer.json";
import { AVAILABILITY_MODEL } from "../../lib/projections/availabilityModel";
import { RANGES_MODEL } from "../../lib/projections/rangesModel";
import type { SeasonSimModel } from "../../lib/projections/outlook";
import type { NextSeasonModel } from "../../lib/projections/nextSeason";
import seasonSimJson from "../../lib/projections/models/seasonSim.json";
import nextSeasonJson from "../../lib/projections/models/nextSeason.json";
import rookiesJson from "../../lib/projections/models/rookies.json";
import rookieWeeklyJson from "../../lib/projections/models/rookieWeekly.json";
import modelValueJson from "../../lib/projections/models/modelValue.json";
import type { ModelValueModel } from "../../lib/projections/modelValue";
import type { RookieModel } from "../../lib/projections/rookieModel";
import type { RookieWeeklyModel } from "../../lib/projections/rookieWeekly";

const FILES: ModelFiles = {
  team: teamLayerJson as unknown as TeamLayerModel,
  player: playerLayerJson as unknown as PlayerLayerModel,
  availability: AVAILABILITY_MODEL,
  ranges: RANGES_MODEL,
  seasonSim: seasonSimJson as unknown as SeasonSimModel,
  nextSeason: nextSeasonJson as unknown as NextSeasonModel,
  rookies: rookiesJson as unknown as RookieModel,
  rookieWeekly: rookieWeeklyJson as unknown as RookieWeeklyModel,
  modelValue: modelValueJson as unknown as ModelValueModel,
};

const cell = (v: string | number | null) => (v == null ? "–" : typeof v === "number" ? String(v) : v);

function Table({ t }: { t: RuleTable }) {
  const numeric = (v: string | number | null) => typeof v === "number";
  return (
    <div className="mb-3">
      {t.title && <div className="mb-0.5 font-medium text-slate-200">{t.title}</div>}
      {t.note && <p className="mb-1 text-slate-500">{t.note}</p>}
      <div className="max-h-80 overflow-auto rounded border border-slate-800">
        <table className="w-full border-collapse">
          <thead className="sticky top-0 bg-slate-900 text-slate-400">
            <tr>{t.head.map((h, i) => <th key={i} className={`px-2 py-1 font-medium ${i === 0 ? "text-left" : "text-right"}`}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {t.rows.map((row, i) => (
              <tr key={i} className="border-t border-slate-800">
                {row.map((v, j) => (
                  <td key={j} className={`px-2 py-0.5 ${j === 0 ? "text-left text-slate-300" : "text-right"} ${numeric(v) ? "tabular-nums" : ""} ${
                    typeof v === "number" && j > 0 && v < 0 ? "text-rose-300" : j > 0 ? "text-slate-200" : ""}`}>
                    {cell(v)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function ModelRulesDialog({ onClose }: { onClose: () => void }) {
  const sections = useMemo(() => modelRules(FILES), []);
  const [open, setOpen] = useState<string>(sections[0]?.key ?? "");
  const section = sections.find((s) => s.key === open) ?? sections[0];

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="model-rules-title" tabIndex={-1}
        onKeyDown={(e) => { if (e.key === "Escape") onClose(); }} onClick={(e) => e.stopPropagation()}
        className="my-6 w-full max-w-5xl rounded-2xl border border-slate-700 bg-slate-900 p-5 text-xs shadow-2xl">
        <div className="mb-3 flex items-baseline gap-3">
          <h2 id="model-rules-title" className="text-sm font-semibold text-white">Projection model rules</h2>
          <span className="text-slate-500">every number the model runs on, read from the shipped model files</span>
          <button autoFocus onClick={onClose} className="ml-auto rounded border border-slate-700 px-2 py-0.5 text-[11px] text-slate-300 hover:border-slate-500 hover:text-white">Close</button>
        </div>
        <div className="mb-3 flex flex-wrap gap-1" role="tablist">
          {sections.map((s) => (
            <button key={s.key} role="tab" aria-selected={s.key === section?.key} onClick={() => setOpen(s.key)}
              className={`rounded px-2 py-0.5 ${s.key === section?.key ? "bg-slate-700 text-white" : "bg-slate-800/60 text-slate-400 hover:text-white"}`}>{s.title}</button>
          ))}
        </div>
        {section && (
          <section aria-label={section.title}>
            <p className="mb-2 max-w-4xl text-slate-400">{section.note}</p>
            {section.facts && (
              <dl className="mb-3 grid grid-cols-[minmax(10rem,auto)_1fr] gap-x-4 gap-y-0.5">
                {section.facts.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-slate-500">{k}</dt>
                    <dd className="text-slate-200">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            {section.tables?.map((t, i) => <Table key={i} t={t} />)}
          </section>
        )}
      </div>
    </div>
  );
}
