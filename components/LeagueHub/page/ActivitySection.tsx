"use client";
// Activity on the one-league page (site revamp R5): one feed, newest first, in place of the Activity Feed tab. It
// holds the league's moves (trades, waiver claims, free-agent adds and drops, from Sleeper) and the offers the user
// logged in this league (sent or received, with how they ended), so the league's story reads in one place.
import { useMemo, useState } from "react";
import { Label, Quiet } from "./Bars";
import type { SleeperPlayer, TradeAttempt, TradeAttemptStatus } from "../../../lib/types";
import type { AnnotatedTransaction } from "../leagueHubTypes";

export type FeedKind = "Trade" | "Waiver" | "Free agent" | "Offer";

export interface FeedItem {
  key: string;
  at: number;
  kind: FeedKind;
  text: string;
  /** The user is in it. */
  mine: boolean;
}

const STATUS_WORD: Record<TradeAttemptStatus, string> = {
  PENDING: "waiting",
  ACCEPTED: "accepted",
  DECLINED: "declined",
  COUNTERED: "countered",
  NO_RESPONSE: "no answer",
  SEEN_NO_ANSWER: "seen, no answer",
};

function list(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

const ROUND = ["", "1st", "2nd", "3rd", "4th", "5th", "6th"];
const pickName = (season: string | number, round: number) => `a ${season} ${ROUND[round] ?? `round ${round}`}`;

/** The feed from the league's transactions and the user's offers in it, newest first. */
export function activityFeed({
  transactions, attempts, leagueId, players, nameOf, myRosterId,
}: {
  transactions: readonly AnnotatedTransaction[];
  attempts: readonly TradeAttempt[];
  leagueId: string;
  players: Record<string, SleeperPlayer>;
  /** A roster id's owner name. */
  nameOf: (rosterId: number) => string;
  myRosterId: number | null;
}): FeedItem[] {
  const player = (id: string) => players[id]?.full_name || id;
  const out: FeedItem[] = [];
  for (const t of transactions) {
    if (t.status && t.status !== "complete") continue;
    const adds = Object.entries(t.adds ?? {}) as [string, number][];
    const drops = Object.entries(t.drops ?? {}) as [string, number][];
    const picks = t.draft_picks ?? [];
    const at = Number(t.status_updated || t.updated || t.created) || 0;
    if (t.type === "trade") {
      const sides = Array.from(new Set([...(t.roster_ids ?? []), ...adds.map(([, r]) => r)])).map(Number);
      const text = sides.map((rid) => {
        const got = [
          ...adds.filter(([, r]) => Number(r) === rid).map(([id]) => player(id)),
          ...picks.filter((p) => Number(p.owner_id) === rid).map((p) => pickName(p.season, p.round)),
        ];
        return `${nameOf(rid)} got ${got.length ? list(got) : "nothing listed"}`;
      }).join("; ");
      if (!text) continue;
      out.push({ key: `t:${t.transaction_id}`, at, kind: "Trade", text, mine: myRosterId != null && sides.includes(myRosterId) });
      continue;
    }
    if (!adds.length && !drops.length) continue;
    const byRoster = new Map<number, { add: string[]; drop: string[] }>();
    for (const [id, r] of adds) {
      const e = byRoster.get(Number(r)) ?? { add: [], drop: [] };
      e.add.push(player(id));
      byRoster.set(Number(r), e);
    }
    for (const [id, r] of drops) {
      const e = byRoster.get(Number(r)) ?? { add: [], drop: [] };
      e.drop.push(player(id));
      byRoster.set(Number(r), e);
    }
    const bid = Number(t.settings?.waiver_bid);
    const text = [...byRoster.entries()].map(([rid, e]) => {
      const parts: string[] = [];
      if (e.add.length) parts.push(`added ${list(e.add)}${t.type === "waiver" && bid > 0 ? ` for $${bid}` : ""}`);
      if (e.drop.length) parts.push(`dropped ${list(e.drop)}`);
      return `${nameOf(rid)} ${parts.join(" and ")}`;
    }).join("; ");
    out.push({
      key: `t:${t.transaction_id}`, at, kind: t.type === "waiver" ? "Waiver" : "Free agent", text,
      mine: myRosterId != null && byRoster.has(myRosterId),
    });
  }
  for (const a of attempts) {
    if (String(a.league_id) !== leagueId) continue;
    // Completed trades logged afterwards are already in the league's trades; the old Finder's never-sent rows are not offers.
    if (a.source === "TRADE_LOG" || a.source === "PREDICTED_DECLINE") continue;
    const give = [...a.give_players.map((p) => p.name), ...a.give_picks.map((p) => p.label)];
    const get = [...a.receive_players.map((p) => p.name), ...a.receive_picks.map((p) => p.label)];
    const who = a.partner_name || nameOf(a.partner_roster_id);
    const text = a.initiated_by === "THEM"
      ? `${who} offered you ${list(get) || "nothing listed"} for ${list(give) || "nothing listed"} (${STATUS_WORD[a.status] ?? a.status.toLowerCase()})`
      : `You offered ${who} ${list(give) || "nothing listed"} for ${list(get) || "nothing listed"} (${STATUS_WORD[a.status] ?? a.status.toLowerCase()})`;
    out.push({ key: `a:${a.id}`, at: Date.parse(a.attempted_at) || 0, kind: "Offer", text, mine: true });
  }
  return out.sort((x, y) => y.at - x.at);
}

export function ago(at: number, now: number): string {
  const days = Math.floor((now - at) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function activitySummary(items: readonly FeedItem[], loading: boolean, now: number): string {
  if (loading && !items.length) return "Loading…";
  const trade = items.find((i) => i.kind === "Trade");
  const parts: string[] = [];
  parts.push(trade ? `Last trade ${ago(trade.at, now)}` : "No trades lately");
  const week = items.filter((i) => (i.kind === "Waiver" || i.kind === "Free agent") && now - i.at < 7 * 86_400_000).length;
  if (week) parts.push(`${week} waiver move${week === 1 ? "" : "s"} this week`);
  const waiting = items.filter((i) => i.kind === "Offer" && i.text.endsWith("(waiting)")).length;
  if (waiting) parts.push(`${waiting} offer${waiting === 1 ? "" : "s"} waiting`);
  return parts.join(" · ");
}

const FILTERS: Array<{ id: "all" | FeedKind | "mine"; label: string }> = [
  { id: "all", label: "Everything" },
  { id: "Trade", label: "Trades" },
  { id: "Waiver", label: "Waivers" },
  { id: "Offer", label: "Your offers" },
  { id: "mine", label: "Involving you" },
];

export default function ActivitySection({ items, loading, now }: { items: readonly FeedItem[]; loading: boolean; now: number }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  const [shown, setShown] = useState(30);
  const rows = useMemo(() => items.filter((i) => {
    if (filter === "all") return true;
    if (filter === "mine") return i.mine;
    if (filter === "Waiver") return i.kind === "Waiver" || i.kind === "Free agent";
    return i.kind === filter;
  }), [items, filter]);
  if (loading && !items.length) return <Quiet>Loading the league&apos;s moves…</Quiet>;
  return (
    <div>
      <div className="flex flex-wrap gap-2 px-4 pt-3 sm:px-5" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => { setFilter(f.id); setShown(30); }}
            className={`inline-flex h-11 items-center rounded-full border px-3.5 text-[13px] font-medium sm:h-8 ${filter === f.id ? "border-gold text-white" : "border-line-strong text-ink-2 hover:text-white"}`}
          >
            {f.label}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <Quiet>Nothing here yet this season.</Quiet>
      ) : (
        <ul className="mt-3">
          {rows.slice(0, shown).map((i) => (
            <li key={i.key} className={`flex items-start gap-3 border-t border-line px-4 py-2.5 sm:items-center sm:px-5 ${i.mine ? "bg-gold/[.06]" : ""}`}>
              <Label className="w-[6.5rem] shrink-0 whitespace-nowrap pt-0.5 sm:pt-0">{i.kind}</Label>
              <span className="min-w-0 flex-1 text-[13px] text-ink">{i.text}</span>
              <span className="shrink-0 text-[12px] text-ink-3">{ago(i.at, now)}</span>
            </li>
          ))}
        </ul>
      )}
      {rows.length > shown && (
        <div className="border-t border-line px-4 py-3 sm:px-5">
          <button type="button" onClick={() => setShown((n) => n + 30)} className="h-11 rounded-[9px] border border-line-strong px-3.5 text-[13px] font-semibold text-ink sm:h-[34px]">
            Show more ({rows.length - shown} left)
          </button>
        </div>
      )}
    </div>
  );
}
