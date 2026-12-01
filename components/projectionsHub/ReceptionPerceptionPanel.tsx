"use client";
// ============================================================
// Projections Hub — Reception Perception import (stage 14 of the 2026-11-29
// prediction-model plan; migration 119). The user picks the seven "Full
// History" CSV exports; the browser parses them (lib/projections/
// receptionPerception.ts: the files told apart by their headers, names
// cleaned, copied rows flagged, stray years folded in), reads each
// receiver's role from his alignment (X / Z / Slot), matches the names to
// Sleeper's directory, and shows what the import would change before
// anything is saved. Re-importing after RP updates its files adds the new
// seasons and overwrites the changed rows. The rows are the user's own
// (owner-only) and never leave Supabase.
// ============================================================
import { useMemo, useState } from "react";
import type { SleeperPlayer } from "../../lib/types";
import {
  matchRpPlayers, parseRpFiles, rpDbRow, rpImportDiff, rpRole, rpRoleLabel, rpRoleScale, rpSeasonFromDb, rpUsable, RP_FILE_KINDS, RP_FILE_LABEL,
  type RpCandidate, type RpDbRow, type RpParseResult,
} from "../../lib/projections/receptionPerception";
import { useReceptionPerception } from "../../hooks/useReceptionPerception";

interface Props {
  season: number;
  players: Record<string, SleeperPlayer>;
  onOpenPlayer: (id: string) => void;
}

interface Preview {
  parsed: RpParseResult;
  rows: RpDbRow[];
  diff: ReturnType<typeof rpImportDiff>;
  unmatched: { name: string; seasons: number[] }[];
}

const when = (iso: string) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const pctOf = (x: number | null | undefined) => (x == null ? "–" : `${Math.round(x)}%`);

export default function ReceptionPerceptionPanel({ season, players, onOpenPlayer }: Props) {
  const rp = useReceptionPerception(true);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [viewSeason, setViewSeason] = useState<number | null>(null);
  const [search, setSearch] = useState("");

  // Sleeper's directory as the players a row may be: the seasons he's been in the league from his experience.
  const candidates = useMemo<RpCandidate[]>(() => Object.entries(players).flatMap(([id, p]) => {
    const name = p.full_name || `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim();
    if (!name || !["WR", "TE", "RB", "QB"].includes(p.position)) return [];
    const seasons = p.years_exp != null ? new Set(Array.from({ length: p.years_exp + 1 }, (_, i) => season - i)) : null;
    return [{ id, name, position: p.position, seasons }];
  }), [players, season]);

  async function onFiles(list: FileList | null) {
    if (!list || list.length === 0 || !rp.saved) return;
    setReading(true);
    setMessage(null);
    try {
      const inputs = await Promise.all([...list].map(async (f) => ({ name: f.name, text: await f.text() })));
      const parsed = parseRpFiles(inputs);
      const scale = rpRoleScale(rpUsable(parsed.seasons));
      const { ids } = matchRpPlayers(parsed.seasons, candidates);
      const rows = parsed.seasons.map((s) => {
        const sleeper = ids.get(`${s.key}|${s.season}`) ?? null;
        return rpDbRow(s, { sleeper, gsis: sleeper ? rp.gsisOf.get(sleeper) ?? null : null }, scale);
      });
      const noId = new Map<string, { name: string; seasons: number[] }>();
      for (const r of rows) {
        if (r.sleeper_id) continue;
        const e = noId.get(r.player_key) ?? noId.set(r.player_key, { name: r.player_name, seasons: [] }).get(r.player_key)!;
        e.seasons.push(r.season);
      }
      setPreview({ parsed, rows, diff: rpImportDiff(rp.saved.rows, rows), unmatched: [...noId.values()].sort((a, b) => Math.max(...b.seasons) - Math.max(...a.seasons)) });
    } catch (err) {
      setMessage(`Couldn't read the files: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setReading(false);
    }
  }

  async function onSave() {
    if (!preview) return;
    setSaving(true);
    const toSave = [...preview.diff.added, ...preview.diff.changed];
    const err = await rp.save(toSave);
    setSaving(false);
    setMessage(err ? `Save failed: ${err}` : `Saved ${toSave.length} player-season${toSave.length === 1 ? "" : "s"}.`);
    if (!err) setPreview(null);
  }

  // What's saved, for a look: one season's receivers with their role.
  const savedSeasons = useMemo(() => [...new Set((rp.saved?.rows ?? []).map((r) => r.season))].sort((a, b) => b - a), [rp.saved]);
  const shownSeason = viewSeason ?? savedSeasons[0] ?? null;
  const scale = useMemo(() => rpRoleScale(rpUsable((rp.saved?.rows ?? []).map(rpSeasonFromDb))), [rp.saved]);
  const view = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rp.saved?.rows ?? []).filter((r) => r.season === shownSeason && (!q || r.player_name.toLowerCase().includes(q)))
      .map((r) => ({ r, role: rpRole(r.data.alignment, scale) }))
      .sort((a, b) => (b.r.data.alignment?.snaps ?? 0) - (a.r.data.alignment?.snaps ?? 0));
  }, [rp.saved, shownSeason, search, scale]);

  if (rp.missing) {
    return (
      <div className="rounded-xl border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-sm text-amber-300">
        Migration 119 isn&apos;t applied yet, so there&apos;s nowhere to save the import. Run supabase/migrations/119_reception_perception.sql in the Supabase SQL editor, then come back.
      </div>
    );
  }
  if (rp.error) return <p className="text-sm text-red-400">Couldn&apos;t read your Reception Perception rows: {rp.error}</p>;
  if (!rp.saved) return <div className="h-40 rounded-2xl bg-slate-800/30 animate-pulse" />;

  const d = preview?.diff;
  const toSave = d ? d.added.length + d.changed.length : 0;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 px-4 py-3 space-y-2">
        <h3 className="text-sm font-semibold text-white">Import your Reception Perception files</h3>
        <p className="text-xs text-slate-400">
          Pick the seven &quot;Full History&quot; CSV exports together (any file names; a subset works too). Nothing is saved until you press Save. Importing again after RP
          updates its files adds the new seasons and overwrites rows that changed; rows no longer in the files stay. Only you can read these rows.
        </p>
        <p className="text-xs text-slate-400">
          {rp.saved.rows.length > 0
            ? `Saved now: ${rp.saved.rows.length} player-seasons, ${savedSeasons[savedSeasons.length - 1]}–${savedSeasons[0]}${rp.saved.updatedAt ? `, last import ${when(rp.saved.updatedAt)}` : ""}.`
            : "Nothing saved yet."}
        </p>
        <input type="file" accept=".csv,text/csv" multiple aria-label="Reception Perception CSV files" disabled={reading || saving}
          onChange={(e) => { void onFiles(e.target.files); e.target.value = ""; }}
          className="block text-xs text-slate-300 file:mr-3 file:rounded-lg file:border file:border-slate-700 file:bg-slate-800 file:px-3 file:py-1.5 file:text-xs file:text-white hover:file:border-slate-500" />
        {reading && <p className="text-xs text-slate-400">Reading…</p>}
        {message && <p className={`text-xs ${message.startsWith("Saved") ? "text-emerald-400" : "text-red-400"}`}>{message}</p>}
      </div>

      {preview && d && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 px-4 py-3 space-y-2 text-xs text-slate-300">
          <h3 className="text-sm font-semibold text-white">What this import would do</h3>
          <ul className="grid sm:grid-cols-2 gap-x-6 gap-y-0.5">
            {RP_FILE_KINDS.map((k) => {
              const f = preview.parsed.files[k];
              return <li key={k} className={f ? "" : "text-amber-400"}>{RP_FILE_LABEL[k]}: {f ? `${f.rows} rows (${f.name})` : "not among the files"}</li>;
            })}
          </ul>
          {preview.parsed.issues.length > 0 && (
            <ul className="text-amber-400 list-disc list-inside">
              {preview.parsed.issues.slice(0, 8).map((line, i) => <li key={i}>{line}</li>)}
              {preview.parsed.issues.length > 8 && <li>…and {preview.parsed.issues.length - 8} more</li>}
            </ul>
          )}
          <p>
            {preview.rows.length} player-seasons in the files: <span className="text-emerald-400">{d.added.length} new</span>, <span className="text-sky-300">{d.changed.length} changed</span>, {d.same} the same
            {d.notInFiles > 0 ? `; ${d.notInFiles} saved rows aren't in these files and stay as they are` : ""}.
          </p>
          {d.changed.length > 0 && d.changed.length <= 12 && <p className="text-slate-400">Changed: {d.changed.map((r) => `${r.player_name} ${r.season}`).join(", ")}</p>}
          {preview.unmatched.length > 0 && (
            <p className="text-slate-400">
              Not matched to a Sleeper player ({preview.unmatched.length}; saved by name, without an id): {preview.unmatched.slice(0, 25).map((u) => `${u.name} (${u.seasons.length === 1 ? u.seasons[0] : `${Math.min(...u.seasons)}–${Math.max(...u.seasons)}`})`).join(", ")}
              {preview.unmatched.length > 25 ? `, and ${preview.unmatched.length - 25} more` : ""}. Players long out of the league usually land here.
            </p>
          )}
          <div className="flex items-center gap-2 pt-1">
            <button onClick={() => void onSave()} disabled={saving || toSave === 0}
              className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50">
              {saving ? "Saving…" : toSave === 0 ? "Nothing to save" : `Save ${toSave} player-season${toSave === 1 ? "" : "s"}`}
            </button>
            <button onClick={() => setPreview(null)} disabled={saving} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:border-slate-500">Cancel</button>
          </div>
        </div>
      )}

      {rp.saved.rows.length > 0 && shownSeason != null && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <select value={shownSeason} onChange={(e) => setViewSeason(Number(e.target.value))} aria-label="Season"
              className="bg-slate-800 border border-slate-700 text-sm text-white rounded-lg px-2 py-1 focus:outline-none focus:border-blue-500">
              {savedSeasons.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search receivers" aria-label="Search receivers"
              className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white w-40 focus:outline-none focus:border-blue-500" />
            <span className="text-xs text-slate-500 ml-auto">{view.length} receivers</span>
          </div>
          <p className="text-xs text-slate-400">
            Role: Slot when most of his snaps are inside; otherwise X or Z by how often he&apos;s on the line on outside snaps, as a percentile among outside receivers
            (60th and up = X, 33rd and down = Z, between = both). A second role shows at 30% of his snaps.
          </p>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-sm">
              <thead className="bg-slate-900/80 text-xs text-slate-400">
                <tr>
                  <th className="text-left font-medium px-3 py-2">Receiver</th>
                  <th className="text-left font-medium px-2 py-2">Role</th>
                  <th className="text-right font-medium px-2 py-2">Snaps</th>
                  <th className="text-right font-medium px-2 py-2">Outside</th>
                  <th className="text-right font-medium px-2 py-2">Slot</th>
                  <th className="text-right font-medium px-2 py-2" title="His on-the-line rate on outside snaps, as a percentile among outside receivers">On the line</th>
                  <th className="text-right font-medium px-2 py-2 hidden md:table-cell" title="Success rate vs man coverage">vs man</th>
                  <th className="text-right font-medium px-2 py-2 hidden md:table-cell" title="Success rate vs zone coverage">vs zone</th>
                  <th className="text-right font-medium px-2 py-2 hidden md:table-cell" title="Success rate vs press">vs press</th>
                </tr>
              </thead>
              <tbody>
                {view.slice(0, 150).map(({ r, role }) => (
                  <tr key={`${r.player_key}|${r.season}`} className="border-t border-slate-800">
                    <td className="px-3 py-1.5">
                      <button className="text-white hover:underline text-left disabled:no-underline" disabled={!r.sleeper_id}
                        onClick={() => { if (r.sleeper_id) onOpenPlayer(r.sleeper_id); }}>{r.player_name}</button>
                      {r.partial && <span className="ml-1 text-[10px] text-amber-400" title="A partial season in the files (few charted snaps)">partial</span>}
                      {Object.keys(r.copied ?? {}).length > 0 && <span className="ml-1 text-[10px] text-slate-500" title="Some of this season's tables repeat an earlier season of his exactly; those are left out of percentiles">copied tables</span>}
                    </td>
                    <td className="px-2 py-1.5 text-sky-300 whitespace-nowrap">{rpRoleLabel(role)}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-400">{r.data.alignment?.snaps ?? "–"}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-300">{role ? pctOf(100 * role.outside) : "–"}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-300">{role ? pctOf(100 * role.slot) : "–"}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-300">{role?.onLinePct == null ? "–" : `${Math.round(role.onLinePct)}th`}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-400 hidden md:table-cell">{pctOf(r.data.coverage?.manSr)}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-400 hidden md:table-cell">{pctOf(r.data.coverage?.zoneSr)}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-400 hidden md:table-cell">{pctOf(r.data.coverage?.pressSr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
