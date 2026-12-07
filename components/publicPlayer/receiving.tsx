// A receiver's pages of the shared player page (/player/{token}; the user's approved mock-ups, 2026-12-07): the two
// route trees, success rate vs coverage, and every route against every coverage. The WR page is these three; a
// TE's page (TEPage.tsx) adds his blocks.
import {
  CELL_TIER_MIN, COVERAGE_RANK_MIN, ROUTE_TIER_MIN, SHARED_COVERAGES, SHARED_COVERAGE_LABEL, tierOfPctile,
  type SharedTEReport, type SharedWRReport,
} from "../../lib/scouting/sharedPlayer";
import { RADAR_MIN_DIST_SIZE } from "../../lib/scouting/radarTier";
import RouteTreeChart from "../scouting/shared/RouteTreeChart";
import { Card, Grid, GridKey, Note, RateTable, ShareKey, ThirdsKey, byCount, plural, share } from "./parts";

type Receiver = SharedWRReport | SharedTEReport;
const routes = (n: number) => plural(n, "route");

/** Success by route and route share, side by side. */
export function RouteTrees({ r }: { r: Receiver }) {
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <Card title="Success by route" note="How often he was open, route by route. Under each rate: routes open of routes run.">
        <div className="mt-3">
          <RouteTreeChart rows={r.routeRows} total={r.routes} kind="success" label="Route tree: success rate on each route" />
        </div>
        <ThirdsKey pos={r.pos} thin={`Under ${ROUTE_TIER_MIN} routes`} />
      </Card>
      <Card title="Route share" note="How much of his route tree each route is. A thicker arrow is a bigger share.">
        <div className="mt-3">
          <RouteTreeChart rows={r.routeRows} total={r.routes} kind="share" label="Route tree: each route's share of his routes" />
        </div>
        <ShareKey most={`Runs it more than most ${r.pos}s`} />
      </Card>
    </div>
  );
}

export function CoverageTable({ r }: { r: Receiver }) {
  return (
    <Card title="Success rate vs coverage" note={`The same ${routes(r.routes)}, split by the coverage he faced.`}>
      <RateTable
        first="Coverage" unit={["route", "routes"]} hits="Open" rate={["Success", " rate"]} total={r.routes}
        rows={r.coverage.map((c) => ({ key: c.key, label: SHARED_COVERAGE_LABEL[c.key], n: c.n, open: c.open, pctile: c.pctile }))}
      />
      <Note>
        Press routes are also counted under Man. Double is any route he was doubled on, whatever the coverage behind it.
        {" "}Percentile is where his rate ranks among the charted {r.pos}s with at least {COVERAGE_RANK_MIN.man} routes against that coverage
        ({COVERAGE_RANK_MIN.press} for press and double); a dash means he, or too few others, has fewer.
        {r.unmarked > 0 ? ` ${r.unmarked} of the ${routes(r.routes)} ${r.unmarked === 1 ? "has" : "have"} no coverage marked.` : ""}
      </Note>
    </Card>
  );
}

export function RouteCoverageGrid({ r }: { r: Receiver }) {
  return (
    <Card title="Full route tree by coverage" note="Success rate on every route against every coverage. Under each rate: routes open of routes run.">
      <Grid
        first={["Route", "routes · share"]}
        cols={[["Overall", routes(r.routes)], ...r.coverage.map((c): [string, string] => [SHARED_COVERAGE_LABEL[c.key], routes(c.n)])]}
        rows={[
          // Most-run route first; the tree's own order breaks a tie, and a route never run sits last.
          ...byCount(r.routeRows).map((row) => ({
            key: row.route, title: row.route, sub: row.n > 0 ? `${routes(row.n)} · ${share(row.n, r.routes)}` : "0 routes",
            cells: [row, ...SHARED_COVERAGES.map((k) => row.cov[k])],
          })),
          {
            key: "all", title: "All routes", sub: routes(r.routes), gold: true,
            cells: [{ n: r.routes, open: r.open, tier: tierOfPctile(r.pctile) }, ...r.coverage.map((c) => ({ n: c.n, open: c.open, tier: tierOfPctile(c.pctile) }))],
          },
        ]}
      />
      <GridKey pos={r.pos} thin="Too few routes to compare" />
      <Note>
        A box gets a colour once he has {CELL_TIER_MIN} routes in it ({ROUTE_TIER_MIN} in the Overall column) and at least
        {" "}{RADAR_MIN_DIST_SIZE} charted {r.pos}s do. Press routes are also counted under Man, and Double is any route he was doubled on,
        so a row&apos;s boxes can add up to more than its total. The All routes row is coloured by his percentile.
      </Note>
    </Card>
  );
}
