"use client";
// Format, bylaws and money on the one-league page (site revamp R5): the league's format read from Sleeper, the
// user's dues by season, who owes (in a league the user runs), the bylaws and the LeagueSafe link. Each is edited
// where it always was, on the Management screen; the payments rebuild (payouts, winnings, dues owed on traded picks)
// is R11's.
import { Label } from "./Bars";
import { getLineupSettings } from "../../../lib/helpers";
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

export interface WhoOwes {
  name: string;
  seasons: number[];
}

export function formatSummary({ amount, paidThrough, bylaws, runs, owing }: {
  amount: string | null;
  paidThrough: number | null;
  bylaws: boolean;
  runs: boolean;
  owing: number;
}): string {
  const parts: string[] = [];
  if (amount) parts.push(`${amount} a season`);
  parts.push(paidThrough ? `you're paid through ${paidThrough}` : "your dues aren't marked paid");
  if (runs) parts.push(owing ? `${owing} owe${owing === 1 ? "s" : ""}` : "nobody owes");
  if (bylaws) parts.push("bylaws on file");
  return parts.join(" · ");
}

export default function FormatSection({
  league, mgmt, years, whoOwes, runs, bylaws, leagueSafe, onOpenManagement,
}: {
  league: SleeperLeague;
  mgmt: LeagueMgmtRow | null;
  /** The four seasons the Management screen tracks. */
  years: readonly number[];
  whoOwes: readonly WhoOwes[];
  runs: boolean;
  bylaws: string;
  leagueSafe: string | null;
  onOpenManagement?: (tab: MgmtHubTab) => void;
}) {
  const link = "font-semibold text-gold hover:underline";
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
            const paid = mgmt?.[`paid_${y}`] === true;
            return (
              <span key={y} className={`inline-flex h-6 items-center rounded-full border px-2.5 text-[12px] font-medium ${paid ? "border-good/40 text-good" : "border-line-strong text-ink-2"}`}>
                {y} {paid ? "paid" : "not yet"}
              </span>
            );
          })}
        </div>
        <p className="mt-2 text-[13px] text-ink-3">
          {mgmt?.amount ? `${mgmt.amount} a season` : "Dues not entered"}
          {mgmt ? ` · ${mgmt.picks_traded ? "trading a pick means paying that season" : "trading picks costs no dues"}` : ""}
          {onOpenManagement && <> · <button type="button" onClick={() => onOpenManagement("LEAGUE_MGMT")} className={link}>Edit</button></>}
        </p>
      </div>
      {runs && (
        <div>
          <Label>Who owes</Label>
          {whoOwes.length ? (
            <ul className="mt-1.5 space-y-1 text-[13px]">
              {whoOwes.map((o) => <li key={o.name}><span className="font-semibold text-bad">{o.name}</span> <span className="text-ink-3">· {o.seasons.join(", ")}</span></li>)}
            </ul>
          ) : <p className="mt-1.5 text-[13px] text-ink-3">Nobody: every owner is marked paid for this season.</p>}
          {onOpenManagement && <button type="button" onClick={() => onOpenManagement("COMMISSIONER_TOOLS")} className={`mt-1.5 text-[13px] ${link}`}>Mark payments</button>}
        </div>
      )}
      <div>
        <Label>Bylaws</Label>
        {bylaws.trim() ? (
          <p className="mt-1.5 line-clamp-6 whitespace-pre-line text-[13px] text-ink-2">{bylaws.trim()}</p>
        ) : <p className="mt-1.5 text-[13px] text-ink-3">None written yet.</p>}
        {onOpenManagement && <button type="button" onClick={() => onOpenManagement("BYLAWS")} className={`mt-1.5 text-[13px] ${link}`}>{bylaws.trim() ? "Open the bylaws" : "Write them"}</button>}
      </div>
      <div>
        <Label>LeagueSafe</Label>
        {leagueSafe ? (
          <p className="mt-1.5 text-[13px] text-ink-2">Linked. <a href={leagueSafe} target="_blank" rel="noopener noreferrer" className={link}>Open the league&apos;s page</a></p>
        ) : <p className="mt-1.5 text-[13px] text-ink-3">No link for this season.{onOpenManagement && <> <button type="button" onClick={() => onOpenManagement("LEAGUESAFE")} className={link}>Add it</button></>}</p>}
      </div>
    </div>
  );
}
