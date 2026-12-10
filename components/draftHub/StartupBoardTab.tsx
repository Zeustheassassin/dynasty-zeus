"use client";
// ============================================================
// Draft → Startup Board (startup draft plan S5, 2026-12-10).
// ============================================================
// The user, 12/09: "a blend that essentially shows the best players available
// based on my model and the actual fantasy calc value ... you need to take one
// of these 3 now because they are the best overall blend".
//
// One list of everything a startup in the selected league can take, best
// first by the blend (S4: lib/helpers/startupPool.ts through
// hooks/useStartupPool.ts): the model's value and FantasyCalc's side by side,
// the gap between them, tiers, and the three best still there
// (lib/helpers/startupBoard.ts). Nothing is worked out here.
//
// Which startup: the league's startup among the drafts the app's one watch
// already reads (lib/DraftNightContext.tsx → hooks/useMyDrafts.ts: a check
// every 2 minutes while a draft is under way), so the board marks who is taken
// without a Sleeper call of its own. With none (an older league, or Weeks 1–17
// when the watch is off) it shows what a startup held today would see: the
// draft board's class, and kickers or rookies by the date (startupClass.ts).
//
// The live startup (S6, 2026-12-10): while the league's startup is drafting or
// paused, its picks and its own traded picks are read every 30 seconds
// (hooks/useLiveStartupDraft.ts), so who is taken, the clock and who holds
// each pick move faster than the watch. Three views of it: best available
// (the board, with one row for the next kicker), the draft grid (every round,
// who took whom, the kicker picks), and the user's team by lineup slot with
// the rookie picks his kickers hold (lib/helpers/startupLive.ts). A kicker
// pick's row says where the user's own past kicker startups took that kicker
// (hooks/useKickerStartupHistory.ts).
// ============================================================
import { useCallback, useMemo, useState } from "react";
import { useAppSettingsContext } from "../../lib/AppSettingsContext";
import { useAuth } from "../../lib/AuthContext";
import { useDraftNightState } from "../../lib/DraftNightContext";
import { useLeague } from "../../lib/LeagueContext";
import { usePlayers } from "../../lib/PlayersContext";
import { useRefreshSpot } from "../../lib/RefreshSpotContext";
import { useRememberedState } from "../../lib/hooks/useRememberedState";
import { draftedKeys, draftPickOrder, draftStage, myDraftRow, sleeperDraftUrl, type MyDraftRow } from "../../lib/helpers/myDrafts";
import { getCurrentNflWeek, isDraftBoardDormant } from "../../lib/helpers/season";
import { leagueStartupDraft, startupBoard, TIER_STEP, type StartupBoardBest, type StartupBoardRow } from "../../lib/helpers/startupBoard";
import { myKickerPicks, readStartup, STARTUP_CLASSES, type StartupClass, type StartupRead } from "../../lib/helpers/startupClass";
import { kickerRoom, startupGrid, startupLineup, type LineupPlayer, type StartupGridCell, type StartupLineup } from "../../lib/helpers/startupLive";
import { PEER_NEIGHBORS, type SleeperAdpKey } from "../../lib/helpers/startupPool";
import { withStartupCall } from "../../lib/settings/appSettings";
import type { SleeperDraftPick, SleeperLeague, SleeperNFLState, SleeperUser } from "../../lib/types";
import { useDraftBoardClass } from "../../hooks/useDraftBoardClass";
import { useKickerStartupHistory } from "../../hooks/useKickerStartupHistory";
import { STARTUP_LIVE_POLL_MS, useLiveStartupDraft } from "../../hooks/useLiveStartupDraft";
import { MY_DRAFTS_POLL_MS } from "../../hooks/useMyDrafts";
import { useStartupPool } from "../../hooks/useStartupPool";
import { Chip } from "../LeagueHub/page/Bars";
import { posColor } from "./shared";
import DataTable, { type Column } from "../ui/DataTable";
import EmptyState from "../ui/EmptyState";
import { PlayerPhoto } from "../ui/Media";
import Segmented, { SEARCH_CLASS } from "../ui/Segmented";

interface Props {
  /** The Sleeper user: his rosters in the startup, and his past startups (where rooms take each kicker). */
  user?: Pick<SleeperUser, "user_id"> | null;
  /** Every league the app lists (a rookie startup's board order is read against the usual format). */
  leagues: readonly SleeperLeague[];
  nflState: SleeperNFLState | null;
  /** Opens a player's card. */
  openPlayer: (id: string) => void;
  /** Makes another league the selected one (the board follows the selected league). */
  onSwitchLeague: (leagueId: string) => void;
  onOpenAllDrafts: () => void;
}

type PosFilter = "ALL" | "QB" | "RB" | "WR" | "TE" | "PICK";
type Show = "left" | "all";
type View = "board" | "grid" | "team";

const NO_PICKS: readonly SleeperDraftPick[] = [];

const PAGE = 150;
/** Tiers listed in the "left by tier" line. */
const TIERS_SHOWN = 8;

const CLASS_LABEL: Record<StartupClass, string> = { kickers: "Kicker picks", rookies: "Rookies" };
const ADP_LABEL: Record<SleeperAdpKey, string> = {
  adp_dynasty_2qb: "Superflex / 2QB dynasty", adp_dynasty_ppr: "dynasty, a point a catch",
  adp_dynasty_half_ppr: "dynasty, half a point a catch", adp_dynasty_std: "dynasty, no points a catch",
};

const fmt = (v: number) => Math.round(v).toLocaleString();
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v)).toLocaleString()}`;
const gapTone = (v: number | null) => (v == null ? "text-ink-3" : v > 0 ? "text-good" : v < 0 ? "text-bad" : "text-ink-2");
const clockFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Why the startup reads as taking kickers or rookies, in a few words. */
function kindWhy(read: StartupRead, hasDraft: boolean): string {
  if (read.call) return read.call !== read.auto ? `your call; ${hasDraft ? "the picks read" : "the date says"} ${CLASS_LABEL[read.auto].toLowerCase()}` : "your call";
  if (read.basis === "kickers") return `${read.kickers.length} kicker${read.kickers.length === 1 ? "" : "s"} taken, no K slot in the lineup`;
  if (read.basis === "rookies") return `${read.rookiesTaken} rookie${read.rookiesTaken === 1 ? "" : "s"} of the class taken`;
  if (read.auto === "kickers") return "by the date: before the NFL draft, no K slot in the lineup";
  return read.kSlot ? "the lineup has a K slot, so a kicker is a kicker" : "by the date: after the NFL draft";
}

/** One of the three to take now. */
function BestCard({ best, place, anyTaken, openPlayer }: { best: StartupBoardBest; place: number; anyTaken: boolean; openPlayer: (id: string) => void }) {
  const r = best.row;
  const pick = r.kind === "pick";
  return (
    <li className="min-w-0 rounded-[14px] border border-line bg-card p-4">
      <div className="flex items-center justify-between gap-2 text-[12px] text-ink-3">
        <span className="font-semibold uppercase tracking-[.06em]">{place === 1 ? "Best left" : place === 2 ? "Second" : "Third"}</span>
        <span>#{r.rank}{r.tier != null ? ` · Tier ${r.tier}` : ""}</span>
      </div>
      <div className="mt-2 flex min-w-0 items-center gap-2.5">
        <PlayerPhoto playerId={r.playerId} name={r.name} size={40} />
        <div className="min-w-0">
          {r.playerId ? (
            <button type="button" onClick={() => openPlayer(r.playerId!)} className="block max-w-full truncate text-left text-[15px] font-semibold text-ink decoration-ink-3 underline-offset-2 hover:underline">
              {r.name}
            </button>
          ) : (
            <div className="truncate text-[15px] font-semibold text-ink">{r.name}</div>
          )}
          <div className="truncate text-[12px] text-ink-3">
            {pick ? "The next kicker taken is this pick"
              : `${r.pos}${r.posRank} · ${r.team || "FA"}${r.age != null ? ` · ${Math.floor(r.age)}` : ""}${r.board ? ` · your board #${r.board.place}` : ""}`}
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <span className="text-[22px] font-semibold tabular-nums text-ink">{fmt(r.blend)}</span>
        <span className="text-[12px] text-ink-3">{r.basis === "own" ? "your Pick Values" : "blend"}</span>
      </div>
      <div className="mt-1 text-[12px] tabular-nums text-ink-2">
        {r.basis === "own" ? (
          <>FantasyCalc {r.market > 0 ? fmt(r.market) : "—"}{r.model != null ? ` · Model ${fmt(r.model)}` : ""}</>
        ) : (
          <>Model {r.model != null ? fmt(r.model) : "no line"} · FantasyCalc {r.market > 0 ? fmt(r.market) : "not listed"}</>
        )}
        {r.gap != null && <span className={`ml-1.5 ${gapTone(r.gap)}`}>{signed(r.gap)}</span>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {r.tier != null && (
          <Chip tone={best.leftInTier <= 2 ? "gold" : "plain"}>
            {best.leftInTier === 1 ? `Last of tier ${r.tier}` : `${best.leftInTier} ${anyTaken ? "left " : ""}in tier ${r.tier}`}
          </Chip>
        )}
        {r.adp != null && <Chip>ADP {r.adp.toFixed(1)}</Chip>}
        {r.usual && <Chip>Rooms take kicker {r.pick?.n} near {r.usual.slot}</Chip>}
        {r.basis === "peers" && <Chip>No model line</Chip>}
        {r.basis === "model" && <Chip>Not in FantasyCalc</Chip>}
      </div>
    </li>
  );
}

/** A grid cell's player, short: "J. Chase". */
const shortName = (name: string): string => {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(" ")}` : name;
};

/** Every pick of the startup by round and board column (S6). */
function StartupGrid({ rounds, teamName, openPlayer }: {
  rounds: StartupGridCell[][]; teamName: (rosterId: number | null) => string; openPlayer: (id: string) => void;
}) {
  const columns = rounds[0] ?? [];
  return (
    <div className="overflow-x-auto rounded-[14px] border border-line">
      <table aria-label="Startup draft board" className="w-full border-collapse text-[12px]">
        <thead>
          <tr>
            <th scope="col" className="sticky left-0 z-10 bg-card px-2 py-2 text-left font-semibold text-ink-3">Rd</th>
            {columns.map((c) => (
              <th key={c.draftSlot} scope="col" className="min-w-[7rem] px-1.5 py-2 text-center font-semibold text-ink-2">
                <span className="line-clamp-2">{teamName(c.original)}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rounds.map((cells) => (
            <tr key={cells[0]?.round}>
              <th scope="row" className="sticky left-0 z-10 bg-card px-2 text-left font-semibold text-ink-3">{cells[0]?.round}</th>
              {cells.map((c) => (
                <td key={c.pickNo} className="p-0.5 align-top">
                  <div
                    aria-current={c.current ? "true" : undefined}
                    className={`relative h-[3.6rem] rounded-md border px-1.5 py-1 ${c.current ? "border-good ring-1 ring-good" : c.mine ? "border-gold/60 bg-raised" : "border-line bg-card"}`}
                  >
                    <span className="absolute right-1 top-0.5 text-[10px] tabular-nums text-ink-3">{c.slot}</span>
                    {c.made ? (
                      <>
                        <button type="button" onClick={() => openPlayer(c.made!.playerId)} title={c.made.name}
                          className="block max-w-full truncate pr-7 text-left font-medium text-ink hover:underline">
                          {shortName(c.made.name)}
                        </button>
                        {c.kicker ? (
                          <div className="truncate font-semibold text-gold">{c.kicker.slot ? `K → rookie ${c.kicker.slot}` : `K · kicker ${c.kicker.n}`}</div>
                        ) : (
                          <div className={`truncate ${posColor[c.made.pos] || "text-ink-3"}`}>{c.made.pos}{c.made.team ? ` · ${c.made.team}` : ""}</div>
                        )}
                        {c.traded && <div className="truncate text-[11px] text-ink-3">{c.mine ? "You" : teamName(c.holder)}</div>}
                      </>
                    ) : (
                      <div className="pt-3 text-ink-3">
                        {c.current && <div className="font-semibold text-good">On the clock</div>}
                        {(c.traded || (c.mine && !c.current)) && <div className="truncate">{c.mine ? "You" : `→ ${teamName(c.holder)}`}</div>}
                      </div>
                    )}
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The user's team by lineup slot, and the rookie picks his kickers hold (S6). */
function YourTeam({ lineup, rookiePicks, openPlayer }: {
  lineup: StartupLineup; rookiePicks: { slot: string; kicker: string; value: number }[]; openPlayer: (id: string) => void;
}) {
  const name = (p: LineupPlayer) => p.playerId
    ? <button type="button" onClick={() => openPlayer(p.playerId!)} className="min-w-0 truncate text-left font-medium text-ink hover:underline">{p.name}</button>
    : <span className="min-w-0 truncate font-medium text-ink">{p.name}</span>;
  const starters = lineup.starters.reduce((s, x) => s + (x.player?.value ?? 0), 0);
  const bench = lineup.bench.reduce((s, p) => s + p.value, 0);
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <section aria-label="Your starters" className="rounded-[14px] border border-line bg-card p-4">
        <h3 className="mb-2 flex items-baseline justify-between text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">
          <span>Starters</span><span className="tabular-nums normal-case tracking-normal">{fmt(starters)}</span>
        </h3>
        <ul className="space-y-1 text-[13px]">
          {lineup.starters.map((s, i) => (
            <li key={`${s.slot}-${i}`} className="flex items-center gap-2">
              <span className="w-10 shrink-0 text-[12px] font-semibold text-ink-3">{s.label}</span>
              {s.player ? (
                <>
                  <span className={`w-6 shrink-0 text-[12px] ${posColor[s.player.pos] || "text-ink-3"}`}>{s.player.pos}</span>
                  {name(s.player)}
                  <span className="ml-auto shrink-0 tabular-nums text-ink-2">{s.player.value > 0 ? fmt(s.player.value) : "—"}</span>
                </>
              ) : <span className="text-ink-3">Open</span>}
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Your bench" className="rounded-[14px] border border-line bg-card p-4">
        <h3 className="mb-2 flex items-baseline justify-between text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">
          <span>Bench</span><span className="tabular-nums normal-case tracking-normal">{fmt(bench)}</span>
        </h3>
        {lineup.bench.length === 0 ? <p className="text-[13px] text-ink-3">Nobody yet.</p> : (
          <ul className="space-y-1 text-[13px]">
            {lineup.bench.map((p) => (
              <li key={p.key} className="flex items-center gap-2">
                <span className={`w-6 shrink-0 text-[12px] ${posColor[p.pos] || "text-ink-3"}`}>{p.pos}</span>
                {name(p)}
                <span className="ml-auto shrink-0 tabular-nums text-ink-2">{p.value > 0 ? fmt(p.value) : "—"}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label="Your rookie picks" className="rounded-[14px] border border-line bg-card p-4">
        <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Rookie picks</h3>
        {rookiePicks.length === 0 ? <p className="text-[13px] text-ink-3">None yet: each kicker you take is the rookie pick of his place.</p> : (
          <ul className="space-y-1 text-[13px]">
            {rookiePicks.map((p) => (
              <li key={p.slot} className="flex items-center gap-2">
                <span className="w-10 shrink-0 font-semibold text-gold">{p.slot}</span>
                <span className="min-w-0 truncate text-ink-2">K {p.kicker}</span>
                <span className="ml-auto shrink-0 tabular-nums text-ink-2">{p.value > 0 ? fmt(p.value) : "—"}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function StartupBoardTab({ user, leagues, nflState, openPlayer, onSwitchLeague, onOpenAllDrafts }: Props) {
  const { selectedLeague, rosters, users } = useLeague();
  const { supabaseUser } = useAuth();
  const players = usePlayers();
  const night = useDraftNightState();
  const { settings, updateSettings } = useAppSettingsContext();
  const { classYear } = useDraftBoardClass(nflState);

  const leagueId = selectedLeague?.league_id ?? null;
  const check = night.watch.check;
  const draft = useMemo(() => leagueStartupDraft(check?.drafts ?? [], leagueId), [check, leagueId]);
  const entry = draft ? check?.entries.get(draft.draft_id) : undefined;
  const stage = draft ? draftStage(draft.status) : null;

  // S6: a startup under way is read every 30 seconds on its own; the watch's read (every 2 minutes) until then.
  const live = useLiveStartupDraft(draft?.draft_id ?? null, stage === "live");
  const picks = live.read?.picks ?? entry?.picks ?? NO_PICKS;
  const tradedPicks = live.read?.tradedPicks ?? entry?.tradedPicks;
  const checkedAt = live.read?.readAt ?? check?.checkedAt ?? null;
  // Where the startup stands, from the freshest picks: worked out here when the rosters and the user are known, else
  // the watch's row.
  const watchRow = draft ? night.rows.find((r) => r.draftId === draft.draft_id) ?? null : null;
  const draftRow = useMemo((): MyDraftRow | null => {
    if (!draft || !user?.user_id || rosters.length === 0 || !tradedPicks) return watchRow;
    return myDraftRow({
      draft, leagueName: selectedLeague?.name ?? "", userId: user.user_id, rosters, userMap: users, tradedPicks, picks,
      fullNameOf: (id) => players[id]?.full_name,
    });
  }, [draft, user, rosters, users, tradedPicks, picks, players, selectedLeague, watchRow]);
  const myRosterIds = useMemo(() => new Set(draftRow?.myRosterIds ?? []), [draftRow]);

  // With no draft to read, the user can still look at the league as either kind of startup (kept per league).
  const [preview, setPreview] = useState<{ leagueId: string; kind: StartupClass } | null>(null);
  const previewKind = !draft && preview && preview.leagueId === leagueId ? preview.kind : null;
  const call = draft ? settings.startupCalls[draft.draft_id] ?? null : null;

  // The startup's season: the draft's own; with none, the class the draft board is on (the next one to be drafted).
  const season = draft ? String(draft.season) : String(classYear);
  const teams = Number(draft?.settings?.teams) || Number(selectedLeague?.total_rosters) || rosters.length || 0;
  const read = useMemo((): StartupRead | null => {
    if (!selectedLeague) return null;
    if (draft) return readStartup({ draft, picks, league: selectedLeague, call, now: check?.checkedAt ?? undefined });
    // No start time: the timing is read as of now (a startup held today).
    return readStartup({ draft: { season, start_time: 0, settings: { teams }, rounds: 0 }, picks: [], league: selectedLeague, call: previewKind });
  }, [selectedLeague, draft, picks, call, check, season, teams, previewKind]);
  const drafted = useMemo(
    () => (draft && (entry || live.read) ? draftedKeys(picks, (id) => players[id]?.full_name) : null),
    [draft, entry, live.read, picks, players],
  );

  const { pool, status, sources } = useStartupPool({
    league: selectedLeague, leagues, rosterCount: rosters.length, season, read, drafted,
    supabaseUserId: supabaseUser?.id ?? null, nflState, currentNflWeek: getCurrentNflWeek(nflState),
    enabled: !!selectedLeague,
  });
  // Where rooms usually take each kicker: the user's own past kicker startups (Sleeper's kicker ADP is of leagues that
  // start one).
  const history = useKickerStartupHistory(user?.user_id ?? null, Number(season), draft?.draft_id ?? null, read?.kind === "kickers");
  const roomTeams = read?.teams || teams;
  const kickerRoomOf = useCallback((n: number) => kickerRoom(history.startups, n, roomTeams), [history.startups, roomTeams]);
  const board = useMemo(() => (pool ? startupBoard(pool, undefined, kickerRoomOf) : null), [pool, kickerRoomOf]);

  // The grid and the user's team (S6): every pick and who holds it, from the draft's own traded picks.
  const grid = useMemo(() => {
    if (!draft || !tradedPicks || rosters.length === 0) return null;
    const order = draftPickOrder(draft, rosters, tradedPicks);
    if (order.length === 0) return null;
    return startupGrid({
      order, picks, myRosterIds, kickers: read?.kind === "kickers" ? read.kickers : [],
      currentPickNo: stage === "live" ? draftRow?.current?.pickNo ?? null : null,
    });
  }, [draft, tradedPicks, rosters, picks, myRosterIds, read, stage, draftRow]);
  const team = useMemo(() => {
    if (!draft || !board || !read || myRosterIds.size === 0) return null;
    const byKey = new Map(board.rows.map((r) => [r.key, r]));
    const kickerPicks = read.kind === "kickers" && !read.kSlot;
    const mine: LineupPlayer[] = [];
    for (const p of picks) {
      if (!p.player_id || !myRosterIds.has(Number(p.roster_id))) continue;
      const pos = String(p.metadata?.position ?? players[p.player_id]?.position ?? "");
      if (kickerPicks && pos === "K") continue;
      const name = [p.metadata?.first_name, p.metadata?.last_name].filter(Boolean).join(" ") || players[p.player_id]?.full_name || String(p.player_id);
      mine.push({ key: String(p.player_id), playerId: String(p.player_id), name, pos, value: byKey.get(String(p.player_id))?.blend ?? 0 });
    }
    return {
      lineup: startupLineup(selectedLeague?.roster_positions, mine),
      rookiePicks: kickerPicks
        ? myKickerPicks(read, myRosterIds).map((k) => ({ slot: k.slot!, kicker: k.name, value: byKey.get(`pick:${k.slot}`)?.blend ?? 0 }))
        : [],
    };
  }, [draft, board, read, myRosterIds, picks, players, selectedLeague]);
  const [viewPick, setView] = useState<View>("board");
  const view: View = viewPick === "grid" && !grid ? "board" : viewPick === "team" && !team ? "board" : viewPick;

  // The top bar's refresh reads the startup again (a startup under way) and the user's unfinished drafts (the watch).
  const liveRefresh = live.refresh, watchRefresh = night.watch.refresh;
  const refreshBoth = useCallback(() => { liveRefresh(); watchRefresh(); }, [liveRefresh, watchRefresh]);
  useRefreshSpot(draft && stage !== "done" ? {
    id: "startup-board",
    label: stage === "live" ? "Read this startup's picks and trades again, straight from Sleeper" : "Read your unfinished drafts again, straight from Sleeper",
    updatedAt: checkedAt,
    busy: night.watch.refreshing || live.busy,
    onRefresh: refreshBoth,
  } : null);

  const [pos, setPos] = useRememberedState<PosFilter>("table:startup-board:pos", "ALL");
  const [showPick, setShowPick] = useState<Show | null>(null);
  const [search, setSearch] = useState("");
  const anyTaken = (board?.taken ?? 0) > 0;
  // A finished startup opens on everyone (who went where the board had him); one under way on who is left.
  const show: Show = !anyTaken ? "all" : showPick ?? (stage === "done" ? "all" : "left");
  const posShown: PosFilter = pos === "PICK" && pool?.kind !== "kickers" ? "ALL" : pos;

  // Who is left: one row for the next kicker (S6: the later picks can't be had until it goes), all of them under Picks.
  const leftRow = useCallback((r: StartupBoardRow, pickFilter: boolean) => !r.taken && (r.kind !== "pick" || r.open || pickFilter), []);
  const rows = useMemo((): StartupBoardRow[] => {
    if (!board) return [];
    const q = search.trim().toLowerCase();
    return board.rows.filter((r) =>
      (show === "all" || leftRow(r, posShown === "PICK")) && (posShown === "ALL" || r.pos === posShown) && (!q || r.name.toLowerCase().includes(q)));
  }, [board, show, posShown, search, leftRow]);
  const leftCount = useMemo(() => (board ? board.rows.filter((r) => leftRow(r, false)).length : 0), [board, leftRow]);

  const tierOfRow = useMemo(() => new Map((board?.tiers ?? []).map((t) => [t.tier, t])), [board]);

  const columns = useMemo((): Column<StartupBoardRow>[] => [
    {
      id: "player", label: "Player", align: "left", sortValue: (r) => r.name, firstDir: "asc",
      render: (r) => (
        // On a phone this column stays put while the numbers slide, so it is kept narrow there: no photo, team or
        // tags (the tags that say a row can't be taken stay).
        <span className={`flex min-w-0 max-w-[11.5rem] items-center gap-2 sm:max-w-[26rem] ${r.taken ? "opacity-50" : ""}`}>
          <span className="w-6 shrink-0 text-right text-[12px] text-ink-3 sm:w-7">{r.rank}</span>
          <span className="hidden shrink-0 sm:block"><PlayerPhoto playerId={r.playerId} name={r.name} size={28} /></span>
          <span className="w-8 shrink-0 text-[12px] text-ink-3 sm:w-9">{r.kind === "pick" ? "PICK" : `${r.pos}${r.posRank}`}</span>
          {r.playerId ? (
            <button type="button" onClick={() => openPlayer(r.playerId!)} className={`min-w-0 truncate text-left font-medium text-ink decoration-ink-3 underline-offset-2 hover:underline ${r.taken ? "line-through" : ""}`}>{r.name}</button>
          ) : (
            <span className={`min-w-0 truncate font-medium text-ink ${r.taken ? "line-through" : ""}`}>{r.name}</span>
          )}
          {r.kind !== "pick" && <span className="hidden text-[12px] text-ink-3 sm:inline">{r.team || "FA"}{r.age != null ? ` · ${Math.floor(r.age)}` : ""}</span>}
          {r.taken && <Chip>Taken</Chip>}
          {!r.taken && r.pick?.next && <Chip tone="gold">Next kicker taken</Chip>}
          {!r.taken && r.pick && !r.pick.next && <span className="hidden text-[12px] text-ink-3 sm:inline">kicker {r.pick.n}</span>}
          {(r.board || r.basis === "peers" || r.basis === "model") && (
            <span className="hidden items-center gap-2 sm:flex">
              {r.board && <Chip>Your board #{r.board.place}</Chip>}
              {r.basis === "peers" && <Chip>No model line</Chip>}
              {r.basis === "model" && <Chip>Not in FantasyCalc</Chip>}
            </span>
          )}
        </span>
      ),
    },
    {
      id: "blend", label: "Blend", sortValue: (r) => r.blend,
      note: "What the board is ordered by. A veteran: half your model's value, half FantasyCalc's. A rookie pick or a rookie ranked on your board: your Pick Values.",
      render: (r) => <span className="font-semibold text-ink">{fmt(r.blend)}</span>,
    },
    {
      id: "tier", label: "Tier", firstDir: "asc", sortValue: (r) => r.tier,
      note: `Value brackets counted down from the best on the board: each tier's floor is ${Math.round(TIER_STEP * 100)}% of its ceiling. A tier is a real step down in value, and it doesn't move as players are taken.`,
      render: (r) => <span className="text-ink-2">{r.tier != null ? `T${r.tier}` : "—"}</span>,
    },
    {
      id: "model", label: "Model", sortValue: (r) => r.model,
      note: "Your model's dynasty value in this league's lineup, size and scoring, on the market's scale (the number Players → Model vs Market shows). None for a rookie pick, or for a player the model has no next-season line for.",
      render: (r) => <span className="text-ink">{r.model != null ? fmt(r.model) : "—"}</span>,
    },
    {
      id: "market", label: "FantasyCalc", sortValue: (r) => (r.market > 0 ? r.market : null),
      note: "FantasyCalc's value as this league prices it. For a rookie pick: FantasyCalc's own price for the pick.",
      render: (r) => <span className="text-ink-2">{r.market > 0 ? fmt(r.market) : "—"}</span>,
    },
    {
      id: "gap", label: "Gap", sortValue: (r) => r.gap,
      note: "Your side less FantasyCalc's: the model's value for a player, your Pick Values for a rookie pick or a rookie on your board. Plus: you have him higher than the market does.",
      render: (r) => <span className={gapTone(r.gap)}>{r.gap != null ? signed(r.gap) : "—"}</span>,
    },
    {
      id: "adp", label: "ADP", firstDir: "asc", sortValue: (r) => r.adp ?? r.usual?.pickNo ?? null,
      note: "Sleeper's dynasty ADP in this league's format: where rooms take him. Beside the blend, never in it. A rookie pick: the pick where your own past kicker startups took that kicker, in the middle (~), since Sleeper's kicker ADP is of leagues that start a kicker.",
      render: (r) => <span className="text-ink-2">{r.adp != null ? r.adp.toFixed(1) : r.usual ? `~${r.usual.pickNo}` : "—"}</span>,
    },
    {
      id: "room", label: "Room", core: false, sortValue: (r) => r.room,
      note: "Sleeper's ADP less his place among the players here (a rookie pick: where your past kicker startups took that kicker, less its place on this board). Plus: rooms usually take him later than the blend has him, so he may still be there a round on.",
      render: (r) => <span className={r.room == null ? "text-ink-3" : "text-ink-2"}>{r.room != null ? signed(r.room) : "—"}</span>,
    },
    {
      id: "modelRank", label: "Model rank", core: false, firstDir: "asc", sortValue: (r) => r.modelRank,
      render: (r) => <span className="text-ink-2">{r.modelRank ?? "—"}</span>,
    },
    {
      id: "marketRank", label: "FC rank", name: "FantasyCalc rank", core: false, firstDir: "asc", sortValue: (r) => r.marketRank,
      render: (r) => <span className="text-ink-2">{r.marketRank ?? "—"}</span>,
    },
  ], [openPlayer]);

  if (!selectedLeague || !read) return <EmptyState>Pick a league first (in the sidebar): the board is in its lineup and scoring.</EmptyState>;

  const dormant = isDraftBoardDormant(nflState);
  const otherStartups = night.rows.filter((r) => r.kind === "startup" && r.group !== "done" && r.leagueId !== leagueId);
  const kickers = read.kind === "kickers";
  const setKind = (kind: StartupClass) => {
    if (draft) updateSettings((prev) => withStartupCall(prev, draft.draft_id, kind === read.auto ? null : kind));
    else setPreview(kind === read.auto ? null : { leagueId: selectedLeague.league_id, kind });
  };

  const standing = !draft
    ? dormant
      ? `Drafts aren't read in Weeks 1–17, so this is the board a startup in ${selectedLeague.name} held today would see.`
      : check
        ? `Sleeper lists no startup for ${selectedLeague.name} this season, so this is the board one held today would see.`
        : "Checking your drafts…"
    : stage === "done" ? `The startup is done: ${read.picksMade} picks.`
      : stage === "pre"
        ? `The startup hasn't started${draft.start_time ? `: set for ${dayFmt.format(Number(draft.start_time))}` : ""}.`
        : `${draft.status === "paused" ? "Paused at" : "On"} ${draftRow?.current ? `pick ${draftRow.current.slot}` : "the next pick"} · ${read.picksMade} of ${draftRow?.total ?? "?"} made.`;
  const mine = draft && stage === "live" && draftRow
    ? draftRow.group === "clock" ? "You're on the clock."
      : draftRow.mine.length && draftRow.myNextIn != null ? `Your next pick: ${draftRow.mine[0].slot}, in ${draftRow.myNextIn} pick${draftRow.myNextIn === 1 ? "" : "s"}.`
        : null
    : null;
  const onClock = draftRow?.group === "clock";
  const modelDate = sources?.modelRun?.taken_at ? new Date(sources.modelRun.taken_at).toLocaleDateString() : null;

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="text-lg font-semibold text-ink">Startup Board</h2>
          <span className="text-[13px] text-ink-2">{selectedLeague.name} · {season} class</span>
          <Segmented label="What the startup takes" value={read.kind} onChange={setKind}
            options={STARTUP_CLASSES.map((c) => ({ id: c, label: CLASS_LABEL[c] }))} />
          {draft && (
            <a href={sleeperDraftUrl(draft.draft_id)} target="_blank" rel="noopener noreferrer" className="text-[13px] font-semibold text-ink-2 hover:text-white">
              Open in Sleeper ↗
            </a>
          )}
        </div>
        <p className="text-[13px] text-ink-2">
          Everything this startup can take, best first by the blend: half your model&apos;s dynasty value, half FantasyCalc&apos;s value as this
          league prices it.{" "}
          {kickers
            ? `It takes kickers that stand for the ${season} rookie draft's picks (${kindWhy(read, !!draft)}): each pick is worth your Pick Values at its place, and only the next one can be taken.`
            : `It takes the ${season} rookies (${kindWhy(read, !!draft)}): a rookie ranked on your board is worth your Pick Values at his place in this league's order.`}
        </p>
        <p className={`text-[13px] ${onClock ? "font-semibold text-good" : "text-ink-3"}`}>
          {standing}{mine ? ` ${mine}` : ""}
          {draft && stage !== "done" && checkedAt
            ? <span className="font-normal text-ink-3"> Read {clockFmt.format(checkedAt)}; again {live.read ? `every ${Math.round(STARTUP_LIVE_POLL_MS / 1000)} seconds while this tab is open` : `every ${Math.round(MY_DRAFTS_POLL_MS / 60_000)} minutes`}, or Refresh.</span>
            : null}
          {live.error && <span className="font-normal text-gold"> The last read of the startup failed; it is tried again in {Math.round(STARTUP_LIVE_POLL_MS / 1000)} seconds.</span>}
        </p>
        {team && (
          <p className="text-[13px] text-ink-2">
            Your team: {team.lineup.starters.length - team.lineup.open} of {team.lineup.starters.length} starters filled
            {team.lineup.bench.length ? `, ${team.lineup.bench.length} on the bench` : ""}
            {kickers ? (team.rookiePicks.length ? ` · rookie picks ${team.rookiePicks.map((p) => p.slot).join(", ")}` : " · no rookie pick yet") : ""}.
          </p>
        )}
        {otherStartups.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-3">
            <span>Your other startups:</span>
            {otherStartups.map((r) => (
              <button key={r.draftId} type="button" onClick={() => onSwitchLeague(r.leagueId)}
                className={`rounded-full border px-2.5 py-0.5 text-[12px] font-medium hover:text-white ${r.group === "clock" ? "border-good/40 text-good" : "border-line-strong text-ink-2"}`}>
                {r.leagueName}{r.group === "clock" ? " · on the clock" : ""}
              </button>
            ))}
            <button type="button" onClick={onOpenAllDrafts} className="font-semibold text-ink-2 hover:text-white">All My Drafts</button>
          </div>
        )}
      </div>

      {status !== "ready" || !pool || !board || !sources ? (
        <div role="status" aria-label="Building the board" className="h-64 animate-pulse rounded-[14px] bg-card" />
      ) : (
        <>
          {sources.modeled === 0 && (
            <div role="alert" className="rounded-[14px] border border-gold/50 px-4 py-3 text-[13px] text-gold">
              The model&apos;s next-season save couldn&apos;t be read, so right now this is FantasyCalc&apos;s order alone. Try again in a minute.
            </div>
          )}
          {pool.picksUnpriced && (
            <div role="alert" className="rounded-[14px] border border-gold/50 px-4 py-3 text-[13px] text-gold">
              The {season} rookie picks have no value yet (no Pick Values for the class and nothing from FantasyCalc), so every pick reads 0 and
              sits last. Set them on Trade → Pick Values.
            </div>
          )}

          {stage !== "done" && board.best.length > 0 && (
            <section aria-label="The best three left">
              <h3 className={`mb-2 text-[12px] font-semibold uppercase tracking-[.06em] ${onClock ? "text-good" : "text-ink-3"}`}>
                {onClock ? "Take one of these 3 now" : anyTaken ? "The best three left" : "The first three off this board"}
              </h3>
              <ol className="grid gap-3 sm:grid-cols-3">
                {board.best.map((b, i) => <BestCard key={b.row.key} best={b} place={i + 1} anyTaken={anyTaken} openPlayer={openPlayer} />)}
              </ol>
              <p className="mt-2 text-[12px] tabular-nums text-ink-3">
                {anyTaken ? "Left by tier" : "By tier"}:{" "}
                {board.tiers.filter((t) => t.left > 0).slice(0, TIERS_SHOWN).map((t) => `T${t.tier} ${t.left}`).join(" · ")}
              </p>
            </section>
          )}

          {(grid || team) && (
            <Segmented label="View" value={view} onChange={setView}
              options={[
                { id: "board" as const, label: anyTaken ? "Best available" : "The board" },
                ...(grid ? [{ id: "grid" as const, label: "Draft grid" }] : []),
                ...(team ? [{ id: "team" as const, label: "Your team" }] : []),
              ]} />
          )}

          {view === "grid" && grid && (
            <StartupGrid rounds={grid} openPlayer={openPlayer}
              teamName={(rid) => (rid == null ? "?" : myRosterIds.has(rid) ? "You" : users[String(rosters.find((r) => r.roster_id === rid)?.owner_id ?? "")] || `Team ${rid}`)} />
          )}
          {view === "team" && team && <YourTeam lineup={team.lineup} rookiePicks={team.rookiePicks} openPlayer={openPlayer} />}

          {view === "board" && <DataTable
            id="startup-board"
            label="Startup board"
            columns={columns}
            rows={rows}
            rowKey={(r) => r.key}
            sortedNote="Sorted by blend"
            pageSize={PAGE}
            emptyText={show === "left" && anyTaken ? "Nobody left matches." : "Nobody matches."}
            divider={(r, prev) => {
              if (r.tier == null || r.tier === prev?.tier) return null;
              const t = tierOfRow.get(r.tier);
              if (!t) return null;
              return `Tier ${t.tier} · ${fmt(t.from)} to ${fmt(t.to)}${anyTaken ? ` · ${t.left} of ${t.total} left` : ` · ${t.total}`}`;
            }}
            toolbar={(
              <>
                {anyTaken && (
                  <Segmented label="Show" value={show} onChange={(v) => setShowPick(v)}
                    options={[{ id: "left", label: `Left (${leftCount})` }, { id: "all", label: "Everyone" }]} />
                )}
                <Segmented label="Position" value={posShown} onChange={setPos}
                  options={([...(["ALL", "QB", "RB", "WR", "TE"] as const), ...(pool.kind === "kickers" ? (["PICK"] as const) : [])]).map((p) => ({ id: p, label: p === "ALL" ? "All" : p === "PICK" ? "Picks" : p }))} />
                <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search players" aria-label="Search players" className={SEARCH_CLASS} />
              </>
            )}
          />}

          <details className="text-[12px] text-ink-3">
            <summary className="cursor-pointer text-[13px] text-ink-2">What this board is built on</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              <li>
                {pool.counts.both} players have both numbers: the blend is half the model&apos;s dynasty value{modelDate ? ` (save of ${modelDate})` : ""} and half
                FantasyCalc&apos;s value as this league prices it. Both are on FantasyCalc&apos;s scale, so the blend moves value between players and adds none.
              </li>
              <li>
                {pool.counts.peers} have no model line (a lost season the model can&apos;t read, a rookie who hasn&apos;t played): each is moved as the {PEER_NEIGHBORS} players
                at his position priced nearest him are, so he keeps the place the market gives him among them.
              </li>
              <li>{pool.counts.model} aren&apos;t listed by FantasyCalc: half the model&apos;s value.</li>
              {kickers ? (
                <li>
                  {pool.counts.picks} rookie picks ({read.teams || teams} teams × {read.rookieRounds} rounds), each at your Pick Values for {season} at its exact place, not averaged
                  with FantasyCalc&apos;s price. {read.kickers.length > 0 ? `${Math.min(read.kickers.length, pool.counts.picks)} are gone. ` : ""}
                  {pool.counts.heldOut > 0 ? `${pool.counts.heldOut} of the class's prospects Sleeper already lists are left out: the kickers stand for them.` : ""}
                </li>
              ) : null}
              {kickers ? (
                <li>
                  Where rooms take each kicker (the ADP column of a pick, ~):{" "}
                  {history.status === "ready" && history.startups.length > 0
                    ? `the middle of your ${history.startups.length} past kicker startups, kicker N matched to the same share of a round in each.`
                    : history.status === "loading" ? "reading your past startups…"
                      : history.status === "failed" ? "your past startups couldn't be read; it is tried again the next time the page loads."
                        : "no past kicker startup of yours was found."}
                </li>
              ) : (
                <li>
                  {pool.counts.rookies > 0
                    ? `${pool.counts.rookies} rookies ranked on your board, ${sources.boardOrder === "league" ? "in this league's order" : "in the board's own order (the league's order is still loading or can't be read)"}, each at your Pick Values for the pick of his place.`
                    : `No rookie is read off your board (it isn't on the ${season} class, has nobody ranked, or the class has no pick values): rookies read as any other player.`}
                </li>
              )}
              <li>
                Sleeper&apos;s ADP: {sources.adpCount > 0 ? `its ${ADP_LABEL[sources.adpKey]} list for ${season}, ${sources.adpCount.toLocaleString()} players` : "the list didn't load"}. It
                sits beside the blend and is never part of it.
              </li>
              <li>
                Tiers count down from the best value on the board ({fmt(board.top)}): each tier&apos;s floor is {Math.round(TIER_STEP * 100)}% of its ceiling. They
                are of the whole pool, so a tier doesn&apos;t move as players are taken.
              </li>
            </ul>
          </details>
        </>
      )}
    </div>
  );
}
