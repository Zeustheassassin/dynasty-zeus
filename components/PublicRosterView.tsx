"use client";
import { useEffect, useState } from "react";
import { sleeperApi } from "../lib/sleeperApi";
import { fetchLeagueStartup } from "../hooks/leagueStartupFetch";
import { getFcValuesRaw } from "../lib/fcValuesStore";
import { getLeagueNumQbs } from "../lib/helpers/scoring";
import { withFantasyPositions } from "../lib/helpers/playerPosition";
import {
  buildPublicRoster, fcValuesBySleeperId,
  type PublicRosterView as RosterView, type PublicRosterPlayerInfo,
} from "../lib/helpers/publicRoster";
import { logger } from "../lib/logger";
import { withRetry } from "../lib/withRetry";
import type { NextSeasonRow } from "../lib/projections/outlook";
import type { SleeperLeague } from "../lib/types";
import { ShareLinkButton } from "./shared/ShareLinkButton";
import { PublicHeader, PublicNotice, PublicPage } from "./shared/PublicPage";
import { CARD } from "./scouting/shared/look";
import { buttonClass } from "./ui/Button";
import { PicksCard, RoomCard, RoomFacts, RosterEmpty, RosterRow, RosterRows, ROSTER_GRID } from "./roster/RosterCards";

const log = logger("components/PublicRosterView");

type LoadState =
  | { status: "loading" }
  | { status: "ready"; view: RosterView }
  | { status: "missing" }
  | { status: "error" };

type SlimPlayer = PublicRosterPlayerInfo & { position: string; fantasy_positions?: string[] | null };

/** The slim player map from the shared, CDN-cached /api/players proxy (the same one the app loads). */
async function loadPlayers(): Promise<Record<string, SlimPlayer>> {
  const res = await fetch("/api/players");
  if (!res.ok) throw new Error(`players ${res.status}`);
  const body: { players?: Record<string, SlimPlayer> } = await res.json();
  if (!body?.players || Object.keys(body.players).length === 0) throw new Error("players response was empty");
  return withFantasyPositions(body.players);
}

/** The route answered, and not with the lines (no database key on this server, no save yet, a failed read). */
class LinesUnavailable extends Error {
  constructor(readonly status: number) { super(`next-season lines ${status}`); }
}

/**
 * The model's next-season lines from the public, CDN-cached /api/next-season-lines: the save the app reads behind
 * sign-in, so the league is priced here as it is on its owner's League page. Null when they can't be read (a dropped
 * request or a failed read is tried once more): the roster still shows, on the flat stand-in leagueValues falls back
 * to, as the app does before its own lines load.
 */
async function loadNextLines(): Promise<NextSeasonRow[] | null> {
  try {
    return await withRetry(async () => {
      const res = await fetch("/api/next-season-lines");
      if (!res.ok) throw new LinesUnavailable(res.status);
      const body: { rows?: NextSeasonRow[] } = await res.json();
      if (!Array.isArray(body?.rows) || body.rows.length === 0) throw new LinesUnavailable(res.status);
      return body.rows;
    }, 2, (err) => !(err instanceof LinesUnavailable) || err.status === 502);
  } catch (err) {
    log.warn("next-season lines unavailable: the values are the flat stand-in", { err: String(err) });
    return null;
  }
}

interface PublicRosterViewProps {
  leagueId: string;
  rosterId: number;
}

/** Read-only roster anyone can open from a shared link — no login, nothing personal. Everything
 *  loads through the app's public proxies (/api/sleeper/*, /api/players, /api/fc-values) and the model's
 *  next-season lines (/api/next-season-lines). */
export default function PublicRosterView({ leagueId, rosterId }: PublicRosterViewProps) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    // What the league call settled to, readable from the catch below (undefined = not settled).
    const leagueResult: { value?: SleeperLeague | null } = {};
    (async () => {
      try {
        const leagueP = sleeperApi.getLeagueInfo(leagueId).then((l) => (leagueResult.value = l));
        // Values depend on the league's QB format, so they start as soon as the league is in.
        const fcP = leagueP.then((l) => (l ? getFcValuesRaw(getLeagueNumQbs(l) === 1 ? 1 : 2, true) : null));
        const [league, rosters, users, tradedPicks, drafts, players, fcRaw, next] = await Promise.all([
          leagueP,
          sleeperApi.getLeagueRosters(leagueId),
          sleeperApi.getLeagueUsers(leagueId),
          sleeperApi.getLeagueTradedPicks(leagueId),
          sleeperApi.getLeagueDrafts(leagueId),
          loadPlayers(),
          fcP,
          loadNextLines(),
        ]);
        if (cancelled) return;
        if (!league || !fcRaw) { setState({ status: "missing" }); return; }
        // The league's startups, as the app reads them (kicker picks, startup draft plan S3); unreadable = the
        // picks as Sleeper has them.
        const startup = await fetchLeagueStartup(league, { rosters, tradedPicks, drafts }).catch(() => null);
        if (cancelled) return;
        const view = buildPublicRoster({
          startup,
          league, rosters, users, tradedPicks, drafts, players,
          fcValues: fcValuesBySleeperId(fcRaw),
          next,
          rosterId,
        });
        setState(view ? { status: "ready", view } : { status: "missing" });
      } catch (err) {
        if (cancelled) return;
        // Sleeper answers an unknown league id with null, so the league call settling to null means
        // a bad link, not an outage.
        if (leagueResult.value === null) { setState({ status: "missing" }); return; }
        log.warn("public roster load failed", { leagueId, rosterId, err: String(err) });
        setState({ status: "error" });
      }
    })();
    return () => { cancelled = true; };
  }, [leagueId, rosterId, attempt]);

  if (state.status === "ready") return <Roster view={state.view} leagueId={leagueId} rosterId={rosterId} />;
  return (
    <PublicPage>
      {state.status === "loading" && <LoadingSkeleton />}
      {state.status === "missing" && (
        <PublicNotice title="Roster not found" body="This link doesn't point to a team on Sleeper. Ask whoever sent it for a fresh link." />
      )}
      {state.status === "error" && (
        <PublicNotice title="Couldn't load this roster" body="Sleeper or the player values didn't answer. Give it a moment and try again.">
          <button
            type="button"
            onClick={() => { setState({ status: "loading" }); setAttempt((n) => n + 1); }}
            className={`mt-4 ${buttonClass("secondary")}`}
          >
            Try again
          </button>
        </PublicNotice>
      )}
    </PublicPage>
  );
}

function Roster({ view, leagueId, rosterId }: { view: RosterView; leagueId: string; rosterId: number }) {
  const subtitle = [view.ownerName !== view.teamName ? view.ownerName : "", view.leagueName].filter(Boolean).join(" · ");
  return (
    <PublicPage footer={<>Roster live from Sleeper. Values are FantasyCalc dynasty values adjusted for this league&apos;s scoring.</>}>
      <PublicHeader
        title={view.teamName}
        sub={<>
          {subtitle}
          {view.lineup && <span className="mt-1 block">Lineup: {view.lineup}</span>}
        </>}
        action={<ShareLinkButton path={`/roster/${leagueId}/${rosterId}`} title={`${view.teamName} · ${view.leagueName}`} />}
      />

      <div className={ROSTER_GRID}>
        {view.columns.map((col) => (
          <RoomCard
            key={col.pos}
            heading="h2"
            label={`${col.pos} room`}
            title={col.pos}
            rank={col.rank}
            teamCount={view.teamCount}
            facts={<RoomFacts totalValue={col.totalValue} avgAge={col.avgAge} />}
          >
            {col.players.length === 0 ? (
              <RosterEmpty>No players</RosterEmpty>
            ) : (
              <RosterRows>
                {col.players.map((p) => (
                  <RosterRow key={p.id} name={p.name} role={p.role} value={p.value} />
                ))}
              </RosterRows>
            )}
          </RoomCard>
        ))}
        <PicksCard
          heading="h2"
          count={view.pickCount}
          years={view.picksByYear.map(({ year, picks }) => ({ year, picks: picks.map((p) => ({ key: p.key, label: p.label, from: p.fromName, kicker: p.kicker })) }))}
        />
      </div>
    </PublicPage>
  );
}

function LoadingSkeleton() {
  return (
    <div role="status" aria-label="Loading roster">
      <div className="mb-5 space-y-2">
        <div className="h-8 w-56 animate-pulse rounded-[9px] bg-card" />
        <div className="h-3.5 w-64 animate-pulse rounded bg-card" />
      </div>
      <div className={ROSTER_GRID}>
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className={`${CARD} h-72 animate-pulse`} />
        ))}
      </div>
    </div>
  );
}
