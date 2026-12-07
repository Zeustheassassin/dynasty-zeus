"use client";
import { useState, type ReactNode } from "react";
import {
  CELL_TIER_MIN, COVERAGE_RANK_MIN, ROUTE_TIER_MIN, SHARED_COVERAGES, SHARED_COVERAGE_LABEL, playerSharePath, tierOfPctile,
  type SharedCount, type SharedPlayerReport, type SharedPlayerResult, type SharedPlayerView,
} from "../lib/scouting/sharedPlayer";
import type { RadarTier } from "../lib/scouting/radarTier";
import { RADAR_MIN_DIST_SIZE } from "../lib/scouting/radarTier";
import RouteTreeChart, { formatRate } from "./scouting/shared/RouteTreeChart";
import { ShareLinkButton } from "./shared/ShareLinkButton";
import { PublicNotice, PublicPage, updatedText } from "./shared/PublicPage";
import { BLURB, CARD } from "./scouting/shared/look";
import Tabs from "./ui/Tabs";

interface PublicPlayerViewProps {
  token: string;
  result: SharedPlayerResult;
  /** `?view=tree` opens on the second page. */
  initialView?: SharedPlayerView;
}

/** Read-only page for one WR that anyone can open from a shared link (the user's approved mock-up, 2026-12-07):
 *  page 1 his two route trees and success rate against each coverage, page 2 every route against every coverage.
 *  Every rate carries the count behind it. In the site's look, like the other shared pages (PublicPage). */
export default function PublicPlayerView({ token, result, initialView = "charts" }: PublicPlayerViewProps) {
  if (result.status === "missing") {
    return <PublicPage><PublicNotice title="Player page not found" body="This link doesn't point to a shared player page. Ask whoever sent it for a fresh link." /></PublicPage>;
  }
  if (result.status === "error") {
    return <PublicPage><PublicNotice title="Couldn't load this page" body="The page didn't answer. Give it a moment and reload." /></PublicPage>;
  }
  return <Player token={token} report={result.player.report} updatedAt={result.player.updatedAt} initialView={initialView} />;
}

const DOT: Record<RadarTier, string> = { top: "bg-good", mid: "bg-gold", bot: "bg-bad", none: "bg-slate-500" };
const CELL: Record<RadarTier, string> = { top: "bg-good/20", mid: "bg-gold/20", bot: "bg-bad/20", none: "bg-raised" };

/** 1st, 2nd, 3rd, 4th, 11th ... (overviewStats.ts has the app's; the public page stays clear of the scoring code). */
function ordinal(n: number): string {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

const routes = (n: number) => `${n} ${n === 1 ? "route" : "routes"}`;
const share = (n: number, of: number) => formatRate(n, n > 0 ? of : 0);

const VIEWS: { id: SharedPlayerView; label: string; short: string }[] = [
  { id: "charts", label: "Route charts", short: "Charts" },
  { id: "tree", label: "Full route tree by coverage", short: "By coverage" },
];

function Player({ token, report: r, updatedAt, initialView }: { token: string; report: SharedPlayerReport; updatedAt: string; initialView: SharedPlayerView }) {
  const [view, setView] = useState<SharedPlayerView>(initialView);
  const updated = updatedText(updatedAt);
  const path = playerSharePath(token) + (view === "tree" ? "?view=tree" : "");
  const who = [r.pos, r.school, r.jersey ? `#${r.jersey}` : null, r.ht, r.wt != null ? `${r.wt} lb` : null].filter(Boolean).join(" · ");

  function open(v: SharedPlayerView) {
    setView(v);
    // The address follows the page, so a link copied from page 2 opens on page 2.
    window.history.replaceState(null, "", v === "tree" ? "?view=tree" : window.location.pathname);
  }

  return (
    <PublicPage
      footer={(
        <>
          Success = he was open on the route, charted play by play from {r.games} {r.games === 1 ? "game" : "games"}.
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
          <Stat value={String(r.routes)} label="routes charted" />
          <Stat value={String(r.games)} label={r.games === 1 ? "game" : "games"} />
          <Stat value={formatRate(r.open, r.routes)} label={r.pctile != null ? `success rate · ${ordinal(r.pctile)} percentile` : "success rate"} />
          <ShareLinkButton path={path} title={r.name} label="Share" />
        </div>
      </header>

      <Tabs label="Player page" className="mb-5" active={view} onSelect={open} tabs={VIEWS} />

      {view === "charts" ? <Charts r={r} /> : <Tree r={r} />}
    </PublicPage>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <div className="font-display text-[32px] font-bold leading-none text-ink">{value}</div>
      <div className="mt-1 text-[12px] text-ink-3">{label}</div>
    </div>
  );
}

function Card({ title, note, children, className = "" }: { title: string; note: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={`${CARD} min-w-0 px-3 py-4 sm:px-5 sm:py-5 ${className}`}>
      <h2 className="font-display text-[24px] font-bold uppercase leading-none tracking-[.04em] text-ink">{title}</h2>
      <p className={`mt-1.5 ${BLURB}`}>{note}</p>
      {children}
    </section>
  );
}

function Key({ children }: { children: ReactNode }) {
  return <ul className="mt-3 flex flex-wrap justify-center gap-x-5 gap-y-2 text-[13px] text-ink-2">{children}</ul>;
}
function KeyItem({ swatch, children }: { swatch: ReactNode; children: ReactNode }) {
  return <li className="flex items-center gap-2">{swatch}{children}</li>;
}
const dot = (t: RadarTier) => <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${DOT[t]}`} />;

// ── Page 1: the two route trees and success rate vs coverage ──

function Charts({ r }: { r: SharedPlayerReport }) {
  const man = COVERAGE_RANK_MIN.man, press = COVERAGE_RANK_MIN.press;
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card title="Success by route" note="How often he was open, route by route. Under each rate: routes open of routes run.">
          <div className="mt-3">
            <RouteTreeChart rows={r.routeRows} total={r.routes} kind="success" label="Route tree: success rate on each route" />
          </div>
          <Key>
            <KeyItem swatch={dot("top")}>Top third of charted WRs</KeyItem>
            <KeyItem swatch={dot("mid")}>Middle third</KeyItem>
            <KeyItem swatch={dot("bot")}>Bottom third</KeyItem>
            <KeyItem swatch={dot("none")}>Under {ROUTE_TIER_MIN} routes</KeyItem>
          </Key>
        </Card>
        <Card title="Route share" note="How much of his route tree each route is. A thicker arrow is a bigger share.">
          <div className="mt-3">
            <RouteTreeChart rows={r.routeRows} total={r.routes} kind="share" label="Route tree: each route's share of his routes" />
          </div>
          <Key>
            <KeyItem swatch={<span aria-hidden="true" className="inline-block h-2.5 w-3.5 rounded-[3px] border border-hue-sky bg-hue-sky/20" />}>Runs it more than most WRs</KeyItem>
            <KeyItem swatch={<span aria-hidden="true" className="inline-block h-2.5 w-3.5 rounded-[3px] border border-line-strong bg-raised" />}>About typical</KeyItem>
            <KeyItem swatch={<span aria-hidden="true" className="inline-block h-2.5 w-3.5 rounded-[3px] border border-dashed border-line-strong" />}>Less than most</KeyItem>
          </Key>
        </Card>
      </div>

      <Card title="Success rate vs coverage" note={`The same ${routes(r.routes)}, split by the coverage he faced.`}>
        <div className="relative mt-3 overflow-x-auto">
          <table className="w-full border-collapse whitespace-nowrap text-right text-[15px] tabular-nums text-ink-2 sm:min-w-[560px]">
            <thead>
              <tr className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">
                <th scope="col" className="pb-2.5 pr-3 text-left font-semibold">Coverage</th>
                <th scope="col" className="hidden px-3 pb-2.5 font-semibold sm:table-cell">Routes</th>
                <th scope="col" className="hidden px-3 pb-2.5 font-semibold sm:table-cell">% of routes</th>
                <th scope="col" className="hidden px-3 pb-2.5 font-semibold sm:table-cell">Open</th>
                <th scope="col" className="px-2 pb-2.5 font-semibold sm:px-3">Success<span className="hidden sm:inline"> rate</span></th>
                <th scope="col" className="pb-2.5 pl-2 font-semibold sm:pl-3">Percentile</th>
              </tr>
            </thead>
            <tbody>
              {r.coverage.map((c) => (
                <tr key={c.key} className="border-t border-line">
                  <th scope="row" className="py-3 pr-2 text-left font-semibold text-ink sm:pr-3">
                    {SHARED_COVERAGE_LABEL[c.key]}
                    {/* A phone has no room for the count columns: they fold in here and under the rate. */}
                    <div className="text-[12px] font-normal text-ink-3 sm:hidden">{routes(c.n)} · {share(c.n, r.routes)}</div>
                  </th>
                  <td className="hidden px-3 py-3 sm:table-cell">{c.n}</td>
                  <td className="hidden px-3 py-3 sm:table-cell">{share(c.n, r.routes)}</td>
                  <td className="hidden px-3 py-3 sm:table-cell">{c.n > 0 ? `${c.open} of ${c.n}` : "—"}</td>
                  <td className="px-2 py-3 sm:px-3">
                    <div className="font-display text-[24px] font-bold leading-none text-ink">{formatRate(c.open, c.n)}</div>
                    {c.n > 0 && <div className="mt-1 text-[12px] text-ink-2 sm:hidden">{c.open} of {c.n}</div>}
                  </td>
                  <td className="py-3 pl-2 text-[14px] sm:pl-3">
                    {c.pctile == null ? <span className="text-ink-3">—</span> : (
                      <span className="inline-flex items-center justify-end gap-2.5">
                        <span aria-hidden="true" className="hidden h-1.5 w-[72px] overflow-hidden rounded-full bg-raised sm:block">
                          <span className={`block h-1.5 ${DOT[tierOfPctile(c.pctile)]}`} style={{ width: `${c.pctile}%` }} />
                        </span>
                        <span className="font-semibold text-ink sm:min-w-9">{ordinal(c.pctile)}</span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={`mt-3 ${BLURB}`}>
          Press routes are also counted under Man. Double is any route he was doubled on, whatever the coverage behind it.
          {" "}Percentile is where his rate ranks among the charted WRs with at least {man} routes against that coverage
          ({press} for press and double); a dash means he, or too few others, has fewer.
          {r.unmarked > 0 ? ` ${r.unmarked} of the ${routes(r.routes)} ${r.unmarked === 1 ? "has" : "have"} no coverage marked.` : ""}
        </p>
      </Card>
    </div>
  );
}

// ── Page 2: every route against every coverage ──

function Box({ c }: { c: Pick<SharedCount, "n" | "open" | "tier"> }) {
  if (c.n === 0) return <td className="rounded-lg px-3 py-2 text-center text-[15px] text-ink-3 ring-1 ring-inset ring-line">—</td>;
  return (
    <td className={`rounded-lg px-3 py-2 text-center ${CELL[c.tier]}`}>
      <div className="font-display text-[22px] font-bold leading-[1.1] text-ink">{formatRate(c.open, c.n)}</div>
      <div className="text-[12px] text-ink-2">{c.open} of {c.n}</div>
    </td>
  );
}

// The route's name stays in view while a phone scrolls the coverages sideways.
const PINNED = "sticky left-0 z-10 bg-card";

function Tree({ r }: { r: SharedPlayerReport }) {
  // Most-run route first; the tree's own order breaks a tie, and a route never run sits last.
  const rows = r.routeRows.map((row, i) => ({ row, i })).sort((a, b) => b.row.n - a.row.n || a.i - b.i).map(({ row }) => row);
  const head = (title: string, sub: string, left = false) => (
    <th key={title} scope="col" className={`whitespace-nowrap px-1 pb-1.5 font-normal ${left ? `${PINNED} w-[124px] text-left sm:w-auto` : "text-center"}`}>
      <div className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-2">{title}</div>
      <div className="text-[12px] text-ink-3">{sub}</div>
    </th>
  );
  const name = (title: string, sub: string, gold = false) => (
    <th scope="row" className={`${PINNED} pr-2 text-left font-normal`}>
      <div className={`font-display text-[20px] font-bold uppercase leading-[1.1] tracking-[.05em] ${gold ? "text-gold" : "text-ink"}`}>{title}</div>
      <div className="whitespace-nowrap text-[12px] text-ink-3">{sub}</div>
    </th>
  );
  return (
    <Card title="Full route tree by coverage" note="Success rate on every route against every coverage. Under each rate: routes open of routes run.">
      <div className="relative mt-3 overflow-x-auto">
        <table className="w-full min-w-[590px] table-fixed border-separate border-spacing-1.5 sm:min-w-[700px]">
          <thead>
            <tr>
              {head("Route", "routes · share", true)}
              {head("Overall", routes(r.routes))}
              {r.coverage.map((c) => head(SHARED_COVERAGE_LABEL[c.key], routes(c.n)))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.route}>
                {name(row.route, row.n > 0 ? `${routes(row.n)} · ${share(row.n, r.routes)}` : "0 routes")}
                <Box c={row} />
                {SHARED_COVERAGES.map((k) => <Box key={k} c={row.cov[k]} />)}
              </tr>
            ))}
            <tr>
              {name("All routes", routes(r.routes), true)}
              <Box c={{ n: r.routes, open: r.open, tier: tierOfPctile(r.pctile) }} />
              {r.coverage.map((c) => <Box key={c.key} c={{ n: c.n, open: c.open, tier: tierOfPctile(c.pctile) }} />)}
            </tr>
          </tbody>
        </table>
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-ink-2">
        <KeyItem swatch={dot("top")}>Top third of charted WRs in that box</KeyItem>
        <KeyItem swatch={dot("mid")}>Middle third</KeyItem>
        <KeyItem swatch={dot("bot")}>Bottom third</KeyItem>
        <KeyItem swatch={<span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-[3px] border border-line-strong bg-raised" />}>Too few routes to compare</KeyItem>
      </ul>
      <p className={`mt-3 ${BLURB}`}>
        A box gets a colour once he has {CELL_TIER_MIN} routes in it ({ROUTE_TIER_MIN} in the Overall column) and at least
        {" "}{RADAR_MIN_DIST_SIZE} charted WRs do. Press routes are also counted under Man, and Double is any route he was doubled on,
        so a row&apos;s boxes can add up to more than its total. The All routes row is coloured by his percentile.
      </p>
    </Card>
  );
}
