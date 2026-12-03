"use client";
// League check (site revamp R12): judge a league before joining it, and the same read on the user's own leagues
// when it is time to stay or leave.
//
// Top: a box that takes a league id, a Sleeper league link or a member's username (their dynasty leagues are then
// listed to pick from). The league is read from Sleeper's public record (hooks/useLeagueCheck.ts, about 15 seconds)
// and graded by the code that grades the user's own leagues (lib/helpers/leagueCheck.ts): the grade and its parts,
// what stands out, every owner. The league checked rides in the address (`&open=<league id>`).
//
// Under it: "Stay or leave", a row for each of the user's leagues, most to weigh first. A row opens downward to what
// there is to weigh, what pulls the other way, and the owners. The user's plan (Staying / On the fence / Leaving) is
// set on the row. No verdict is given and a team's odds are never read (the user, M-5).
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import Button from "../ui/Button";
import Segmented from "../ui/Segmented";
import Note from "../ui/Note";
import Skeleton from "../ui/Skeleton";
import { Avatar } from "../ui/Media";
import { GradePair } from "../ui/GradeBadge";
import { Chevron, Chip, Label } from "../LeagueHub/page/Bars";
import { CrownIcon } from "../shell/icons";
import { FIELD_CLASS } from "./parts";
import { useAuth } from "../../lib/AuthContext";
import { gradePartText, useOwnerBook } from "../../hooks/useOwnerBook";
import { useLeagueCheckFacts, useMemberLeagues, usePreviousOwners } from "../../hooks/useLeagueCheck";
import { isAwaitingRenewal } from "../../lib/leagueChain";
import { SELF_OWNER, type PaidBook } from "../../lib/helpers/money/dues";
import {
  buildLeagueCheck, ownTradesLine, parseLeagueCheckInput, rankAmong, sortStayOrLeave, stayOrLeaveRows, weighLine,
  type LeagueCheckRead, type LeagueSign, type StayOrLeaveRow,
} from "../../lib/helpers/leagueCheck";
import type { LeagueFormat } from "../../lib/helpers/leagueFormat";
import type { ActivityGrade, LeagueActivity, OwnerBook } from "../../lib/helpers/owners/ownerBook";
import type { LeagueCommitmentStatus, LeagueMgmtData, LeagueOverviewEntry, SleeperLeague, TradeAttempt } from "../../lib/types";

const NO_PLAYERS = {};
const NO_VALUES = {};
const PLAN_WORDS: Record<string, string> = { staying: "Staying", on_fence: "On the fence", leaving: "Leaving" };
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const monthYear = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

export function formatLine(f: LeagueFormat): string {
  return [
    `${f.teams} teams`, f.qb === "SF" ? "Superflex" : f.qb === "2QB" ? "2QB" : "1QB", `${f.starters} starters`,
    f.ppr ? `${f.ppr} PPR` : "no PPR", f.tep > 0 ? `TE premium +${f.tep}` : null, f.taxi ? `taxi ${f.taxi}` : null,
  ].filter(Boolean).join(" · ");
}

// ── Shared parts ─────────────────────────────────────────────

const SIGN_DOT: Record<LeagueSign["tone"], string> = { bad: "bg-bad", good: "bg-good", note: "bg-ink-3" };

function SignList({ signs, empty }: { signs: readonly LeagueSign[]; empty: string }) {
  if (!signs.length) return <p className="mt-1.5 text-[13px] text-ink-3">{empty}</p>;
  return (
    <ul className="mt-2 space-y-1.5">
      {signs.map((s) => (
        <li key={s.text} className="flex items-start gap-2 text-[13px] text-ink-2">
          <span aria-hidden="true" className={`mt-[7px] size-1.5 shrink-0 rounded-full ${SIGN_DOT[s.tone]}`} />
          <span><span className="sr-only">{s.tone === "bad" ? "To weigh: " : s.tone === "good" ? "Good: " : ""}</span>{s.text}</span>
        </li>
      ))}
    </ul>
  );
}

function GradeParts({ activity }: { activity: LeagueActivity | null }) {
  const read = activity?.activity.overall.read;
  if (!read) return <p className="text-[13px] text-ink-3">Too little on record to grade yet.</p>;
  return <p className="text-[13px] text-ink-2">{read.parts.map((p) => gradePartText(p, true)).join(" · ")}. Trades count most.</p>;
}

interface OwnerRow {
  key: string;
  name: string;
  avatar?: string | null;
  commissioner?: boolean;
  mine?: boolean;
  /** No owner on the team. */
  open?: boolean;
  /** New owner since last season (null = can't say). */
  changed: boolean | null;
  grade: ActivityGrade | null;
  recentGrade: ActivityGrade | null;
  tradesYear: number | null;
  addsYear: number | null;
  lineups: number | null;
  extra?: ReactNode;
}

function OwnersTable({ rows, extraLabel, label }: { rows: readonly OwnerRow[]; extraLabel?: string; label: string }) {
  const num = (v: number | null, digits = 0) => (v == null ? "–" : v.toFixed(digits));
  return (
    <div className="overflow-x-auto rounded-[12px] border border-line">
      <table className="w-full min-w-[520px] text-[13px]" aria-label={label}>
        <thead>
          <tr className="text-left text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">
            <th scope="col" className="px-3 py-2 font-semibold">Owner</th>
            <th scope="col" className="px-3 py-2 font-semibold">Grade</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">Trades a year</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">Pickups a year</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">Lineups set</th>
            {extraLabel && <th scope="col" className="px-3 py-2 font-semibold">{extraLabel}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={`border-t border-line ${r.mine ? "bg-gold/[.06]" : ""}`}>
              <th scope="row" className="px-3 py-2 text-left font-normal">
                <span className="flex items-center gap-2">
                  {!r.open && <Avatar avatar={r.avatar} name={r.name} size={22} round />}
                  <span className={`truncate font-semibold ${r.open ? "text-bad" : "text-ink"}`}>{r.name}{r.mine ? " (you)" : ""}</span>
                  {r.commissioner && <span className="shrink-0 text-gold" role="img" aria-label="Commissioner" title="Commissioner"><CrownIcon /></span>}
                  {r.changed === true && <Chip tone="gold">New this season</Chip>}
                </span>
              </th>
              <td className="whitespace-nowrap px-3 py-2">{r.open ? <span className="text-ink-3">–</span> : <GradePair grade={r.grade} recent={r.recentGrade} small />}</td>
              <td className="px-3 py-2 text-right tabular-nums text-ink-2">{r.open ? "–" : num(r.tradesYear, 1)}</td>
              <td className="px-3 py-2 text-right tabular-nums text-ink-2">{r.open ? "–" : num(r.addsYear)}</td>
              <td className="px-3 py-2 text-right tabular-nums text-ink-2">{r.open || r.lineups == null ? "–" : `${Math.round(r.lineups * 100)}%`}</td>
              {extraLabel && <td className="px-3 py-2 text-ink-3">{r.extra ?? ""}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── A league checked from Sleeper ────────────────────────────

function CheckedLeague({ leagueId, book, ownScores, onClose }: {
  leagueId: string;
  book: OwnerBook | null;
  /** The user's own leagues' scores over the last six months, to say where this one would sit. */
  ownScores: readonly number[];
  onClose: () => void;
}) {
  const { state, recheck } = useLeagueCheckFacts(leagueId);
  const read = useMemo<LeagueCheckRead | null>(() => (state?.status === "ready" ? buildLeagueCheck(state.facts) : null), [state]);

  if (!state || state.status === "loading") {
    return (
      <div className="mt-4 rounded-[12px] border border-line bg-ground px-4 py-4" role="status">
        <p className="text-[13px] text-ink-2">Reading this league&apos;s last two seasons from Sleeper: every trade, pickup and lineup. About 15 seconds.</p>
        <Skeleton className="mt-3 h-4 w-2/3" />
        <Skeleton className="mt-2 h-4 w-1/2" />
      </div>
    );
  }
  if (state.status === "failed" || !read) {
    return (
      <div className="mt-4 flex flex-wrap items-center gap-3 rounded-[12px] border border-bad/40 bg-ground px-4 py-3" role="alert">
        <p className="min-w-0 flex-1 text-[13px] text-ink-2">{state.status === "failed" ? state.why : "The league couldn't be read."}</p>
        <Button size="sm" onClick={recheck}>Try again</Button>
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>
    );
  }

  const rank = rankAmong(read.activity?.activity.recent.read?.score, ownScores);
  const known = read.teams.filter((t) => t.ownerId && (book?.owner(t.ownerId)?.teams.length ?? 0) > 0).length;
  const rows: OwnerRow[] = read.teams.map((t) => {
    const mate = t.ownerId ? book?.owner(t.ownerId) ?? null : null;
    const w = t.activity?.overall ?? null;
    return {
      key: String(t.rosterId), name: t.name, avatar: t.avatar, commissioner: t.commissioner, open: t.ownerId == null, changed: t.changed,
      grade: t.grade, recentGrade: t.recentGrade, tradesYear: w?.tradesYear ?? null, addsYear: w?.addsYear ?? null, lineups: w?.lineups ?? null,
      extra: mate && mate.teams.length > 0
        ? <span className="inline-flex items-center gap-1.5">In {mate.teams.length} of your leagues <GradePair grade={mate.grade} recent={mate.recentGrade} small /></span>
        : undefined,
    };
  });

  return (
    <section aria-label={`League check: ${read.name}`} className="mt-4 rounded-[12px] border border-line bg-ground px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <Avatar avatar={read.avatar} name={read.name} size={44} />
        <div className="min-w-0 flex-1 basis-60">
          <h3 className="truncate text-[18px] font-semibold text-ink">{read.name}</h3>
          <p className="text-[12px] text-ink-3">{read.season} · {formatLine(read.format)}</p>
          {read.commissioners.length > 0 && <p className="text-[12px] text-ink-3">Commissioner: {read.commissioners.join(", ")}</p>}
        </div>
        <div className="flex items-center gap-3">
          <GradePair grade={read.activity?.grade ?? null} recent={read.activity?.recentGrade ?? null} />
          <Button size="sm" variant="ghost" onClick={onClose} aria-label={`Close the check of ${read.name}`}>Close</Button>
        </div>
      </div>

      {read.missing.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-[10px] border border-gold/50 px-3 py-2.5" role="status">
          <p className="min-w-0 flex-1 text-[13px] text-ink-2">
            <span className="font-semibold text-gold">Sleeper didn&apos;t send everything:</span> {read.missing.join("; ")}. The grade may read low.
          </p>
          <Button size="sm" onClick={recheck}>Read it again</Button>
        </div>
      )}

      <div className="mt-4 grid gap-x-10 gap-y-5 lg:grid-cols-2">
        <div>
          <Label>The grade</Label>
          <div className="mt-1.5"><GradeParts activity={read.activity} /></div>
          {rank && (
            <p className="mt-1 text-[13px] text-ink-3">
              On the last 6 months it would be the {ordinal(rank.rank)} most active of {rank.of} leagues with yours.
            </p>
          )}
        </div>
        <div>
          <Label>What stands out</Label>
          <SignList signs={read.signs} empty="Nothing stands out either way." />
        </div>
      </div>

      <div className="mt-5">
        <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
          <Label>Owners</Label>
          <span className="text-[12px] text-ink-3">
            Graded on this league alone.{known > 0 ? ` ${known} of them ${known === 1 ? "is" : "are"} in leagues with you.` : ""}
          </span>
        </div>
        <OwnersTable rows={rows} label={`Owners in ${read.name}`} extraLabel={known > 0 ? "You know them" : undefined} />
      </div>

      <p className="mt-3 text-[12px] text-ink-3">
        From Sleeper&apos;s public record: trades and pickups since {monthYear(read.recordFrom)}
        {read.lineupSeason ? `, lineups from the ${read.lineupSeason} season` : ", no finished weeks of lineups yet"}.
        Dues, payouts and what the league chat is like aren&apos;t in it.{" "}
        <button type="button" onClick={recheck} className="font-semibold text-ink-2 underline-offset-2 hover:text-white hover:underline">Read it again</button>
      </p>
    </section>
  );
}

// ── The page ─────────────────────────────────────────────────

export interface LeagueCheckProps {
  leagues: readonly SleeperLeague[];
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  leagueOverviewLoaded: boolean;
  leagueMgmtData: LeagueMgmtData;
  paidBook: PaidBook;
  myUserId: string | null;
  tradeAttempts: readonly TradeAttempt[];
  /** The league open on the tab: one of the user's (its row) or any other (the check). */
  openLeagueId: string | null;
  setOpenLeagueId: (leagueId: string | null) => void;
  setCommitment: (leagueId: string, value: LeagueCommitmentStatus) => void;
}

export default function LeagueCheck({
  leagues, leagueOverviewData, leagueOverviewLoaded, leagueMgmtData, paidBook, myUserId, tradeAttempts, openLeagueId, setOpenLeagueId, setCommitment,
}: LeagueCheckProps) {
  const uid = useAuth().supabaseUser?.id ?? null;
  const { book, ready: bookReady } = useOwnerBook({ uid, leagueOverviewData, players: NO_PLAYERS, values: NO_VALUES, myOwnerId: myUserId, attempts: tradeAttempts });
  const previousOwners = usePreviousOwners(leagues);
  const mine = useMemo(() => new Set(leagues.map((l) => String(l.league_id))), [leagues]);

  const [now] = useState(() => Date.now());
  const rows = useMemo(() => sortStayOrLeave(stayOrLeaveRows({
    leagues, book,
    rosters: (id) => leagueOverviewData[id]?.rosters,
    previousOwners, myOwnerId: myUserId,
    plan: (id) => String(leagueMgmtData[id]?.commitment_status ?? ""),
    runs: (id) => leagueMgmtData[id]?.commissioner === true,
    paidSeasons: (id) => Object.entries(paidBook[id]?.[SELF_OWNER] ?? {}).filter(([, paid]) => paid).map(([season]) => Number(season)),
    awaitingRenewal: (league) => isAwaitingRenewal(league, new Date(now)),
  })), [leagues, book, leagueOverviewData, previousOwners, myUserId, leagueMgmtData, paidBook, now]);
  // The last six months: the one stretch a checked league and the user's own are both read over in full.
  const ownScores = useMemo(() => rows.map((r) => r.recentScore).filter((s): s is number => s != null), [rows]);

  // ── The box ──
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const member = useMemberLeagues(username);
  const checkedId = openLeagueId && !mine.has(openLeagueId) ? openLeagueId : null;

  const check = (leagueId: string) => {
    setProblem(mine.has(leagueId) ? "You're in that league: it's open in the list below." : null);
    setOpenLeagueId(leagueId);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const query = parseLeagueCheckInput(text);
    if (query.kind === "bad") { setProblem(query.why); return; }
    if (query.kind === "league") { setUsername(null); check(query.leagueId); return; }
    setProblem(null);
    setUsername(query.username);
  };

  // ── Stay or leave ──
  const [show, setShow] = useState<"all" | "weigh" | "renewal">("all");
  const weighing = rows.filter((r) => r.concerns.length > 0).length;
  const awaiting = rows.filter((r) => r.awaitingRenewal).length;
  const filter = show === "renewal" && awaiting === 0 ? "all" : show;
  const listed = filter === "weigh" ? rows.filter((r) => r.concerns.length > 0) : filter === "renewal" ? rows.filter((r) => r.awaitingRenewal) : rows;
  const reading = !bookReady || !leagueOverviewLoaded;

  return (
    <div className="space-y-4">
      <section aria-label="Check a league" className="rounded-[14px] border border-line bg-card px-4 py-4 sm:px-5">
        <div className="flex items-center gap-1.5">
          <h2 className="text-[16px] font-semibold text-ink">Check a league</h2>
          <Note label="How a league is checked" heading="Check a league">
            {"Any Sleeper league, whether you're in it or not. It gets the same grade your own leagues carry: trades a team a year (counts most), waiver pickups, and lineups set, over its last two seasons.\n\nIt also says how many teams changed owners since last season, how many have no owner, and which of the owners you already share a league with."}
          </Note>
        </div>
        <form onSubmit={submit} className="mt-3 flex flex-wrap items-center gap-2">
          <input
            type="text"
            aria-label="League id, Sleeper league link or a member's username"
            placeholder="League id, Sleeper league link, or a member's username"
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            className={`${FIELD_CLASS} min-w-0 flex-1 basis-72`}
          />
          <Button type="submit" variant="primary">Check</Button>
        </form>
        {problem && <p className="mt-2 text-[13px] text-ink-2" role="status">{problem}</p>}

        {member && (
          <div className="mt-3" aria-live="polite">
            {member.status === "loading" && <p className="text-[13px] text-ink-3">Looking up {username}&apos;s leagues…</p>}
            {member.status === "failed" && <p className="text-[13px] text-ink-2" role="alert">{member.why}</p>}
            {member.status === "ready" && (
              <>
                <p className="text-[13px] text-ink-3">
                  {member.leagues.length === 0 ? `${member.name} isn't in a dynasty league this season.` : `${member.name}'s dynasty leagues. Pick one to check.`}
                  {member.others > 0 ? ` ${member.others} more ${member.others === 1 ? "isn't" : "aren't"} dynasty.` : ""}
                </p>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {member.leagues.map((l) => (
                    <li key={l.league_id}>
                      <button
                        type="button"
                        aria-pressed={openLeagueId === l.league_id}
                        onClick={() => check(String(l.league_id))}
                        className={`inline-flex min-h-11 items-center gap-2 rounded-[9px] border px-3 text-left text-[13px] sm:min-h-9 ${openLeagueId === l.league_id ? "border-gold text-white" : "border-line-strong text-ink-2 hover:border-ink-3 hover:text-white"}`}
                      >
                        <Avatar avatar={l.avatar} name={l.name} size={20} />
                        <span className="font-semibold">{l.name}</span>
                        <span className="text-[12px] text-ink-3">{l.total_rosters} teams{mine.has(String(l.league_id)) ? " · yours" : ""}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}

        {checkedId && <CheckedLeague key={checkedId} leagueId={checkedId} book={book} ownScores={ownScores} onClose={() => setOpenLeagueId(null)} />}
      </section>

      <section aria-label="Stay or leave">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <h2 className="text-[16px] font-semibold text-ink">Stay or leave</h2>
            <Note label="How stay or leave is read" heading="Stay or leave">
              {"Your leagues, the ones with the most to weigh first. What counts: the league's grade, lineups left unset, teams with no owner, 5 of 12 teams with a new owner, three or more owners graded F, and your own offers left unanswered.\n\nYour team's odds are never part of it, and nothing here says leave: the plan is yours to set.\n\nSet a league to Leaving and, once its season is over and it hasn't renewed, it drops out of the app from March."}
            </Note>
          </div>
          <Segmented
            label="Which leagues"
            value={filter}
            onChange={setShow}
            options={[
              { id: "all" as const, label: `All (${rows.length})` },
              { id: "weigh" as const, label: `Something to weigh (${weighing})` },
              ...(awaiting > 0 ? [{ id: "renewal" as const, label: `Not renewed yet (${awaiting})` }] : []),
            ]}
          />
        </div>
        {reading && <p className="mb-2 text-[12px] text-ink-3" role="status">Reading every league&apos;s owners and trades…</p>}

        <div className="overflow-hidden rounded-[14px] border border-line bg-card">
          {rows.length === 0 && <p className="px-4 py-4 text-[13px] text-ink-3">Connect your Sleeper account to see your leagues.</p>}
          {rows.length > 0 && listed.length === 0 && <p className="px-4 py-4 text-[13px] text-ink-3">Nothing to weigh in any league.</p>}
          {listed.map((row) => (
            <StayRow
              key={row.leagueId}
              row={row}
              open={openLeagueId === row.leagueId}
              onToggle={() => setOpenLeagueId(openLeagueId === row.leagueId ? null : row.leagueId)}
              setCommitment={setCommitment}
              book={book}
              entry={leagueOverviewData[row.leagueId]}
              previous={previousOwners[row.leagueId]}
              myUserId={myUserId}
            />
          ))}
        </div>
      </section>
    </div>
  );
}

function StayRow({ row, open, onToggle, setCommitment, book, entry, previous, myUserId }: {
  row: StayOrLeaveRow;
  open: boolean;
  onToggle: () => void;
  setCommitment: (leagueId: string, value: LeagueCommitmentStatus) => void;
  book: OwnerBook | null;
  entry: LeagueOverviewEntry | undefined;
  previous: Record<string, string | null> | null | undefined;
  myUserId: string | null;
}) {
  const panelId = `stay-${row.leagueId}`;
  const n = row.concerns.length;
  return (
    <div className="border-t border-line first:border-t-0">
      <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 sm:px-5 ${open ? "bg-raised" : ""}`}>
        <button type="button" aria-expanded={open} aria-controls={panelId} onClick={onToggle} className="flex min-h-11 min-w-0 flex-1 basis-56 items-center gap-2 text-left sm:min-h-9">
          <Chevron open={open} />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-[14px] font-semibold text-ink">{row.name}</span>
              {row.runs && <span className="shrink-0 text-gold" role="img" aria-label="You run this league" title="You run this league"><CrownIcon /></span>}
              {row.awaitingRenewal && <Chip tone="gold">Not renewed yet</Chip>}
            </span>
            <span className={`block truncate text-[12px] ${n > 0 ? "text-bad" : "text-ink-3"}`}>
              {weighLine(n)}
              <span className="text-ink-3">{row.plan ? ` · ${PLAN_WORDS[row.plan] ?? row.plan}` : ""}</span>
            </span>
          </span>
        </button>
        <GradePair grade={row.activity?.grade ?? null} recent={row.activity?.recentGrade ?? null} />
        <select
          aria-label={`Your plan for ${row.name}`}
          value={row.plan}
          onChange={(e) => setCommitment(row.leagueId, e.target.value as LeagueCommitmentStatus)}
          className={`${FIELD_CLASS} w-40`}
        >
          <option value="">Plan not set</option>
          <option value="staying">Staying</option>
          <option value="on_fence">On the fence</option>
          <option value="leaving">Leaving</option>
        </select>
      </div>
      {open && (
        <div id={panelId} className="border-t border-line bg-ground px-4 py-4 sm:px-5">
          <StayPanel row={row} book={book} entry={entry} previous={previous} myUserId={myUserId} />
        </div>
      )}
    </div>
  );
}

function StayPanel({ row, book, entry, previous, myUserId }: {
  row: StayOrLeaveRow;
  book: OwnerBook | null;
  entry: LeagueOverviewEntry | undefined;
  previous: Record<string, string | null> | null | undefined;
  myUserId: string | null;
}) {
  const owners: OwnerRow[] = (entry?.rosters ?? []).map((r) => {
    const ownerId = r.owner_id ?? null;
    const isMine = !!myUserId && (ownerId === myUserId || (r.co_owners ?? []).includes(myUserId));
    const read = ownerId ? book?.owner(ownerId) ?? null : null;
    const before = previous?.[String(r.roster_id)];
    const w = read?.activity.overall ?? null;
    return {
      key: String(r.roster_id), name: ownerId ? entry?.userMap?.[ownerId] ?? `Team ${r.roster_id}` : "No owner", open: ownerId == null, mine: isMine,
      changed: !previous || before === undefined || ownerId == null ? null : before !== ownerId && !(before != null && (r.co_owners ?? []).includes(before)),
      grade: read?.grade ?? null, recentGrade: read?.recentGrade ?? null,
      tradesYear: w?.tradesYear ?? null, addsYear: w?.addsYear ?? null, lineups: w?.lineups ?? null,
      extra: !isMine && read && read.teams.length > 1 ? `${read.teams.length} leagues with you` : undefined,
    };
  });
  const facts = [
    `${row.teamCount} teams`,
    row.changedHands == null ? (previous === undefined ? "reading last season's owners…" : "first season on record") : `${row.changedHands} with a new owner since last season`,
    row.offers.settled > 0 ? `${row.offers.answered} of your ${row.offers.settled} offers answered` : "no settled offers of yours on record yet",
    ...(ownTradesLine(row.mine) ? [ownTradesLine(row.mine) as string] : []),
  ];
  return (
    <div className="space-y-5">
      <div className="grid gap-x-10 gap-y-5 lg:grid-cols-2">
        <div>
          <Label>To weigh</Label>
          <SignList signs={row.concerns.map((text) => ({ tone: "bad" as const, text }))} empty="Nothing stands out." />
        </div>
        <div>
          <Label>On the other side</Label>
          <SignList signs={row.holds.map((text) => ({ tone: "good" as const, text }))} empty="Nothing noted." />
        </div>
      </div>
      <div>
        <Label>The grade</Label>
        <div className="mt-1.5"><GradeParts activity={row.activity} /></div>
        <p className="mt-1 text-[12px] text-ink-3">{facts.join(" · ")}. Your team&apos;s odds aren&apos;t counted.</p>
      </div>
      <div>
        <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
          <Label>Owners</Label>
          <span className="text-[12px] text-ink-3">One grade an owner, across every league you share with them.</span>
        </div>
        <OwnersTable rows={owners} label={`Owners in ${row.name}`} extraLabel="Shared" />
      </div>
    </div>
  );
}
