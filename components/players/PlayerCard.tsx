"use client";
// ============================================================
// The player card (site revamp R10, 2026-12-03): a player's name anywhere in
// the app opens this small card in place of the old full player pages (the
// user: "I just don't really look at the player pages"). What it shows:
//   value       dynasty and redraft market value in the selected league's
//               format (FantasyCalc's own when no league is picked), and the
//               model's rank beside the market's (hooks/useModelMarket.ts)
//   over time   his value each saved day, the move over 30 and 90 days, the
//               high and the low (ValueOverTime.tsx; competitor sweep W3)
//   trades      every team's trades of him in the leagues on the account,
//               from the kept trades, his value that day beside today's
//               (PlayerTrades.tsx; competitor sweep W5)
//   other leagues  real trades of him in a sample of leagues the user isn't
//               in, kept by the network-trades cron (OutsideTrades.tsx;
//               competitor sweep W10)
//   projection  the model's points still to come this season and next
//               season's points a game × games, the selected league's scoring
//   contract    his NFL deal and the coming season's call (Players → Contracts)
//   depth chart his place on the user's own chart for the season to come
//               (Players → Depth Charts; offseason depth chart plan D5)
//   yours       how many of the user's leagues he is in and starts in, who has
//               him in the selected league, and the user's stance on him
//   scouting    the user's own grade, when he was one of the user's prospects
//               (linked to Sleeper on Scouting → Sleeper Links)
// The Projections page (the Projections Hub's player page, his week, season
// and role) is one tap away.
// ============================================================
import { useEffect, useMemo, useState } from "react";
import { usePlayers } from "../../lib/PlayersContext";
import { useLeague } from "../../lib/LeagueContext";
import { useValues } from "../../lib/ValuesContext";
import { useModalBehavior } from "../../lib/hooks/useModalBehavior";
import { useContractSituation } from "../../hooks/useContractSituation";
import { useChartRead } from "../../hooks/useChartRead";
import { chartLine } from "../../lib/depthChartPlaces";
import { useRoleReads } from "../../hooks/useRoleReads";
import { isOutOfPosition, positionDetail, readPosition } from "../../lib/outOfPosition";
import { useModelMarket } from "../../hooks/useModelMarket";
import { SHORT_SEASON_GAMES } from "../../lib/projections/modelValue";
import { activeStance, MY_STANCES, THEIR_STANCES, type PlayerStances, type Stance } from "../../lib/helpers/generator/stances";
import { formatGrade, gradeTier } from "../../lib/scouting/prospectGrade";
import { logger } from "../../lib/logger";
import { ContractChips } from "../contracts/ContractSituation";
import ValueOverTime from "./ValueOverTime";
import PlayerTrades from "./PlayerTrades";
import OutsideTrades from "./OutsideTrades";
import { useAuth } from "../../lib/AuthContext";
import { rosterOwnerFromOverview, type KeptTradeMe } from "../../lib/helpers/keptTrades";
import type { LeagueOverviewEntry, SleeperUser } from "../../lib/types";
import { StancePicker } from "../shared/StancePicker";
import { PlayerPhoto, TeamLogo } from "../ui/Media";
import { Chip, Label } from "../LeagueHub/page/Bars";
import { injuryMark } from "../DataHub/dataHubHelpers";
import type { ShareEntry } from "../DataHub/dataHubTypes";

const log = logger("components/players/PlayerCard");

export interface PlayerCardProps {
  playerId: string;
  onClose: () => void;
  /** Opens his page in Players → Projections. */
  onOpenProjections: (id: string) => void;
  shares: Record<string, ShareEntry>;
  totalLeagues: number;
  playerStances: PlayerStances;
  onSetPlayerStance: (playerId: string, stance: Stance | null) => void;
  /** 0 outside the regular season. */
  currentNflWeek: number;
  /** The linked Sleeper account (whose side of a trade is the user's). */
  sleeperUser: SleeperUser | null;
  /** The leagues on the account (current names, who holds each roster today). */
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
}

// ── The user's scouting grade ───────────────────────────────────

export interface ScoutGrade {
  grade: number;
  /** "post" once the user graded him after the NFL draft. */
  kind: "pre" | "post";
  classYear: number;
}

const gradeReads = new Map<string, Promise<ScoutGrade | null>>();

/** The user's grade on a prospect linked to this Sleeper id (the newest class if more than one), read once a session. */
function readScoutGrade(sleeperId: string): Promise<ScoutGrade | null> {
  const hit = gradeReads.get(sleeperId);
  if (hit) return hit;
  const promise = (async () => {
    const { supabase } = await import("../../lib/supabaseclient");
    const { data, error } = await supabase.from("prospects")
      .select("draft_class_year, pre_draft_grade, post_draft_grade")
      .eq("sleeper_id", sleeperId).order("draft_class_year", { ascending: false }).limit(1);
    if (error) throw new Error(error.message);
    const row = (data?.[0] ?? null) as { draft_class_year: number; pre_draft_grade: number | null; post_draft_grade: number | null } | null;
    if (!row) return null;
    if (row.post_draft_grade != null) return { grade: Number(row.post_draft_grade), kind: "post" as const, classYear: row.draft_class_year };
    if (row.pre_draft_grade != null) return { grade: Number(row.pre_draft_grade), kind: "pre" as const, classYear: row.draft_class_year };
    return null;
  })();
  gradeReads.set(sleeperId, promise);
  promise.catch((err) => {
    gradeReads.delete(sleeperId);
    log.warn("scouting grade read failed", { err: String(err) });
  });
  return promise;
}

function useScoutGrade(sleeperId: string): ScoutGrade | null | undefined {
  const [got, setGot] = useState<{ id: string; grade: ScoutGrade | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    readScoutGrade(sleeperId).then((grade) => { if (!cancelled) setGot({ id: sleeperId, grade }); }, () => { if (!cancelled) setGot({ id: sleeperId, grade: null }); });
    return () => { cancelled = true; };
  }, [sleeperId]);
  return got?.id === sleeperId ? got.grade : undefined;
}

// ── The card ───────────────────────────────────────────────────

/** League chips shown before "Show all" (starting leagues come first). */
const LEAGUES_SHOWN = 8;
const fmt = (v: number | null | undefined) => (v == null || v <= 0 ? "—" : Math.round(v).toLocaleString());
const money = (v: number | null | undefined) => (v == null ? null : `$${v.toFixed(1)}M`);
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v)).toLocaleString()}`;

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string | null; tone?: "good" | "bad" }) {
  return (
    <div className="min-w-0">
      <Label>{label}</Label>
      <div className="font-display text-[26px] font-bold leading-tight tabular-nums text-ink">{value}</div>
      {sub && <div className={`text-[12px] ${tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : "text-ink-3"}`}>{sub}</div>}
    </div>
  );
}

function Block({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section aria-label={label} className="border-t border-line px-[18px] py-3">
      <Label>{label}</Label>
      <div className="mt-1.5 space-y-1.5 text-[13px] text-ink-2">{children}</div>
    </section>
  );
}

export default function PlayerCard({
  playerId, onClose, onOpenProjections, shares, totalLeagues, playerStances, onSetPlayerStance, currentNflWeek,
  sleeperUser, leagueOverviewData,
}: PlayerCardProps) {
  useModalBehavior(onClose);
  const players = usePlayers();
  const { selectedLeague, rosters, users } = useLeague();
  const { leagueAdjustedFcValues, leagueAdjustedRedraftValues, rawFcValues, rawRedraftValues, pickFcValues } = useValues();
  const { supabaseUser } = useAuth();
  const mm = useModelMarket(selectedLeague, rosters.length, currentNflWeek);
  const { situation, loading: contractsLoading, error: contractsError } = useContractSituation();
  const scout = useScoutGrade(playerId);
  const chart = useChartRead(players, Object.keys(rawFcValues).length ? rawFcValues : leagueAdjustedFcValues);
  const [allLeagues, setAllLeagues] = useState(false);

  const p = players[playerId];
  const name = p?.full_name || `${p?.first_name ?? ""} ${p?.last_name ?? ""}`.trim() || playerId;
  const pos = p?.position ?? "";
  // D7c: a receiver's college role fits against his place on the chart (read only for a WR).
  const roleReads = useRoleReads(chart?.season ?? 0, chart != null && pos === "WR");
  const mark = injuryMark(p?.injury_status);

  // In a league's format when one is picked; FantasyCalc's own otherwise.
  const inLeague = selectedLeague != null;
  const dynasty = inLeague ? leagueAdjustedFcValues[playerId] : rawFcValues[playerId] ?? leagueAdjustedFcValues[playerId];
  const redraft = inLeague ? leagueAdjustedRedraftValues[playerId] : rawRedraftValues[playerId] ?? leagueAdjustedRedraftValues[playerId];
  const rank = useMemo(() => mm.ranked.dynasty.find((r) => r.id === playerId) ?? null, [mm.ranked, playerId]);
  const seasons = mm.seasonsById.get(playerId);

  const share = shares[playerId];
  const starting = new Set(share?.starters ?? []);
  const leagueList = share ? [...share.leagues].sort((a, b) => Number(starting.has(b)) - Number(starting.has(a)) || a.localeCompare(b)) : [];
  const holder = useMemo(() => {
    if (!selectedLeague) return null;
    const r = rosters.find((x) => x.players?.includes(playerId));
    return r ? { name: users[r.owner_id ?? ""] ?? `Team ${r.roster_id}`, mine: share != null && share.leagues.includes(selectedLeague.name) } : { name: null, mine: false };
  }, [selectedLeague, rosters, users, playerId, share]);

  // The trades of him in the user's leagues (W5).
  const tradeMe = useMemo<KeptTradeMe | null>(
    () => (sleeperUser ? { userId: sleeperUser.user_id, names: [sleeperUser.display_name, sleeperUser.username] } : null),
    [sleeperUser],
  );
  const rosterOwnerOf = useMemo(() => rosterOwnerFromOverview(leagueOverviewData), [leagueOverviewData]);
  const leagueNameOf = useMemo(() => (id: string) => leagueOverviewData?.[id]?.league?.name ?? null, [leagueOverviewData]);
  const pieceValue = useMemo(() => (id: string) => (inLeague ? leagueAdjustedFcValues[id] : rawFcValues[id] ?? leagueAdjustedFcValues[id]) ?? 0,
    [inLeague, leagueAdjustedFcValues, rawFcValues]);

  const contract = (() => {
    const otc = situation?.bySleeper[playerId];
    return otc != null ? situation?.players[otc] ?? null : null;
  })();
  const tier = scout ? gradeTier(scout.grade) : null;
  const facts = [pos, p?.team ?? "Free agent", p?.age != null ? `${p.age} yrs` : null,
    p?.years_exp != null ? (p.years_exp === 0 ? "Rookie" : `Year ${p.years_exp + 1}`) : null].filter(Boolean).join(" · ");

  return (
    <div className="fixed inset-0 z-[110] flex items-end justify-center bg-black/60 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${name}: player card`}
        className="max-h-[88vh] w-full max-w-[440px] overflow-y-auto rounded-t-[14px] border border-line-strong bg-raised pb-[env(safe-area-inset-bottom)] shadow-[0_18px_40px_rgba(0,0,0,.45)] sm:rounded-[14px]"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-start gap-3 px-[18px] pt-[18px] pb-3">
          <PlayerPhoto playerId={playerId} name={name} size={56} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[18px] font-semibold text-ink">{name}</h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px] text-ink-2">
              {p?.team && <TeamLogo team={p.team} size={18} />}
              <span>{facts}</span>
              {mark && <Chip tone={mark.severe ? "bad" : "plain"}>{p?.injury_status}{p?.injury_body_part ? ` · ${p.injury_body_part}` : ""}</Chip>}
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-11 shrink-0 place-items-center rounded-[9px] text-ink-3 hover:bg-selected hover:text-white sm:size-9">
            <span aria-hidden="true" className="text-[20px] leading-none">×</span>
          </button>
        </header>

        <div className="grid grid-cols-3 gap-3 px-[18px] pb-3">
          <Stat label="Dynasty" value={fmt(dynasty)} sub={rank?.marketPosRank != null ? `Market ${pos}${rank.marketPosRank}` : null} />
          <Stat
            label="Model"
            value={rank?.modelRank != null ? fmt(rank.model) : "—"}
            sub={rank?.modelRank != null ? `${pos}${rank.modelPosRank} · ${signed(rank.gap)}` : inLeague ? (mm.outlook.status === "loading" ? "Reading…" : "No model line") : "Pick a league"}
            tone={rank?.modelRank != null && Math.abs(rank.gap) >= 500 ? (rank.gap > 0 ? "good" : "bad") : undefined}
          />
          <Stat label="Redraft" value={fmt(redraft)} />
        </div>
        <p className="px-[18px] pb-3 text-[12px] text-ink-3">
          {inLeague ? `Values in ${selectedLeague.name}'s format.` : "FantasyCalc's own values (no league picked)."}
          {rank?.modelRank != null ? " Model: points above a replacement starter, on the market's scale." : ""}
        </p>

        <Block label="Value over time">
          <ValueOverTime playerId={playerId} value={dynasty} generic={p?.value ?? rawFcValues[playerId]} leagueName={inLeague ? selectedLeague.name : null} />
        </Block>

        <Block label="Trades in your leagues">
          <PlayerTrades playerId={playerId} value={dynasty} generic={p?.value ?? rawFcValues[playerId]} playerValue={pieceValue} pickValues={pickFcValues}
            uid={supabaseUser?.id ?? null} me={tradeMe} rosterOwnerOf={rosterOwnerOf} leagueNameOf={leagueNameOf} />
        </Block>

        <Block label="Trades in other leagues">
          <OutsideTrades playerId={playerId} value={dynasty} generic={p?.value ?? rawFcValues[playerId]} playerValue={pieceValue} pickValues={pickFcValues}
            signedIn={supabaseUser != null} leagueNameOf={leagueNameOf}
            league={selectedLeague ? { name: selectedLeague.name, teams: selectedLeague.total_rosters || rosters.length } : null} />
        </Block>

        <Block label="Projection">
          {seasons ? (
            <>
              {seasons.ros != null && <p><span className="text-ink">{fmt(seasons.ros)}</span> points still to come this season.</p>}
              {seasons.nextPpg != null && seasons.nextGames != null ? (
                <p>
                  Next season: <span className="text-ink">{seasons.nextPpg.toFixed(1)}</span> a game × {seasons.nextGames.toFixed(1)} games
                  {seasons.seasons[0] != null ? <> = <span className="text-ink">{fmt(seasons.seasons[0])}</span></> : null}
                  {seasons.rookie ? " (the rookie model)" : ""}.
                </p>
              ) : null}
              {seasons.baseGames != null && seasons.baseGames < SHORT_SEASON_GAMES && (
                <p className="text-ink-3">{seasons.lost ? `Lost season: ${seasons.baseGames} game${seasons.baseGames === 1 ? "" : "s"} this year, on injured reserve. His line is read from last season, a year on.` : `Short season: ${seasons.baseGames} games this year.`}</p>
              )}
              <p className="text-[12px] text-ink-3">{inLeague ? `${selectedLeague.name}'s scoring.` : "PPR, TE +0.5."}</p>
            </>
          ) : (
            <p className="text-ink-3">
              {!inLeague ? "Pick a league to see the model's line in its scoring."
                : mm.outlook.status === "loading" ? "Reading the model's saves…"
                  : "No model line for him (a prospect, or a long absence)."}
            </p>
          )}
        </Block>

        <Block label="Contract">
          {contract ? (
            <>
              <div className="flex flex-wrap items-center gap-1.5"><ContractChips sleeperId={playerId} /></div>
              <p>
                {contract.endYear == null ? "No current deal" : `Signed through ${contract.endYear}${contract.freeAgency ? `, then ${contract.freeAgency}` : ""}`}
                {money(contract.apy) ? ` · ${money(contract.apy)} a year` : ""}
              </p>
            </>
          ) : (
            <p className="text-ink-3">
              {situation ? "No NFL deal on file for him (OverTheCap), or he isn't matched to Sleeper."
                : contractsError ? `Couldn't load contracts (${contractsError}).`
                  : contractsLoading ? "Loading contracts…" : "—"}
            </p>
          )}
        </Block>

        {(() => {
          const line = chart ? chartLine(chart, playerId, pos) : null;
          if (!chart || !line) return null;
          return (
            <Block label="Your depth chart">
              <p>Your {chart.season} chart: <span className="text-ink">{line.text}</span>.</p>
              {line.sleeperOrder && <p className="text-[12px] text-ink-3">Sleeper&apos;s order: you haven&apos;t set this room (Players → Depth Charts).</p>}
              {(() => {
                const reads = pos === "WR" ? roleReads.get(playerId) : undefined;
                if (!reads) return null;
                // Only a place he set is his call; in Sleeper's order the fits are shown without a read of the place.
                const place = chart.places.get(playerId);
                const read = readPosition(place?.set ? place.label : null, reads.roles);
                const [first, ...rest] = positionDetail(read, reads);
                return (
                  <div className="text-[12px] text-ink-3">
                    <p className={isOutOfPosition(read) ? "font-semibold text-gold" : "text-ink-2"}>{first}</p>
                    {rest.map((t) => <p key={t}>{t}</p>)}
                  </div>
                );
              })()}
            </Block>
          );
        })()}

        <Block label="Your teams">
          {share ? (
            <p>
              In <span className="text-ink">{share.count}</span> of your {totalLeagues} leagues ({totalLeagues > 0 ? Math.round((share.count / totalLeagues) * 100) : 0}%)
              {share.starters.length > 0 ? <>, starting in <span className="text-ink">{share.starters.length}</span></> : ""}.
            </p>
          ) : (
            <p>Not on any of your teams.</p>
          )}
          {leagueList.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {(allLeagues ? leagueList : leagueList.slice(0, LEAGUES_SHOWN)).map((l) => <li key={l}><Chip>{starting.has(l) ? "Starting · " : ""}{l}</Chip></li>)}
              {leagueList.length > LEAGUES_SHOWN && (
                <li>
                  <button type="button" onClick={() => setAllLeagues((v) => !v)} aria-expanded={allLeagues}
                    className="h-6 px-1.5 text-[12px] font-semibold text-ink-2 hover:text-white">
                    {allLeagues ? "Show fewer" : `Show all ${leagueList.length}`}
                  </button>
                </li>
              )}
            </ul>
          )}
          {holder && selectedLeague && !holder.mine && (
            <p>In {selectedLeague.name}: {holder.name ? `on ${holder.name}'s team` : "a free agent"}.</p>
          )}
          <div className="flex items-center gap-2 pt-0.5">
            <span className="text-ink-3">Your stance</span>
            <StancePicker entry={activeStance(playerStances, playerId)} options={share ? MY_STANCES : THEIR_STANCES} playerName={name}
              onChange={(s) => onSetPlayerStance(playerId, s)} />
          </div>
        </Block>

        {scout && tier && (
          <Block label="Your scouting grade">
            <p>
              <span className={`font-display text-[22px] font-bold tabular-nums ${tier.text}`}>{formatGrade(scout.grade)}</span>
              <span className={`ml-2 font-semibold ${tier.text}`}>{tier.label}</span>
              <span className="ml-2 text-ink-3">{scout.classYear} class, {scout.kind === "post" ? "after the NFL draft" : "before the NFL draft"}</span>
            </p>
          </Block>
        )}

        <footer className="flex justify-end gap-2 border-t border-line px-[18px] py-3">
          <button type="button" onClick={onClose} className="h-11 rounded-[9px] px-3.5 text-[13px] font-semibold text-ink-2 hover:text-ink sm:h-[34px]">
            Close
          </button>
          {(pos === "QB" || pos === "RB" || pos === "WR" || pos === "TE") && (
            <button type="button" onClick={() => onOpenProjections(playerId)} className="h-11 rounded-[9px] bg-gold px-3.5 text-[13px] font-semibold text-ground hover:brightness-110 sm:h-[34px]">
              Projections page
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
