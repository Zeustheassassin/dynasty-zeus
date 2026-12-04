"use client";
import { useConfirm } from "../../lib/ConfirmContext";
import { useState, useEffect } from "react";
import { supabase } from "../../lib/supabaseclient";
import { useAuth } from "../../lib/AuthContext";
import { posBadge } from "./shared";
import { nflDraftSlotLabel } from "../../lib/draftRound";
import { logger } from "../../lib/logger";

const log = logger("HistoricalBigBoards");

type NflDraft = { team: string; round: number | null; pick: number | null } | null;

// A saved row. Snapshots from the Scouting-driven board (draft board sync
// Stage 3, lib/helpers/draftBoard.ts) also carry the prospect id, school, OVR
// and Dynasty / Dynasty+; older ones (the dragged board) don't.
type SnapshotPlayer = {
  player_id: string | null;
  prospect_id?: string;
  name: string;
  position: string;
  team: string | null;
  school?: string | null;
  rank: number;
  ovr?: number | null;
  tier: number | null;
  fc_value: number;
  dynasty?: number | null;
  plus?: number | null;
  /** Dynasty+ projected from the consensus board (no round set yet when saved). */
  plus_projected?: boolean;
  /** With plus_projected: projected undrafted, off the consensus board (NC). */
  plus_nc?: boolean;
  nfl_draft: NflDraft;
};

const signed = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;

type Snapshot = {
  id: string;
  name: string;
  saved_at: string;
  snapshot_data: SnapshotPlayer[];
};

export default function HistoricalBigBoards() {
  const confirm = useConfirm();
  const { supabaseUser } = useAuth();
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [posFilter, setPosFilter] = useState<string | null>(null);

  useEffect(() => {
    if (!supabaseUser) return;
    let cancelled = false;
    supabase
      .from("big_board_snapshots")
      .select("id,name,saved_at,snapshot_data")
      .eq("user_id", supabaseUser.id)
      .order("saved_at", { ascending: false })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) log.error("snapshot load failed", { err: error.message });
        const snaps = (data ?? []) as Snapshot[];
        setSnapshots(snaps);
        if (snaps.length > 0) setSelectedId(snaps[0].id);
        setLoading(false);
      }, (e: unknown) => {
        log.error("snapshot load failed", { err: String(e) });
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [supabaseUser]);

  async function deleteSnapshot(id: string) {
    const snap = snapshots.find((s) => s.id === id);
    if (!(await confirm({ title: `Delete "${snap?.name ?? "this snapshot"}"?`, body: "This cannot be undone.", confirmLabel: "Delete", danger: true }))) return;
    setDeleting(id);
    const { error } = await supabase.from("big_board_snapshots").delete().eq("id", id);
    if (error) {
      log.error("snapshot delete failed", { err: error.message });
      setDeleting(null);
      return;
    }
    const remaining = snapshots.filter((s) => s.id !== id);
    setSnapshots(remaining);
    setDeleting(null);
    if (selectedId === id) setSelectedId(remaining[0]?.id ?? null);
  }

  const selected = snapshots.find((s) => s.id === selectedId);
  const players = selected
    ? [...selected.snapshot_data]
        .sort((a, b) => a.rank - b.rank)
        .filter((p) => !posFilter || p.position === posFilter)
    : [];

  if (!supabaseUser) {
    return <div className="text-slate-500 text-center py-16 text-sm">Sign in to view saved boards.</div>;
  }

  if (loading) {
    return <div className="text-slate-500 text-center py-16 text-sm">Loading…</div>;
  }


  if (snapshots.length === 0) {
    return (
      <div className="text-center py-16">
        <p className="text-ink-2 text-sm font-medium">No saved boards yet.</p>
        <p className="text-ink-3 text-[13px] mt-1">
          Your board is saved here on its own once a day before the NFL draft and again after it, until your rookie
          drafts are done. Save Board on the Rookie Big Board saves one under a name you choose.
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto">
      {/* Board selector pills */}
      <div className="flex flex-wrap gap-2 mb-5">
        {snapshots.map((s) => (
          <div key={s.id} className="flex items-center gap-1 group">
            <button
              onClick={() => { setSelectedId(s.id); setPosFilter(null); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                selectedId === s.id
                  ? "bg-selected text-white ring-1 ring-line-strong"
                  : "bg-card text-ink-3 hover:bg-raised hover:text-white"
              }`}
            >
              {s.name}
            </button>
            <button
              onClick={() => deleteSnapshot(s.id)}
              disabled={deleting === s.id}
              className="text-ink-3/60 hover:text-bad focus-visible:text-bad transition text-xs leading-none"
              title="Delete snapshot"
              aria-label={`Delete ${s.name}`}
            >
              ✕
            </button>
          </div>
        ))}
      </div>

      {selected && (
        <>
          {/* Header row */}
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-white font-semibold text-sm">{selected.name}</h3>
              <span className="text-[12px] text-slate-500">
                Saved {new Date(selected.saved_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                {" · "}{selected.snapshot_data.length} players
              </span>
            </div>
            {/* Position filter */}
            <div className="flex items-center gap-1.5">
              {(["QB", "RB", "WR", "TE"] as const).map((pos) => (
                <button
                  key={pos}
                  onClick={() => setPosFilter((prev) => prev === pos ? null : pos)}
                  className={`text-[12px] font-bold px-2 py-0.5 rounded border transition ${
                    posFilter === pos
                      ? posBadge[pos] + " border-transparent"
                      : "border-slate-700 text-slate-500 hover:text-white"
                  }`}
                >
                  {pos}
                </button>
              ))}
            </div>
          </div>

          {/* Player list */}
          <div className="space-y-0.5">
            {players.map((p) => {
              const nfl = p.nfl_draft;
              const nflLabel = nfl ? nflDraftSlotLabel(nfl) : null;
              const where = p.team || p.school;
              return (
                <div
                  key={p.prospect_id ?? `${p.rank}-${p.name}`}
                  className="flex items-center gap-2 bg-card border-t border-line first:border-t-0 px-3 py-2 text-sm"
                >
                  <span className="w-7 text-center text-slate-500 text-xs font-mono shrink-0">{p.rank}</span>
                  <span className="font-medium text-white truncate flex-1 min-w-0">{p.name}</span>
                  <span className={`text-[12px] px-2 py-0.5 rounded-full font-semibold shrink-0 ${posBadge[p.position] || "bg-slate-700 text-slate-400"}`}>
                    {p.position}
                  </span>
                  {where && <span className="text-[12px] text-slate-500 shrink-0 truncate max-w-[8rem]">{where}</span>}
                  {p.tier != null && (
                    <span className="text-[12px] font-bold px-1.5 py-0.5 rounded border border-line-strong text-ink-2 shrink-0">
                      T{p.tier}
                    </span>
                  )}
                  {nflLabel && (
                    <span className="text-[12px] px-1.5 py-0.5 rounded bg-raised text-ink-2 font-medium border border-line shrink-0">
                      {nflLabel}
                    </span>
                  )}
                  {p.dynasty != null && (
                    <span className="text-[12px] shrink-0 text-slate-500" title="Dynasty Score when saved">
                      Dyn <span className={`font-semibold ${p.dynasty >= 0 ? "text-good" : "text-bad"}`}>{signed(p.dynasty)}</span>
                    </span>
                  )}
                  {p.plus != null && (
                    <span className="text-[12px] shrink-0 text-slate-500"
                      title={p.plus_projected && p.plus_nc ? "Dynasty Score Plus when saved, projected undrafted: not on the consensus big board (no round set yet)"
                        : p.plus_projected ? "Dynasty Score Plus when saved, projected from his consensus big board rank (no round set yet)" : "Dynasty Score Plus when saved"}>
                      Dyn+ <span className={`font-semibold ${p.plus >= 0 ? "text-good" : "text-bad"}`}>{signed(p.plus)}</span>
                      {p.plus_projected && !p.plus_nc && <sup className="ml-0.5 text-[12px] font-semibold text-sky-400" aria-label="projected">P</sup>}
                      {p.plus_projected && p.plus_nc && <sup className="ml-0.5 text-[12px] font-semibold text-slate-400" aria-label="projected undrafted, not on the consensus board">NC</sup>}
                    </span>
                  )}
                  {p.fc_value > 0 && (
                    <span className="text-[12px] text-slate-500 font-mono shrink-0">{p.fc_value.toLocaleString()}</span>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
