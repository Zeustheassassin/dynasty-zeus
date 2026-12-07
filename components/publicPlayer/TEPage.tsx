// A TE's shared player page (/player/{token}; the user's approved mock-up, 2026-12-07): the WR page's routes and
// coverage (receiving.tsx), plus his blocks. Page 1 adds the block win-rate table (the play, the kind of block,
// who he blocked); page 2 adds a grid by where he lined up.
import { TE_BLOCK_RANK_MIN, TE_BLOCK_TIER_MIN, tierOfPctile, type SharedTEReport, type TEBlockKey, type TESpot } from "../../lib/scouting/sharedPlayer";
import { RADAR_MIN_DIST_SIZE } from "../../lib/scouting/radarTier";
import { Card, Grid, Note, RateTable, byCount, plural, share, type RateTableRow } from "./parts";
import { CoverageTable, RouteCoverageGrid, RouteTrees } from "./receiving";

const BLOCK: Record<TEBlockKey, string> = {
  all: "All blocks", run: "Run block", pass: "Pass block", inline: "Inline", move: "Movement", dl: "Lineman", lb: "Linebacker", db: "Defensive back",
};
const SPOT: Record<TESpot, string> = { inline: "Inline", slot: "Slot", wide: "Wide", wing: "Wing / backfield" };

export function TECharts({ r }: { r: SharedTEReport }) {
  const blk = new Map(r.blocks.map((b) => [b.key, b]));
  const total = blk.get("all")?.n ?? 0;
  const row = (key: TEBlockKey, of?: number): RateTableRow => {
    const b = blk.get(key);
    return { key, label: BLOCK[key], n: b?.n ?? 0, open: b?.open ?? 0, pctile: b?.pctile ?? null, of };
  };
  return (
    <div className="flex flex-col gap-5">
      <RouteTrees r={r} />
      <CoverageTable r={r} />
      {total > 0 && (
        <Card title="Block win rate" note={`His ${plural(total, "block")}, by the play, the kind of block and who he blocked.`}>
          <RateTable
            first="Block" unit={["block", "blocks"]} hits="Won" rate={["Win", " rate"]} total={total}
            rows={[
              row("all"),
              { group: "The play" }, row("run"), row("pass"),
              { group: "The block" }, row("inline"), row("move"),
              ...(r.blocksTagged > 0 ? [
                { group: `Who he blocked · tagged on ${r.blocksTagged} of his ${plural(total, "block")}` },
                row("dl", r.blocksTagged), row("lb", r.blocksTagged), row("db", r.blocksTagged),
              ] : []),
            ]}
          />
          <Note>
            Percentile is where his win rate ranks among the charted TEs with at least {TE_BLOCK_RANK_MIN} blocks in that row;
            a dash means he, or too few others, has fewer.
          </Note>
        </Card>
      )}
    </div>
  );
}

export function TEGrids({ r }: { r: SharedTEReport }) {
  const blk = new Map(r.blocks.map((b) => [b.key, b]));
  const all = (key: TEBlockKey) => {
    const b = blk.get(key);
    return { n: b?.n ?? 0, open: b?.open ?? 0, tier: tierOfPctile(b?.pctile ?? null) };
  };
  return (
    <div className="flex flex-col gap-5">
      <RouteCoverageGrid r={r} />
      <Card title="By where he lined up" note={`His ${plural(r.snaps, "snap")} by alignment: how often he got open on a route from there, and how often he won the block.`}>
        <Grid
          size="three"
          first={["Lined up", "snaps · share"]}
          cols={[["Routes", `${plural(r.routes, "route")} · open`], ["Run blocks", `${plural(all("run").n, "block")} · won`], ["Pass blocks", `${plural(all("pass").n, "block")} · won`]]}
          rows={[
            ...byCount(r.spots).map((s) => ({
              key: s.spot, title: SPOT[s.spot], sub: s.n > 0 ? `${plural(s.n, "snap")} · ${share(s.n, r.snaps)}` : "0 snaps",
              cells: [s.routes, s.run, s.pass],
            })),
            {
              key: "all", title: "All snaps", sub: plural(r.snaps, "snap"), gold: true,
              cells: [{ n: r.routes, open: r.open, tier: tierOfPctile(r.pctile) }, all("run"), all("pass")],
            },
          ]}
        />
        <Note>
          A box gets a colour once he has {TE_BLOCK_TIER_MIN} routes or blocks in it and at least {RADAR_MIN_DIST_SIZE} charted TEs do.
          The All snaps row is coloured by his percentile. Snaps also count the plays he was a decoy.
        </Note>
      </Card>
    </div>
  );
}
