"use client";
// Three years out on the one-league page (stage W7 of the 2026-12-12 competitor sweep; the user's answer: "every
// team year by year"). It opens inside Outlook. One row a team, one column a season: where the team's lineup ranks,
// where it stands (a title shot, chasing, in the mix, out), its title odds and how far it is over or short of the
// title bar; then its window. Every number is Direction's (lib/helpers/direction/threeYears.ts), so a team's rank and
// label here are the ones its Direction card and the Owners rows show.
import { useMemo } from "react";
import DataTable, { type Column } from "../../ui/DataTable";
import { Avatar } from "../../ui/Media";
import Note from "../../ui/Note";
import { Chip } from "./Bars";
import { ordinal } from "../../../lib/helpers";
import { titleBar } from "../../../lib/helpers/direction/teamDirection";
import {
  STAND_LABEL, marginText, windowShort, windowSortKey, type LeagueThreeYears, type TeamThreeYears, type YearRead, type YearStand,
} from "../../../lib/helpers/direction/threeYears";

export interface ThreeYearsTeam {
  rosterId: number;
  name: string;
  avatar: string | null;
  mine: boolean;
}

interface Row extends ThreeYearsTeam {
  read: TeamThreeYears;
}

const pct = (x: number) => (x >= 99.5 ? "99%+" : x > 0 && x < 1 ? "<1%" : `${Math.round(x)}%`);

const STAND_TONE: Readonly<Record<YearStand, "good" | "gold" | "plain" | null>> = { shot: "good", chasing: "gold", mix: "plain", out: null };

function StandTag({ stand }: { stand: YearStand }) {
  const tone = STAND_TONE[stand];
  return tone ? <Chip tone={tone} className="h-5 px-2 text-[11px]">{STAND_LABEL[stand]}</Chip> : <span className="text-[12px] text-ink-3">{STAND_LABEL[stand]}</span>;
}

function SeasonCell({ y, n }: { y: YearRead; n: number }) {
  const margin = marginText(y.margin);
  const detail = [
    `${y.strength.toFixed(1)} points a week of lineup${y.fromPicks > 0.05 ? ` (${y.fromPicks.toFixed(1)} of it from picks)` : ""}, ${ordinal(y.rank)} of ${n}`,
    `Title ${pct(y.title)} (${y.titleSource === "sim" ? "the Simulator's" : "projected"}); the bar is ${pct(titleBar(n))}, the favorite ${pct(y.favoriteTitle)}`,
    y.margin != null ? `${Math.abs(y.margin).toFixed(1)} points a week ${y.margin >= 0 ? "over" : "short of"} the bar` : null,
  ].filter(Boolean).join("\n");
  return (
    <span className="inline-flex flex-col gap-1 leading-tight" title={detail}>
      <span className="flex items-center gap-2">
        <span className="w-8 tabular-nums font-semibold text-ink">{ordinal(y.rank)}</span>
        <StandTag stand={y.stand} />
      </span>
      <span className="text-[12px] tabular-nums text-ink-3">
        {pct(y.title)}{margin != null && <> · <span className={y.margin! >= 0 ? "text-good" : ""}>{margin}</span></>}
      </span>
    </span>
  );
}

/** The bar's line: the user's window in this league. */
export function threeYearsSummary(table: LeagueThreeYears | null, myRosterId: number | null): string {
  if (!table) return "Reads once the league's Direction is in";
  const mine = myRosterId != null ? table.teams.get(myRosterId) : undefined;
  return mine ? `You: ${mine.window.text}` : `Every team, ${table.seasons[0]} to ${table.seasons[2]}`;
}

export default function ThreeYearsTable({ table, teams }: { table: LeagueThreeYears | null; teams: readonly ThreeYearsTeam[] }) {
  const rows = useMemo((): Row[] => {
    if (!table) return [];
    const out: Row[] = [];
    for (const t of teams) {
      const read = table.teams.get(t.rosterId);
      if (read) out.push({ ...t, read });
    }
    // The order of the season in play's lineups, strongest first.
    return out.sort((a, b) => a.read.years[0].rank - b.read.years[0].rank);
  }, [table, teams]);

  const columns = useMemo((): Column<Row>[] => {
    if (!table) return [];
    const [first] = table.seasons;
    return [
      {
        id: "team", label: "Team", firstDir: "asc", sortValue: (r) => r.name.toLowerCase(),
        render: (r) => (
          <span className="flex min-w-0 items-center gap-2.5">
            <Avatar avatar={r.avatar} name={r.name} size={26} round />
            <span className="min-w-0 truncate font-semibold text-ink">{r.mine ? `${r.name} (you)` : r.name}</span>
          </span>
        ),
      },
      { id: "dir", label: "Direction", core: false, render: (r) => <Chip>{r.read.label}</Chip>, sortValue: (r) => r.read.label },
      ...table.seasons.map((season, k): Column<Row> => ({
        id: `y${k}`,
        label: k === 0 && table.mode === "ros" ? `${season} (rest)` : String(season),
        name: String(season),
        align: "left",
        firstDir: "asc",
        note: k === 0 && table.mode === "ros"
          ? `The rest of ${first}: rank by the lineup's points a week from the model's rest-of-season projections, the bench filling in for a starter who is out, and the Simulator's title odds.`
          : `${season}: rank by the lineup's projected points a week that season, the bench and picks counted (picks at their projected slot); title odds are the share that lineup projects to.`,
        sortValue: (r) => r.read.years[k].rank,
        render: (r) => <SeasonCell y={r.read.years[k]} n={r.read.n} />,
      })),
      {
        id: "window", label: "Window", align: "left", firstDir: "asc",
        note: "The seasons the team is in title contention (a title shot or chasing the favorite). Hold on a cell for the line in words.",
        sortValue: (r) => windowSortKey(r.read.window),
        render: (r) => (
          <span className={`text-[13px] ${r.read.window.seasons.length ? "font-semibold text-ink" : "text-ink-3"}`} title={r.read.window.text}>
            {windowShort(r.read.window)}
          </span>
        ),
      },
    ];
  }, [table]);

  if (!table) return <p className="text-[13px] text-ink-3">Reads once the league&apos;s Direction is in: the model&apos;s saves, the sim odds and every roster.</p>;
  const mine = rows.find((r) => r.mine);

  return (
    <div className="space-y-3">
      <p className="inline-flex flex-wrap items-center gap-1 text-[13px] text-ink-2">
        {mine ? <span>Your window: <span className="font-semibold text-ink">{mine.read.window.text}</span></span> : "Every team's next three seasons."}
        <Note label="How to read this table" heading="Three years out">
          {[
            "Each season: where the team's lineup ranks in the league (the bench counted for the weeks a starter misses), where it stands, its title odds, and how many points a week of lineup it is over the title bar (+) or short of it (−), every other team held where it is.",
            `Title shot: over the bar (${pct(titleBar(table.teams.size))} in a ${table.teams.size}-team league) and at least half the favorite's odds. Chasing: over the bar, under half the favorite. In the mix: no shot, but the playoff mix this season or the top half of the league later. A season all but over (slim playoff odds) is no shot.`,
            "The same read as every Direction label, rank and \"why\" line in the app: the model's lineups, picks at their projected slots, this season's odds from the Simulator. The Simulator's season has no bar margin: its odds aren't a curve.",
            table.source === "market" ? "The model's saves couldn't be read, so the lineups are on market values for now." : null,
          ].filter(Boolean).join("\n\n")}
        </Note>
      </p>
      <DataTable
        id="league-three-years"
        label="Three years out"
        columns={columns}
        rows={rows}
        rowKey={(r) => String(r.rosterId)}
        isMine={(r) => r.mine}
        sortedNote={`By lineup strength ${table.mode === "ros" ? `for the rest of ${table.seasons[0]}` : `in ${table.seasons[0]}`}, strongest first`}
        emptyText="Reads once every team's roster is in."
      />
    </div>
  );
}
