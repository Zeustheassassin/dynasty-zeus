"use client";
// ============================================================
// RenewalStatus — the renewal line (site revamp R4; moves to Settings &
// Upkeep in R17).
// ============================================================
// Sleeper gives a renewed league a new league id. Everything saved per league
// is read through the league chain (lib/leagueChain.ts), so it follows the
// league with nothing to move. This line says how the changeover stands, and
// opens to a list the user can check a renewal against:
//
//   N of M leagues renewed for the season; what each renewed league brought
//   with it (the same things the screens now show under it)
//   leagues not renewed yet (still listed under last season until September)
//   leagues whose earlier seasons couldn't be confirmed yet
//   saved league rows not tied to any league in the list (a league left, or,
//   if the number ever rises at a renewal, one that wasn't recognised)
//
// Shown only when there is something to say: from January to August, or when
// a chain is unconfirmed.
// ============================================================
import { useMemo, useState } from "react";
import { isAwaitingRenewal, UNRENEWED_LEAGUES_END_MONTH, type LeagueChainIndex } from "../../lib/leagueChain";
import type { LeagueMgmtData, LeagueSafeLinks, SleeperLeague } from "../../lib/types";
import { SELF_OWNER, type PaidBook } from "../../lib/helpers/money/dues";

export interface RenewalRow {
  leagueId: string;
  name: string;
  /** Seasons in the league's chain; null while its earlier seasons aren't confirmed. */
  seasons: number | null;
  /** What is saved for the league, as the screens show it. */
  carried: string[];
}

export interface RenewalSummary {
  season: string;
  renewed: RenewalRow[];
  awaiting: { leagueId: string; name: string }[];
  /** Leagues whose chain wasn't walked back to its first season. */
  unconfirmed: { leagueId: string; name: string }[];
  /** League ids with saved rows that no league in the list reaches. */
  unattached: string[];
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function buildRenewalSummary(input: {
  leagues: readonly SleeperLeague[];
  chain: LeagueChainIndex;
  leagueMgmtData: LeagueMgmtData;
  /** Who has paid what (league_payments, or the old columns before migration 128). */
  paidBook: PaidBook;
  leagueBylaws: Record<string, string>;
  leagueSafeLinks: LeagueSafeLinks;
  /** Payout rules and winnings (site revamp R11), by league. */
  payoutRules?: Record<string, { rules: readonly unknown[]; notes: string }>;
  seasonMoney?: Record<string, Record<number, { winnings: number | null }>>;
  now?: Date;
}): RenewalSummary {
  const { leagues, chain, leagueMgmtData, paidBook, leagueBylaws, leagueSafeLinks } = input;
  const now = input.now ?? new Date();
  const season = String(now.getFullYear());
  const renewalMonths = now.getMonth() < UNRENEWED_LEAGUES_END_MONTH;
  const renewed: RenewalRow[] = [];
  const awaiting: RenewalSummary["awaiting"] = [];
  const unconfirmed: RenewalSummary["unconfirmed"] = [];
  const listed = new Set(leagues.map((l) => l.league_id));
  for (const league of leagues) {
    const entry = chain.leagues.get(league.league_id);
    if (isAwaitingRenewal(league, now)) awaiting.push({ leagueId: league.league_id, name: league.name });
    if (entry && !entry.complete && chain.settled) unconfirmed.push({ leagueId: league.league_id, name: league.name });
    // Renewed for this season, counted while renewals are going on (January to August): from September the
    // changeover is over and the line has nothing to say.
    if (!renewalMonths || !entry || entry.members.length < 2 || String(league.season) !== season) continue;
    const carried: string[] = [];
    const book = paidBook[league.league_id] ?? {};
    const paid = Object.values(book[SELF_OWNER] ?? {}).filter(Boolean).length;
    if (leagueMgmtData[league.league_id]) carried.push(paid ? `settings and ${count(paid, "paid year")}` : "settings");
    else if (paid) carried.push(count(paid, "paid year"));
    const owners = Object.keys(book).filter((key) => key !== SELF_OWNER).length;
    if (owners) carried.push(`payments for ${count(owners, "owner")}`);
    if (input.payoutRules?.[league.league_id]?.rules.length) carried.push("payout rules");
    const won = Object.values(input.seasonMoney?.[league.league_id] ?? {}).filter((s) => s.winnings != null).length;
    if (won) carried.push(`winnings for ${count(won, "season")}`);
    if ((leagueBylaws[league.league_id] ?? "").trim()) carried.push("bylaws");
    const links = Object.values(leagueSafeLinks[league.league_id] ?? {}).filter(Boolean).length;
    if (links) carried.push(count(links, "LeagueSafe link"));
    renewed.push({ leagueId: league.league_id, name: league.name, seasons: entry.complete ? entry.members.length : null, carried });
  }
  const unattached = Array.from(new Set([
    ...Object.keys(leagueMgmtData), ...Object.keys(paidBook), ...Object.keys(leagueBylaws), ...Object.keys(leagueSafeLinks),
    ...Object.keys(input.payoutRules ?? {}), ...Object.keys(input.seasonMoney ?? {}),
  ])).filter((id) => !listed.has(id));
  return { season, renewed, awaiting, unconfirmed, unattached };
}

export default function RenewalStatus(props: Parameters<typeof buildRenewalSummary>[0]) {
  const [open, setOpen] = useState(false);
  const { leagues, chain, leagueMgmtData, paidBook, leagueBylaws, leagueSafeLinks, payoutRules, seasonMoney, now } = props;
  const summary = useMemo(
    () => buildRenewalSummary({ leagues, chain, leagueMgmtData, paidBook, leagueBylaws, leagueSafeLinks, payoutRules, seasonMoney, now }),
    [leagues, chain, leagueMgmtData, paidBook, leagueBylaws, leagueSafeLinks, payoutRules, seasonMoney, now],
  );
  const { season, renewed, awaiting, unconfirmed, unattached } = summary;
  const inWindow = renewed.length > 0 || awaiting.length > 0;
  if (!inWindow && unconfirmed.length === 0) return null;

  const total = renewed.length + awaiting.length;
  return (
    <section aria-label="League renewals" className="rounded-[14px] border border-line bg-card px-4 py-3 text-[13px] text-ink-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p>
          {inWindow ? (
            <>
              <span className="font-semibold text-white">{season} renewals:</span>{" "}
              {renewed.length} of {total} {total === 1 ? "league" : "leagues"} renewed.{" "}
              {renewed.length > 0 && "Everything saved for them carried over. "}
              {awaiting.length > 0 && `${awaiting.length} not renewed yet.`}
            </>
          ) : (
            <span className="font-semibold text-white">League history</span>
          )}
          {unconfirmed.length > 0 && (
            <span className="text-red-400"> {count(unconfirmed.length, "league")} couldn&apos;t have earlier seasons confirmed yet: anything saved before last season may not show until they are.</span>
          )}
        </p>
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="shrink-0 text-[13px] font-semibold text-slate-300 underline-offset-2 hover:text-white hover:underline">
          {open ? "Hide the list" : "Show the list"}
        </button>
      </div>
      {open && (
        <div className="mt-3 space-y-3 border-t border-slate-800 pt-3">
          <p className="text-slate-400">
            Sleeper gives a renewed league a new id. Nothing is moved: paid years, payments, payout rules, winnings, bylaws, LeagueSafe links, owner asks, discarded offers,
            direction calls, draft board picks and the trade history are read under the league as it is now. Only a trade block starts over.
          </p>
          {renewed.length > 0 && (
            <div>
              <div className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-slate-400">Renewed</div>
              <ul className="space-y-0.5">
                {renewed.map((row) => (
                  <li key={row.leagueId}>
                    <span className="text-white">{row.name}</span>
                    <span className="text-slate-400">{row.seasons ? ` · season ${row.seasons} of this league` : ""} · {row.carried.length ? row.carried.join(", ") : "nothing was saved for it"}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {awaiting.length > 0 && (
            <div>
              <div className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-slate-400">Not renewed yet</div>
              <p className="text-slate-300">{awaiting.map((l) => l.name).join(" · ")}</p>
              <p className="mt-1 text-slate-400">Listed under last season until they renew, or until September. A league you are done with: set it to Leaving and it drops out from March.</p>
            </div>
          )}
          {unconfirmed.length > 0 && (
            <div>
              <div className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-slate-400">Earlier seasons not confirmed</div>
              <p className="text-slate-300">{unconfirmed.map((l) => l.name).join(" · ")}</p>
            </div>
          )}
          {unattached.length > 0 && (
            <p className="text-slate-400">
              {count(unattached.length, "league")} with saved settings {unattached.length === 1 ? "is" : "are"} not in your list (a league you have left).
              This number should not rise when a league renews.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
