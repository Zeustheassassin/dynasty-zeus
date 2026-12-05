"use client";
// Format, bylaws and money on the one-league page (site revamp R5; the money rebuilt in R11): the league's format read
// from Sleeper, the user's dues by season with what is owed and why (a traded pick named), who owes in a league
// the user runs, the payout rules and the user's winnings, the bylaws and the LeagueSafe link. Each is edited on the
// Management screen, which opens on this league.
import { Label } from "./Bars";
import { getLineupSettings } from "../../../lib/helpers";
import { dueReasonText, seasonWords, type DueSeason } from "../../../lib/helpers/money/dues";
import { money, payoutLabel, signedMoney, type MoneyLine, type PayoutRule } from "../../../lib/helpers/money/payouts";
import type { LeagueMgmtRow, SleeperLeague } from "../../../lib/types";
import type { MgmtHubTab } from "../../../hooks/useManagementState";

const ordinalRound = (n: number) => `${n} round${n === 1 ? "" : "s"}`;

/** The league's format in a few plain lines. */
export function formatLines(league: Pick<SleeperLeague, "total_rosters" | "roster_positions" | "settings" | "scoring_settings">): string[] {
  const s = league.settings ?? ({} as SleeperLeague["settings"]);
  const pos = league.roster_positions ?? [];
  const qbs = pos.filter((p) => p === "QB").length;
  const sf = pos.includes("SUPER_FLEX");
  const teams = Number(league.total_rosters || s.num_teams) || 0;
  const rec = Number(league.scoring_settings?.rec ?? 0);
  const tep = Number(league.scoring_settings?.bonus_rec_te ?? 0);
  const passTd = Number(league.scoring_settings?.pass_td ?? 4);
  const head = [
    teams ? `${teams} teams` : null,
    sf ? "Superflex" : qbs >= 2 ? "2QB" : "1QB",
    rec >= 1 ? "full PPR" : rec > 0 ? `${rec} PPR` : "standard scoring",
    tep > 0 ? `TE premium +${tep}` : null,
    passTd && passTd !== 4 ? `${passTd} points a passing touchdown` : null,
  ].filter(Boolean).join(", ");
  const lineup = getLineupSettings(league);
  const spots = pos.filter((p) => p !== "IR" && p !== "TAXI").length;
  const taxi = Number(s.taxi_slots ?? 0);
  const ir = Number(s.reserve_slots ?? 0);
  const roster = `${spots} roster spots${taxi || ir ? ` (plus ${[taxi ? `${taxi} taxi` : null, ir ? `${ir} IR` : null].filter(Boolean).join(", ")})` : ""}`;
  const rounds = Number(s.draft_rounds ?? 0);
  const playoffs = Number(s.playoff_teams ?? 0);
  const startWeek = Number(s.playoff_week_start ?? 0);
  const budget = Number(s.waiver_budget ?? 0);
  const deadline = Number(s.trade_deadline ?? 0);
  const rest = [
    rounds ? `Rookie draft: ${ordinalRound(rounds)}` : null,
    playoffs ? `${playoffs} make the playoffs${startWeek ? ` from Week ${startWeek}` : ""}` : null,
    budget ? `$${budget} waiver budget` : null,
    deadline && deadline < 99 ? `Trade deadline Week ${deadline}` : null,
  ].filter(Boolean).join(" · ");
  return [`${head}.`, lineup ? `Starts ${lineup}.` : "", `${roster}.`, rest].filter(Boolean);
}

/** The dues cell as it reads: "25" → "$25"; anything that isn't a plain number is shown as typed. */
export function duesText(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  return /^\$?\d+(\.\d+)?$/.test(text) ? money(Number(text.replace("$", ""))) : text;
}

export interface WhoOwes {
  name: string;
  seasons: number[];
  /** "Sam traded their 2029 2nd-round pick: owes 2029 dues", one a season a traded pick is behind. */
  pickLines?: string[];
}

export function formatSummary({ amount, paidThrough, owed = [], bylaws, runs, owing }: {
  amount: string | null;
  paidThrough: number | null;
  /** The seasons the user owes (due and not marked paid). */
  owed?: readonly number[];
  bylaws: boolean;
  runs: boolean;
  owing: number;
}): string {
  const parts: string[] = [];
  const dues = duesText(amount);
  if (dues) parts.push(`${dues} a season`);
  parts.push(owed.length ? `you owe ${seasonWords(owed)}` : paidThrough ? `you're paid through ${paidThrough}` : "your dues aren't marked paid");
  if (runs) parts.push(owing ? `${owing} owe${owing === 1 ? "s" : ""}` : "nobody owes");
  if (bylaws) parts.push("bylaws on file");
  return parts.join(" · ");
}

export default function FormatSection({
  league, mgmt, years, due, paid, myPickLines, whoOwes, runs, bylaws, leagueSafe, payoutRules, moneyLines, net, onOpenManagement,
}: {
  league: SleeperLeague;
  mgmt: LeagueMgmtRow | null;
  /** The four seasons the Management screen tracks. */
  years: readonly number[];
  /** The seasons the user has to have paid here, with why (lib/helpers/money/dues.ts). */
  due: readonly DueSeason[];
  /** The user's own paid seasons. */
  paid: Record<number, boolean>;
  /** "You traded your 2029 2nd-round pick: you owe 2029 dues". */
  myPickLines: readonly string[];
  whoOwes: readonly WhoOwes[];
  runs: boolean;
  bylaws: string;
  leagueSafe: string | null;
  payoutRules: readonly PayoutRule[];
  /** The user's seasons on record here (dues paid, winnings typed) and their net. */
  moneyLines: readonly MoneyLine[];
  net: number;
  onOpenManagement?: (tab: MgmtHubTab) => void;
}) {
  const link = "font-semibold text-gold hover:underline";
  const dueBySeason = new Map(due.map((d) => [d.season, d]));
  const won = moneyLines.filter((l) => l.winnings != null);
  return (
    <div className="grid gap-x-8 gap-y-5 px-4 py-4 sm:px-5 lg:grid-cols-2">
      <div>
        <Label>Format</Label>
        {formatLines(league).map((l) => <p key={l} className="mt-1.5 text-[13px] text-ink-2">{l}</p>)}
      </div>
      <div>
        <Label>Your dues</Label>
        <div className="mt-2 flex flex-wrap gap-2">
          {years.map((y) => {
            const isPaid = paid[y] === true;
            const owes = !isPaid && dueBySeason.has(y);
            return (
              <span
                key={y}
                title={owes ? `Owed: ${dueReasonText(dueBySeason.get(y)!, "your")}` : undefined}
                className={`inline-flex h-6 items-center rounded-full border px-2.5 text-[12px] font-medium ${isPaid ? "border-good/40 text-good" : owes ? "border-bad/50 text-bad" : "border-line-strong text-ink-2"}`}
              >
                {y} {isPaid ? "paid" : owes ? "owed" : "not yet"}
              </span>
            );
          })}
        </div>
        {myPickLines.map((line) => <p key={line} className="mt-2 text-[13px] font-semibold text-bad">{line}.</p>)}
        <p className="mt-2 text-[13px] text-ink-3">
          {duesText(mgmt?.amount) ? `${duesText(mgmt?.amount)} a season` : "Dues not entered"}
          {mgmt ? ` · ${mgmt.year_in_advance ? "collects a year ahead · " : ""}${mgmt.picks_traded ? (mgmt.commissioner ? "trading a 1st or 2nd means paying that season" : "trading a pick of any round means paying that season") : "trading picks costs no dues"}` : ""}
          {onOpenManagement && <> · <button type="button" onClick={() => onOpenManagement("MY_MONEY")} className={link}>Mark paid or edit</button></>}
        </p>
      </div>
      {runs && (
        <div>
          <Label>Who owes</Label>
          {whoOwes.length ? (
            <ul className="mt-1.5 space-y-1 text-[13px]">
              {whoOwes.map((o) => (
                <li key={o.name}>
                  <span className="font-semibold text-bad">{o.name}</span> <span className="text-ink-3">· {seasonWords(o.seasons)}</span>
                  {(o.pickLines ?? []).map((line) => <span key={line} className="block text-[12px] text-ink-3">{line}.</span>)}
                </li>
              ))}
            </ul>
          ) : <p className="mt-1.5 text-[13px] text-ink-3">Nobody: every season due is marked paid.</p>}
          {onOpenManagement && <button type="button" onClick={() => onOpenManagement("COMMISSIONER")} className={`mt-1.5 text-[13px] ${link}`}>Mark payments and payouts</button>}
        </div>
      )}
      <div>
        <Label>Payouts and winnings</Label>
        {payoutRules.length ? (
          <p className="mt-1.5 text-[13px] text-ink-2">{payoutRules.map((r) => `${payoutLabel(r)} ${money(r.amount)}`).join(" · ")}</p>
        ) : <p className="mt-1.5 text-[13px] text-ink-3">No payout rules entered.</p>}
        {won.length > 0 && (
          <p className="mt-1.5 text-[13px] text-ink-2">
            You won {won.map((l) => `${money(l.winnings ?? 0)} in ${l.season}`).join(", ")}.{" "}
            <span className={net > 0 ? "font-semibold text-good" : net < 0 ? "font-semibold text-bad" : "text-ink-3"}>Net {signedMoney(net)}</span>
            <span className="text-ink-3"> over the seasons on record.</span>
          </p>
        )}
        {onOpenManagement && <button type="button" onClick={() => onOpenManagement("MY_MONEY")} className={`mt-1.5 text-[13px] ${link}`}>{payoutRules.length ? "Edit, or enter winnings" : "Enter the payout rules and winnings"}</button>}
      </div>
      <div>
        <Label>Bylaws</Label>
        {bylaws.trim() ? (
          <p className="mt-1.5 line-clamp-6 whitespace-pre-line text-[13px] text-ink-2">{bylaws.trim()}</p>
        ) : <p className="mt-1.5 text-[13px] text-ink-3">None written yet.</p>}
        {onOpenManagement && <button type="button" onClick={() => onOpenManagement("MY_MONEY")} className={`mt-1.5 text-[13px] ${link}`}>{bylaws.trim() ? "Open the bylaws" : "Write them"}</button>}
      </div>
      <div>
        <Label>LeagueSafe</Label>
        {leagueSafe ? (
          <p className="mt-1.5 text-[13px] text-ink-2">Linked. <a href={leagueSafe} target="_blank" rel="noopener noreferrer" className={link}>Open the league&apos;s page</a></p>
        ) : <p className="mt-1.5 text-[13px] text-ink-3">No link for this season.{onOpenManagement && <> <button type="button" onClick={() => onOpenManagement("MY_MONEY")} className={link}>Add it</button></>}</p>}
      </div>
    </div>
  );
}
