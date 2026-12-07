"use client";
import { useState, type ReactNode } from "react";
import { playerSharePath, type SharedPlayerReport, type SharedPlayerResult, type SharedPlayerView } from "../lib/scouting/sharedPlayer";
import { formatRate } from "./scouting/shared/chartChip";
import { ShareLinkButton } from "./shared/ShareLinkButton";
import { PublicNotice, PublicPage, updatedText } from "./shared/PublicPage";
import Tabs from "./ui/Tabs";
import { Stat, ordinal, plural } from "./publicPlayer/parts";
import { QBCharts, QBGrids } from "./publicPlayer/QBPage";
import { RBCharts, RBGrids } from "./publicPlayer/RBPage";
import { CoverageTable, RouteCoverageGrid, RouteTrees } from "./publicPlayer/receiving";
import { TECharts, TEGrids } from "./publicPlayer/TEPage";

interface PublicPlayerViewProps {
  token: string;
  result: SharedPlayerResult;
  /** `?view=tree` opens on the second page. */
  initialView?: SharedPlayerView;
}

/** Read-only page for one prospect that anyone can open from a shared link (the user's approved mock-ups, 2026-12-07).
 *  Two pages a position, each position with its own numbers: page 1 his charts and a table of rates, page 2 the
 *  grids behind them. Every rate carries the count behind it. In the site's look, like the other shared pages. */
export default function PublicPlayerView({ token, result, initialView = "charts" }: PublicPlayerViewProps) {
  if (result.status === "missing") {
    return <PublicPage><PublicNotice title="Player page not found" body="This link doesn't point to a shared player page. Ask whoever sent it for a fresh link." /></PublicPage>;
  }
  if (result.status === "error") {
    return <PublicPage><PublicNotice title="Couldn't load this page" body="The page didn't answer. Give it a moment and reload." /></PublicPage>;
  }
  return <Player token={token} report={result.player.report} updatedAt={result.player.updatedAt} initialView={initialView} />;
}

/** What one position's page is made of: the header's numbers, the two pages and their names, and what its rate means. */
interface Layout {
  stats: [string, string][];
  /** The two tabs: the full name and a phone's. */
  tabs: [[string, string], [string, string]];
  charts: ReactNode;
  grids: ReactNode;
  /** Ends with the games it was charted from, e.g. "... charted play by play from". */
  meaning: string;
}

const ranked = (label: string, pctile: number | null) => (pctile != null ? `${label} · ${ordinal(pctile)} percentile` : label);
const games = (n: number): [string, string] => [String(n), n === 1 ? "game" : "games"];

function layoutOf(r: SharedPlayerReport): Layout {
  switch (r.pos) {
    case "QB":
      return {
        stats: [[String(r.throws), "throws graded"], games(r.games), [formatRate(r.onTarget, r.throws), ranked("on target", r.pctile)]],
        tabs: [["Throw charts", "Charts"], ["Every route by situation", "By situation"]],
        charts: <QBCharts r={r} />, grids: <QBGrids r={r} />,
        meaning: "On target = the throw wasn't high, low, in front or behind, charted throw by throw from",
      };
    case "RB":
      return {
        stats: [[String(r.carries), "carries charted"], games(r.games), [formatRate(r.success, r.carries), ranked("success rate", r.pctile)]],
        tabs: [["Run charts", "Charts"], ["Every run concept by situation", "By situation"]],
        charts: <RBCharts r={r} />, grids: <RBGrids r={r} />,
        meaning: "Success = the carry was marked a success when it was charted, play by play from",
      };
    case "TE": {
      const blocks = r.blocks.find((b) => b.key === "all")?.n ?? 0;
      return {
        stats: [[String(r.routes), "routes charted"], [String(blocks), "blocks charted"], games(r.games), [formatRate(r.open, r.routes), ranked("route success", r.pctile)]],
        tabs: [["Route and block charts", "Charts"], ["Full route tree by coverage", "By coverage"]],
        charts: <TECharts r={r} />, grids: <TEGrids r={r} />,
        meaning: "Success = he was open on the route; a block is won or lost as it was charted. Play by play from",
      };
    }
    default:
      return {
        stats: [[String(r.routes), "routes charted"], games(r.games), [formatRate(r.open, r.routes), ranked("success rate", r.pctile)]],
        tabs: [["Route charts", "Charts"], ["Full route tree by coverage", "By coverage"]],
        charts: <div className="flex flex-col gap-5"><RouteTrees r={r} /><CoverageTable r={r} /></div>,
        grids: <RouteCoverageGrid r={r} />,
        meaning: "Success = he was open on the route, charted play by play from",
      };
  }
}

function Player({ token, report: r, updatedAt, initialView }: { token: string; report: SharedPlayerReport; updatedAt: string; initialView: SharedPlayerView }) {
  const [view, setView] = useState<SharedPlayerView>(initialView);
  const updated = updatedText(updatedAt);
  const path = playerSharePath(token) + (view === "tree" ? "?view=tree" : "");
  const who = [r.pos, r.school, r.jersey ? `#${r.jersey}` : null, r.ht, r.wt != null ? `${r.wt} lb` : null].filter(Boolean).join(" · ");
  const layout = layoutOf(r);

  function open(v: SharedPlayerView) {
    setView(v);
    // The address follows the page, so a link copied from page 2 opens on page 2.
    window.history.replaceState(null, "", v === "tree" ? "?view=tree" : window.location.pathname);
  }

  return (
    <PublicPage
      footer={(
        <>
          {layout.meaning} {plural(r.games, "game")}.
          {updated ? ` Updated ${updated}.` : ""}
        </>
      )}
    >
      <header className="mb-4 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="min-w-0">
          <p className="text-[12px] font-semibold uppercase tracking-[.14em] text-ink-3">
            Scouting report{r.classYear != null ? ` · ${r.classYear} draft class` : ""}
          </p>
          <h1 className="mt-1.5 break-words font-display text-[40px] font-bold uppercase leading-[.95] tracking-[.01em] text-ink sm:text-[56px]">{r.name}</h1>
          {who && <p className="mt-2 text-[15px] text-ink-2">{who}</p>}
        </div>
        <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
          {layout.stats.map(([value, label]) => <Stat key={label} value={value} label={label} />)}
          <ShareLinkButton path={path} title={r.name} label="Share" />
        </div>
      </header>

      <Tabs
        label="Player page" className="mb-5" active={view} onSelect={open}
        tabs={[
          { id: "charts", label: layout.tabs[0][0], short: layout.tabs[0][1] },
          { id: "tree", label: layout.tabs[1][0], short: layout.tabs[1][1] },
        ]}
      />

      {view === "charts" ? layout.charts : layout.grids}
    </PublicPage>
  );
}
