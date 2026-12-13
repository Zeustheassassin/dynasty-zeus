"use client";
// ============================================================
// The search box (Ctrl K, and the search button in the top bar). Site revamp R17 made it site-wide (the user's N-12:
// "comprehensive search of the site"): every screen and every tab inside one (Scouting, Management, Projections,
// Settings & Upkeep included), the leagues, the owners in them (opening the owner on the league page), NFL players
// (their card) and the user's prospects (their board on Scouting). Empty, it lists the screens and the stepping
// entries; the rest is found by typing.
// ============================================================
import { useEffect, useMemo, useRef, useState } from "react";
import type { SleeperPlayer, LeagueHubTab, SleeperLeague, LeagueOverviewEntry } from "../lib/types";
import { HUBS, type MainTab } from "../lib/hubs";
import { LEAGUE_HUB_GROUPS } from "../lib/leagueHubGroups";
import { useModalBehavior } from "../lib/hooks/useModalBehavior";
import type { DataHubTab, TodoView } from "../app/hooks/useHubRouting";
import type { LeagueStepTarget } from "../app/hooks/useLeagueStepper";
import type { TradeHubSection } from "../app/hooks/useHubRouting";
import { rememberSubTab, type DraftSection, type MgmtHubTab, type ScoutingTab, type SettingsTab } from "../lib/siteNav";
import type { SearchProspect } from "../hooks/useSearchProspects";
type DraftHubSection = DraftSection;

export interface CommandPaletteProps {
  players: Record<string, SleeperPlayer>;
  setMainTab: (tab: MainTab) => void;
  setTradeHubSection: (s: TradeHubSection) => void;
  setLeagueHubTab: (t: LeagueHubTab) => void;
  setDataHubTab: (t: DataHubTab) => void;
  setDraftHubSection: (s: DraftHubSection) => void;
  openPlayer: (id: string) => void;
  setTodoView: (view: TodoView) => void;
  /** League names for the stepping entries and the league results. */
  leagues: SleeperLeague[];
  /** Prev (-1) / Next (+1) league needing attention (useLeagueStepper). */
  stepLeague: (dir: 1 | -1) => boolean;
  /** Where stepLeague would go, without going. */
  peekLeagueStep: (dir: 1 | -1) => LeagueStepTarget | null;
  onClose: () => void;
  // Site-wide (R17). Optional, so a screen that only wants the old jumps can leave them out.
  setScoutingTab?: (tab: ScoutingTab) => void;
  setMgmtHubTab?: (tab: MgmtHubTab) => void;
  setSettingsTab?: (tab: SettingsTab) => void;
  /** Open a league's page, with these parts open on top of its defaults (an owner: ["owners", "owner-5"]). */
  selectLeague?: (leagueId: string, open?: string[] | null) => void;
  /** Every league's rosters and owner names: the owner results. */
  leagueOverviewData?: Record<string, LeagueOverviewEntry>;
  /** The user's Sleeper id, left out of the owners. */
  myUserId?: string | null;
  /** The user's prospects (null while they load). */
  prospects?: SearchProspect[] | null;
  openProspect?: (id: string) => void;
}

const TRADE_HUB_LABELS: Record<TradeHubSection, string> = {
  FIND: "Find and build (Finder + Calculator)",
  HISTORY: "History (offers and completed trades)",
  PICK_VALUES: "Pick Values",
};
const DATA_HUB_LABELS: Record<DataHubTab, string> = {
  MY_PLAYERS: "My Players (shares and starters)",
  MODEL_MARKET: "Model vs Market (rankings, buy / sell)",
  PROJECTIONS: "Projections",
  CONTRACTS: "NFL Contracts",
  DEPTH_CHARTS: "Depth Charts (your next-season chart)",
};
/** The Projections tabs (components/ProjectionsHub.tsx), opened through its visit memory. */
const PROJECTION_TAB_LABELS: Record<string, string> = {
  PLAYERS: "Players (this week)", ROS: "Rest of season", NEXT: "Next season", ACCURACY: "Accuracy (report card)",
  CALLERS: "Play-callers", RP: "Reception Perception",
};
const TODO_VIEW_LABELS: Record<TodoView, string> = {
  ON_THE_CLOCK: "On the clock",
  LINEUP: "Lineup",
  LATE_RISK: "Late Risks",
  IR_ROSTER: "IR / Roster",
  TRADING: "Trading",
  PICKUPS: "Pickups",
  COMMISSIONER: "Commissioner",
  MONEY: "Money",
  WAIVER_WATCH: "Waiver Watch",
};
const DRAFT_HUB_LABELS: Record<DraftHubSection, string> = {
  BOARD: "Live Draft Board",
  ALL_DRAFTS: "All My Drafts",
  STARTUP: "Startup Board",
  BIG_BOARD: "Rookie Big Board",
  HISTORY: "Draft History (past drafts, saved boards, Pick Slot Grades)",
  FORMATS: "League Formats",
};
const SCOUTING_LABELS: Record<ScoutingTab, string> = {
  prospects: "Prospects", big_board: "Big Board", chart_next: "Chart Next", due_now: "Due now", analysis: "Analysis",
  compare: "Compare", recruits: "Recruits", pff_links: "PFF Links", sleeper_links: "Sleeper Links",
  college_status: "College status (declared, returning, transferred)", unwatched: "Unwatched",
};
const MGMT_LABELS: Record<MgmtHubTab, string> = {
  MY_MONEY: "My money (dues, winnings)", COMMISSIONER: "Commissioner (who owes, payouts)", LEAGUE_CHECK: "League check (stay or leave)",
};
const SETTINGS_LABELS: Record<SettingsTab, string> = {
  SETTINGS: "Settings (To-Do kinds, phone bar, tanking points, grade cutlines)",
  HIDDEN: "What's hidden when",
  UPKEEP: "Upkeep (backup, yearly chores)",
  REPORT_CARDS: "Report cards",
};

interface NavItem {
  key: string;
  label: string;
  isHub: boolean;
  run: (p: CommandPaletteProps) => void;
}

// Static — screens + every tab, each with a closure that drives the screen / tab setters. Built once at module
// scope; the palette only filters it.
const NAV_ITEMS: NavItem[] = [
  ...HUBS.map((h) => ({
    key: `hub:${h.id}`,
    label: h.label,
    isHub: true,
    run: (p: CommandPaletteProps) => p.setMainTab(h.id),
  })),
  ...(Object.keys(TODO_VIEW_LABELS) as TodoView[]).map((v) => ({
    key: `todo:${v}`,
    label: `To-Do: ${TODO_VIEW_LABELS[v]}`,
    isHub: false,
    run: (p: CommandPaletteProps) => { p.setMainTab("TODO"); p.setTodoView(v); },
  })),
  ...(Object.keys(TRADE_HUB_LABELS) as TradeHubSection[]).map((s) => ({
    key: `trade:${s}`,
    label: `Trade: ${TRADE_HUB_LABELS[s]}`,
    isHub: false,
    run: (p: CommandPaletteProps) => { p.setMainTab("TRADE_HUB"); p.setTradeHubSection(s); },
  })),
  ...LEAGUE_HUB_GROUPS.flatMap((g) => g.tabs).map((t) => ({
    key: `league:${t.id}`,
    label: `Leagues: ${t.label}`,
    isHub: false,
    run: (p: CommandPaletteProps) => { p.setMainTab("LEAGUES"); p.setLeagueHubTab(t.id); },
  })),
  ...(Object.keys(DATA_HUB_LABELS) as DataHubTab[]).map((t) => ({
    key: `data:${t}`,
    label: `Players: ${DATA_HUB_LABELS[t]}`,
    isHub: false,
    run: (p: CommandPaletteProps) => { p.setMainTab("DATA_HUB"); p.setDataHubTab(t); },
  })),
  ...Object.keys(PROJECTION_TAB_LABELS).filter((t) => t !== "PLAYERS").map((t) => ({
    key: `projections:${t}`,
    label: `Projections: ${PROJECTION_TAB_LABELS[t]}`,
    isHub: false,
    run: (p: CommandPaletteProps) => { rememberSubTab("projections", t); p.setMainTab("DATA_HUB"); p.setDataHubTab("PROJECTIONS"); },
  })),
  ...(Object.keys(DRAFT_HUB_LABELS) as DraftHubSection[]).map((s) => ({
    key: `draft:${s}`,
    label: `Draft: ${DRAFT_HUB_LABELS[s]}`,
    isHub: false,
    run: (p: CommandPaletteProps) => { p.setMainTab("DRAFT"); p.setDraftHubSection(s); },
  })),
  ...(Object.keys(SCOUTING_LABELS) as ScoutingTab[]).map((t) => ({
    key: `scouting:${t}`,
    label: `Scouting: ${SCOUTING_LABELS[t]}`,
    isHub: false,
    run: (p: CommandPaletteProps) => { p.setMainTab("SCOUTING_HUB"); p.setScoutingTab?.(t); },
  })),
  ...(Object.keys(MGMT_LABELS) as MgmtHubTab[]).map((t) => ({
    key: `mgmt:${t}`,
    label: `Management: ${MGMT_LABELS[t]}`,
    isHub: false,
    run: (p: CommandPaletteProps) => { p.setMainTab("MANAGEMENT_HUB"); p.setMgmtHubTab?.(t); },
  })),
  ...(Object.keys(SETTINGS_LABELS) as SettingsTab[]).map((t) => ({
    key: `settings:${t}`,
    label: `Settings & Upkeep: ${SETTINGS_LABELS[t]}`,
    isHub: false,
    run: (p: CommandPaletteProps) => { p.setMainTab("SETTINGS"); p.setSettingsTab?.(t); },
  })),
];

const MAX_NAV_RESULTS = 10;
const MAX_LEAGUE_RESULTS = 6;
const MAX_OWNER_RESULTS = 8;
const MAX_PLAYER_RESULTS = 8;
const MAX_PROSPECT_RESULTS = 6;
const MIN_NAME_QUERY_LENGTH = 2;

// Hyphens dropped on both sides, so "todo" finds To-Do.
const normalize = (s: string) => s.toLowerCase().replace(/-/g, "");

/** Names that start with the query first, then the rest, each alphabetical. */
function byStart<T>(items: T[], name: (t: T) => string, q: string): T[] {
  return items.sort((a, b) => {
    const aStarts = name(a).toLowerCase().startsWith(q) ? 0 : 1;
    const bStarts = name(b).toLowerCase().startsWith(q) ? 0 : 1;
    return aStarts !== bStarts ? aStarts - bStarts : name(a).localeCompare(name(b));
  });
}

interface ResultItem {
  key: string;
  label: string;
  /** A short word on what kind of result it is ("League", "Owner"…), shown on the right. */
  kind?: string;
  run: () => void;
}

interface OwnerHit { ownerName: string; leagueId: string; leagueName: string; rosterId: number }

export function CommandPalette(props: CommandPaletteProps) {
  const { players, openPlayer, leagues, stepLeague, peekLeagueStep, onClose, selectLeague, leagueOverviewData, myUserId, prospects, openProspect } = props;
  useModalBehavior(onClose);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  // Stepping through the leagues needing attention (To-Do Stage 3), worked out once as the palette
  // opens: Next always when there's a league to go to; Previous only when it comes before Next —
  // outside a run in the League Hub, Prev would jump to the end of the list.
  const [stepItems] = useState((): ResultItem[] => {
    const next = peekLeagueStep(1);
    const prev = peekLeagueStep(-1);
    const item = (dir: 1 | -1, word: string, target: LeagueStepTarget): ResultItem => {
      const name = leagues.find((l) => l.league_id === target.stop.leagueId)?.name ?? "League";
      return {
        key: `step:${dir}`,
        label: `${word} league needing attention: ${name} (${target.index + 1} of ${target.total})`,
        run: () => { stepLeague(dir); },
      };
    };
    return [
      ...(next ? [item(1, "Next", next)] : []),
      ...(prev && (!next || prev.index < next.index) ? [item(-1, "Previous", prev)] : []),
    ];
  });

  // Every owner in every league, the user left out: one row per owner per league.
  const owners = useMemo((): OwnerHit[] => {
    if (!leagueOverviewData) return [];
    const out: OwnerHit[] = [];
    for (const [leagueId, entry] of Object.entries(leagueOverviewData)) {
      for (const r of entry.rosters ?? []) {
        if (!r.owner_id || r.owner_id === myUserId) continue;
        const ownerName = entry.userMap?.[r.owner_id];
        if (!ownerName) continue;
        out.push({ ownerName, leagueId, leagueName: entry.league?.name ?? "League", rosterId: Number(r.roster_id) });
      }
    }
    return out;
  }, [leagueOverviewData, myUserId]);

  const stepMatches = useMemo(() => {
    const q = normalize(query.trim());
    return q ? stepItems.filter((item) => normalize(item.label).includes(q)) : stepItems;
  }, [query, stepItems]);

  const navMatches = useMemo(() => {
    const q = normalize(query.trim());
    // Empty query: browse the top-level screens only — tabs are a search refinement, not something to dump in a
    // blank-state list.
    const matches = q ? NAV_ITEMS.filter((item) => normalize(item.label).includes(q)) : NAV_ITEMS.filter((item) => item.isHub);
    return matches.slice(0, MAX_NAV_RESULTS);
  }, [query]);

  const nameResults = useMemo((): ResultItem[] => {
    const q = query.trim().toLowerCase();
    if (q.length < MIN_NAME_QUERY_LENGTH) return [];
    const out: ResultItem[] = [];
    if (selectLeague) {
      const hits = byStart(leagues.filter((l) => l.name?.toLowerCase().includes(q)), (l) => l.name ?? "", q).slice(0, MAX_LEAGUE_RESULTS);
      for (const l of hits) out.push({ key: `lg:${l.league_id}`, label: l.name, kind: "League", run: () => selectLeague(l.league_id) });
      const ownerHits = byStart(owners.filter((o) => o.ownerName.toLowerCase().includes(q)), (o) => o.ownerName, q).slice(0, MAX_OWNER_RESULTS);
      for (const o of ownerHits) {
        out.push({
          key: `own:${o.leagueId}:${o.rosterId}`, label: `${o.ownerName} · ${o.leagueName}`, kind: "Owner",
          run: () => selectLeague(o.leagueId, ["owners", `owner-${o.rosterId}`]),
        });
      }
    }
    const playerHits: SleeperPlayer[] = [];
    for (const p of Object.values(players)) if (p.full_name && p.full_name.toLowerCase().includes(q)) playerHits.push(p);
    for (const p of byStart(playerHits, (x) => x.full_name, q).slice(0, MAX_PLAYER_RESULTS)) {
      out.push({
        key: `player:${p.player_id}`,
        label: `${p.full_name}${p.team ? ` — ${p.team}` : ""}${p.position ? ` (${p.position})` : ""}`,
        kind: "Player",
        run: () => openPlayer(p.player_id),
      });
    }
    if (openProspect && prospects) {
      const hits = byStart(prospects.filter((p) => p.name.toLowerCase().includes(q)), (p) => p.name, q).slice(0, MAX_PROSPECT_RESULTS);
      for (const p of hits) {
        out.push({
          key: `prospect:${p.id}`,
          label: `${p.name} — ${[p.position, p.school, p.classYear ? `${p.classYear} class` : null].filter(Boolean).join(", ")}`,
          kind: "Prospect",
          run: () => openProspect(p.id),
        });
      }
    }
    return out;
  }, [query, leagues, owners, players, prospects, selectLeague, openPlayer, openProspect]);

  const results: ResultItem[] = useMemo(() => [
    ...stepMatches,
    ...navMatches.map((item) => ({ key: item.key, label: item.label, run: () => item.run(props) })),
    ...nameResults,
  ], [stepMatches, navMatches, nameResults, props]);

  useEffect(() => {
    listRef.current?.children[selectedIndex]?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const activate = (index: number) => {
    const item = results[index];
    if (!item) return;
    item.run();
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-black/70 flex items-start justify-center pt-24 z-[100]" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg mx-4 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => { setQuery(e.target.value); setSelectedIndex(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setSelectedIndex((i) => Math.min(i + 1, results.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setSelectedIndex((i) => Math.max(i - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); activate(selectedIndex); }
          }}
          placeholder="Jump to a screen, league, owner, player or prospect..."
          aria-label="Search the app"
          className="w-full px-4 py-3 bg-transparent border-b border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none"
        />
        <div ref={listRef} className="max-h-96 overflow-y-auto py-1">
          {results.length === 0 && (
            <div className="px-4 py-6 text-center text-sm text-slate-500">
              {query.trim().length >= MIN_NAME_QUERY_LENGTH && openProspect && prospects == null ? "No matches yet (prospects still loading)" : "No matches"}
            </div>
          )}
          {results.map((item, i) => (
            <button
              key={item.key}
              onClick={() => activate(i)}
              onMouseEnter={() => setSelectedIndex(i)}
              className={`flex w-full items-baseline gap-3 text-left px-4 py-2 text-sm ${
                i === selectedIndex ? "bg-blue-600/30 text-white" : "text-slate-300 hover:bg-slate-800"
              }`}
            >
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.kind && <span className="shrink-0 text-[12px] text-slate-500">{item.kind}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
