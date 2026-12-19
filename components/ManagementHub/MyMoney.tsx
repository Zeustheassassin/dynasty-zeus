"use client";
// My money (site revamp R11): every league's dues, what is owed and why, winnings and net.
//
// Top: what the user owes right now, then dues, winnings and net by season. Under it a row a league, in Sleeper
// order: the four tracked seasons as chips to tap paid, what is owed, the league's net so far. A row opens downward
// to the league's rules (the switches that decide what is owed), its winnings by season, payout rules, LeagueSafe
// links and bylaws.
//
// Leagues archived in Sleeper (2026-12-19; lib/leagueArchive.ts) are ones the user has left: they are listed last,
// under their own heading, with nothing owed. What was marked paid or typed as won there still counts in the season
// totals (the money was spent), and a season paid for from the archive on reads as $0 won, not as "not entered".
import { useMemo, useState } from "react";
import Button from "../ui/Button";
import Segmented from "../ui/Segmented";
import Note from "../ui/Note";
import { Chevron, Label } from "../LeagueHub/page/Bars";
import { CrownIcon } from "../shell/icons";
import { BylawsEditor, FIELD_CLASS, LeagueSafeRow, MoneyField, PaidChip, PayoutRulesEditor, Toggle, type MoneyApi } from "./parts";
import { dueReasonText, pickDuesLines, seasonWords, SELF_OWNER } from "../../lib/helpers/money/dues";
import { money, parseMoney, signedMoney, suggestedWinnings, yearTotals } from "../../lib/helpers/money/payouts";
import { owedTotals, winningsSeasons, type LeagueMoneyView } from "../../lib/helpers/money/view";
import { getCommitmentNameColor } from "../../lib/helpers";
import { useSeasonStandings } from "../../hooks/useSeasonStandings";
import type { LeagueSettings } from "../../hooks/useManagementState";
import type { LeagueCommitmentStatus, LeagueMgmtRow } from "../../lib/types";

const STATUS_WORDS: Record<string, string> = { staying: "Staying long term", on_fence: "On the fence", leaving: "Leaving at season's end" };

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "bad" | "good" }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-[14px] border border-line bg-card px-4 py-3.5">
      <Label>{label}</Label>
      <span className={`truncate font-display text-[26px] font-semibold leading-none tabular-nums sm:text-[30px] ${tone === "bad" ? "text-bad" : tone === "good" ? "text-good" : "text-ink"}`}>{value}</span>
      {sub && <span className="truncate text-[12px] text-ink-3">{sub}</span>}
    </div>
  );
}

const netClass = (n: number) => (n > 0 ? "text-good" : n < 0 ? "text-bad" : "text-ink-2");

export interface MyMoneyProps {
  views: readonly LeagueMoneyView[];
  /** The leagues archived in Sleeper: nothing owed, their record still in the totals. */
  archivedViews?: readonly LeagueMoneyView[];
  api: MoneyApi;
  openLeagueId: string | null;
  setOpenLeagueId: (leagueId: string | null) => void;
  /** Every season's league id of a league, newest first (the league chain). */
  membersOf: (leagueId: string) => string[];
  myUserId: string | null;
  rostersLoaded: boolean;
  setCommitment: (leagueId: string, value: LeagueCommitmentStatus) => void;
  onOpenCommissioner: (leagueId: string) => void;
}

const NO_VIEWS: readonly LeagueMoneyView[] = [];

export default function MyMoney({ views, archivedViews = NO_VIEWS, api, openLeagueId, setOpenLeagueId, membersOf, myUserId, rostersLoaded, setCommitment, onOpenCommissioner }: MyMoneyProps) {
  const [show, setShow] = useState<"all" | "owed">("all");
  const owed = useMemo(() => owedTotals(views), [views]);
  // Leagues never filled in: nothing reads as owed there until their dues are entered.
  const unpriced = views.filter((v) => v.amount == null).length;
  const years = useMemo(() => yearTotals([...views, ...archivedViews].flatMap((v) => v.lines)), [views, archivedViews]);
  const thisYear = api.window[0];
  const current = years.find((y) => y.season === thisYear);
  const listed = show === "owed" ? views.filter((v) => v.owed.length > 0) : views;

  const setPaid = async (leagueId: string, season: number, paid: boolean) => {
    const ok = await api.setPaid(leagueId, [SELF_OWNER], season, paid);
    if (!ok) api.onError("That payment didn't save. Check your connection and try again.");
  };

  if (views.length === 0 && archivedViews.length === 0) return <p className="rounded-[14px] border border-line bg-card px-4 py-4 text-[13px] text-ink-3">Connect your Sleeper account to see your leagues.</p>;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile
          label="You owe"
          value={owed.seasons === 0 ? "Nothing" : money(owed.dollars)}
          sub={owed.seasons === 0 ? (unpriced ? `${unpriced} league${unpriced === 1 ? " has" : "s have"} no dues entered` : "Every season due is marked paid") : `${owed.seasons} season${owed.seasons === 1 ? "" : "s"} in ${owed.leagues} league${owed.leagues === 1 ? "" : "s"}${unpriced ? ` · ${unpriced} with no dues entered` : ""}`}
          tone={owed.seasons ? "bad" : undefined}
        />
        <Tile label={`${thisYear} dues paid`} value={money(current?.dues ?? 0)} sub={current ? `${current.leagues} league${current.leagues === 1 ? "" : "s"} on record` : "None marked paid yet"} />
        <Tile label={`${thisYear} winnings`} value={money(current?.winnings ?? 0)} sub={current && current.open > 0 ? `${current.open} league${current.open === 1 ? "" : "s"} not entered` : "Typed by you, a league at a time"} />
        <Tile
          label={`${thisYear} net`}
          value={current ? signedMoney(current.net) : "$0"}
          sub="Winnings less dues paid"
          tone={current && current.net > 0 ? "good" : current && current.net < 0 ? "bad" : undefined}
        />
      </div>

      {years.length > 0 && (
        <section aria-label="Money by season" className="overflow-x-auto rounded-[14px] border border-line bg-card">
          <table className="w-full min-w-[420px] text-[13px]">
            <thead>
              <tr className="text-left text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">
                <th scope="col" className="px-4 py-2.5 font-semibold">
                  <span className="inline-flex items-center gap-1.5">Season
                    <Note label="How the season totals are worked out" heading="By season">
                      {"Dues: each league's dues amount as it stands today, for every season marked paid.\nWinnings: what you typed for the season.\nNet: winnings less dues. A season still being played reads as dues only until its winnings are entered."}
                    </Note>
                  </span>
                </th>
                <th scope="col" className="px-4 py-2.5 text-right font-semibold">Dues paid</th>
                <th scope="col" className="px-4 py-2.5 text-right font-semibold">Winnings</th>
                <th scope="col" className="px-4 py-2.5 text-right font-semibold">Net</th>
              </tr>
            </thead>
            <tbody>
              {years.map((y) => (
                <tr key={y.season} className="border-t border-line">
                  <th scope="row" className="px-4 py-2.5 text-left font-semibold tabular-nums text-ink">{y.season}</th>
                  <td className="px-4 py-2.5 text-right tabular-nums text-ink-2">{money(y.dues)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-ink-2">{money(y.winnings)}{y.open > 0 && <span className="ml-1.5 text-[12px] text-ink-3">({y.open} not entered)</span>}</td>
                  <td className={`px-4 py-2.5 text-right font-semibold tabular-nums ${netClass(y.net)}`}>{signedMoney(y.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          label="Which leagues"
          value={show}
          onChange={setShow}
          options={[{ id: "all", label: `All leagues (${views.length})` }, { id: "owed", label: `Something owed (${owed.leagues})` }]}
        />
        {!rostersLoaded && <span className="text-[12px] text-ink-3">Reading every league&apos;s traded picks…</span>}
      </div>

      <section aria-label="Leagues" className="overflow-hidden rounded-[14px] border border-line bg-card">
        {listed.length === 0 && <p className="px-4 py-4 text-[13px] text-ink-3">Nothing owed in any league.</p>}
        {[...listed, ...(show === "all" ? archivedViews : [])].map((view, i) => {
          const open = openLeagueId === view.leagueId;
          const dueBySeason = new Map(view.due.map((d) => [d.season, d]));
          const status = view.settings.commitment_status;
          const panelId = `money-${view.leagueId}`;
          return (
            <div key={view.leagueId} className="border-t border-line first:border-t-0">
              {view.archived && i === listed.length && (
                <div className="border-b border-line bg-ground px-4 py-3 sm:px-5">
                  <Label>Archived in Sleeper · {archivedViews.length} league{archivedViews.length === 1 ? "" : "s"}</Label>
                  <p className="mt-1 text-[12px] leading-relaxed text-ink-3">
                    You have left these, so nothing more is owed in them and they are out of the rest of the app. Dues you marked paid and winnings
                    you typed still count in the totals above; a season you paid for reads as $0 won unless you type what you won.
                  </p>
                </div>
              )}
              <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 sm:px-5 ${open ? "bg-raised" : ""}`}>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={panelId}
                  onClick={() => setOpenLeagueId(open ? null : view.leagueId)}
                  className="flex min-h-11 min-w-0 flex-1 basis-56 items-center gap-2 text-left sm:min-h-9"
                >
                  <Chevron open={open} />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5">
                      <span className={`truncate text-[14px] font-semibold ${view.archived ? "text-ink-3" : getCommitmentNameColor({ commitment_status: status } as LeagueMgmtRow) || "text-ink"}`}>{view.league.name}</span>
                      {view.runs && <span className="shrink-0 text-gold" role="img" aria-label="You run this league" title="You run this league"><CrownIcon /></span>}
                    </span>
                    <span className="block truncate text-[12px] text-ink-3">
                      {view.amount == null ? "Dues not entered" : view.amount === 0 ? "Free" : `${money(view.amount)} a season`}
                      {view.archived ? " · Archived in Sleeper" : status ? ` · ${STATUS_WORDS[status] ?? status}` : ""}
                    </span>
                  </span>
                </button>
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`Your dues in ${view.league.name}`}>
                  {api.window.map((y) => (
                    <PaidChip
                      key={y}
                      season={y}
                      paid={view.paid[y] === true}
                      due={dueBySeason.has(y)}
                      why={dueBySeason.has(y) ? dueReasonText(dueBySeason.get(y)!, "your") : undefined}
                      disabled={!api.canEdit}
                      lockedNote={api.lockedNote}
                      label={`Your ${y} dues in ${view.league.name}`}
                      onToggle={() => void setPaid(view.leagueId, y, view.paid[y] !== true)}
                    />
                  ))}
                </div>
                <span className={`w-28 shrink-0 text-right text-[13px] font-semibold tabular-nums ${netClass(view.net)}`} title="Winnings less dues paid, over every season on record">
                  {view.lines.length ? `Net ${signedMoney(view.net)}` : ""}
                </span>
              </div>
              {open && (
                <div id={panelId} className="border-t border-line bg-ground px-4 py-4 sm:px-5">
                  <LeaguePanel
                    view={view} api={api} members={membersOf(view.leagueId)} myUserId={myUserId}
                    setCommitment={setCommitment} onOpenCommissioner={onOpenCommissioner} setPaid={setPaid}
                  />
                </div>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}

function LeaguePanel({ view, api, members, myUserId, setCommitment, onOpenCommissioner, setPaid }: {
  view: LeagueMoneyView;
  api: MoneyApi;
  members: string[];
  myUserId: string | null;
  setCommitment: (leagueId: string, value: LeagueCommitmentStatus) => void;
  onOpenCommissioner: (leagueId: string) => void;
  setPaid: (leagueId: string, season: number, paid: boolean) => Promise<void>;
}) {
  const { leagueId, league, settings } = view;
  const name = league.name;
  const saveSetting = async (change: Partial<LeagueSettings>) => {
    const ok = await api.saveLeagueSettings(leagueId, change);
    if (!ok) api.onError("That didn't save. Check your connection and try again.");
  };
  const rules = api.payoutRules[leagueId];
  const pickLines = view.owners?.find((o) => o.mine) ? pickDuesLines(view.owners.find((o) => o.mine)!) : [];

  // Winnings by season: every season of the league the app knows.
  const seasons = useMemo(
    () => winningsSeasons(view.season, members.length, [...Object.keys(view.paid), ...Object.keys(view.winnings)].map(Number)),
    [view.season, members.length, view.paid, view.winnings],
  );
  // The final standings of a season, read from Sleeper only once asked for.
  const [asked, setAsked] = useState<string[]>([]);
  const standings = useSeasonStandings(asked);
  const memberOfSeason = (season: number): string | null => members[view.season - season] ?? null;
  const suggestionFor = (season: number): { text: string; amount: number | null } | null => {
    const member = memberOfSeason(season);
    if (!member || !asked.includes(member)) return null;
    const read = standings[member];
    if (read === undefined) return { text: "Reading the standings…", amount: null };
    // The season Sleeper has for that league id has to be the season on the row, or nothing is suggested.
    if (read === null || read.season !== season) return { text: "Couldn't read that season from Sleeper", amount: null };
    if (!read.results.complete) return { text: "Its playoffs aren't finished", amount: null };
    const myRoster = Object.entries(read.ownerOf).find(([, owner]) => owner === myUserId)?.[0];
    if (myRoster == null) return { text: "You weren't in the league that season", amount: null };
    const amount = suggestedWinnings(rules?.rules ?? [], read.results, Number(myRoster));
    return amount == null ? null : { text: `By the payout rules: ${money(amount)}`, amount };
  };

  return (
    <div className="grid gap-x-10 gap-y-6 lg:grid-cols-2">
      <div className="space-y-5">
        <div>
          <Label>This league&apos;s rules</Label>
          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="flex items-center gap-2 text-[13px] text-ink-2">
              Dues a season
              <MoneyField value={settings.amount} label={`Dues a season in ${name}`} onCommit={(raw) => void saveSetting({ amount: raw })} />
            </label>
            <label className="flex items-center gap-2 text-[13px] text-ink-2">
              Your plan
              <select
                value={settings.commitment_status}
                onChange={(e) => setCommitment(leagueId, e.target.value as LeagueCommitmentStatus)}
                className={`${FIELD_CLASS} w-48`}
              >
                <option value="">Not set</option>
                <option value="staying">Staying long term</option>
                <option value="on_fence">On the fence</option>
                <option value="leaving">Leaving at season&apos;s end</option>
              </select>
            </label>
          </div>
          <div className="mt-2">
            <Toggle checked={settings.year_in_advance} onChange={(v) => void saveSetting({ year_in_advance: v })} hint="Next season's dues are owed along with this season's.">
              Collects a year ahead
            </Toggle>
            <Toggle checked={settings.picks_traded} onChange={(v) => void saveSetting({ picks_traded: v })} hint="An owner whose own pick sits on another roster owes that season: a 1st or 2nd in a league you run (the switch below), a pick of any round in a league you don't. The Trade Finder prices the same thing in when an offer gives such a pick of yours from two or more seasons out.">
              {settings.commissioner ? "Trading a 1st or 2nd means paying that season" : "Trading a pick of any round means paying that season"}
            </Toggle>
            <Toggle checked={settings.commissioner} onChange={(v) => void saveSetting({ commissioner: v })} hint="Adds the league to the Commissioner tab: every owner's payments, who owes, payouts.">
              You run this league
            </Toggle>
            <Toggle checked={settings.offseason_budget} onChange={(v) => void saveSetting({ offseason_budget: v })}>
              Has a separate offseason waiver budget
            </Toggle>
          </div>
        </div>

        <div>
          <Label>What you owe here</Label>
          {view.archived ? (
            <p className="mt-1.5 text-[13px] text-ink-3">Nothing: you archived this league in Sleeper, so it is read as one you have left.</p>
          ) : view.amount == null ? (
            <p className="mt-1.5 text-[13px] text-ink-3">Enter the league&apos;s dues above and what you owe shows here.</p>
          ) : view.amount === 0 ? (
            <p className="mt-1.5 text-[13px] text-ink-3">Nothing: the league&apos;s dues are $0.</p>
          ) : view.due.length === 0 ? (
            <p className="mt-1.5 text-[13px] text-ink-3">Nothing is due in the seasons tracked ({seasonWords([...api.window])}).</p>
          ) : (
            <ul className="mt-1.5 space-y-1 text-[13px]">
              {view.due.map((d) => {
                const paid = view.paid[d.season] === true;
                return (
                  <li key={d.season}>
                    <span className="font-semibold tabular-nums text-ink">{d.season}</span>{" "}
                    <span className={paid ? "text-good" : "text-bad"}>{paid ? "paid" : "owed"}</span>
                    <span className="text-ink-3"> · {dueReasonText(d, "your")}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {pickLines.map((line) => <p key={line} className="mt-1.5 text-[13px] font-semibold text-bad">{line}.</p>)}
          {view.runs && (
            <p className="mt-2 text-[13px] text-ink-3">
              You run this league: <button type="button" onClick={() => onOpenCommissioner(leagueId)} className="font-semibold text-gold hover:underline">every owner&apos;s payments and the payouts</button> are on the Commissioner tab.
            </p>
          )}
        </div>

        <LeagueSafeRow leagueId={leagueId} leagueName={name} runs={view.runs} api={api} />
      </div>

      <div className="space-y-5">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label>Winnings and net</Label>
            {(rules?.rules.length ?? 0) > 0 && (
              <Button
                variant="secondary" size="sm"
                onClick={() => setAsked(seasons.map(memberOfSeason).filter((id): id is string => !!id))}
              >
                Suggest from the final standings
              </Button>
            )}
          </div>
          <table className="mt-2 w-full text-[13px]">
            <thead>
              <tr className="text-left text-[12px] text-ink-3">
                <th scope="col" className="py-1 pr-3 font-medium">Season</th>
                <th scope="col" className="py-1 pr-3 font-medium">Dues</th>
                <th scope="col" className="py-1 pr-3 font-medium">Won</th>
                <th scope="col" className="py-1 text-right font-medium">Net</th>
              </tr>
            </thead>
            <tbody>
              {seasons.map((s) => {
                const paid = view.paid[s] === true;
                const won = view.winnings[s] ?? null;
                const line = view.lines.find((l) => l.season === s);
                const net = line ? (line.winnings ?? 0) - line.dues : null;
                const hint = suggestionFor(s);
                return (
                  <tr key={s} className="border-t border-line align-middle">
                    <th scope="row" className="py-1.5 pr-3 text-left font-semibold tabular-nums text-ink">{s}</th>
                    <td className="py-1.5 pr-3">
                      <PaidChip
                        season={s} paid={paid} due={false} disabled={!api.canEdit} lockedNote={api.lockedNote}
                        label={`Your ${s} dues in ${name}`} onToggle={() => void setPaid(leagueId, s, !paid)}
                      />
                    </td>
                    <td className="py-1.5 pr-3">
                      <MoneyField
                        value={won == null ? "" : String(won)}
                        placeholder="–"
                        label={`What you won in ${name} in ${s}`}
                        disabled={!api.canEdit}
                        title={api.canEdit ? "What you won that season. Empty = not entered." : api.lockedNote}
                        onCommit={async (raw) => {
                          const ok = await api.saveWinnings(leagueId, s, raw === "" ? null : parseMoney(raw));
                          if (!ok) api.onError("Those winnings didn't save. Check your connection and try again.");
                        }}
                      />
                      {hint && (
                        <span className="ml-2 text-[12px] text-ink-3">
                          {hint.text}
                          {hint.amount != null && hint.amount !== won && api.canEdit && (
                            <> · <button type="button" className="font-semibold text-gold hover:underline" onClick={() => void api.saveWinnings(leagueId, s, hint.amount)}>Use it</button></>
                          )}
                        </span>
                      )}
                    </td>
                    <td className={`py-1.5 text-right font-semibold tabular-nums ${net == null ? "text-ink-3" : netClass(net)}`}>{net == null ? "–" : signedMoney(net)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-1.5 text-[12px] text-ink-3">Net counts a season&apos;s dues once it is marked paid, at today&apos;s dues amount.</p>
        </div>

        <PayoutRulesEditor leagueId={leagueId} leagueName={name} value={rules} teams={Number(league.total_rosters) || 0} dues={view.amount} api={api} />
        <BylawsEditor leagueId={leagueId} leagueName={name} text={api.leagueBylaws[leagueId] ?? ""} onChange={api.saveLeagueBylaws} />
      </div>
    </div>
  );
}
