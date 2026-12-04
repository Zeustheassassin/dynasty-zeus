"use client";
// Owners on the one-league page (site revamp R5; the Trade screen's Owners tab moved here). One row per other owner:
// direction, record, grade, dues (in a league the user runs) and what they want. A row opens downward to why the
// grade is what it is, what they want (asks the user notes by hand, and the players they are least and most likely
// to move), the offers between them and the user, the Finder's best offers for them inline (OwnerOffers.tsx) with a
// way into the Finder for the full cards, and their roster.
//
// The grade is Grades v2 (site revamp R7, lib/helpers/owners/grades.ts): one grade across every league the user
// shares with the owner (G-6), overall and for the last six months, from trades (which count most), lineups set,
// waiver moves and answers to the user's offers. Dues and how their trades turned out are shown apart from it.
import { useMemo, useState, type ReactNode } from "react";
import { GradePair } from "../../ui/GradeBadge";
import { Avatar } from "../../ui/Media";
import Note from "../../ui/Note";
import { Chip, Chevron, Label, Quiet, SubRow } from "./Bars";
import OwnerOffers, { type OwnerOffersArgs } from "./OwnerOffers";
import { OWNER_MODEL } from "../../../lib/helpers/owners/ownerModel";
import type { GradeWindows, OwnerAsk, OwnerAskKind, OwnerBook, TeamOwnerRead } from "../../../lib/helpers/owners/ownerBook";
import { GRADE_MODEL, type GradePartKey } from "../../../lib/helpers/owners/grades";
import type { ResultsRecord } from "../../../lib/helpers/owners/tradeResults";
import { NEED_KEYS, NEED_LABEL, isPickRef, type NeedKey } from "../../../lib/helpers/owners/ownerWants";
import type { LeagueTeamWants } from "../../../hooks/useLeagueWants";
import type { TeamDirection } from "../../../lib/helpers/direction/teamDirection";
import type { SleeperPlayer } from "../../../lib/types";

const DAY = 86_400_000;
const POSITIONS = ["QB", "RB", "WR", "TE"];
/** A quiet owner's whole top reads as hard to pry; past this many it says so instead of listing them. */
const ALMOST_ALL = 12;

const oneDec = (x: number) => x.toFixed(1);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const pct = (x: number) => `${x < 0.095 ? (x * 100).toFixed(1) : Math.round(x * 100)}%`;
const daysLeft = (until: number, now: number) => Math.max(0, Math.ceil((until - now) / DAY));

function nameOf(players: Record<string, SleeperPlayer>, id: string): string {
  const p = players[id];
  return p ? (p.full_name || `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || id) : id;
}

export function askText(a: Pick<OwnerAsk, "kind" | "ref" | "position">, players: Record<string, SleeperPlayer>): string {
  const who = a.kind === "position" ? a.ref : players[a.ref] ? nameOf(players, a.ref) : a.ref;
  if (a.kind === "move") return `Will move ${who}`;
  if (a.kind === "position") return `Wants a ${who}`;
  return `Asked about ${who}${a.position ? ` (${a.position})` : ""}`;
}

/** The dues mark for one owner in a league the user runs. */
export interface DuesMark {
  owes: boolean;
  /** "Owes 2026" / "Paid through 2028" / "Paid 2026". */
  text: string;
}

export interface OwnerLine {
  team: TeamOwnerRead;
  avatar: string | null;
  record: string;
  direction: TeamDirection | null;
  dues: DuesMark | null;
  /** Their roster ids (players) for the ask form. */
  players: readonly string[];
  /** The owner's Sleeper id (a need and a block entry are the owner's, not the roster's). */
  ownerId: string | null;
  /** The picks they hold, for the trade block: its ref and how it reads. */
  picks: ReadonlyArray<{ ref: string; label: string }>;
  /** What they want and have put up, from the notes (site revamp R8); null = nothing noted. */
  wants: LeagueTeamWants | null;
}

/** What the notes say about one owner, short enough for the row. */
export function wantsLine(line: Pick<OwnerLine, "wants" | "team">, players: Record<string, SleeperPlayer>): string {
  const parts: string[] = [];
  for (const n of line.wants?.needs ?? []) parts.push(n.need ? NEED_LABEL[n.need] : n.text);
  for (const a of line.team.asks) parts.push(askText(a, players));
  const up = line.wants?.block.length ?? 0;
  if (up) parts.push(`${up} on the block`);
  return parts.join(" · ");
}

export function ownersSummary(lines: readonly OwnerLine[], runs: boolean): string {
  const parts = [plural(lines.length, "owner")];
  const owe = lines.filter((l) => l.dues?.owes).length;
  if (runs) parts.push(owe ? `${owe} owe${owe === 1 ? "s" : ""} dues` : "nobody owes dues");
  const asking = lines.filter((l) => l.team.asks.length > 0 || (l.wants?.needs.length ?? 0) > 0).length;
  if (asking) parts.push(`${asking} with asks noted`);
  const up = lines.reduce((s, l) => s + (l.wants?.block.length ?? 0), 0);
  if (up) parts.push(`${up} on the block`);
  return parts.join(" · ");
}

interface AsksApi {
  add: (rosterId: number, kind: OwnerAskKind, ref: string) => void;
  remove: (rosterId: number, kind: OwnerAskKind, ref: string) => void;
}

/** Needs and the trade block (site revamp R8). Every call names the owner the note is for. */
export interface WantsApi {
  /** Notes a one-tap need, or free text (`need` null); `on` false takes it off. */
  setNeed: (rosterId: number, ownerId: string, need: NeedKey | null, on: boolean, text?: string) => void;
  /** Puts a piece on the block, takes it off (`on` false), or changes its asking note (`oldNote` = the note it has). */
  setBlock: (rosterId: number, ownerId: string, ref: string, on: boolean, note?: string, oldNote?: string | null) => void;
}

const chipButton = (on: boolean) => `inline-flex h-9 items-center rounded-full border px-3 text-[12px] font-medium sm:h-7 ${on
  ? "border-gold bg-gold/[.12] text-gold" : "border-line-strong text-ink-2 hover:bg-raised"}`;

/** One-tap needs, free text, and the trade block for one owner. */
function WantsEditor({ line, players, values, api, now }: {
  line: OwnerLine;
  players: Record<string, SleeperPlayer>;
  values: Record<string, number>;
  api: WantsApi;
  now: number;
}) {
  const [text, setText] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [price, setPrice] = useState("");
  const ownerId = line.ownerId;
  if (!ownerId) return <p className="mt-3 text-ink-3">This team has no owner to note anything for.</p>;
  const rosterId = line.team.rosterId;
  const open = line.wants?.needs ?? [];
  const has = (need: NeedKey) => open.find((n) => n.need === need) ?? null;
  const block = line.wants?.block ?? [];
  const onBlock = (ref: string) => block.find((b) => b.ref === ref) ?? null;
  const nameOfRef = (ref: string) => (isPickRef(ref) ? line.picks.find((p) => p.ref === ref)?.label ?? ref.slice(5) : nameOf(players, ref));
  const roster = [...line.players].filter((id) => POSITIONS.includes(players[id]?.position ?? ""))
    .sort((a, b) => Number(values[b] ?? 0) - Number(values[a] ?? 0));
  const shownPlayers = showAll ? roster : roster.slice(0, 14);
  const field = "h-11 min-w-0 flex-1 rounded-[9px] border border-line-strong bg-card px-2.5 text-[13px] text-ink sm:h-[34px]";
  return (
    <div>
      <Label>Looking for</Label>
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={`What ${line.team.name} is looking for`}>
        {NEED_KEYS.map((need) => {
          const note = has(need);
          return (
            <button
              key={need} type="button" aria-pressed={!!note}
              title={note ? `Noted: ${daysLeft(Date.parse(note.expires), now)} days left, or until they get one. Tap to take it off.` : undefined}
              onClick={() => api.setNeed(rosterId, ownerId, need, !note)}
              className={chipButton(!!note)}
            >
              {NEED_LABEL[need]}
            </button>
          );
        })}
      </div>
      {open.filter((n) => !n.need).length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {open.filter((n) => !n.need).map((n) => (
            <li key={n.text}>
              <Chip>
                {n.text}
                <span className="text-ink-3">· {daysLeft(Date.parse(n.expires), now)}d</span>
                <button type="button" onClick={() => api.setNeed(rosterId, ownerId, null, false, n.text)} className="-mr-1 grid size-6 place-items-center text-ink-3 hover:text-white" aria-label={`Remove: ${n.text}`}>×</button>
              </Chip>
            </li>
          ))}
        </ul>
      )}
      <form className="mt-2 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { api.setNeed(rosterId, ownerId, null, true, text); setText(""); } }}>
        <label className="sr-only" htmlFor={`need-text-${rosterId}`}>Anything else they said</label>
        <input id={`need-text-${rosterId}`} value={text} onChange={(e) => setText(e.target.value)} maxLength={140} placeholder="Anything else they said" className={field} />
        <button type="submit" disabled={!text.trim()} className="h-11 shrink-0 rounded-[9px] border border-dashed border-gold/70 px-3.5 text-[13px] font-semibold text-gold disabled:opacity-40 sm:h-[34px]">+ Add</button>
      </form>
      <p className="mt-1.5 text-[12px] text-ink-3">A level is league-wide: in a 12-team league a WR2 is one of the league&apos;s receivers 13 to 24. Kept 45 days, or until they get one. Offers that fit rank higher in the Finder.</p>

      <div className="mt-4 flex items-center gap-1">
        <Label>On the block</Label>
        <Note label="What the block does" heading="On the block">Tap a player or pick they have said they will sell. It stays until the league&apos;s trade deadline (with none, until the playoffs end) or until it leaves their roster, and starts over when the league renews. Offers that ask for it rank higher; the price is not lowered and not raised.</Note>
      </div>
      {block.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {block.map((b) => (
            <li key={b.ref}>
              <Chip>
                {nameOfRef(b.ref)}
                {b.note && <span className="text-ink-3">· {b.note}</span>}
                <button type="button" onClick={() => { setNoteFor(noteFor === b.ref ? null : b.ref); setPrice(b.note); }} className="text-[12px] text-ink-3 underline decoration-dotted hover:text-white">{b.note ? "edit" : "+ asking"}</button>
                <button type="button" onClick={() => api.setBlock(rosterId, ownerId, b.ref, false, b.note)} className="-mr-1 grid size-6 place-items-center text-ink-3 hover:text-white" aria-label={`Take ${nameOfRef(b.ref)} off the block`}>×</button>
              </Chip>
            </li>
          ))}
        </ul>
      )}
      {noteFor && onBlock(noteFor) && (
        <form className="mt-2 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); const b = onBlock(noteFor); if (b) api.setBlock(rosterId, ownerId, b.ref, true, price, b.note); setNoteFor(null); }}>
          <label className="sr-only" htmlFor={`block-note-${rosterId}`}>What they are asking for {nameOfRef(noteFor)}</label>
          <input id={`block-note-${rosterId}`} value={price} onChange={(e) => setPrice(e.target.value)} maxLength={140} placeholder={`Asking for ${nameOfRef(noteFor)} (optional)`} className={field} />
          <button type="submit" className="h-11 shrink-0 rounded-[9px] border border-line-strong px-3.5 text-[13px] font-semibold text-ink sm:h-[34px]">Save</button>
        </form>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={`${line.team.name}'s players and picks: tap to put one on the block`}>
        {shownPlayers.map((id) => (
          <button key={id} type="button" aria-pressed={!!onBlock(id)} onClick={() => api.setBlock(rosterId, ownerId, id, !onBlock(id), "", onBlock(id)?.note ?? null)} className={chipButton(!!onBlock(id))}>
            {nameOf(players, id)}<span className="ml-1 text-ink-3">{players[id]?.position}</span>
          </button>
        ))}
        {(showAll ? line.picks : line.picks.slice(0, 4)).map((p) => (
          <button key={p.ref} type="button" aria-pressed={!!onBlock(p.ref)} onClick={() => api.setBlock(rosterId, ownerId, p.ref, !onBlock(p.ref), "", onBlock(p.ref)?.note ?? null)} className={chipButton(!!onBlock(p.ref))}>
            {p.label}
          </button>
        ))}
        {(roster.length > 14 || line.picks.length > 4) && (
          <button type="button" onClick={() => setShowAll(!showAll)} className="inline-flex h-9 items-center px-2 text-[12px] font-medium text-ink-3 underline decoration-dotted hover:text-white sm:h-7">
            {showAll ? "Fewer" : `All ${roster.length} players and ${line.picks.length} picks`}
          </button>
        )}
      </div>
    </div>
  );
}

function AddAsk({ rosterId, myPlayers, theirPlayers, players, values, onAdd }: {
  rosterId: number;
  myPlayers: readonly string[];
  theirPlayers: readonly string[];
  players: Record<string, SleeperPlayer>;
  values: Record<string, number>;
  onAdd: (kind: OwnerAskKind, ref: string) => void;
}) {
  const [kind, setKind] = useState<OwnerAskKind>("asked");
  const [ref, setRef] = useState("");
  const options = useMemo(() => {
    if (kind === "position") return POSITIONS.map((p) => ({ id: p, label: p }));
    const pool = kind === "asked" ? myPlayers : theirPlayers;
    return pool.filter((id) => POSITIONS.includes(players[id]?.position ?? ""))
      .sort((a, b) => Number(values[b] ?? 0) - Number(values[a] ?? 0))
      .map((id) => ({ id, label: `${nameOf(players, id)} (${players[id]?.position ?? ""})` }));
  }, [kind, myPlayers, theirPlayers, players, values]);
  const field = "h-11 rounded-[9px] border border-line-strong bg-card px-2.5 text-[13px] text-ink sm:h-[34px]";
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={`ask-kind-${rosterId}`}>Kind of ask</label>
      <select id={`ask-kind-${rosterId}`} value={kind} onChange={(e) => { setKind(e.target.value as OwnerAskKind); setRef(""); }} className={field}>
        <option value="asked">They asked about one of mine</option>
        <option value="move">They&apos;ll move one of theirs</option>
        <option value="position">They want a position</option>
      </select>
      <label className="sr-only" htmlFor={`ask-ref-${rosterId}`}>Which</label>
      <select id={`ask-ref-${rosterId}`} value={ref} onChange={(e) => setRef(e.target.value)} className={`${field} max-w-[16rem]`}>
        <option value="">Choose…</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
      <button
        type="button"
        disabled={!ref}
        onClick={() => { onAdd(kind, ref); setRef(""); }}
        className="h-11 rounded-[9px] border border-dashed border-gold/70 px-3.5 text-[13px] font-semibold text-gold disabled:opacity-40 sm:h-[34px]"
      >
        + Add the ask
      </button>
      <span className="text-[12px] text-ink-3">
        Kept {kind === "move" ? OWNER_MODEL.asks.moveDays : OWNER_MODEL.asks.positionDays} days, or until it&apos;s settled.
      </span>
    </div>
  );
}

function Card({ title, children, wide = false }: { title: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`flex min-w-0 flex-col rounded-[14px] border border-line bg-card p-4 ${wide ? "lg:col-span-3" : ""}`}>
      <Label>{title}</Label>
      <div className="mt-2 text-[13px] text-ink-2">{children}</div>
    </div>
  );
}

function Part({ label, detail, right }: { label: string; detail: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 border-t border-line py-2.5 first:border-t-0">
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-ink">{label}</span>
        <span className="block text-[12px] text-ink-3">{detail}</span>
      </span>
      {right}
    </div>
  );
}

const PART_LABEL: Record<GradePartKey, string> = { trades: "Trades", lineups: "Lineups set", waivers: "Waiver moves", answers: "Answers to your offers" };
const PART_ORDER: readonly GradePartKey[] = ["trades", "lineups", "waivers", "answers"];
const shortDate = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
/** A calendar day written as a date ("2026-12-01"), not shifted by the reader's time zone. */
const shortDay = (iso: string) => new Date(Date.parse(iso)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** What stands behind one part of the grade, in words. */
export function partDetail(key: GradePartKey, a: GradeWindows): string {
  const w = a.overall;
  if (key === "trades") return w.tradesYear != null ? `${oneDec(w.tradesYear)} a year · ${plural(w.trades, "trade")} on record` : "Too little on record to say";
  if (key === "waivers") return w.addsYear != null ? `${plural(Math.round(w.addsYear), "add")} a year · ${w.adds} on record` : "Not read yet";
  if (key === "lineups") {
    if (w.lineups == null) return w.weeks ? `${plural(w.weeks, "week")} read so far (needs ${GRADE_MODEL.minLineupWeeks})` : "No finished weeks read yet";
    return w.weeksSet === w.weeks ? `Set all ${w.weeks} weeks` : `Set ${w.weeksSet} of ${w.weeks} weeks`;
  }
  const since = shortDay(GRADE_MODEL.answersFrom);
  if (w.answers == null) return `${w.offers} of your offers settled since ${since} (needs ${GRADE_MODEL.minAnswers})`;
  return `Answered ${w.answered} of ${w.offers} of your offers since ${since}`;
}

/** How their trades turned out, in one line. */
export function resultsText(r: ResultsRecord): string {
  if (!r.graded) return `No trades ${GRADE_MODEL.tradeResult.minDays}+ days old to grade yet`;
  return `Ahead in ${r.ahead}, even in ${r.even}, behind in ${r.behind} of ${plural(r.graded, "trade")} ${GRADE_MODEL.tradeResult.minDays}+ days old`;
}

function GradeParts({ activity }: { activity: GradeWindows }) {
  const overall = activity.overall.read, recent = activity.recent.read;
  return (
    <>
      {PART_ORDER.map((key) => {
        const part = overall?.parts.find((p) => p.key === key);
        const then = recent?.parts.find((p) => p.key === key);
        return (
          <Part
            key={key}
            label={part ? `${PART_LABEL[key]} · ${Math.round(part.weight * 100)}% of the grade` : PART_LABEL[key]}
            detail={partDetail(key, activity)}
            right={part ? <GradePair grade={part.grade} recent={then?.grade ?? null} small title={`${PART_LABEL[key]}, overall`} /> : <span className="text-[12px] text-ink-3">Not counted yet</span>}
          />
        );
      })}
    </>
  );
}

function OwnerPanel({
  line, book, players, values, myPlayers, asks, wantsApi, onFindOffers, rosterOpen, onToggleRoster, roster, now, nameOfRoster, offers,
}: {
  /** What the Finder's board is built from: with it, the owner's best offers show inline. */
  offers?: OwnerOffersArgs;
  wantsApi: WantsApi;
  nameOfRoster: (rosterId: number) => string;
  line: OwnerLine;
  book: OwnerBook;
  players: Record<string, SleeperPlayer>;
  values: Record<string, number>;
  myPlayers: readonly string[];
  asks: AsksApi;
  onFindOffers: () => void;
  rosterOpen: boolean;
  onToggleRoster: () => void;
  roster: ReactNode;
  now: number;
}) {
  const { team } = line;
  const owner = team.ownerId ? book.owner(team.ownerId) : null;
  const shared = owner?.teams.length ?? 1;
  const w = team.withUser;
  const all = owner?.withUser;
  const likely = [...team.players.values()].filter((m) => !m.hard).sort((a, b) => b.value - a.value).slice(0, 20)
    .sort((a, b) => b.chance - a.chance).slice(0, 5);
  const hard = team.hardToPry.slice(0, 6);

  return (
    <div className="border-t border-line bg-ground px-3 py-4 sm:px-5">
      <div className="grid gap-3 lg:grid-cols-3">
        <Card title={<>Why {owner?.grade ?? team.grade ?? "no grade yet"}{(owner ?? team).recentGrade ? ` (last 6 months ${(owner ?? team).recentGrade})` : ""}</>}>
          <p className="text-[12px] text-ink-3">
            {shared > 1 ? `One grade across the ${shared} leagues you share.` : "Graded on this league, the one you share."}
            {" "}Trades count most. Each part shows its own grade, then the last 6 months.
          </p>
          <div className="mt-2">
            <GradeParts activity={(owner ?? team).activity} />
            {shared > 1 && (
              <Part
                label="This league alone"
                detail={team.tradesYear != null ? `${oneDec(team.tradesYear)} trades a year here · ${plural(team.habits.trades, "trade")} this season` : "Too little on record here to say"}
                right={<GradePair grade={team.grade} recent={team.recentGrade} small title="This league alone" />}
              />
            )}
          </div>
          <div className="mt-3">
            <Label>Apart from the grade</Label>
          </div>
          <div className="mt-1">
            {line.dues && (
              <Part label="Dues" detail={<span className={line.dues.owes ? "text-bad" : undefined}>{line.dues.text}</span>} />
            )}
            <Part
              label="How their trades turned out"
              detail={(
                <>
                  {resultsText((owner ?? team).results)}{(owner ?? team).results.graded ? ", at today's values." : "."}
                  {team.results.trades.length > 0 && (
                    <span className="mt-1 block">
                      Here: {team.results.trades.slice(0, 4).map((t) => `${t.grade} with ${nameOfRoster(t.otherRosterId)} (${shortDate(t.at)})`).join(" · ")}
                    </span>
                  )}
                </>
              )}
              right={<Note label="How a trade is graded" heading="How their trades turned out">{`A trade is graded once it is ${GRADE_MODEL.tradeResult.minDays} days old, at today's values: what each side got against what it gave, the best piece counting most. A = ahead by ${Math.round(GRADE_MODEL.tradeResult.cuts.a * 100)}% or more, B = ahead by ${Math.round(GRADE_MODEL.tradeResult.cuts.b * 100)}%, C = about even, D and F the same behind. A pick already used is priced as the same round of the next class.\nIt is a record, not a rating: so far an owner's early results have not told how their later trades turn out, so it is kept out of the grade.`}</Note>}
            />
            <Part
              label="Appetite"
              detail={`${oneDec(team.appetite)}× a typical owner in their leagues · ~${oneDec(team.expected60)} trades expected in 60 days`}
            />
            <Part
              label="Lately"
              detail={team.lately.trades ? `${team.lately.label}: ${plural(team.lately.picksIn, "pick")} in, ${team.lately.picksOut} out over ${plural(team.lately.trades, "trade")} in 120 days` : team.lately.label}
            />
            <Part
              label="Trades with you"
              detail={team.deals.anywhere
                ? `${team.deals.here} here${team.deals.anywhere !== team.deals.here ? `, ${team.deals.anywhere} across your leagues together` : ""} · they proposed ${team.deals.proposedByHim} of ${team.deals.anywhere}`
                : "None on record"}
            />
          </div>
        </Card>

        <Card title="What they want">
          <WantsEditor line={line} players={players} values={values} api={wantsApi} now={now} />
          <div className="mt-4"><Label>Asked about, or offered</Label></div>
          <div className="mt-2" />
          {team.asks.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5">
              {team.asks.map((a) => (
                <li key={`${a.kind}|${a.ref}`}>
                  <Chip>
                    {askText(a, players)}
                    <span className="text-ink-3">· {a.source === "offer" ? "their offer" : "your note"} · {daysLeft(a.until, now)}d</span>
                    {a.source === "note" && (
                      <button type="button" onClick={() => asks.remove(team.rosterId, a.kind, a.ref)} className="-mr-1 grid size-6 place-items-center text-ink-3 hover:text-white" aria-label={`Remove: ${askText(a, players)}`}>×</button>
                    )}
                  </Chip>
                </li>
              ))}
            </ul>
          ) : <p className="text-ink-3">Nothing noted.</p>}
          <AddAsk rosterId={team.rosterId} myPlayers={myPlayers} theirPlayers={line.players} players={players} values={values} onAdd={(kind, ref) => asks.add(team.rosterId, kind, ref)} />
          <div className="mt-4">
            <Label>Hard to pry</Label>
            <p className="mt-1">
              {team.hardToPry.length >= ALMOST_ALL
                ? `Almost their whole top ${OWNER_MODEL.hard.top} (they rarely trade)`
                : hard.length
                  ? `${hard.map((m) => nameOf(players, m.id)).join(", ")}${team.hardToPry.length > hard.length ? ` +${team.hardToPry.length - hard.length}` : ""}`
                  : <span className="text-ink-3">{team.players.size ? "Nobody stands out" : "No read yet"}</span>}
            </p>
          </div>
          {likely.length > 0 && (
            <div className="mt-3">
              <Label>Most likely to move (60 days)</Label>
              <p className="mt-1">{likely.map((m) => `${nameOf(players, m.id)} ${pct(m.chance)}${m.askedToMove ? " (offered)" : ""}`).join(", ")}</p>
            </div>
          )}
        </Card>

        <Card title="Offers for them">
          <p>
            {w.sent || w.received
              ? <>You sent {w.sent} here ({w.accepted} yes, {w.countered} countered, {w.declined} no, {w.silent} no reply{w.seen ? `, ${w.seen} seen and not answered` : ""}{w.pending ? `, ${w.pending} open` : ""}); they sent {w.received} (you took {w.receivedAccepted}).</>
              : "No offers logged with them here."}
          </p>
          {all && shared > 1 && (all.sent !== w.sent || all.received !== w.received) && (
            <p className="mt-1 text-ink-3">Across your {shared} leagues together: you sent {all.sent} ({all.accepted} yes), they sent {all.received}.</p>
          )}
          {team.minesHeHolds.length > 0 && (
            <p className="mt-2 text-ink-3">Yours they hold elsewhere: {team.minesHeHolds.slice(0, 5).map((g) => `${nameOf(players, g.id)} (${g.held} of ${g.of})`).join(", ")}</p>
          )}
          {offers ? (
            <>
              {/* The Finder's board for this one owner, in short (OwnerOffers.tsx). */}
              <div className="mt-3"><Label>Offers the Finder would send</Label></div>
              <OwnerOffers rosterId={team.rosterId} args={offers} />
              <button
                type="button"
                onClick={onFindOffers}
                className="mt-3 inline-flex h-11 w-full items-center justify-center rounded-[9px] border border-line-strong px-3.5 text-[13px] font-semibold text-ink hover:border-ink-3 sm:h-[34px] sm:w-auto"
              >
                Open them in the Finder
              </button>
              <p className="mt-2 text-[12px] text-ink-3">The full cards, with the breakdown, the sim preview and Discard.</p>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onFindOffers}
                className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-[9px] bg-gold px-3.5 text-[13px] font-semibold text-ground hover:brightness-110 sm:h-[34px] sm:w-auto"
              >
                Find offers for them
              </button>
              <p className="mt-2 text-[12px] text-ink-3">Opens the Trade Finder on this owner.</p>
            </>
          )}
        </Card>
      </div>
      <div className="mt-3 overflow-hidden rounded-[14px] border border-line bg-card">
        <SubRow id={`owner-${team.rosterId}-roster`} title="Roster" summary={`${plural(line.players.length, "player")}`} open={rosterOpen} onToggle={onToggleRoster}>
          {roster}
        </SubRow>
      </div>
    </div>
  );
}

export default function OwnersSection({
  lines, book, runs, players, values, myPlayers, asks, wantsApi, open, onToggle, onFindOffers, renderRoster, ready, error, offers,
}: {
  /** What the Finder's board is built from (OwnerOffers.tsx): with it, an open owner shows their best offers inline. */
  offers?: OwnerOffersArgs;
  wantsApi: WantsApi;
  lines: readonly OwnerLine[];
  book: OwnerBook | null;
  /** The user runs this league: the Dues column shows. */
  runs: boolean;
  players: Record<string, SleeperPlayer>;
  values: Record<string, number>;
  myPlayers: readonly string[];
  asks: AsksApi;
  open: ReadonlySet<string>;
  onToggle: (token: string) => void;
  onFindOffers: (rosterId: number) => void;
  renderRoster: (rosterId: number) => ReactNode;
  ready: boolean;
  error: string | null;
}) {
  const [now] = useState(() => Date.now());
  if (error) return <Quiet>{error}</Quiet>;
  if (!ready || !book) return <Quiet>Reading the league&apos;s trades…</Quiet>;
  if (!lines.length) return <Quiet>The owners load with the league&apos;s rosters.</Quiet>;
  const cols = runs
    ? "lg:grid-cols-[minmax(200px,1.6fr)_minmax(120px,1fr)_80px_120px_minmax(110px,.9fr)_minmax(140px,1.2fr)_20px]"
    : "lg:grid-cols-[minmax(200px,1.6fr)_minmax(120px,1fr)_80px_120px_minmax(140px,1.4fr)_20px]";
  return (
    <div>
      <div className={`hidden min-h-[38px] items-center gap-4 px-5 text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3 lg:grid ${cols}`}>
        <span>Owner</span>
        <span>Direction</span>
        <span>Record</span>
        <span className="flex items-center gap-1">Grade<Note label="What the grade is" heading="Owner grade">One grade across every league you share with the owner: trades (they count most), lineups set, waiver moves and answers to your offers. The first letter is everything on record, the second the last 6 months. About 1 owner in 10 gets an A and 1 in 10 an F. Dues and how their trades turned out are inside the row, apart from the grade.</Note></span>
        {runs && <span>Dues</span>}
        <span>Wants</span>
        <span />
      </div>
      {lines.map((line) => {
        const { team } = line;
        const token = `owner-${team.rosterId}`;
        const isOpen = open.has(token);
        const owner = team.ownerId ? book.owner(team.ownerId) : null;
        const shared = owner?.teams.length ?? 1;
        const grade = owner?.grade ?? team.grade;
        const recent = owner ? owner.recentGrade : team.recentGrade;
        const wants = wantsLine(line, players);
        return (
          <div key={team.rosterId} className="border-t border-line">
            <button
              type="button"
              onClick={() => onToggle(token)}
              aria-expanded={isOpen}
              className={`grid w-full grid-cols-[1fr_auto_auto] items-center gap-3 px-4 py-2 text-left lg:gap-4 lg:px-5 ${cols} ${isOpen ? "bg-raised" : "hover:bg-raised"}`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Avatar avatar={line.avatar} name={team.name} size={36} round />
                <span className="min-w-0">
                  <span className="block truncate font-semibold text-ink">{team.name}</span>
                  <span className="block truncate text-[12px] text-ink-3">
                    <span className="lg:hidden">{line.direction ? `${line.direction.label} · ` : ""}{line.record}</span>
                    <span className="hidden lg:inline">{shared > 1 ? `${shared} leagues with you` : "This league only"}</span>
                  </span>
                </span>
              </span>
              <span className="hidden lg:block">{line.direction ? <Chip>{line.direction.label}{line.direction.chasing ? " · chasing" : ""}</Chip> : <span className="text-ink-3">–</span>}</span>
              <span className="hidden tabular-nums text-ink-2 lg:block">{line.record}</span>
              <span className="flex items-center gap-1.5">
                {line.dues?.owes && <span className="text-[12px] font-semibold text-bad lg:hidden">Owes</span>}
                <GradePair grade={grade} recent={recent} title={shared > 1 ? `Overall, across the ${shared} leagues you share` : "Overall, this league"} />
              </span>
              {runs && <span className={`hidden truncate text-[13px] lg:block ${line.dues?.owes ? "font-semibold text-bad" : "text-ink-3"}`}>{line.dues?.text ?? "–"}</span>}
              <span className="hidden truncate text-[13px] text-ink-2 lg:block">{wants || <span className="text-ink-3">–</span>}</span>
              <Chevron open={isOpen} />
            </button>
            {isOpen && (
              <OwnerPanel
                line={line}
                book={book}
                players={players}
                values={values}
                myPlayers={myPlayers}
                asks={asks}
                wantsApi={wantsApi}
                onFindOffers={() => onFindOffers(team.rosterId)}
                offers={offers}
                nameOfRoster={(rid) => book.team(team.leagueId, rid)?.name ?? `Team ${rid}`}
                rosterOpen={open.has(`${token}-roster`)}
                onToggleRoster={() => onToggle(`${token}-roster`)}
                roster={open.has(`${token}-roster`) ? renderRoster(team.rosterId) : null}
                now={now}
              />
            )}
          </div>
        );
      })}
      <p className="border-t border-line px-4 py-3 text-[12px] leading-relaxed text-ink-3 sm:px-5">
        Read from the league&apos;s trades and waiver moves{book.dataFrom ? ` since ${new Date(book.dataFrom).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}, each finished week&apos;s lineups, your offer log and your notes.
        {" "}Appetite and hard to pry don&apos;t tell a yes from a no on your offers; the Calculator&apos;s chance of a yes does.
        {" "}A player an owner offered you moved {OWNER_MODEL.asks.moveLift}× as often as expected; an owner who asked for a position traded for one within 45 days 53% of the time.
      </p>
    </div>
  );
}
