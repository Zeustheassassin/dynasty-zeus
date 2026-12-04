"use client";
import { useConfirm } from "../../lib/ConfirmContext";
import { useState, useEffect, useMemo } from "react";
import { supabase } from "../../lib/supabaseclient";
import { useLeagueChainIndex } from "../../hooks/useLeagueChain";
import { currentLeagueId } from "../../lib/leagueChain";
import { useAuth } from "../../lib/AuthContext";
import { useLeague } from "../../lib/LeagueContext";
import { logger } from "../../lib/logger";
import type { LeagueDraftSnapshot } from "../../lib/types";
import { posColor } from "./shared";

const log = logger("HistoricalLeagueDrafts");

export default function HistoricalLeagueDrafts() {
  const confirm = useConfirm();
  const { supabaseUser } = useAuth();
  const { selectedLeague } = useLeague();
  const [snapshots, setSnapshots] = useState<LeagueDraftSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  useEffect(() => {
    if (!supabaseUser) return;
    let cancelled = false;
    supabase
      .from("league_draft_snapshots")
      .select("id,name,saved_at,snapshot_data")
      .eq("user_id", supabaseUser.id)
      .order("saved_at", { ascending: false })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) { log.error("snapshot load failed", { err: error.message }); }
        const snaps = (data ?? []) as LeagueDraftSnapshot[];
        setSnapshots(snaps);
        setLoading(false);
      }, (e: unknown) => {
        log.error("snapshot load failed", { err: String(e) });
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [supabaseUser]);

  // A snapshot saved in an earlier season of the league carries that season's league id (the league chain).
  const leagueChain = useLeagueChainIndex();
  const leagueSnapshots = useMemo(
    () => snapshots.filter((s) => currentLeagueId(leagueChain, String(s.snapshot_data.leagueId)) === selectedLeague?.league_id),
    [snapshots, selectedLeague?.league_id, leagueChain]
  );

  // Derive the active id from the filtered list so switching leagues falls
  // back to the first snapshot of the new league without an effect.
  const activeId = leagueSnapshots.some((s) => s.id === selectedId)
    ? selectedId
    : leagueSnapshots[0]?.id ?? null;

  async function deleteSnapshot(id: string) {
    const snap = snapshots.find((s) => s.id === id);
    if (!(await confirm({ title: `Delete "${snap?.name ?? "this snapshot"}"?`, body: "This cannot be undone.", confirmLabel: "Delete", danger: true }))) return;
    setDeleting(id);
    const { error } = await supabase.from("league_draft_snapshots").delete().eq("id", id);
    if (error) {
      log.error("snapshot delete failed", { err: error.message });
      setDeleting(null);
      return;
    }
    setSnapshots((prev) => prev.filter((s) => s.id !== id));
    setDeleting(null);
  }

  const selected = leagueSnapshots.find((s) => s.id === activeId);

  if (!supabaseUser) {
    return <div className="text-slate-500 text-center py-16 text-sm">Sign in to view saved drafts.</div>;
  }
  if (loading) {
    return <div className="text-slate-500 text-center py-16 text-sm">Loading…</div>;
  }
  if (!selectedLeague) {
    return <div className="text-slate-500 text-center py-16 text-sm">Select a league to view its saved drafts.</div>;
  }
  if (leagueSnapshots.length === 0) {
    return (
      <div className="text-center py-16">
        <p className="text-ink-2 text-sm font-medium">No saved drafts for {selectedLeague.name} yet.</p>
        <p className="text-ink-3 text-[13px] mt-1">
          Each rookie draft is saved here on its own once it finishes (the app checks your drafts outside Weeks 1–17).
        </p>
      </div>
    );
  }

  return (
    <div>
      {/* Snapshot selector pills */}
      <div className="flex flex-wrap gap-2 mb-5">
        {leagueSnapshots.map((s) => (
          <div key={s.id} className="flex items-center gap-1 group">
            <button
              onClick={() => setSelectedId(s.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeId === s.id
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

      {selected && <SnapshotGrid snapshot={selected} />}
    </div>
  );
}

function SnapshotGrid({ snapshot }: { snapshot: LeagueDraftSnapshot }) {
  const data = snapshot.snapshot_data;
  const numTeams = data.numTeams || 12;
  const numRounds = data.numRounds || 4;

  // Index picks by overall pick number for fast lookup.
  const picksByPickNo = new Map<number, typeof data.picks[number]>();
  data.picks.forEach((p) => picksByPickNo.set(p.pickNo, p));

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <div>
          <h3 className="text-white font-semibold text-sm">{snapshot.name}</h3>
          <span className="text-[12px] text-slate-500">
            {data.leagueName ? `${data.leagueName} · ` : ""}
            {data.season} Rookie Draft · Saved {new Date(snapshot.saved_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
          </span>
        </div>
        <div className="flex items-center gap-4 text-[12px] text-slate-500 flex-wrap">
          <span className="text-bad font-bold">REACH</span><span>&gt;7 ahead of pool rank</span>
          <span className="text-good font-bold">VALUE</span><span>&gt;4 after pool rank</span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <div
          className="grid w-full gap-y-2 gap-x-1"
          style={{ gridTemplateColumns: `repeat(${numTeams}, minmax(4rem, 1fr))` }}
        >
          {/* Team headers — original drafters, frozen at save time */}
          {data.headers.map((h) => (
            <div
              key={h.slot}
              className="min-w-0 min-h-[2.75rem] px-2 text-center text-[12px] whitespace-normal break-words leading-tight text-ink-2"
            >
              {h.username}
            </div>
          ))}

          {/* Pick cells, in linear pick-number order */}
          {Array.from({ length: numRounds }, (_, ri) => ri + 1).flatMap((round) =>
            Array.from({ length: numTeams }, (_, i) => i + 1).map((slotInRound) => {
              const overallPickNo = (round - 1) * numTeams + slotInRound;
              const pick = picksByPickNo.get(overallPickNo);
              const isReach = !!pick && pick.poolRank > 0 && overallPickNo < pick.poolRank - 7;
              const isValue = !!pick && pick.poolRank > 0 && overallPickNo > pick.poolRank + 4;
              return (
                <div
                  key={`${round}-${slotInRound}`}
                  className="relative min-w-0 h-20 rounded-md flex flex-col justify-center items-center text-xs px-2 gap-0.5 border border-line bg-card"
                >
                  {pick ? (
                    <>
                      {isReach && <span className="absolute top-0.5 left-1 text-[12px] font-bold text-bad">REACH</span>}
                      {isValue && <span className="absolute top-0.5 left-1 text-[12px] font-bold text-good">VALUE</span>}
                      <div className="text-center w-full text-white font-medium whitespace-normal break-words leading-tight text-[12px]">{pick.name}</div>
                      <div className={`text-[12px] ${posColor[pick.position] || "text-slate-400"}`}>
                        {pick.position}{pick.team ? ` · ${pick.team}` : ""}
                      </div>
                      <div className="text-[12px] text-slate-400 truncate w-full text-center">
                        {pick.drafterName || pick.slot}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-slate-600 font-semibold text-[12px]">{`${round}.${String(slotInRound).padStart(2, "0")}`}</div>
                      <div className="text-[12px] text-slate-600">—</div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
