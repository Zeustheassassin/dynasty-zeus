"use client";
// ============================================================
// Players → My Players (site revamp R10, 2026-12-03): My Shares and Roster
// Check as one table. Every player on the user's rosters, in how many of
// the leagues, how many of those he starts in, his value and the user's
// stance on him. Hurt starters are called out on top (Roster Check's job);
// a name opens his card, which lists the leagues.
// ============================================================
import React, { useMemo, useState } from "react";
import { usePlayers } from "../../lib/PlayersContext";
import { useValues } from "../../lib/ValuesContext";
import { useRememberedState } from "../../lib/hooks/useRememberedState";
import { PlayerName } from "../../lib/PlayerCardContext";
import { activeStance, MY_STANCES, type PlayerStances, type Stance } from "../../lib/helpers/generator/stances";
import { injuryMark, injuryRiskTier } from "./dataHubHelpers";
import type { ShareEntry } from "./dataHubTypes";
import DataTable, { type Column } from "../ui/DataTable";
import Segmented, { SEARCH_CLASS } from "../ui/Segmented";
import { PlayerPhoto, TeamLogo } from "../ui/Media";
import { Chip, Label } from "../LeagueHub/page/Bars";
import { StancePicker } from "../shared/StancePicker";

const POSITIONS = ["ALL", "QB", "RB", "WR", "TE"] as const;
type PosFilter = (typeof POSITIONS)[number];
type Show = "all" | "starting" | "hurt";

interface Row {
  id: string;
  name: string;
  pos: string;
  team: string | null;
  age: number | null;
  status: string | null;
  leagues: number;
  starting: number;
  startingIn: string[];
  value: number | null;
  redraft: number | null;
  risk: ReturnType<typeof injuryRiskTier>;
}

interface Props {
  shares: Record<string, ShareEntry>;
  totalLeagues: number;
  loading: boolean;
  playerStances: PlayerStances;
  onSetPlayerStance: (playerId: string, stance: Stance | null) => void;
}

const fmt = (v: number | null) => (v == null || v <= 0 ? "—" : Math.round(v).toLocaleString());

function MyPlayersTab({ shares, totalLeagues, loading, playerStances, onSetPlayerStance }: Props) {
  const players = usePlayers();
  const { rawFcValues, rawRedraftValues, leagueAdjustedFcValues, leagueAdjustedRedraftValues } = useValues();
  // Across leagues: FantasyCalc's own values (no one league's scoring); the selected league's when those aren't
  // there (spy mode has none).
  const dynasty = Object.keys(rawFcValues).length ? rawFcValues : leagueAdjustedFcValues;
  const redraft = Object.keys(rawRedraftValues).length ? rawRedraftValues : leagueAdjustedRedraftValues;
  const [pos, setPos] = useRememberedState<PosFilter>("table:my-players:pos", "ALL");
  const [show, setShow] = useRememberedState<Show>("table:my-players:show", "all");
  const [search, setSearch] = useState("");

  const all = useMemo((): Row[] => Object.entries(shares).flatMap(([id, s]) => {
    const p = players[id];
    if (!p) return [];
    const name = p.full_name || `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || id;
    return [{
      id, name, pos: p.position ?? "—", team: p.team ?? null, age: p.age ?? null, status: p.injury_status ?? null,
      leagues: s.count, starting: s.starters.length, startingIn: s.starters,
      value: dynasty[id] ?? null, redraft: redraft[id] ?? null, risk: injuryRiskTier(p.age, p.position ?? "", p.injury_status),
    }];
  }), [shares, players, dynasty, redraft]);

  const hurtStarters = useMemo(() => all.filter((r) => r.starting > 0 && injuryMark(r.status)?.severe)
    .sort((a, b) => b.starting - a.starting || a.name.localeCompare(b.name)), [all]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((r) => (pos === "ALL" || r.pos === pos)
      && (show === "all" || (show === "starting" ? r.starting > 0 : injuryMark(r.status) != null))
      && (!q || r.name.toLowerCase().includes(q) || (r.team ?? "").toLowerCase() === q));
  }, [all, pos, show, search]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of all) c[r.pos] = (c[r.pos] ?? 0) + 1;
    return c;
  }, [all]);

  const columns = useMemo((): Column<Row>[] => [
    {
      id: "player", label: "Player", align: "left", sortValue: (r) => r.name, firstDir: "asc",
      render: (r) => {
        const mark = injuryMark(r.status);
        return (
          <span className="flex min-w-0 max-w-[16rem] items-center gap-2">
            <PlayerPhoto playerId={r.id} name={r.name} size={28} />
            <PlayerName id={r.id} name={r.name} className="font-medium text-ink" />
            {mark && <span className={`text-[12px] font-bold ${mark.severe ? "text-bad" : "text-ink-2"}`}>{mark.text}</span>}
          </span>
        );
      },
    },
    { id: "pos", label: "Pos", align: "left", sortValue: (r) => r.pos, firstDir: "asc", render: (r) => <span className="text-ink-2">{r.pos}</span> },
    {
      id: "team", label: "Team", align: "left", sortValue: (r) => r.team ?? "", firstDir: "asc",
      render: (r) => <span className="inline-flex items-center gap-1.5 text-ink-2"><TeamLogo team={r.team} size={18} />{r.team ?? ""}</span>,
    },
    { id: "age", label: "Age", sortValue: (r) => r.age, firstDir: "asc", render: (r) => <span className="text-ink-2">{r.age ?? "—"}</span> },
    {
      id: "leagues", label: "Leagues", sortValue: (r) => r.leagues,
      note: `How many of your ${totalLeagues} leagues you have him in, then that as a share.`,
      render: (r) => (
        <span>
          <span className="text-ink">{r.leagues}</span>
          <span className="ml-1.5 text-ink-3">{totalLeagues > 0 ? Math.round((r.leagues / totalLeagues) * 100) : 0}%</span>
        </span>
      ),
    },
    {
      id: "starting", label: "Starting", sortValue: (r) => r.starting,
      note: "How many of those leagues he is in your starting lineup right now (Sleeper's lineup).",
      render: (r) => <span className={r.starting > 0 ? "text-ink" : "text-ink-3"}>{r.starting > 0 ? `${r.starting} of ${r.leagues}` : "—"}</span>,
    },
    {
      id: "value", label: "Value", sortValue: (r) => r.value,
      note: "Dynasty value, FantasyCalc's own (no one league's scoring).",
      render: (r) => <span className="text-ink">{fmt(r.value)}</span>,
    },
    {
      id: "redraft", label: "Redraft", core: false, sortValue: (r) => r.redraft,
      note: "This season's value, FantasyCalc's own.",
      render: (r) => <span className="text-ink-2">{fmt(r.redraft)}</span>,
    },
    {
      id: "risk", label: "Injury risk", name: "Injury risk", core: false, sortValue: (r) => r.risk.score,
      note: "Position and age, plus his current injury designation.",
      render: (r) => <span className={r.risk.score >= 50 ? "text-bad" : "text-ink-2"}>{r.risk.score === 0 ? "—" : r.risk.label}</span>,
    },
    {
      id: "stance", label: "Stance", align: "left", sortValue: (r) => activeStance(playerStances, r.id)?.stance ?? null, firstDir: "asc",
      note: "Your stance on him, the same in every league: Keep, Selling, Want or Avoid. The Trade Finder prices him by it.",
      render: (r) => (
        <StancePicker entry={activeStance(playerStances, r.id)} options={MY_STANCES} playerName={r.name}
          onChange={(s) => onSetPlayerStance(r.id, s)} />
      ),
    },
  ], [totalLeagues, playerStances, onSetPlayerStance]);

  if (!loading && all.length === 0) {
    return <p className="rounded-[14px] border border-line bg-card px-4 py-6 text-center text-[14px] text-ink-3">Connect your Sleeper account to see the players on your teams.</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <p className="text-[14px] text-ink-2">
          {loading && all.length === 0 ? "Reading your rosters…" : `${all.length} players across your ${totalLeagues} leagues`}
        </p>
        <p className="text-[12px] text-ink-3">
          {(["QB", "RB", "WR", "TE"] as const).map((p) => `${p} ${counts[p] ?? 0}`).join(" · ")}
        </p>
      </div>

      {hurtStarters.length > 0 && (
        <section aria-label="Hurt starters" className="rounded-[14px] border border-line bg-card px-4 py-3">
          <Label>Starting while hurt</Label>
          <ul className="mt-2 space-y-1.5">
            {hurtStarters.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 text-[14px]">
                <PlayerName id={r.id} name={r.name} className="font-medium text-ink" />
                <Chip tone="bad">{injuryMark(r.status)?.text}</Chip>
                <span className="text-[13px] text-ink-3">in {r.startingIn.join(", ")}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <DataTable
        id="my-players"
        label="My players"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        defaultSort={{ col: "leagues", dir: "desc" }}
        sortedNote="Sorted by leagues"
        emptyText={loading ? "Reading your rosters…" : "No players match."}
        toolbar={(
          <>
            <Segmented label="Position" value={pos} onChange={setPos} options={POSITIONS.map((p) => ({ id: p, label: p === "ALL" ? "All" : p }))} />
            <Segmented label="Show" value={show} onChange={setShow}
              options={[{ id: "all", label: "All" }, { id: "starting", label: "Starting" }, { id: "hurt", label: "Hurt" }]} />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Player or team" aria-label="Search players" className={SEARCH_CLASS} />
          </>
        )}
      />
    </div>
  );
}

export default React.memo(MyPlayersTab);
