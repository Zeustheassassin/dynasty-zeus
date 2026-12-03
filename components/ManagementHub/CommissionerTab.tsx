"use client";
// Commissioner (site revamp R11): the leagues the user runs, a card a league that opens downward.
//
//   Who owes     each owner with a season due and unpaid, and why: the season in play, a year ahead where the
//                league collects one, or a season whose 1st or 2nd they traded (the user, M-1: "X traded their
//                2029 2nd Round Pick, they owe dues on 2029")
//   Payments     every owner by the four tracked seasons: tap a cell to mark it paid
//   Payouts      a season's payouts from the payout rules and the final standings: who each goes to (the
//                standings' answer, or the commissioner's pick) and a Sent mark
//   then the payout rules, the LeagueSafe links and the bylaws
import { useMemo, useState } from "react";
import Segmented from "../ui/Segmented";
import { Label, Section } from "../LeagueHub/page/Bars";
import { BylawsEditor, FIELD_CLASS, LeagueSafeRow, PayoutRulesEditor, type MoneyApi } from "./parts";
import { dueReasonText, duesSummary, pickDuesLines, type OwnerDues } from "../../lib/helpers/money/dues";
import { money, payoutLines } from "../../lib/helpers/money/payouts";
import type { LeagueMoneyView } from "../../lib/helpers/money/view";
import { useSeasonStandings } from "../../hooks/useSeasonStandings";
import { useConfirm } from "../../lib/ConfirmContext";

export interface CommissionerTabProps {
  /** The leagues the user runs. */
  views: readonly LeagueMoneyView[];
  api: MoneyApi;
  openLeagueId: string | null;
  setOpenLeagueId: (leagueId: string | null) => void;
  membersOf: (leagueId: string) => string[];
  rostersLoaded: boolean;
  onOpenMyMoney: () => void;
}

const ownerLabel = (o: Pick<OwnerDues, "name" | "mine">) => (o.mine ? `${o.name} (you)` : o.name);

export default function CommissionerTab({ views, api, openLeagueId, setOpenLeagueId, membersOf, rostersLoaded, onOpenMyMoney }: CommissionerTabProps) {
  if (views.length === 0) {
    return (
      <p className="rounded-[14px] border border-line bg-card px-4 py-4 text-[13px] text-ink-3">
        No league is marked as one you run. On{" "}
        <button type="button" onClick={onOpenMyMoney} className="font-semibold text-gold hover:underline">My money</button>, open a league and tick
        &ldquo;You run this league&rdquo;: it shows here with every owner&apos;s payments, who owes and the payouts.
      </p>
    );
  }
  // One league run: its card is simply open.
  const openId = openLeagueId ?? (views.length === 1 ? views[0].leagueId : null);
  return (
    <div>
      {views.map((view) => {
        const open = openId === view.leagueId;
        const owing = (view.owners ?? []).filter((o) => o.owed.length > 0);
        const summary = !view.owners
          ? rostersLoaded ? "Couldn't read this league's rosters" : "Reading the rosters…"
          : view.amount == null ? "Dues not entered"
          : owing.length
            ? `${owing.length} owner${owing.length === 1 ? " owes" : "s owe"}`
            : "Nobody owes";
        return (
          <Section
            key={view.leagueId}
            id={`commissioner-${view.leagueId}`}
            title={view.league.name}
            summary={<span className={owing.length ? "font-semibold text-bad" : ""}>{summary}{view.amount ? ` · ${money(view.amount)} a season` : ""}</span>}
            open={open}
            onToggle={() => setOpenLeagueId(open ? null : view.leagueId)}
          >
            <LeagueCard view={view} api={api} members={membersOf(view.leagueId)} rostersLoaded={rostersLoaded} />
          </Section>
        );
      })}
    </div>
  );
}

function LeagueCard({ view, api, members, rostersLoaded }: { view: LeagueMoneyView; api: MoneyApi; members: string[]; rostersLoaded: boolean }) {
  const { leagueId, league } = view;
  const confirm = useConfirm();
  const owners = useMemo(() => view.owners ?? [], [view.owners]);
  const owing = owners.filter((o) => o.owed.length > 0);
  const pickLines = owing.flatMap((o) => pickDuesLines(o));

  const setPaid = async (keys: string[], season: number, paid: boolean) => {
    const ok = await api.setPaid(leagueId, keys, season, paid);
    if (!ok) api.onError("That payment didn't save. Check your connection and try again.");
  };
  const setAll = async (season: number, paid: boolean) => {
    if (!paid) {
      const ok = await confirm({
        title: `Clear ${season} for every owner?`,
        body: `All ${owners.length} owners in ${league.name} go back to not paid for ${season}.`,
        confirmLabel: "Clear all",
        danger: true,
      });
      if (!ok) return;
    }
    await setPaid(owners.map((o) => o.key), season, paid);
  };

  // ── Payouts: the season in play, or the one just finished once the league has renewed ──
  const renewedAndIdle = (league.status === "pre_draft" || league.status === "drafting") && members.length > 1;
  const [payoutSeason, setPayoutSeason] = useState<number>(renewedAndIdle ? view.season - 1 : view.season);
  const payoutMember = members[view.season - payoutSeason] ?? leagueId;
  const standings = useSeasonStandings([payoutMember])[payoutMember];
  const rules = api.payoutRules[leagueId];
  const marks = api.seasonMoney[leagueId]?.[payoutSeason]?.payouts ?? {};
  // The standings are used only when Sleeper's season for that league id is the season shown.
  const read = standings && standings.season === payoutSeason ? standings : null;
  const lines = payoutLines(rules?.rules ?? [], marks, read?.results, (rosterId) => read?.ownerOf[rosterId] ?? null);
  // Who a payout can go to: that season's owners, by name.
  const payees = useMemo(() => {
    const names = new Map<string, string>();
    if (read) for (const owner of Object.values(read.ownerOf)) names.set(owner, read.names[owner] ?? "Team");
    else for (const o of owners) if (!o.mine) names.set(o.key, o.name);
    return [...names.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [read, owners]);
  const saveMark = async (ruleId: string, to: string | null, sent: boolean) => {
    const ok = await api.savePayoutMark(leagueId, payoutSeason, ruleId, { to, sent });
    if (!ok) api.onError("That payout didn't save. Check your connection and try again.");
  };
  const unsent = lines.filter((l) => !l.sent && l.rule.amount > 0);

  return (
    <div className="space-y-6 px-4 py-4 sm:px-5">
      <div>
        <Label>Who owes</Label>
        {!view.owners ? (
          <p className="mt-1.5 text-[13px] text-ink-3">{rostersLoaded ? "This league's rosters couldn't be read, so who owes can't be worked out." : "Reading the rosters and traded picks…"}</p>
        ) : view.amount == null ? (
          <p className="mt-1.5 text-[13px] text-ink-3">Enter this league&apos;s dues on My money and who owes shows here.</p>
        ) : owing.length === 0 ? (
          <p className="mt-1.5 text-[13px] text-ink-3">{view.amount === 0 ? "Nobody: the league's dues are $0." : "Nobody: every season due is marked paid."}</p>
        ) : (
          <ul className="mt-1.5 space-y-1 text-[13px]">
            {owing.map((o) => {
              // A season a traded pick is behind is spelled out in the lines below; here, the other reasons.
              const plain = o.owed
                .map((d) => ({ ...d, why: d.why.filter((w) => w.kind !== "pick") }))
                .filter((d) => d.why.length > 0)
                .map((d) => `${d.season}: ${dueReasonText(d)}`);
              return (
                <li key={o.key}>
                  <span className="font-semibold text-ink">{ownerLabel(o)}</span>{" "}
                  <span className="font-semibold text-bad">{duesSummary(o).text.toLowerCase()}</span>
                  {plain.length > 0 && <span className="text-ink-3"> · {plain.join(" · ")}</span>}
                </li>
              );
            })}
          </ul>
        )}
        {pickLines.length > 0 && (
          <ul className="mt-2 space-y-1 rounded-[9px] border border-bad/40 px-3 py-2 text-[13px] font-semibold text-bad" aria-label="Dues owed on traded picks">
            {pickLines.map((line) => <li key={line}>{line}.</li>)}
          </ul>
        )}
      </div>

      {owners.length > 0 && (
        <div>
          <Label>Payments</Label>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[520px] text-[13px]">
              <thead>
                <tr>
                  <th scope="col" className="py-2 pr-3 text-left text-[12px] font-medium text-ink-3">Owner</th>
                  {api.window.map((y) => {
                    const paidCount = owners.filter((o) => o.paid.includes(y)).length;
                    const all = paidCount === owners.length;
                    return (
                      <th key={y} scope="col" className="px-2 py-2 text-center align-bottom">
                        <div className="font-semibold tabular-nums text-ink">{y}</div>
                        <div className="text-[12px] font-normal tabular-nums text-ink-3">{paidCount} of {owners.length} paid</div>
                        <button
                          type="button"
                          disabled={!api.canEdit}
                          title={api.canEdit ? undefined : api.lockedNote}
                          onClick={() => void setAll(y, !all)}
                          className="mt-0.5 text-[12px] font-semibold text-ink-2 underline-offset-2 hover:text-white hover:underline disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {all ? "Clear all" : "Mark all"}
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {owners.map((o) => {
                  const due = new Map(o.due.map((d) => [d.season, d]));
                  return (
                    <tr key={o.key} className={`border-t border-line ${o.mine ? "bg-gold/10" : ""}`}>
                      <th scope="row" className="whitespace-nowrap py-1.5 pr-3 text-left font-semibold text-ink">{ownerLabel(o)}</th>
                      {api.window.map((y) => {
                        const paid = o.paid.includes(y);
                        const owes = !paid && due.has(y);
                        return (
                          <td key={y} className="px-2 py-1.5 text-center">
                            <button
                              type="button"
                              aria-pressed={paid}
                              aria-label={`${ownerLabel(o)}, ${y}: ${paid ? "paid" : owes ? "owes" : "not paid"}`}
                              title={!api.canEdit ? api.lockedNote : paid ? "Tap to mark not paid" : `${owes ? `Owes: ${dueReasonText(due.get(y)!, o.mine ? "your" : "their")}. ` : ""}Tap to mark paid`}
                              disabled={!api.canEdit}
                              onClick={() => void setPaid([o.key], y, !paid)}
                              className={`inline-flex h-9 w-20 items-center justify-center rounded-[9px] border text-[12px] font-semibold transition-colors enabled:hover:bg-raised disabled:cursor-not-allowed sm:h-7 ${paid ? "border-good/40 text-good" : owes ? "border-bad/50 text-bad" : "border-line-strong text-ink-3"}`}
                            >
                              {paid ? "Paid" : owes ? "Owes" : "Not paid"}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-1.5 text-[12px] text-ink-3">A payment belongs to the owner, not the team: a new owner starts unpaid, and one who left keeps what they paid on record.</p>
        </div>
      )}

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label>Payouts</Label>
          {members.length > 1 && (
            <Segmented
              label="Season"
              value={String(payoutSeason)}
              onChange={(id) => setPayoutSeason(Number(id))}
              options={[{ id: String(view.season), label: String(view.season) }, { id: String(view.season - 1), label: String(view.season - 1) }]}
            />
          )}
        </div>
        {lines.length === 0 ? (
          <p className="mt-1.5 text-[13px] text-ink-3">Add the payout rules below and each payout shows here, with who it goes to once the final is played.</p>
        ) : (
          <>
            <p className="mt-1.5 text-[12px] text-ink-3">
              {standings === undefined ? `Reading the ${payoutSeason} standings…`
                : !read ? `The ${payoutSeason} standings couldn't be read from Sleeper: pick who each payout goes to by hand.`
                : read.results.complete ? `From the ${payoutSeason} final standings. Change a name if your league settled it differently.`
                : `The ${payoutSeason} playoffs aren't finished: winners fill in once the final is played.`}
            </p>
            <ul className="mt-2 space-y-2">
              {lines.map((line) => (
                <li key={line.rule.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]">
                  <span className="w-32 shrink-0 font-semibold text-ink">{line.label}</span>
                  <span className="w-16 shrink-0 text-right tabular-nums text-ink-2">{money(line.rule.amount)}</span>
                  <select
                    aria-label={`Who the ${payoutSeason} ${line.label} payout goes to`}
                    value={line.to ?? ""}
                    disabled={!api.canEdit}
                    title={api.canEdit ? undefined : api.lockedNote}
                    onChange={(e) => void saveMark(line.rule.id, e.target.value || null, line.sent)}
                    className={`${FIELD_CLASS} w-48`}
                  >
                    <option value="">Not decided</option>
                    {line.to && !payees.some(([id]) => id === line.to) && <option value={line.to}>An owner no longer listed</option>}
                    {payees.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                  </select>
                  <label className={`inline-flex min-h-11 items-center gap-2 sm:min-h-0 ${api.canEdit && line.to ? "cursor-pointer" : "opacity-60"}`}>
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-gold"
                      checked={line.sent}
                      disabled={!api.canEdit || !line.to}
                      onChange={(e) => void saveMark(line.rule.id, line.to, e.target.checked)}
                    />
                    <span className={line.sent ? "font-semibold text-good" : "text-ink-2"}>{line.sent ? "Sent" : "Mark sent"}</span>
                  </label>
                  {line.suggested && <span className="text-[12px] text-ink-3">from the standings</span>}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[12px] text-ink-3">
              {unsent.length === 0 ? "Every payout is marked sent." : `${unsent.length} payout${unsent.length === 1 ? "" : "s"} still to send: ${money(unsent.reduce((sum, l) => sum + l.rule.amount, 0))}.`}
            </p>
          </>
        )}
      </div>

      <div className="grid gap-x-10 gap-y-6 lg:grid-cols-2">
        <PayoutRulesEditor leagueId={leagueId} leagueName={league.name} value={rules} teams={Number(league.total_rosters) || owners.length} dues={view.amount} api={api} />
        <div className="space-y-5">
          <LeagueSafeRow leagueId={leagueId} leagueName={league.name} runs api={api} />
          <BylawsEditor leagueId={leagueId} leagueName={league.name} text={api.leagueBylaws[leagueId] ?? ""} onChange={api.saveLeagueBylaws} />
        </div>
      </div>
    </div>
  );
}
