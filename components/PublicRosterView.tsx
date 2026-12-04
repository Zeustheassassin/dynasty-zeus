"use client";
import { useEffect, useState } from "react";
import { sleeperApi } from "../lib/sleeperApi";
import { getFcValuesRaw } from "../lib/fcValuesStore";
import { getLeagueNumQbs } from "../lib/helpers/scoring";
import { withFantasyPositions } from "../lib/helpers/playerPosition";
import {
  buildPublicRoster, fcValuesBySleeperId,
  type PublicRosterView as RosterView, type PublicRosterPlayerInfo,
} from "../lib/helpers/publicRoster";
import { logger } from "../lib/logger";
import type { SleeperLeague } from "../lib/types";
import { ShareLinkButton } from "./shared/ShareLinkButton";
import { PublicHeader, PublicNotice, PublicPage } from "./shared/PublicPage";
import { CARD } from "./scouting/shared/look";
import { buttonClass } from "./ui/Button";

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

interface PublicRosterViewProps {
  leagueId: string;
  rosterId: number;
}

/** Read-only roster anyone can open from a shared link — no login, nothing personal. Everything
 *  loads through the app's public proxies (/api/sleeper/*, /api/players, /api/fc-values). */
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
        const [league, rosters, users, tradedPicks, drafts, players, fcRaw] = await Promise.all([
          leagueP,
          sleeperApi.getLeagueRosters(leagueId),
          sleeperApi.getLeagueUsers(leagueId),
          sleeperApi.getLeagueTradedPicks(leagueId),
          sleeperApi.getLeagueDrafts(leagueId),
          loadPlayers(),
          fcP,
        ]);
        if (cancelled) return;
        if (!league || !fcRaw) { setState({ status: "missing" }); return; }
        const view = buildPublicRoster({
          league, rosters, users, tradedPicks, drafts, players,
          fcValues: fcValuesBySleeperId(fcRaw),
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

/** One room's card (or the picks'): the title with its rank in the league, then its rows under a hairline each. */
function RoomCard({ label, title, rank, teamCount, facts, children }: {
  label: string;
  title: string;
  /** 1 = the most value at this position in the league; 0 or less = no rank. */
  rank?: number;
  teamCount?: number;
  facts: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={label} className={`${CARD} flex flex-col`}>
      <div className="px-4 pb-3 pt-3.5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-[16px] font-semibold text-ink">{title}</h2>
          {rank != null && (
            <span className="whitespace-nowrap text-[12px] text-ink-3" title={rank > 0 ? `${ordinalRank(rank)} most ${title} value of ${teamCount} teams` : "No rank"}>
              <span className="font-display text-[22px] font-bold leading-none tabular-nums text-ink">{rank > 0 ? `#${rank}` : "—"}</span>
              {rank > 0 && teamCount ? <> of {teamCount}</> : null}
            </span>
          )}
        </div>
        <div className="mt-1 text-[12px] text-ink-3">{facts}</div>
      </div>
      {children}
    </section>
  );
}

function ordinalRank(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

const EMPTY = "border-t border-line px-4 py-3 text-[13px] text-ink-3";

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

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {view.columns.map((col) => (
          <RoomCard
            key={col.pos}
            label={`${col.pos} room`}
            title={col.pos}
            rank={col.rank}
            teamCount={view.teamCount}
            facts={<>
              Value <span className="font-medium tabular-nums text-ink-2">{col.totalValue.toLocaleString()}</span>
              {col.avgAge != null && <> · Age <span className="font-medium tabular-nums text-ink-2">{col.avgAge.toFixed(1)}</span></>}
            </>}
          >
            {col.players.length === 0 ? (
              <div className={EMPTY}>No players</div>
            ) : (
              <ol>
                {col.players.map((p) => (
                  <li key={p.id} className="flex min-h-11 items-center justify-between gap-2 border-t border-line px-4 py-1.5">
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium text-ink">{p.name}</span>
                      <span className="block text-[12px] text-ink-3">{p.role}</span>
                    </span>
                    <span className="whitespace-nowrap text-[13px] tabular-nums text-ink-2">{p.value.toLocaleString()}</span>
                  </li>
                ))}
              </ol>
            )}
          </RoomCard>
        ))}

        <RoomCard
          label="Draft picks"
          title="Picks"
          facts={<><span className="font-medium tabular-nums text-ink-2">{view.pickCount}</span> pick{view.pickCount === 1 ? "" : "s"} owned</>}
        >
          {view.picksByYear.length === 0 ? (
            <div className={EMPTY}>No picks</div>
          ) : (
            view.picksByYear.map(({ year, picks }) => (
              <div key={year}>
                <div className="border-t border-line bg-raised/40 px-4 py-1.5 text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">{year}</div>
                <ul>
                  {picks.map((pick) => (
                    <li key={pick.key} className="flex min-h-9 items-center justify-between gap-2 border-t border-line px-4 py-1">
                      <span className="whitespace-nowrap text-[13px] font-medium tabular-nums text-ink">{pick.label}</span>
                      <span className="truncate text-[12px] text-ink-3">{pick.fromName ? `via ${pick.fromName}` : "Own"}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </RoomCard>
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
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className={`${CARD} h-72 animate-pulse`} />
        ))}
      </div>
    </div>
  );
}
