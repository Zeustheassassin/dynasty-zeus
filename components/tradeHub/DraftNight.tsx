"use client";
// ============================================================
// Draft night on the Trade Hub's screens (stage 29 of the 2026-11-30 Trade
// Finder rework plan): what a pick of the class being drafted is worth to
// the user next to its price, on a piece's row and under a card or the
// Calculator's verdict, and the Finder's strip for the league's own draft.
// Every read is lib/helpers/draftNight's, through the app's one watch
// (lib/DraftNightContext.tsx). A rookie practice the app follows stands in
// for the league's draft (practice draft plan P4) and the strip says so.
// ============================================================
import { useLeague } from "../../lib/LeagueContext";
import { useDraftNightState, useLeagueDraftNight } from "../../lib/DraftNightContext";
import { pickRead, shareText, targetsText, type LeagueDraftNight } from "../../lib/helpers/draftNight/draftNight";
import type { SlotWorth } from "../../lib/helpers/draftNight/slotWorth";
import { clockText } from "../../lib/helpers/myDrafts";
import type { EngineAsset } from "../../lib/helpers/valueEngine/engine";

const pct = (x: number): string => `${x > 0 ? "+" : "−"}${Math.round(Math.abs(x) * 100)}%`;

/** The read helps the user when they get a pick worth more to them than its price, or give one worth less. */
const helps = (share: number, side: "give" | "get"): boolean => (share > 0) === (side === "get");

const readTitle = (read: SlotWorth): string =>
  `This pick is ${shareText(read.share)}: by your board against the market's order${read.targets.length ? `, you would likely take ${targetsText(read, 4)}` : ""}.`;

function useSelectedNight(): LeagueDraftNight | null {
  const { selectedLeague } = useLeague();
  return useLeagueDraftNight(selectedLeague?.league_id);
}

/** A pick's slot read, as a chip on its row: green when it is on the user's side of the trade, amber when it isn't. */
export function SlotChip({ asset, side }: { asset: EngineAsset; side: "give" | "get" }) {
  const night = useSelectedNight();
  if (asset.kind !== "pick") return null;
  const read = pickRead(night, asset);
  if (!read || read.share === 0) return null;
  const good = helps(read.share, side);
  return (
    <span
      className={`shrink-0 rounded-full border px-1.5 py-px text-[12px] font-semibold ${good ? "border-emerald-800 text-emerald-300" : "border-amber-800 text-amber-300"}`}
      title={readTitle(read)}
    >
      {pct(read.share)} to you
    </span>
  );
}

/** Under a card or the Calculator's verdict: each pick of the offer that reads over or under its price for the user. */
export function SlotNotes({
  gives, gets, nameOf,
}: {
  gives: readonly EngineAsset[];
  gets: readonly EngineAsset[];
  nameOf: (asset: EngineAsset, side: "give" | "get") => string;
}) {
  const night = useSelectedNight();
  if (!night) return null;
  const lines: { key: string; good: boolean; text: string }[] = [];
  const add = (asset: EngineAsset, side: "give" | "get") => {
    if (asset.kind !== "pick") return;
    const read = pickRead(night, asset);
    if (!read || read.share === 0) return;
    const who = read.targets.length ? ` You would likely take ${targetsText(read)}.` : "";
    lines.push({
      key: `${side}:${asset.key}`, good: helps(read.share, side),
      text: `Your board: ${side === "get" ? "you’d get" : "you’d give"} ${nameOf(asset, side)}, ${shareText(read.share)}.${who}`,
    });
  };
  for (const a of gets) add(a, "get");
  for (const a of gives) add(a, "give");
  if (lines.length === 0) return null;
  return (
    <ul className="space-y-0.5">
      {lines.map((l) => (
        <li key={l.key} className={`text-[12px] ${l.good ? "text-emerald-300/90" : "text-amber-300/90"}`}>{l.text}</li>
      ))}
    </ul>
  );
}

/** Where the draft stands, one line. */
function standing(night: LeagueDraftNight, now: number): string {
  const { row } = night;
  if (row.group === "pre") {
    return row.mine.length ? `Not started · your first pick is ${row.mine[0].slot}` : row.orderKnown ? "Not started · you have no picks in it" : "Not started · the draft order isn’t set yet";
  }
  if (row.group === "clock" && row.current) {
    const waited = row.onClockSince ? ` for ${clockText(now - row.onClockSince)}` : "";
    return `You’re on the clock: pick ${row.current.slot}${waited}`;
  }
  const at = row.current ? `pick ${row.current.slot}` : "the next pick";
  const who = row.currentTeam && row.currentTeam !== "You" ? `, ${row.currentTeam} is up` : "";
  const mine = row.mine.length
    ? ` · your next pick ${row.mine[0].slot} is ${row.myNextIn === 0 ? "up" : `${row.myNextIn} pick${row.myNextIn === 1 ? "" : "s"} away`}`
    : " · you have no picks left";
  return `${row.status === "paused" ? "Paused at" : "On"} ${at}${who}${mine}`;
}

/**
 * The Finder's strip for the league's own rookie draft: where it stands, the user's picks left with who on their
 * board should be there and what each pick is worth to them next to its price, and a switch that keeps the board
 * to offers moving one of this class's picks. Nothing when the league has no draft open.
 */
export default function DraftNightStrip({
  onlyPicks, setOnlyPicks,
}: {
  onlyPicks: boolean;
  setOnlyPicks: (on: boolean) => void;
}) {
  const night = useSelectedNight();
  const { watch } = useDraftNightState();
  if (!night || night.row.group === "done" || night.row.auction) return null;
  const { row } = night;
  const now = watch.check?.checkedAt ?? 0;
  const live = row.group === "clock" || row.group === "drafting";
  const mine = row.mine.slice(0, 4).map((p) => ({ pick: p, read: night.reads.get(p.pickNo) ?? null }));
  return (
    <section
      aria-label="This league's rookie draft"
      className={`rounded-lg border px-3 py-2 ${row.group === "clock" ? "border-emerald-600/70 bg-emerald-950/20" : "border-slate-700/60 bg-slate-800/40"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 text-[12px] font-semibold text-slate-200">
          {row.practice && <span className="mr-1 rounded-full border border-amber-500/60 px-1.5 text-[11px] font-semibold text-amber-300">Practice</span>}
          <span className={row.group === "clock" ? "text-emerald-300" : "text-slate-400"}>
            {row.practice ? `Practice ${night.season} rookie draft` : live ? "Draft night" : `${night.season} rookie draft`}
          </span>
          {" · "}{standing(night, now)}
        </div>
        <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[12px] text-slate-300">
          <input type="checkbox" checked={onlyPicks} onChange={(e) => setOnlyPicks(e.target.checked)} className="accent-blue-500" />
          Only offers that move a {night.season} pick
        </label>
      </div>
      {mine.length > 0 && night.reads.size > 0 && (
        <ul className="mt-2 space-y-1">
          {mine.map(({ pick, read }) => (
            <li key={pick.pickNo} className="text-[12px] text-slate-300">
              <span className="font-semibold text-white">{pick.slot}</span>
              {read ? (
                <>
                  {" · "}
                  <span className={read.share > 0 ? "text-emerald-300" : read.share < 0 ? "text-amber-300" : "text-slate-400"}>{shareText(read.share)}</span>
                  {read.targets.length > 0 && <span className="text-slate-400"> · you’d likely take {targetsText(read)}</span>}
                </>
              ) : <span className="text-slate-500"> · no read</span>}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[12px] text-slate-500">
        {night.reads.size > 0
          ? "Each pick is read by who on your Rookie Big Board (in this league’s order) should still be there, against who the market’s order would bring: at most 50% over its price and 25% under, on your side of a trade only. The chances are from last year’s rookie drafts."
          : "No read of the picks yet: it needs the draft order set, this class on your Rookie Big Board with at least 12 ranked, and the market’s rookie list."}
        {row.practice
          ? " This is your practice of the draft, on this device only: the reads and the picks already made follow it while you keep moving it (a day left alone, or End practice on the Live Draft Board, and the real draft is back). An offer you log is logged as it would be without it."
          : live ? " During the draft this league’s rosters and picks are read again within two minutes of every pick, and a pick already made is never offered." : ""}
      </p>
    </section>
  );
}
