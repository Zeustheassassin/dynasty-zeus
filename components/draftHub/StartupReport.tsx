"use client";
// ============================================================
// The report after a startup (startup draft plan S8, 2026-12-10).
// ============================================================
// Draws lib/helpers/startupReport.ts and works nothing out: the user's draft
// against the other teams', each of his picks against what the board had left
// when he made it, and how the room drafted. The Startup Board shows it for
// the league's startup on today's board; Draft → History → Saved startups
// shows it for a saved one on the board as it stood.
// ============================================================
import { useCallback, useMemo, useState } from "react";
import type { ReportPick, ReportTeam, StartupReport as Report } from "../../lib/helpers/startupReport";
import { Chip } from "../LeagueHub/page/Bars";
import DataTable, { type Column } from "../ui/DataTable";
import Segmented from "../ui/Segmented";
import { posColor } from "./shared";

interface Props {
  report: Report;
  /** The startup takes kickers that stand for rookie picks. */
  kickers: boolean;
  /** The startup is finished (false: the report so far). */
  done: boolean;
  /** Opens a player's card (none: names are plain text). */
  openPlayer?: (id: string) => void;
  /** Keeps this report's tables' sort and columns apart from another's ("live", "saved"). */
  tableId: string;
}

const fmt = (v: number) => Math.round(v).toLocaleString();
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v)).toLocaleString()}`;
const tone = (v: number) => (v > 0 ? "text-good" : v < 0 ? "text-bad" : "text-ink-2");
const corr = (v: number | null) => (v == null ? "—" : v.toFixed(2));

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

const POSITIONS = ["QB", "RB", "WR", "TE"] as const;

/** Which order the room's picks followed most closely. */
function roomLike(room: Report["room"]): string | null {
  const sides: [string, number | null][] = [["the blend", room.blend], ["your model", room.yours], ["FantasyCalc", room.market], ["Sleeper's ADP", room.adp]];
  const known = sides.filter((s): s is [string, number] => s[1] != null);
  if (known.length === 0) return null;
  return known.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <li className="min-w-0 rounded-[14px] border border-line bg-card p-4">
      <div className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">{title}</div>
      {children}
    </li>
  );
}

function PickName({ p, openPlayer }: { p: Pick<ReportPick, "playerId" | "name" | "kicker" | "row">; openPlayer?: (id: string) => void }) {
  return openPlayer && !p.kicker
    ? <button type="button" onClick={() => openPlayer(p.playerId)} className="min-w-0 truncate text-left font-medium text-ink decoration-ink-3 underline-offset-2 hover:underline">{p.name}</button>
    : <span className="min-w-0 truncate font-medium text-ink">{p.name}</span>;
}

function PickList({ title, picks, empty, teamName, openPlayer }: {
  title: string; picks: ReportPick[]; empty: string; teamName: (rosterId: number | null) => string; openPlayer?: (id: string) => void;
}) {
  return (
    <section aria-label={title} className="rounded-[14px] border border-line bg-card p-4">
      <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">{title}</h3>
      {picks.length === 0 ? <p className="text-[13px] text-ink-3">{empty}</p> : (
        <ul className="space-y-1 text-[13px]">
          {picks.map((p) => (
            <li key={p.pickNo} className="flex items-center gap-2">
              <span className="w-11 shrink-0 tabular-nums text-ink-3">{p.slot}</span>
              <span className={`w-7 shrink-0 text-[12px] ${posColor[p.pos] || "text-ink-3"}`}>{p.pos}</span>
              <PickName p={p} openPlayer={openPlayer} />
              <span className="hidden min-w-0 truncate text-[12px] text-ink-3 sm:inline">{p.mine ? "You" : teamName(p.rosterId)}</span>
              <span className={`ml-auto shrink-0 tabular-nums ${tone(p.over)}`}>{signed(p.over)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function StartupReport({ report, kickers, done, openPlayer, tableId }: Props) {
  const { mine, my, room, teams } = report;
  const names = useMemo(() => new Map(teams.map((t) => [t.rosterId, t.name])), [teams]);
  const teamName = useCallback((rid: number | null) => (rid == null ? "?" : names.get(rid) ?? `Team ${rid}`), [names]);
  const anyMine = my.picks.length > 0;
  const [whosePick, setWhose] = useState<"mine" | "all">("mine");
  const whose = anyMine ? whosePick : "all";
  const pickRows = useMemo(() => (whose === "mine" ? my.picks : report.picks), [whose, my.picks, report.picks]);
  const like = roomLike(room);

  const teamColumns = useMemo((): Column<ReportTeam>[] => [
    {
      id: "team", label: "Team", align: "left", firstDir: "asc", sortValue: (t) => t.name,
      render: (t) => (
        <span className="flex min-w-0 max-w-[12rem] items-center gap-2 sm:max-w-[18rem]">
          <span className="min-w-0 truncate font-medium text-ink">{t.name}</span>
          {t.mine && <Chip tone="gold">You</Chip>}
        </span>
      ),
    },
    {
      id: "blend", label: "Blend", sortValue: (t) => t.blend,
      note: "Everything the team took, added up on the board's blend. A kicker that stands for a rookie pick counts as that pick at your Pick Values.",
      render: (t) => <span className="font-semibold text-ink">{fmt(t.blend)} <span className="text-[12px] font-normal text-ink-3">#{t.rank.blend}</span></span>,
    },
    {
      id: "over", label: "Over par", sortValue: (t) => t.over,
      note: "Each pick's value less the board's par for that pick (the value of the board's Nth row for pick N), added up. It doesn't reward a team for holding early picks: plus means it found more than its picks were worth.",
      render: (t) => <span className={tone(t.over)}>{signed(t.over)} <span className="text-[12px] text-ink-3">#{t.rank.over}</span></span>,
    },
    {
      id: "starters", label: "Starters", sortValue: (t) => t.starters,
      note: "The team's best lineup by the blend in this league's starting slots.",
      render: (t) => <span className="text-ink-2">{fmt(t.starters)} <span className="text-[12px] text-ink-3">#{t.rank.starters}{t.open > 0 ? ` · ${t.open} open` : ""}</span></span>,
    },
    {
      id: "yours", label: "Your model", sortValue: (t) => t.yours,
      note: "The same haul on your side alone: the model's value, or your Pick Values for a rookie pick or a rookie ranked on your board.",
      render: (t) => <span className="text-ink-2">{fmt(t.yours)} <span className="text-[12px] text-ink-3">#{t.rank.yours}</span></span>,
    },
    {
      id: "market", label: "FantasyCalc", sortValue: (t) => t.market,
      note: "The same haul on FantasyCalc's values as this league prices them.",
      render: (t) => <span className="text-ink-2">{fmt(t.market)} <span className="text-[12px] text-ink-3">#{t.rank.market}</span></span>,
    },
    {
      id: "picks", label: "Picks", core: false, sortValue: (t) => t.picks,
      render: (t) => <span className="text-ink-2">{t.picks}</span>,
    },
    {
      id: "mix", label: "QB / RB / WR / TE", core: false, align: "left",
      render: (t) => <span className="text-ink-2">{POSITIONS.map((p) => t.counts[p] ?? 0).join(" / ")}</span>,
    },
    {
      id: "age", label: "Age", core: false, firstDir: "asc", sortValue: (t) => t.age,
      render: (t) => <span className="text-ink-2">{t.age != null ? t.age.toFixed(1) : "—"}</span>,
    },
    ...(kickers ? [{
      id: "rookiePicks", label: "Rookie picks", core: false, align: "left" as const, sortValue: (t: ReportTeam) => t.rookiePicks.length,
      render: (t: ReportTeam) => <span className="block max-w-[16rem] truncate text-ink-2">{t.rookiePicks.length ? t.rookiePicks.join(", ") : "—"}</span>,
    }] : []),
  ], [kickers]);

  const pickColumns = useMemo((): Column<ReportPick>[] => [
    {
      id: "pick", label: "Pick", align: "left", firstDir: "asc", sortValue: (p) => p.pickNo,
      render: (p) => (
        <span className="flex min-w-0 max-w-[13rem] items-center gap-2 sm:max-w-[26rem]">
          <span className="w-11 shrink-0 font-semibold tabular-nums text-ink">{p.slot}</span>
          <span className={`w-7 shrink-0 text-[12px] ${posColor[p.pos] || "text-ink-3"}`}>{p.pos}</span>
          <PickName p={p} openPlayer={openPlayer} />
          {p.kicker && <span className="hidden shrink-0 text-[12px] font-semibold text-gold sm:inline">{p.kicker.slot ? `rookie ${p.kicker.slot}` : "past the last rookie pick"}</span>}
          {whose === "all" && <span className="hidden min-w-0 truncate text-[12px] text-ink-3 sm:inline">{p.mine ? "You" : teamName(p.rosterId)}</span>}
        </span>
      ),
    },
    {
      id: "value", label: "Blend", sortValue: (p) => (p.row ? p.value : null),
      note: "What the board has him at. A kicker that stands for a rookie pick: your Pick Values for that pick.",
      render: (p) => <span className="font-semibold text-ink">{p.row ? fmt(p.value) : "—"}</span>,
    },
    {
      id: "place", label: "Of what was left", firstDir: "asc", sortValue: (p) => p.place,
      note: "Where he stood, by the blend, among everything that could still be taken when the pick was made. 1st: the pick took the board's best left.",
      render: (p) => p.place == null ? <span className="text-ink-3">not on the board</span>
        : p.place === 1 ? <Chip tone="good">Best left</Chip>
          : <span className={p.place <= 3 ? "text-ink" : "text-ink-2"}>{ordinal(p.place)}</span>,
    },
    {
      id: "best", label: "The board's best left", align: "left",
      note: "Who the board would have taken there, and what he is worth on it.",
      render: (p) => <span className="block max-w-[14rem] truncate text-[12px] text-ink-2">{p.best ? `${p.best.name} · ${fmt(p.best.blend)}` : p.place === 1 ? "him" : "—"}</span>,
    },
    {
      id: "left", label: "Left", sortValue: (p) => (p.row ? p.left : null),
      note: "How much more the board's best left was worth than the player taken.",
      render: (p) => <span className={p.left > 0 ? "text-bad" : "text-ink-3"}>{p.row ? (p.left > 0 ? `−${fmt(p.left)}` : "0") : "—"}</span>,
    },
    {
      id: "over", label: "Over par", sortValue: (p) => (p.row ? p.over : null),
      note: "His value less the board's par for the pick: the value of the board's Nth row for pick N.",
      render: (p) => <span className={p.row ? tone(p.over) : "text-ink-3"}>{p.row ? signed(p.over) : "—"}</span>,
    },
    {
      id: "yours", label: "Your model", core: false, sortValue: (p) => (p.row ? p.yours : null),
      render: (p) => <span className="text-ink-2">{p.row ? fmt(p.yours) : "—"}</span>,
    },
    {
      id: "market", label: "FantasyCalc", core: false, sortValue: (p) => (p.row && p.market > 0 ? p.market : null),
      render: (p) => <span className="text-ink-2">{p.row && p.market > 0 ? fmt(p.market) : "—"}</span>,
    },
    {
      id: "rank", label: "Board #", core: false, firstDir: "asc", sortValue: (p) => p.row?.rank ?? null,
      render: (p) => <span className="text-ink-2">{p.row ? `${p.row.rank}${p.row.tier != null ? ` · T${p.row.tier}` : ""}` : "—"}</span>,
    },
  ], [openPlayer, whose, teamName]);

  return (
    <div className="space-y-4">
      <ol className="grid gap-3 sm:grid-cols-3">
        <Card title={done ? "Your draft" : "Your draft so far"}>
          {mine ? (
            <>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-[22px] font-semibold tabular-nums text-ink">{ordinal(mine.rank.blend)}</span>
                <span className="text-[12px] text-ink-3">of {teams.length} by the blend · {fmt(mine.blend)}</span>
              </div>
              <p className="mt-1 text-[12px] tabular-nums text-ink-2">
                Your model {ordinal(mine.rank.yours)} · FantasyCalc {ordinal(mine.rank.market)} · best lineup {ordinal(mine.rank.starters)}
              </p>
              <p className="mt-1 text-[12px] tabular-nums text-ink-2">
                Over the board&apos;s par for your picks: <span className={tone(mine.over)}>{signed(mine.over)}</span> ({ordinal(mine.rank.over)})
              </p>
            </>
          ) : <p className="mt-2 text-[13px] text-ink-3">None of these teams reads as yours.</p>}
        </Card>
        <Card title="Against the board">
          {my.listed > 0 ? (
            <>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-[22px] font-semibold tabular-nums text-ink">{my.best} of {my.listed}</span>
                <span className="text-[12px] text-ink-3">picks took the board&apos;s best left</span>
              </div>
              <p className="mt-1 text-[12px] tabular-nums text-ink-2">
                One of its best three on {my.top3}{my.medianPlace != null ? ` · the middle pick was its ${ordinal(Math.round(my.medianPlace))} best left` : ""}
              </p>
              <p className="mt-1 text-[12px] tabular-nums text-ink-2">Left on the board over all your picks: {fmt(my.left)}</p>
            </>
          ) : <p className="mt-2 text-[13px] text-ink-3">{anyMine ? "None of your picks is on the board." : "You haven't made a pick."}</p>}
        </Card>
        <Card title="The room">
          {like ? (
            <>
              <div className="mt-2 text-[15px] font-semibold text-ink">Drafted most like {like}</div>
              <p className="mt-1 text-[12px] tabular-nums text-ink-2">
                Blend {corr(room.blend)} · your model {corr(room.yours)} · FantasyCalc {corr(room.market)} · Sleeper&apos;s ADP {corr(room.adp)}
              </p>
              <p className="mt-1 text-[12px] text-ink-3">How closely the order the {room.players} players went in follows each order (1 = the same order).</p>
            </>
          ) : <p className="mt-2 text-[13px] text-ink-3">Too few players taken to say which order the room is following.</p>}
        </Card>
      </ol>

      <DataTable
        id={`startup-report-teams-${tableId}`}
        label="Every team's draft"
        columns={teamColumns}
        rows={teams}
        rowKey={(t) => String(t.rosterId)}
        isMine={(t) => t.mine}
        sortedNote="Sorted by blend"
        emptyText="No team has made a pick."
      />

      <DataTable
        id={`startup-report-picks-${tableId}`}
        label="The picks against the board"
        columns={pickColumns}
        rows={pickRows}
        rowKey={(p) => String(p.pickNo)}
        sortedNote="In pick order"
        pageSize={60}
        emptyText="No pick made yet."
        divider={whose === "all" ? (p, prev) => (p.round !== prev?.round ? `Round ${p.round}` : null) : undefined}
        toolbar={anyMine ? (
          <Segmented label="Whose picks" value={whose} onChange={setWhose}
            options={[{ id: "mine" as const, label: `Yours (${my.picks.length})` }, { id: "all" as const, label: `Every pick (${report.made})` }]} />
        ) : undefined}
      />

      <div className="grid gap-3 md:grid-cols-2">
        <PickList title="The room's best values" picks={report.values} empty="No pick over the board's par yet." teamName={teamName} openPlayer={openPlayer} />
        <PickList title="The room's biggest reaches" picks={report.reaches} empty="No pick under the board's par yet." teamName={teamName} openPlayer={openPlayer} />
      </div>
    </div>
  );
}
