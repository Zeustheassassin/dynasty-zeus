"use client";
// Big Board → Consensus board, under the upload (stage W1 of the 2026-12-12
// plan, migration 139): the class's kept uploads, who rose or fell between two
// of them, who came onto or went off the list, and the list's names that
// aren't on the user's lists. Rules in lib/scouting/consensusHistory.ts.

import { useMemo, useState } from "react";
import { useConfirm } from "../../../lib/ConfirmContext";
import type { ProspectWithStats } from "../../../lib/types";
import { consensusDayText } from "../../../lib/scouting/consensusBoard";
import {
  DRAFTABLE_RANK, consensusMovers, consensusShortDay, consensusSpan, consensusUnlisted, consensusUploadPair,
  type ConsensusHistory, type ConsensusMover, type ConsensusSince, type ConsensusUpload,
} from "../../../lib/scouting/consensusHistory";
import type { ConsensusUploads } from "../shared/hooks/useConsensusUploads";

const btn = "rounded border border-slate-700 px-2 py-0.5 text-[12px] font-medium text-slate-300 hover:border-slate-500 hover:text-white disabled:opacity-40";
const pick = (on: boolean) => `${btn} ${on ? "border-sky-500 bg-sky-950 text-white" : ""}`;
const POSITIONS = ["All", "QB", "RB", "WR", "TE"] as const;
type PosFilter = typeof POSITIONS[number];

interface Props {
  prospects: readonly ProspectWithStats[];
  year: number;
  history: ConsensusHistory;
  /** The Big Board's Draft slider: a move's capital change is shown as Dynasty+ takes it. */
  draftWeight: number;
  status: ConsensusUploads["status"];
  /** Takes an upload out of the history; resolves to an error message, or null. Without it no Remove shows. */
  onRemove?: (id: string) => Promise<string | null>;
}

const rankedIn = (u: ConsensusUpload) => [...u.ranks.values()].filter((r) => r != null).length;

const signed = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}`;

function MoverTable({ label, list, tone, draftWeight }: { label: string; list: readonly ConsensusMover[]; tone: "up" | "down"; draftWeight: number }) {
  if (list.length === 0) return <p className="text-slate-500">None.</p>;
  return (
    <div className="max-h-72 overflow-y-auto rounded border border-slate-800 bg-slate-950/60">
      <table className="w-full border-collapse text-[12px]" aria-label={label}>
        <thead className="sticky top-0 bg-slate-900 text-slate-500">
          <tr>
            <th className="px-1.5 py-1 text-left font-medium">Name</th>
            <th className="px-1.5 py-1 text-left font-medium">Pos</th>
            <th className="px-1.5 py-1 text-left font-medium">School</th>
            <th className="px-1.5 py-1 text-right font-medium">Was</th>
            <th className="px-1.5 py-1 text-right font-medium">Now</th>
            <th className="px-1.5 py-1 text-right font-medium">Move</th>
            <th className="px-1.5 py-1 text-right font-medium" title={`The change in his projected draft capital × the Draft slider (${draftWeight}): what the move does to Dynasty+ before the Gap slider's dock`}>Capital</th>
          </tr>
        </thead>
        <tbody>
          {list.map((m) => (
            <tr key={m.id} className="border-t border-slate-800/60">
              <td className="px-1.5 py-0.5 text-white">{m.name}</td>
              <td className="px-1.5 py-0.5 text-slate-400">{m.position}</td>
              <td className="px-1.5 py-0.5 text-slate-400">{m.school || "—"}</td>
              <td className="px-1.5 py-0.5 text-right tabular-nums text-slate-400">{m.move.was}</td>
              <td className="px-1.5 py-0.5 text-right tabular-nums text-slate-200">{m.move.now}</td>
              <td className={`px-1.5 py-0.5 text-right tabular-nums ${tone === "up" ? "text-emerald-400" : "text-red-400"}`}>
                {tone === "up" ? "▲" : "▼"}{Math.abs(m.move.places)}
              </td>
              <td className="px-1.5 py-0.5 text-right tabular-nums text-slate-300">{signed(draftWeight * m.move.capital)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ConsensusMovement({ prospects, year, history, draftWeight, status, onRemove }: Props) {
  const confirm = useConfirm();
  const [since, setSince] = useState<ConsensusSince>("last");
  const [pos, setPos] = useState<PosFilter>("All");
  const [removeError, setRemoveError] = useState<string | null>(null);

  const kept = useMemo(() => history.uploads.filter((u) => u.classYear === year), [history, year]);
  const times = history.times.get(year);
  // "Since the first kept" is its own comparison only from the third upload.
  const sinceUsed: ConsensusSince = times && times.length > 2 ? since : "last";
  const span = consensusSpan(times, sinceUsed);
  const movers = useMemo(() => consensusMovers(history, prospects, year, sinceUsed), [history, prospects, year, sinceUsed]);
  const unlisted = useMemo(() => consensusUnlisted(history, prospects, year, sinceUsed), [history, prospects, year, sinceUsed]);
  const pair = consensusUploadPair(history, year, sinceUsed);

  if (status === "loading") return <p className="text-slate-500">Reading the kept uploads…</p>;
  if (status === "missing") {
    return (
      <p className="text-amber-300">
        Uploads aren&apos;t kept yet: apply migration 139. Until then a save replaces the class&apos;s ranks as before, and
        Rising / Falling has nothing to read.
      </p>
    );
  }
  if (status === "failed") return <p className="text-red-400" role="alert">Couldn&apos;t read the kept uploads. Reload the page to try again.</p>;

  const inPos = <T extends { position: string }>(list: readonly T[]) => (pos === "All" ? list : list.filter((x) => x.position === pos));
  const real = (list: readonly ConsensusMover[]) => inPos(list).filter((m) => m.move.real);
  const small = (list: readonly ConsensusMover[]) => inPos(list).filter((m) => !m.move.real);

  async function remove(u: ConsensusUpload) {
    if (!onRemove) return;
    const day = consensusDayText(u.at);
    if (!(await confirm({
      title: `Remove the ${day} upload from the ${year} history?`,
      body: "Rising / Falling stops reading it. The ranks on the board don't change: they stay as the last save left them until the next upload.",
      confirmLabel: "Remove",
    }))) return;
    setRemoveError(await onRemove(u.id));
  }

  const boardAt = times?.[times.length - 1];
  const offHistory = !!boardAt && kept.length > 0 && Date.parse(kept[kept.length - 1].at) !== Date.parse(boardAt);

  return (
    <div className="space-y-2 border-t border-slate-800 pt-2">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-semibold text-slate-200">Uploads kept for {year}</span>
        {kept.length === 0
          ? <span className="text-slate-500">None yet. The next one saved is the first; Rising / Falling shows from the second.</span>
          : (
            <ul aria-label={`Uploads kept for ${year}`} className="flex flex-wrap gap-x-3 gap-y-1 text-slate-400">
              {kept.map((u) => (
                <li key={u.id} className="flex items-baseline gap-1">
                  <span title={u.fileName ?? (u.rows ? undefined : "Carried over from before uploads were kept: ranks only")}>
                    {consensusDayText(u.at)} ({rankedIn(u)} ranked{u.rows ? "" : ", ranks only"})
                  </span>
                  {onRemove && (
                    <button onClick={() => { void remove(u); }} className="text-[12px] text-slate-500 underline hover:text-red-400"
                      aria-label={`Remove the ${consensusDayText(u.at)} upload from the history`}>remove</button>
                  )}
                </li>
              ))}
            </ul>
          )}
      </div>
      {removeError && <p className="text-red-400" role="alert">{removeError}</p>}
      {offHistory && boardAt && (
        <p className="text-amber-300">
          The ranks on the board are from a save on {consensusDayText(boardAt)} that isn&apos;t kept (removed, or saved before migration 139).
          Moves read the board against the kept uploads.
        </p>
      )}

      {kept.length > 0 && !span && (
        <p className="text-slate-400">Rising / Falling shows once a second upload is saved: there is one to move against now.</p>
      )}

      {span && movers && (
        <section aria-label="Rising and falling" className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-200">Rising / Falling</span>
            <span className="text-slate-400">{consensusShortDay(span.nowAt)} against</span>
            <button onClick={() => setSince("last")} aria-pressed={sinceUsed === "last"} className={pick(sinceUsed === "last")}>
              the last upload ({consensusShortDay(times![times!.length - 2], span.nowAt)})
            </button>
            {times!.length > 2 && (
              <button onClick={() => setSince("first")} aria-pressed={sinceUsed === "first"} className={pick(sinceUsed === "first")}>
                the first kept ({consensusShortDay(times![0], span.nowAt)})
              </button>
            )}
            <span className="ml-2 flex gap-1" role="group" aria-label="Position">
              {POSITIONS.map((x) => (
                <button key={x} onClick={() => setPos(x)} aria-pressed={pos === x} className={pick(pos === x)}>{x}</button>
              ))}
            </span>
          </div>
          <p className="max-w-4xl text-slate-400">
            A move counts when the new rank is outside the picks the old one was averaged over (within 25%: #40 to #29 does, #40 to #33
            doesn&apos;t) and the better of the two ranks is #{DRAFTABLE_RANK} or higher: past that every pick a rank is averaged over is
            undrafted, so the move changes nothing Dynasty+ reads. Biggest change in projected draft capital first. A prospect added
            since reads the rank the list gave his name then.
          </p>
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="space-y-1">
              <p className="font-semibold text-emerald-400">Rising ({real(movers.rising).length})</p>
              <MoverTable label="Rising" list={real(movers.rising)} tone="up" draftWeight={draftWeight} />
              {small(movers.rising).length > 0 && (
                <details>
                  <summary className="cursor-pointer text-slate-400">Smaller moves up ({small(movers.rising).length})</summary>
                  <div className="mt-1"><MoverTable label="Smaller moves up" list={small(movers.rising)} tone="up" draftWeight={draftWeight} /></div>
                </details>
              )}
            </div>
            <div className="space-y-1">
              <p className="font-semibold text-red-400">Falling ({real(movers.falling).length})</p>
              <MoverTable label="Falling" list={real(movers.falling)} tone="down" draftWeight={draftWeight} />
              {small(movers.falling).length > 0 && (
                <details>
                  <summary className="cursor-pointer text-slate-400">Smaller moves down ({small(movers.falling).length})</summary>
                  <div className="mt-1"><MoverTable label="Smaller moves down" list={small(movers.falling)} tone="down" draftWeight={draftWeight} /></div>
                </details>
              )}
            </div>
          </div>
          {inPos(movers.added).length > 0 && (
            <p className="text-slate-300">
              <span className="font-semibold text-emerald-400">New on the list ({inPos(movers.added).length}):</span>{" "}
              {inPos(movers.added).map((m) => `#${m.move.now} ${m.name} (${m.position})`).join(", ")}
            </p>
          )}
          {inPos(movers.dropped).length > 0 && (
            <p className="text-slate-300">
              <span className="font-semibold text-red-400">Off the list ({inPos(movers.dropped).length}):</span>{" "}
              {inPos(movers.dropped).map((m) => `${m.name} (${m.position}, was #${m.move.was})`).join(", ")}
            </p>
          )}
        </section>
      )}

      {pair && (
        <section aria-label="On the consensus, not on your lists" className="space-y-1">
          <p className="font-semibold text-slate-200">
            On the consensus, not on your lists{unlisted ? ` (${inPos(unlisted).length})` : ""}
            <span className="ml-2 font-normal text-slate-500">the {consensusDayText(pair.newest.at)} upload, QB / RB / WR / TE, any of your classes</span>
          </p>
          {!unlisted && (
            <p className="text-slate-400">
              That upload was carried over from before uploads were kept, with its ranks only. The names show from the next upload.
            </p>
          )}
          {unlisted && inPos(unlisted).length === 0 && <p className="text-slate-500">None: every name on it is on your lists.</p>}
          {unlisted && inPos(unlisted).length > 0 && (
            <ul aria-label="On the consensus, not on your lists" className="max-h-72 columns-1 gap-x-6 overflow-y-auto text-slate-300 md:columns-2">
              {inPos(unlisted).map((n) => (
                <li key={`${n.row.rank}|${n.row.name}|${n.row.position}`} className="break-inside-avoid py-0.5">
                  <span className="tabular-nums text-slate-400">#{n.row.rank}</span>{" "}
                  <span className="text-white">{n.row.name}</span>{" "}
                  <span className="text-slate-400">({n.position}, {n.row.school ?? "?"})</span>
                  {n.was === null && <span className="ml-1.5 text-emerald-400">new on the list</span>}
                  {n.was != null && n.was > n.row.rank && <span className="ml-1.5 text-emerald-400">▲{n.was - n.row.rank}</span>}
                  {n.was != null && n.was < n.row.rank && <span className="ml-1.5 text-red-400">▼{n.row.rank - n.was}</span>}
                  {n.note && <span className="ml-1.5 text-amber-300">{n.note}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
