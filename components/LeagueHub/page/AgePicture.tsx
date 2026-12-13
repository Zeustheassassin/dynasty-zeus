"use client";
// ============================================================
// The user's roster, three years out: its age picture (stage W8 of the
// 2026-12-12 competitor sweep; the user's answer: "his roster's age
// picture"). It opens inside League page → Rosters. For each of the three
// seasons: who starts (Direction's best lineup from each player's expected
// points a week that season), how old that lineup is (weighted by points:
// who carries it, not who fills a spot), where that sits in the league,
// youngest first; then the players in all three lineups, the starters on the
// way down and their share of this season's points (Direction's old core),
// and the seasons the lineup has left as starters. Every number is
// lib/helpers/valueEngine/agePicture.ts (W6).
//
// It builds the league's value engine itself, so it only mounts once its row
// is opened (an engine is 40–80 ms a league).
// ============================================================
import { useMemo } from "react";
import { useLeague } from "../../../lib/LeagueContext";
import { useValueEngine } from "../../../hooks/useValueEngine";
import { leagueAgePictures, type AgeYear, type RosterAgePicture } from "../../../lib/helpers/valueEngine/agePicture";
import { ordinal } from "../../../lib/helpers";
import type { AugmentedPick, FcTrendEntry } from "../../../lib/types";
import type { TeamDirection } from "../../../lib/helpers/direction/teamDirection";
import Note from "../../ui/Note";
import { Chip } from "./Bars";

const ageText = (x: number | null): string => (x == null ? "–" : x.toFixed(1));

/** The closed row's line, from Direction alone (no engine): how much of this season's lineup is on the way down. */
export function agePictureSummary(mine: TeamDirection | null | undefined): string {
  if (!mine) return "Who starts for you in each of the next three seasons, and how old they are";
  const share = Math.round(mine.oldShare * 100);
  return share > 0
    ? `${share}% of your lineup's points come from starters projected to drop off${mine.oldCore ? " (an old core)" : ""}`
    : "No starter of yours is projected to drop off";
}

/** The two seasons Direction's drop-off line compares (horizons.ts isFading): in season the next two, else the first two. */
const dropSeasons = (seasons: readonly number[], inSeason: boolean): [number, number] => (inSeason ? [seasons[1], seasons[2]] : [seasons[0], seasons[1]]);

function SeasonColumn({ y, n, core, fading, label, dropText }: {
  y: AgeYear; n: number; core: ReadonlySet<string>; fading: ReadonlySet<string>; label: string; dropText: (id: string) => string;
}) {
  return (
    <div className="min-w-0 rounded-[12px] border border-line bg-card p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[14px] font-semibold text-ink">{label}</span>
        <span className="text-[12px] tabular-nums text-ink-3">{y.points.toFixed(1)} a week from the starters</span>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[13px]">
        <span className="text-ink-2">
          Lineup age <span className="font-semibold tabular-nums text-ink">{ageText(y.age)}</span>
        </span>
        {y.ageRank != null && (
          <span className="text-ink-3" title="1st = the youngest lineup in the league that season, by the same weighted age.">
            {ordinal(y.ageRank)} youngest of {n}
          </span>
        )}
        {y.leagueAge != null && <span className="text-ink-3">league middle {ageText(y.leagueAge)}</span>}
      </div>
      <ul className="mt-2 space-y-0.5">
        {y.starters.map((s) => (
          <li key={s.id} className="flex items-baseline justify-between gap-2 text-[12px]">
            <span className="min-w-0 truncate">
              <span className={core.has(s.id) ? "font-semibold text-ink" : "text-ink-2"}>{s.name}</span>
              <span className="text-ink-3"> · {s.pos}{s.age != null ? ` ${s.age}` : ""}</span>
              {fading.has(s.id) && <span className="text-bad" title={dropText(s.id)}> · drops off</span>}
            </span>
            <span className="shrink-0 tabular-nums text-ink-3">{s.perWeek.toFixed(1)} · {Math.round(s.share * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Picture({ pic, n, seasons, inSeason, nameOf, perWeekOf }: {
  pic: RosterAgePicture; n: number; seasons: readonly number[]; inSeason: boolean; nameOf: (id: string) => string;
  perWeekOf: (id: string) => readonly number[] | null;
}) {
  const [from, to] = dropSeasons(seasons, inSeason);
  const dropText = (id: string): string => {
    const w = perWeekOf(id);
    const k = inSeason ? 1 : 0;
    return w ? `Projected ${w[k].toFixed(1)} a week in ${from}, ${w[k + 1].toFixed(1)} in ${to}: a drop of 20% or more (Direction's old-core line)` : `Projected to drop 20% or more from ${from} to ${to}`;
  };
  const core = useMemo(() => new Set(pic.core), [pic.core]);
  const fading = useMemo(() => new Set(pic.fading), [pic.fading]);
  const [y0, , y2] = pic.years;
  const older = y0.age != null && y2.age != null ? y2.age - y0.age : null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
        {pic.seasonsLeft != null && (
          <span title="How many more seasons this season's starters project to stay starters, weighted by their points (the value engine's seasons-left curves by position, tier and age).">
            <Chip>{pic.seasonsLeft.toFixed(1)} seasons left as starters</Chip>
          </span>
        )}
        <span title={`This season's starters whose ${to} projects 20% or more under their ${from}, as a share of this season's lineup points: Direction's old-core share.`}>
          <Chip tone={pic.fadingShare >= 0.4 ? "bad" : "plain"}>{Math.round(pic.fadingShare * 100)}% of {seasons[0]}&apos;s points drop off by {to}</Chip>
        </span>
        {older != null && (
          <span className="text-ink-3">
            The lineup is {Math.abs(older).toFixed(1)} years {older >= 0 ? "older" : "younger"} in {seasons[2]} than {inSeason ? "now" : `in ${seasons[0]}`}
            {older < 2 ? ", under the two years that pass: younger players step in" : ""}.
          </span>
        )}
        <Note label="How to read the age picture" heading="Your age picture">
          {[
            "Each season: the best lineup in this league's slots from each player's expected points a week that season (the projection model's lines), the same starters Direction reads. Age is Sleeper's today plus the seasons until then.",
            "Lineup age is weighted by points, so the players who carry the lineup count most. 1st youngest = the youngest lineup in the league that season.",
            `Drops off: a starter this season whose ${to} projects under 80% of his ${from} (Direction's old-core line; by the age curves alone about RB 27, WR 28, TE 30, QB 37, but a young player whose projection falls back that far counts too). Hold on it for his two numbers. Their share of this season's points is Direction's old-core share.`,
            "In bold: the players in your lineup in all three seasons. A season's points here are the starters' alone; the Three years out table counts the bench and the picks too, so it reads a little higher.",
          ].join("\n\n")}
        </Note>
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        {pic.years.map((y, k) => (
          <SeasonColumn key={y.season} y={y} n={n} core={core} fading={fading} dropText={dropText} label={k === 0 && inSeason ? `${y.season} (rest)` : String(y.season)} />
        ))}
      </div>
      <p className="text-[12px] text-ink-3">
        {pic.core.length
          ? <>In your lineup all three seasons: {pic.core.map(nameOf).join(", ")}.</>
          : "Nobody is in your lineup in all three seasons."}
        {pic.fading.length > 0 && <> Projected to drop off by {to}: {pic.fading.map(nameOf).join(", ")}.</>}
      </p>
    </div>
  );
}

export default function AgePicture({ allPicks, fcTrendData, myRosterId }: { allPicks: readonly AugmentedPick[]; fcTrendData?: readonly FcTrendEntry[] | null; myRosterId: number | null }) {
  const { rosters } = useLeague();
  const engine = useValueEngine(allPicks, fcTrendData);
  const pictures = useMemo(
    () => (engine ? leagueAgePictures(engine, rosters.map((r) => Number(r.roster_id))) : null),
    [engine, rosters],
  );
  if (!engine || !pictures) return <p className="text-[13px] text-ink-3">Reads once the league&apos;s Direction and the model&apos;s saves are in.</p>;
  const mine = myRosterId != null ? pictures.get(myRosterId) : undefined;
  if (!mine) return <p className="text-[13px] text-ink-3">Your team isn&apos;t in this league&apos;s read.</p>;
  const nameOf = (id: string) => engine.player(id)?.name ?? id;
  return (
    <>
      <Picture pic={mine} n={pictures.size} seasons={engine.seasons} inSeason={engine.mode === "ros"} nameOf={nameOf} perWeekOf={(id) => engine.player(id)?.perWeek ?? null} />
      {engine.source === "market" && <p className="mt-2 text-[12px] text-ink-3">The model&apos;s saves couldn&apos;t be read, so the lineups are on market values for now.</p>}
    </>
  );
}
