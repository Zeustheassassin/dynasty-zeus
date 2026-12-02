"use client";
// ============================================================
// Trade Hub → Owners (stage 22 of the 2026-11-30 Finder rework plan): every
// other owner in the selected league, read from the league's trades, the
// user's offer log and the asks the user notes by hand. See
// lib/helpers/owners/ownerBook.ts for what each number is and how it was
// checked (scripts/model/fit-owners.ts).
// ============================================================
import { useCallback, useMemo, useState } from "react";
import { Card } from "../ui/Card";
import { DirectionBadge } from "../shared/DirectionCard";
import { ActivityGradeChip as GradeChip } from "../shared/ActivityGradeChip";
import { useAuth } from "../../lib/AuthContext";
import { useLeague } from "../../lib/LeagueContext";
import { useMyRoster } from "../../lib/RosterContext";
import { usePlayers } from "../../lib/PlayersContext";
import { useValues } from "../../lib/ValuesContext";
import { useOwnerAsks, useOwnerBook } from "../../hooks/useOwnerBook";
import { OWNER_MODEL } from "../../lib/helpers/owners/ownerModel";
import type { OwnerAsk, OwnerAskKind, OwnerBook, TeamOwnerRead } from "../../lib/helpers/owners/ownerBook";
import type { TeamDirection } from "../../lib/helpers/direction/teamDirection";
import type { LeagueOverviewEntry, SleeperPlayer, TradeAttempt } from "../../lib/types";

interface OwnersTabProps {
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  allTradeAttempts: TradeAttempt[];
  /** The hand-noted asks, when the Trade Hub holds them (so a tap on a Finder card shows here at once). Absent:
   *  the tab reads and saves them itself. */
  asks?: ReturnType<typeof useOwnerAsks>;
}

const DAY = 86_400_000;
const POSITIONS = ["QB", "RB", "WR", "TE"];
/** A quiet owner's whole top reads as hard to pry; past this many it says so instead of listing them. */
const ALMOST_ALL = 12;

const pct = (x: number) => `${x < 0.095 ? (x * 100).toFixed(1) : Math.round(x * 100)}%`;
const oneDec = (x: number) => x.toFixed(1);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const daysLeft = (until: number) => Math.max(0, Math.ceil((until - Date.now()) / DAY));

function nameOf(players: Record<string, SleeperPlayer>, id: string): string {
  const p = players[id];
  return p ? (p.full_name || `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || id) : id;
}

function askText(a: OwnerAsk, players: Record<string, SleeperPlayer>): string {
  const who = a.kind === "position" ? a.ref : players[a.ref] ? nameOf(players, a.ref) : a.ref;
  if (a.kind === "move") return `Will move ${who}`;
  if (a.kind === "position") return `Wants a ${who}`;
  return `Asked about ${who}${a.position ? ` (${a.position})` : ""}`;
}

function countsText(counts: Record<string, number>): string {
  const parts = POSITIONS.filter((p) => counts[p]).map((p) => `${p} ${counts[p]}`);
  return parts.length ? parts.join(", ") : "none";
}

function LeagueHeader({ book, leagueId }: { book: OwnerBook; leagueId: string }) {
  const a = book.league(leagueId);
  if (!a) return null;
  return (
    <Card padding="sm" className="mb-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="font-semibold text-slate-100">League activity</span>
        <GradeChip grade={a.grade} title="Trades a team a year at this season's pace, against the leagues the app follows" />
        <span className="text-slate-300">
          {a.tradesPerTeamYear != null ? `${oneDec(a.tradesPerTeamYear)} trades a team a year` : "too early to grade"}
          {" · "}{a.trades} trades this season · {a.activeTeams} of {a.teams} teams have traded
        </span>
      </div>
    </Card>
  );
}

interface AddAskProps {
  team: TeamOwnerRead;
  myPlayers: readonly string[];
  hisPlayers: readonly string[];
  players: Record<string, SleeperPlayer>;
  values: Record<string, number>;
  onAdd: (kind: OwnerAskKind, ref: string) => void;
}

function AddAsk({ team, myPlayers, hisPlayers, players, values, onAdd }: AddAskProps) {
  const [kind, setKind] = useState<OwnerAskKind>("asked");
  const [ref, setRef] = useState("");
  const options = useMemo(() => {
    if (kind === "position") return POSITIONS.map((p) => ({ id: p, label: p }));
    const pool = kind === "asked" ? myPlayers : hisPlayers;
    return pool.filter((id) => POSITIONS.includes(players[id]?.position ?? ""))
      .sort((a, b) => Number(values[b] ?? 0) - Number(values[a] ?? 0))
      .map((id) => ({ id, label: `${nameOf(players, id)} (${players[id]?.position ?? ""})` }));
  }, [kind, myPlayers, hisPlayers, players, values]);
  return (
    <div className="flex flex-wrap items-center gap-2 mt-2">
      <label className="sr-only" htmlFor={`ask-kind-${team.rosterId}`}>Kind of ask</label>
      <select
        id={`ask-kind-${team.rosterId}`}
        value={kind}
        onChange={(e) => { setKind(e.target.value as OwnerAskKind); setRef(""); }}
        className="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100"
      >
        <option value="asked">He asked about one of mine</option>
        <option value="move">He’ll move one of his</option>
        <option value="position">He wants a position</option>
      </select>
      <label className="sr-only" htmlFor={`ask-ref-${team.rosterId}`}>Which</label>
      <select
        id={`ask-ref-${team.rosterId}`}
        value={ref}
        onChange={(e) => setRef(e.target.value)}
        className="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100 max-w-[14rem]"
      >
        <option value="">Choose…</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
      <button
        type="button"
        disabled={!ref}
        onClick={() => { onAdd(kind, ref); setRef(""); }}
        className="px-2.5 py-1 rounded bg-blue-600 text-white text-xs font-semibold disabled:opacity-40"
      >
        Save ask
      </button>
      <span className="text-[11px] text-slate-500">
        Kept {kind === "move" ? OWNER_MODEL.asks.moveDays : OWNER_MODEL.asks.positionDays} days, or until it’s settled.
      </span>
    </div>
  );
}

interface OwnerCardProps {
  team: TeamOwnerRead;
  book: OwnerBook;
  direction: TeamDirection | null;
  players: Record<string, SleeperPlayer>;
  values: Record<string, number>;
  myPlayers: readonly string[];
  hisPlayers: readonly string[];
  onAddAsk: (kind: OwnerAskKind, ref: string) => void;
  onRemoveAsk: (kind: OwnerAskKind, ref: string) => void;
}

function OwnerCard({ team, book, direction, players, values, myPlayers, hisPlayers, onAddAsk, onRemoveAsk }: OwnerCardProps) {
  const [open, setOpen] = useState(false);
  const owner = team.ownerId ? book.owner(team.ownerId) : null;
  const w = team.withUser;
  const all = owner?.withUser;
  const likely = [...team.players.values()].filter((m) => !m.hard).sort((a, b) => b.value - a.value).slice(0, 20)
    .sort((a, b) => b.chance - a.chance).slice(0, 5);
  const shown = team.hardToPry.slice(0, 6);
  const otherLeagues = owner ? owner.teams.length - 1 : 0;
  return (
    <Card padding="sm" className="mb-2">
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full text-left" aria-expanded={open}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-semibold text-slate-100">{team.name}</span>
          {direction && <DirectionBadge direction={direction} />}
          <GradeChip grade={team.grade} title={team.tradesYear != null ? `${oneDec(team.tradesYear)} trades a year at this season's pace` : undefined} />
          <span className="text-xs text-slate-300">{oneDec(team.appetite)}× a typical owner</span>
          <span className="ml-auto text-[11px] text-slate-500">{open ? "Less" : "More"}</span>
        </div>
        <div className="text-xs text-slate-400 mt-1">
          ~{oneDec(team.expected60)} trades expected in the next 60 days
          {" · "}lately {team.lately.label}{team.lately.trades ? ` (${plural(team.lately.picksIn, "pick")} in, ${team.lately.picksOut} out, ${plural(team.lately.trades, "trade")} in 120 days)` : ""}
          {direction ? ` · odds read: ${direction.likely}` : ""}
        </div>
      </button>

      <div className="mt-2 text-xs">
        <span className="text-slate-400">Hard to pry: </span>
        {team.hardToPry.length >= ALMOST_ALL ? (
          <span className="text-slate-200">almost his whole top {OWNER_MODEL.hard.top} (he rarely trades)</span>
        ) : shown.length ? (
          <span className="text-slate-200">
            {shown.map((m) => nameOf(players, m.id)).join(", ")}
            {team.hardToPry.length > shown.length ? ` +${team.hardToPry.length - shown.length}` : ""}
          </span>
        ) : <span className="text-slate-500">{team.players.size ? "nobody stands out" : "no read"}</span>}
      </div>

      {team.asks.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {team.asks.map((a) => (
            <li key={`${a.kind}|${a.ref}`} className="inline-flex items-center gap-1 rounded-full border border-violet-500/40 bg-violet-500/10 px-2 py-0.5 text-[11px] text-violet-200">
              {askText(a, players)}
              <span className="text-violet-300/70">· {a.source === "offer" ? "his offer" : "your note"} · {daysLeft(a.until)}d</span>
              {a.source === "note" && (
                <button type="button" onClick={() => onRemoveAsk(a.kind, a.ref)} className="ml-0.5 text-violet-300 hover:text-white" aria-label={`Remove: ${askText(a, players)}`}>×</button>
              )}
            </li>
          ))}
        </ul>
      )}

      {open && (
        <div className="mt-3 space-y-2 text-xs text-slate-300 border-t border-slate-800 pt-2">
          <div>
            <span className="text-slate-400">With you here: </span>
            {w.sent || w.received
              ? <>you sent {w.sent} ({w.accepted} yes, {w.countered} countered, {w.declined} no, {w.silent} no reply{w.pending ? `, ${w.pending} open` : ""}) · he sent {w.received} (you took {w.receivedAccepted})</>
              : "nothing logged"}
            {all && otherLeagues > 0 && (all.sent !== w.sent || all.received !== w.received) && (
              <> · across your {owner!.teams.length} leagues together: you sent {all.sent} ({all.accepted} yes), he sent {all.received}</>
            )}
          </div>
          <div title="From the league's completed trades (Sleeper's own record of who proposed), not the offer log.">
            <span className="text-slate-400">Trades done with you: </span>
            {team.deals.anywhere
              ? <>{team.deals.here} here{team.deals.anywhere !== team.deals.here ? `, ${team.deals.anywhere} across your leagues together` : ""} · he proposed {team.deals.proposedByHim} of {team.deals.anywhere}</>
              : "none on record"}
          </div>
          <div>
            <span className="text-slate-400">This season: </span>
            {team.habits.trades
              ? <>{team.habits.trades} trades, proposed {team.habits.proposed} · bought {countsText(team.habits.positionsIn)} · sold {countsText(team.habits.positionsOut)} · picks {team.habits.picksIn} in, {team.habits.picksOut} out
                {team.habits.ageIn != null && <> · ages in {oneDec(team.habits.ageIn)}{team.habits.ageOut != null ? `, out ${oneDec(team.habits.ageOut)}` : ""}</>}
                {(team.habits.consolidated || team.habits.split) ? <> · {team.habits.consolidated} consolidations, {team.habits.split} splits</> : null}</>
              : "no trades"}
            {owner && owner.teams.length > 1 && owner.grade && <> · <GradeChip grade={owner.grade} title="Across his leagues with you" /> across {owner.teams.length} leagues with you</>}
          </div>
          {likely.length > 0 && (
            <div>
              <span className="text-slate-400">Most likely to move (60 days): </span>
              {likely.map((m) => `${nameOf(players, m.id)} ${pct(m.chance)}${m.askedToMove ? " (offered)" : ""}`).join(", ")}
            </div>
          )}
          {owner && owner.guys.length > 0 && (
            <div>
              <span className="text-slate-400">On several of his rosters: </span>
              {owner.guys.slice(0, 6).map((g) => `${nameOf(players, g.id)} (${g.count})`).join(", ")}
            </div>
          )}
          {team.minesHeHolds.length > 0 && (
            <div>
              <span className="text-slate-400">Yours he holds elsewhere: </span>
              {team.minesHeHolds.slice(0, 5).map((g) => `${nameOf(players, g.id)} (${g.held} of ${g.of})`).join(", ")}
            </div>
          )}
          <AddAsk team={team} myPlayers={myPlayers} hisPlayers={hisPlayers} players={players} values={values} onAdd={onAddAsk} />
        </div>
      )}
    </Card>
  );
}

export function OwnersTab({ leagueOverviewData, allTradeAttempts, asks }: OwnersTabProps) {
  const { supabaseUser } = useAuth();
  const { selectedLeague, rosters } = useLeague();
  const { myRoster } = useMyRoster();
  const players = usePlayers();
  const { rawFcValues, leagueAdjustedFcValues, selectedLeagueDirections } = useValues();
  const values = Object.keys(rawFcValues).length ? rawFcValues : leagueAdjustedFcValues;
  const leagueId = selectedLeague?.league_id ? String(selectedLeague.league_id) : null;
  const uid = supabaseUser?.id ?? null;
  const ownAsks = useOwnerAsks(asks ? null : uid);
  const { notes, addAsk, removeAsk } = asks ?? ownAsks;
  const odds = useCallback((lid: string, rid: number) => (
    lid === leagueId ? selectedLeagueDirections?.teams.get(rid)?.playoffOdds ?? null : null
  ), [leagueId, selectedLeagueDirections]);
  const detail = useMemo(() => (leagueId ? [leagueId] : []), [leagueId]);
  const { book, ready, error } = useOwnerBook({
    uid, leagueOverviewData, players, values, myOwnerId: myRoster?.owner_id ?? null,
    attempts: allTradeAttempts, notes, odds, detailLeagueIds: detail,
  });

  if (!leagueId) return <p className="text-sm text-slate-400">Pick a league to see its owners.</p>;
  if (!uid) return <p className="text-sm text-slate-400">Sign in to read the league’s trades.</p>;
  if (error) return <p className="text-sm text-red-400">{error}</p>;
  if (!ready || !book) return <p className="text-sm text-slate-400">Reading the league’s trades…</p>;
  if (!leagueOverviewData[leagueId]) return <p className="text-sm text-slate-400">This league’s rosters haven’t loaded yet.</p>;

  const teams = rosters.map((r) => book.team(leagueId, Number(r.roster_id))).filter((t): t is TeamOwnerRead => !!t && !t.mine)
    .sort((a, b) => b.expected60 - a.expected60);
  const myPlayers = (myRoster?.players ?? []).map(String);

  return (
    <div>
      <LeagueHeader book={book} leagueId={leagueId} />
      {teams.map((t) => (
        <OwnerCard
          key={t.rosterId}
          team={t}
          book={book}
          direction={selectedLeagueDirections?.teams.get(t.rosterId) ?? null}
          players={players}
          values={values}
          myPlayers={myPlayers}
          hisPlayers={(rosters.find((r) => Number(r.roster_id) === t.rosterId)?.players ?? []).map(String)}
          onAddAsk={(kind, ref) => addAsk(leagueId, t.rosterId, kind, ref)}
          onRemoveAsk={(kind, ref) => removeAsk(leagueId, t.rosterId, kind, ref)}
        />
      ))}
      <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
        Read from the league’s completed trades{book.dataFrom ? ` since ${new Date(book.dataFrom).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}, your offer log and your notes.
        {" "}Appetite: how often he trades next to a typical owner in his leagues, from his trades here, in his other leagues and the league’s pace.
        {" "}Hard to pry: his most valuable players with well under the chance of being traded that a player of the same value has
        (about 6 a team; this season they moved about half as often, 2% against 4–5% for the rest of a team’s top 15 in 60 days).
        {" "}Neither appetite nor hard to pry tells a yes from a no on your offers: what does is who gets the best piece, the shape of the offer, how big the piece you ask for is, and whether he has traded with you before (the Calculator’s “Chance he says yes”).
        {" "}A player an owner offered you moved {OWNER_MODEL.asks.moveLift}× as often as expected; an owner who asked for a position traded for one within 45 days 53% of the time (33% before he asked).
        {" "}“Lately” is shown, not used: when it disagreed with the odds, the odds were right 70% of the time.
      </p>
    </div>
  );
}
