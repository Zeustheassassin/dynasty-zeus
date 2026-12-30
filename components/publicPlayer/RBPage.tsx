// An RB's shared player page (/player/{token}; the user's approved mock-up, 2026-12-07): the success rate of his
// carries. Page 1: by run concept (the four arrows) with the run mix beside it, by formation, box and down, and
// his run splits (success rate beside yards per carry, the user 2026-12-30), and four numbers beyond the carry. Page 2: every run concept against formation and box, and his routes by kind.
import {
  RB_EXTRA_RANK_MIN, RB_RANK_MIN, RB_SPLITS, RB_TIER_MIN, tierOfPctile,
  type RBExtraKey, type RBRouteKind, type RBSituationKey, type SharedRBReport, type SharedRunSplit,
} from "../../lib/scouting/sharedPlayer";
import { RB_RUN_SPLITS, RB_SPLIT_MIN_CARRIES, yardsPerCarry } from "../../lib/scouting/rbCarry";
import { RADAR_MIN_DIST_SIZE } from "../../lib/scouting/radarTier";
import { formatRate } from "../scouting/shared/chartChip";
import RunConceptChart, { RUN_CONCEPT_LABEL } from "../scouting/shared/RunConceptChart";
import { Card, Grid, GridKey, Note, Percentile, RateTable, ShareKey, TEXT, ThirdsKey, Tiles, byCount, ordinal, plural, share, type RateTableRow } from "./parts";

const carries = (n: number) => plural(n, "carry", "carries");
const SITUATION: Record<RBSituationKey, string> = {
  gun: "Shotgun", pistol: "Pistol", uc: "Under center", loaded: "Loaded box", light: "Light box", rz: "Red zone", third: "3rd & 4th down", short: "Short yardage",
};
const EXTRA: Record<RBExtraKey, { label: string; of: string }> = {
  stuffed: { label: "Stuffed", of: "carries" },
  open: { label: "Got open", of: "routes" },
  targeted: { label: "Targeted", of: "routes" },
  passBlock: { label: "Pass blocks won", of: "pass blocks" },
};
const ROUTE_KIND: Record<RBRouteKind, string> = { flats: "Flat / option", mid_curl: "Curl / screen", big_boy_route: "Other routes" };

const SPLIT_LABEL = new Map(RB_RUN_SPLITS.map((s) => [s.key, s.label]));
/** The splits table's two groups: the blocking in front of him, then where the run went. */
const SPLIT_GROUPS: readonly { group: string; keys: readonly SharedRunSplit["key"][] }[] = [
  { group: "Blocking scheme", keys: ["zone", "gap"] },
  { group: "Direction", keys: ["in", "out"] },
];

/** A phone has no room for the percentile columns: it reads under the number instead. */
function PhoneRank({ p }: { p: number | null }) {
  if (p == null) return null;
  return <span className={`sm:hidden ${TEXT[tierOfPctile(p)]}`}> · {ordinal(p)}</span>;
}

/**
 * His carries by blocking scheme and by direction: the success rate and the yards per carry side by side, each
 * with its own percentile, so a back who "just clears the bar" (high success, middling yards) reads apart from
 * one who "takes them to the house" (low success, high yards).
 */
function RunSplits({ splits }: { splits: readonly SharedRunSplit[] }) {
  const by = new Map(splits.map((s) => [s.key, s]));
  const hasYards = splits.some((s) => s.yardCarries > 0);
  return (
    <div className="relative mt-3 overflow-x-auto">
      <table className="w-full border-collapse whitespace-nowrap text-right text-[15px] tabular-nums text-ink-2 sm:min-w-[620px]">
        <thead>
          <tr className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">
            <th scope="col" className="pb-2.5 pr-3 text-left font-semibold">Runs</th>
            <th scope="col" className="hidden px-3 pb-2.5 font-semibold sm:table-cell">Carries</th>
            <th scope="col" className="px-2 pb-2.5 font-semibold sm:px-3">Success<span className="hidden sm:inline"> rate</span></th>
            <th scope="col" className="hidden px-3 pb-2.5 font-semibold sm:table-cell">Percentile</th>
            {hasYards && <th scope="col" className="px-2 pb-2.5 font-semibold sm:px-3">Yards / carry</th>}
            {hasYards && <th scope="col" className="hidden pb-2.5 pl-3 font-semibold sm:table-cell">Percentile</th>}
          </tr>
        </thead>
        <tbody>
          {SPLIT_GROUPS.flatMap(({ group, keys }) => [
            <tr key={`group:${group}`} className="border-t border-line">
              <td colSpan={hasYards ? 6 : 4} className="whitespace-normal pb-1 pt-3.5 text-left text-[11.5px] font-semibold uppercase tracking-[.1em] text-ink-3">{group}</td>
            </tr>,
            ...keys.map((key) => {
              const s = by.get(key);
              const n = s?.n ?? 0, open = s?.open ?? 0, yardCarries = s?.yardCarries ?? 0, yards = s?.yards ?? 0;
              const ypc = yardsPerCarry({ yardCarries, yards });
              return (
                <tr key={key} className="border-t border-line">
                  <th scope="row" className="py-3 pr-2 text-left font-semibold text-ink sm:pr-3">
                    {SPLIT_LABEL.get(key)}
                    <div className="text-[12px] font-normal text-ink-3 sm:hidden">{carries(n)}</div>
                  </th>
                  <td className="hidden px-3 py-3 sm:table-cell">{n}</td>
                  <td className="px-2 py-3 sm:px-3">
                    <div className="font-display text-[24px] font-bold leading-none text-ink">{formatRate(open, n)}</div>
                    {n > 0 && <div className="mt-1 text-[12px] text-ink-2">{open} of {n}<PhoneRank p={s?.pctile ?? null} /></div>}
                  </td>
                  <td className="hidden px-3 py-3 text-[14px] sm:table-cell"><Percentile p={s?.pctile ?? null} /></td>
                  {hasYards && (
                    <td className="px-2 py-3 sm:px-3">
                      <div className="font-display text-[24px] font-bold leading-none text-ink">{ypc == null ? "—" : ypc.toFixed(1)}</div>
                      {ypc != null && <div className="mt-1 text-[12px] text-ink-2">{yards} yds / {yardCarries}<PhoneRank p={s?.ypcPctile ?? null} /></div>}
                    </td>
                  )}
                  {hasYards && <td className="hidden py-3 pl-3 text-[14px] sm:table-cell"><Percentile p={s?.ypcPctile ?? null} /></td>}
                </tr>
              );
            }),
          ])}
        </tbody>
      </table>
    </div>
  );
}

export function RBCharts({ r }: { r: SharedRBReport }) {
  const sit = new Map(r.situations.map((s) => [s.key, s]));
  const row = (key: RBSituationKey, of?: number): RateTableRow => {
    const s = sit.get(key);
    return { key, label: SITUATION[key], n: s?.n ?? 0, open: s?.open ?? 0, pctile: s?.pctile ?? null, of };
  };
  const extra = new Map(r.extras.map((x) => [x.key, x]));
  const routes = extra.get("open")?.n ?? 0, passBlocks = extra.get("passBlock")?.n ?? 0;
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card title="Success by run concept" note="How often the carry was a success, by the blocking in front of him. Under each rate: successful carries of carries.">
          <div className="mt-3">
            <RunConceptChart rows={r.conceptRows} total={r.carries} kind="success" label="Run concepts: success rate on each" />
          </div>
          <ThirdsKey pos="RB" thin={`Under ${RB_TIER_MIN} carries`} />
        </Card>
        <Card title="Run mix" note="How much of his carries each concept is. A thicker arrow is a bigger share.">
          <div className="mt-3">
            <RunConceptChart rows={r.conceptRows} total={r.carries} kind="share" label="Run concepts: each one's share of his carries" />
          </div>
          <ShareKey most="Runs it more than most RBs" />
        </Card>
      </div>

      <Card title="Success rate by situation" note={`The same ${carries(r.carries)}, split by the formation, the box and the down.`}>
        <RateTable
          first="Situation" unit={["carry", "carries"]} hits="Successful" rate={["Success", " rate"]} total={r.carries}
          rows={[
            { key: "all", label: "All carries", n: r.carries, open: r.success, pctile: r.pctile },
            { group: "Formation" }, row("gun"), row("pistol"), row("uc"),
            { group: "The box" }, row("loaded"), row("light"),
            ...(r.tagged > 0 ? [
              { group: `Down and distance · tagged on ${r.tagged} of his ${carries(r.carries)}` },
              // Red zone isn't charted for RBs since 2026-12-16 (the user's call): only the two still charted show.
              row("third", r.tagged), row("short", r.tagged),
            ] : []),
          ]}
        />
        <Note>
          Percentile is where his rate ranks among the charted RBs with at least {RB_RANK_MIN.situation} carries in that row
          ({RB_RANK_MIN.all} overall); a dash means he, or too few others, has fewer.
          {r.tagged > 0 ? " The down and distance rows are a share of the carries tagged for them." : ""}
        </Note>
      </Card>

      {r.splits.some((s) => s.n > 0) && (
        <Card title="Run splits" note="His carries by the blocking in front of him and by where the run went: how often it was a success, beside how many yards it made.">
          <RunSplits splits={r.splits} />
          <Note>
            Each percentile is where that number ranks among the charted RBs with at least {RB_SPLIT_MIN_CARRIES} carries in the row; a dash means he,
            or too few others, has fewer. High success with middling yards is a back who clears the bar; lower success with high yards wins fewer runs
            and takes them further.
            {r.splits.some((s) => s.yardCarries > 0)
              ? " Yards are each carry's gain in the play-by-play (a run called back counts for what it gained); a carry with no line there is left out of yards per carry."
              : ""}
          </Note>
        </Card>
      )}

      <Card
        title="Beyond the carry"
        note={`Stuffed runs, and the ${plural(Math.max(0, r.snaps - r.carries), "snap")} he didn't carry it: ${plural(routes, "route")} and ${plural(passBlocks, "pass block")} among them.`}
      >
        <Tiles tiles={r.extras.map((x) => ({ key: x.key, label: EXTRA[x.key].label, of: EXTRA[x.key].of, n: x.n, open: x.open, pctile: x.pctile, fewerIsBetter: x.key === "stuffed" }))} />
        <Note>
          Ranked among the charted RBs with at least {RB_EXTRA_RANK_MIN.stuffed} carries (stuffed), {RB_EXTRA_RANK_MIN.open} routes (got open),
          {" "}{RB_EXTRA_RANK_MIN.targeted} routes (targeted) or {RB_EXTRA_RANK_MIN.passBlock} pass blocks.
        </Note>
      </Card>
    </div>
  );
}

export function RBGrids({ r }: { r: SharedRBReport }) {
  const sit = new Map(r.situations.map((s) => [s.key, s]));
  const routes = r.routeKinds.reduce((t, k) => t + k.n, 0);
  return (
    <div className="flex flex-col gap-5">
      <Card title="Every run concept by situation" note="Success rate on every run concept from each formation and into each box. Under each rate: successful carries of carries.">
        <Grid
          size="six"
          first={["Concept", "carries · share"]}
          cols={[["Overall", carries(r.carries)], ...RB_SPLITS.map((k): [string, string] => [SITUATION[k], carries(sit.get(k)?.n ?? 0)])]}
          rows={[
            ...byCount(r.conceptRows).map((row) => ({
              key: row.concept, title: RUN_CONCEPT_LABEL[row.concept], sub: row.n > 0 ? `${carries(row.n)} · ${share(row.n, r.carries)}` : "0 carries",
              cells: [row, ...RB_SPLITS.map((k) => row.cov[k])],
            })),
            {
              key: "all", title: "All carries", sub: carries(r.carries), gold: true,
              cells: [{ n: r.carries, open: r.success, tier: tierOfPctile(r.pctile) }, ...RB_SPLITS.map((k) => {
                const s = sit.get(k);
                return { n: s?.n ?? 0, open: s?.open ?? 0, tier: tierOfPctile(s?.pctile ?? null) };
              })],
            },
          ]}
        />
        <GridKey pos="RB" thin="Too few carries to compare" />
        <Note>
          A box gets a colour once he has {RB_TIER_MIN} carries in it and at least {RADAR_MIN_DIST_SIZE} charted RBs do. The All carries row is
          coloured by his percentile. A carry is in one formation column and one box column, so a row&apos;s boxes add up to more than its total.
        </Note>
      </Card>

      <Card title="Routes out of the backfield" note={`His ${plural(routes, "route")}, by the kind of route.`}>
        <div className="relative mt-3 overflow-x-auto">
          <table className="w-full border-collapse whitespace-nowrap text-right text-[15px] tabular-nums text-ink-2 sm:min-w-[560px]">
            <thead>
              <tr className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">
                <th scope="col" className="pb-2.5 pr-3 text-left font-semibold">Route</th>
                <th scope="col" className="hidden px-3 pb-2.5 font-semibold sm:table-cell">Routes</th>
                <th scope="col" className="hidden px-3 pb-2.5 font-semibold sm:table-cell">% of routes</th>
                <th scope="col" className="px-2 pb-2.5 font-semibold sm:px-3">Targeted</th>
                <th scope="col" className="hidden px-3 pb-2.5 font-semibold sm:table-cell">Open</th>
                <th scope="col" className="pb-2.5 pl-2 font-semibold sm:pl-3">Open rate</th>
              </tr>
            </thead>
            <tbody>
              {r.routeKinds.map((k) => (
                <tr key={k.kind} className="border-t border-line">
                  <th scope="row" className="py-3 pr-2 text-left font-semibold text-ink sm:pr-3">
                    {ROUTE_KIND[k.kind]}
                    <div className="text-[12px] font-normal text-ink-3 sm:hidden">{plural(k.n, "route")} · {share(k.n, routes)}</div>
                  </th>
                  <td className="hidden px-3 py-3 sm:table-cell">{k.n}</td>
                  <td className="hidden px-3 py-3 sm:table-cell">{share(k.n, routes)}</td>
                  <td className="px-2 py-3 sm:px-3">{k.n > 0 ? `${k.targeted} of ${k.n}` : "—"}</td>
                  <td className="hidden px-3 py-3 sm:table-cell">{k.n > 0 ? `${k.open} of ${k.n}` : "—"}</td>
                  <td className="py-3 pl-2 sm:pl-3">
                    <div className="font-display text-[24px] font-bold leading-none text-ink">{formatRate(k.open, k.n)}</div>
                    {k.n > 0 && <div className="mt-1 text-[12px] text-ink-2 sm:hidden">{k.open} of {k.n}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
