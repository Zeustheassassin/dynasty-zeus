// A QB's shared player page (/player/{token}; the user's approved mock-up, 2026-12-07): his on-target rate of
// graded throws. Page 1: by the route thrown to (the route tree), by depth and side (the field), and by coverage,
// pocket and platform. Page 2: every route, and every depth, against Man / Zone / Clean pocket / Pressured.
import { QB_DEPTHS, QB_RANK_MIN, QB_SPLITS, QB_TIER_MIN, tierOfPctile, type QBDepth, type QBSituationKey, type SharedQBReport } from "../../lib/scouting/sharedPlayer";
import { RADAR_MIN_DIST_SIZE } from "../../lib/scouting/radarTier";
import FieldChart from "../scouting/shared/FieldChart";
import RouteTreeChart from "../scouting/shared/RouteTreeChart";
import { Card, Grid, GridKey, Note, RateTable, ThirdsKey, byCount, plural, share, type RateTableRow } from "./parts";

const throws = (n: number) => plural(n, "throw");
const SITUATION: Record<QBSituationKey, string> = {
  man: "vs Man", zone: "vs Zone", clean: "Clean pocket", pressured: "Pressured", on: "On platform", off: "Off platform", run: "On the run",
};
const DEPTH: Record<QBDepth, [string, string]> = { short: ["Short", "under 10 yards"], mid: ["Intermediate", "10–20 yards"], deep: ["Deep", "20+ yards"] };
const THIN = `Under ${QB_TIER_MIN} throws`;

export function QBCharts({ r }: { r: SharedQBReport }) {
  const sit = new Map(r.situations.map((s) => [s.key, s]));
  const row = (key: QBSituationKey): RateTableRow => {
    const s = sit.get(key);
    return { key, label: SITUATION[key], n: s?.n ?? 0, open: s?.open ?? 0, pctile: s?.pctile ?? null };
  };
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card title="On target by route" note="How often his throw was on target, by the route he threw to. Under each rate: throws on target of throws graded.">
          <div className="mt-3">
            <RouteTreeChart rows={r.routeRows} total={r.throws} kind="success" unit="throw" label="Route tree: on-target rate by the route thrown to" />
          </div>
          <ThirdsKey pos="QB" thin={THIN} />
        </Card>
        <Card title="On target by depth" note="The same throws by how far downfield they went and to which side of the field.">
          <div className="mt-3">
            <FieldChart field={r.field} depthRows={r.depthRows} label="The field: on-target rate by depth and side" />
          </div>
          <ThirdsKey pos="QB" thin={THIN} />
        </Card>
      </div>

      <Card title="On-target rate by situation" note={`The same ${throws(r.throws)}, split by the coverage, the pocket and his platform.`}>
        <RateTable
          first="Situation" unit={["throw", "throws"]} hits="On target" rate={["On target", " rate"]} total={r.throws}
          rows={[
            { key: "all", label: "All throws", n: r.throws, open: r.onTarget, pctile: r.pctile },
            { group: "Coverage" }, row("man"), row("zone"),
            { group: "Pocket" }, row("clean"), row("pressured"),
            { group: "Platform" }, row("on"), row("off"), row("run"),
          ]}
        />
        <Note>
          A graded throw is a pass with its accuracy charted: throwaways, sacks, scrambles and tipped balls are left out.
          {" "}Percentile is where his rate ranks among the charted QBs with enough throws in that row ({QB_RANK_MIN.all} overall,
          {" "}{QB_RANK_MIN.man} against a coverage or from a clean pocket, {QB_RANK_MIN.pressured} pressured or on a platform);
          a dash means he, or too few others, has fewer.
          {r.noDepth > 0 ? ` ${r.noDepth} of the ${throws(r.throws)} ${r.noDepth === 1 ? "has" : "have"} no depth marked.` : ""}
        </Note>
      </Card>
    </div>
  );
}

export function QBGrids({ r }: { r: SharedQBReport }) {
  const sit = new Map(r.situations.map((s) => [s.key, s]));
  const cols: [string, string][] = [["Overall", throws(r.throws)], ...QB_SPLITS.map((k): [string, string] => [SITUATION[k], throws(sit.get(k)?.n ?? 0)])];
  const depth = new Map(r.depthRows.map((d) => [d.depth, d]));
  return (
    <div className="flex flex-col gap-5">
      <Card title="Every route by situation" note="On-target rate on every route he threw to, against each coverage and from each pocket. Under each rate: throws on target of throws graded.">
        <Grid
          first={["Route", "throws · share"]} cols={cols}
          rows={[
            ...byCount(r.routeRows).map((row) => ({
              key: row.route, title: row.route, sub: row.n > 0 ? `${throws(row.n)} · ${share(row.n, r.throws)}` : "0 throws",
              cells: [row, ...QB_SPLITS.map((k) => row.cov[k])],
            })),
            {
              key: "all", title: "All throws", sub: throws(r.throws), gold: true,
              cells: [{ n: r.throws, open: r.onTarget, tier: tierOfPctile(r.pctile) }, ...QB_SPLITS.map((k) => {
                const s = sit.get(k);
                return { n: s?.n ?? 0, open: s?.open ?? 0, tier: tierOfPctile(s?.pctile ?? null) };
              })],
            },
          ]}
        />
        <GridKey pos="QB" thin="Too few throws to compare" />
      </Card>
      <Card title="Every depth by situation" note="The same throws by how far downfield they went.">
        <Grid
          first={["Depth", "yards downfield · throws"]} cols={cols}
          rows={QB_DEPTHS.map((d) => {
            const row = depth.get(d);
            return {
              key: d, title: DEPTH[d][0], sub: `${DEPTH[d][1]} · ${throws(row?.n ?? 0)}`,
              cells: [row ?? { n: 0, open: 0, tier: "none" as const }, ...QB_SPLITS.map((k) => row?.cov[k] ?? { n: 0, open: 0, tier: "none" as const })],
            };
          })}
        />
        <Note>
          A box gets a colour once he has {QB_TIER_MIN} throws in it and at least {RADAR_MIN_DIST_SIZE} charted QBs do. The All throws row is
          coloured by his percentile. A throw is in one coverage column and one pocket column, so a row&apos;s boxes add up to more than its total.
        </Note>
      </Card>
    </div>
  );
}
