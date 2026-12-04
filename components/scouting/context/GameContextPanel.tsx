"use client";
// The Game context section of a charting board's Games tab (tape-grading
// expansion, Stage 5), shared by the WR, RB, QB and TE boards:
//   - each charted game's automatic context: the opponent's defensive SP+,
//     the weather, his line's block grades and his QB's passing grade (PFF),
//     his snap share, and (RB / WR / TE, migration 103) the PFF FULL-SEASON
//     unit grades for that game's season: his line, the opponent's front
//     seven, coverage by spot and missed-tackle rate;
//   - the user's calls: confirm or dismiss a left-early suggestion, mark a
//     game played hurt (old games too).
// Per-game trait grades (1–10) lived here too until the user removed them on
// 2026-11-09; their saved grades stay in scouting_games.trait_grades, unread.

import type { ScoutingGame } from "../../../lib/types";
import type { GameContext } from "../../../lib/scouting/gameContext";
import { weatherCodeLabel } from "../../../lib/weather/openMeteo";
import type { LeftEarlySuggestion } from "../../../lib/scouting/gameFlags";
import { opponentSchool } from "../../../lib/scouting/opponentTier";
import type { GameContextLog } from "./useGameContextLog";
import { MIN_SEASON_GAMES } from "../../../lib/pff/teamUnits";
import { buttonClass } from "../../ui/Button";
import { BLURB, CARD, HEAD_ROW, ROW, TABLE, TABLE_BOX, TD, TH, TITLE } from "../shared/look";

const g0 = (x: number | null) => (x == null ? "—" : x.toFixed(0));

/** The season units for his position: RB his line + their front seven + MT; WR coverage + MT; TE coverage + front seven + MT. */
function unitsCell(c: GameContext | undefined, position: string) {
  const u = c?.units;
  if (!u) return <span className="text-ink-3">—</span>;
  const pos = position.toUpperCase();
  const cov = `${g0(u.oppCoverage.outside)}/${g0(u.oppCoverage.slot)}/${g0(u.oppCoverage.box)}`;
  const mt = u.oppMtRate != null ? `${u.oppMtRate.toFixed(1)}%` : "—";
  const parts = pos === "RB"
    ? [`OL ${g0(u.olRunBlock)}`, `F7 ${g0(u.oppFront7)}`, `MT ${mt}`]
    : pos === "TE" ? [`Cov ${cov}`, `F7 ${g0(u.oppFront7)}`, `MT ${mt}`] : [`Cov ${cov}`, `MT ${mt}`];
  const thin = !u.oppFull || (pos === "RB" && !u.teamFull);
  const opp = c?.opponentSchool ?? "The opponent";
  const title = [
    `PFF full-season grades for ${c?.opponentSchool ? `${opp}'s` : "the opponent's"} defense that season (${u.oppGames ?? 0} games charted):`,
    `front seven run D ${u.oppFront7?.toFixed(1) ?? "—"}, coverage outside ${u.oppCoverage.outside?.toFixed(1) ?? "—"} / slot ${u.oppCoverage.slot?.toFixed(1) ?? "—"} / box ${u.oppCoverage.box?.toFixed(1) ?? "—"}, missed-tackle rate ${mt}.`,
    pos === "RB" ? `His line's run blocking that season: ${u.olRunBlock?.toFixed(1) ?? "—"} (${u.teamGames ?? 0} games).` : "",
    thin ? `Fewer than ${MIN_SEASON_GAMES} games behind a report: too close to a same-game grade, not used.` : "",
    "The inputs that passed Analysis → Grading checks count in the AE Score; the rest are shown only.",
  ].filter(Boolean).join(" ");
  return <span className={thin ? "text-ink-3" : "text-ink-2"} title={title}>{parts.join(" · ")}</span>;
}

const btn = buttonClass("secondary", "sm");

function defenseCell(c: GameContext | undefined) {
  if (!c) return <span className="text-ink-3">—</span>;
  if (!c.matched) return <span className="text-ink-3" title={c.note ?? "No CollegeFootballData game"}>no match</span>;
  if (c.opponentFcs) return <span className="text-ink-3" title="FCS opponent (no SP+)">FCS</span>;
  if (c.oppDefSp == null) return <span className="text-ink-3" title="No SP+ for this opponent">—</span>;
  const tough = c.oppDefRank != null && c.oppDefRank <= 25, soft = c.oppDefRank != null && c.oppDefRank > 100;
  return (
    <span
      className={tough ? "text-bad" : soft ? "text-good" : "text-ink-2"}
      title={`${c.opponentSchool}'s defensive SP+ that season: ${c.oppDefSp.toFixed(1)} points allowed per game vs an average offense (lower is tougher), #${c.oppDefRank ?? "?"} nationally. Overall SP+ ${c.oppSp?.toFixed(1) ?? "—"} (#${c.oppSpRank ?? "?"}).`}
    >
      {c.oppDefSp.toFixed(1)}{c.oppDefRank != null && <span className="text-ink-3"> #{c.oppDefRank}</span>}
    </span>
  );
}

function weatherCell(c: GameContext | undefined) {
  const w = c?.weather;
  if (!w) return <span className="text-ink-3">—</span>;
  if (w.status === "dome") return <span className="text-ink-3" title="Indoor stadium">Dome</span>;
  if (w.status === "pending") return <span className="text-ink-3" title="The weather archive runs about five days behind; it fills in on the next refresh">Pending</span>;
  if (w.status === "no_location") return <span className="text-ink-3" title="The venue has no coordinates">—</span>;
  const wet = (w.precipIn ?? 0) >= 0.05, snow = (w.snowIn ?? 0) > 0;
  const label = weatherCodeLabel(w.code);
  return (
    <span
      className={wet || (w.windMph ?? 0) >= 15 || (w.temperatureF ?? 99) < 40 ? "text-gold" : "text-ink-2"}
      title={`Kickoff + 3 hours: ${w.temperatureF?.toFixed(0)}°F, wind ${w.windMph?.toFixed(0)} mph (gusts ${w.gustMph?.toFixed(0) ?? "—"}), ` +
        `${(w.precipIn ?? 0).toFixed(2)}" rain${snow ? `, ${(w.snowIn ?? 0).toFixed(1)}" snow` : ""}${label ? ` · ${label}` : ""}${c?.venue ? ` · ${c.venue}` : ""}`}
    >
      {w.temperatureF?.toFixed(0)}° · {w.windMph?.toFixed(0)} mph{snow ? " · snow" : wet ? " · rain" : ""}
    </span>
  );
}

function leftEarlyCell(g: ScoutingGame, s: LeftEarlySuggestion | undefined, log: GameContextLog) {
  if (g.left_early === true) {
    return (
      <span className="flex items-center gap-1.5">
        <span className="text-gold">Left early</span>
        <button className={btn} onClick={() => void log.patchGame(g.id, { left_early: null })} title="Undo: back to not reviewed">Undo</button>
      </span>
    );
  }
  if (g.left_early === false) {
    return (
      <span className="flex items-center gap-1.5">
        <span className="text-ink-3">No</span>
        <button className={btn} onClick={() => void log.patchGame(g.id, { left_early: null })} title="Undo: back to not reviewed">Undo</button>
      </span>
    );
  }
  if (s) {
    return (
      <span className="flex items-center gap-1.5">
        <span
          className="text-gold"
          title={`He played ${Math.round(s.share * 100)}% of the team's snaps (${s.hisSnaps} of ${s.teamSnaps}); his usual is ${Math.round(s.usual * 100)}%.` +
            (s.blowout ? " It was a blowout, so he may just have sat late." : "")}
        >
          Left early?{s.blowout && <span className="text-ink-3"> (blowout)</span>}
        </span>
        <button className={btn} onClick={() => void log.patchGame(g.id, { left_early: true })} aria-label="Confirm he left early">Yes</button>
        <button className={btn} onClick={() => void log.patchGame(g.id, { left_early: false })} aria-label="Dismiss: he didn't leave early">No</button>
      </span>
    );
  }
  return (
    <button className={btn} onClick={() => void log.patchGame(g.id, { left_early: true })} title="Mark that he left this game early">Mark</button>
  );
}

export default function GameContextPanel({ position, games, log }: {
  position: string;
  games: readonly ScoutingGame[];
  log: GameContextLog;
}) {
  const isQB = position === "QB";
  return (
    <section aria-labelledby="board-game-context" className={CARD}>
      <div className="px-4 py-3.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h3 id="board-game-context" className={TITLE}>Game context</h3>
          <span className="text-[13px] text-ink-3">{log.filled} of {games.length} game{games.length === 1 ? "" : "s"} filled in</span>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {log.progressNote && <span className="text-[13px] text-ink-3">{log.progressNote}</span>}
            {log.error && <span className="text-[13px] text-bad">{log.error}</span>}
            <button
              type="button"
              onClick={() => void log.refresh()}
              disabled={log.refreshing}
              title="Fill in or refresh this player's opponent defense, weather and supporting cast"
              className={buttonClass("secondary", "sm")}
            >
              {log.refreshing ? "Refreshing…" : "Refresh context"}
            </button>
          </span>
        </div>
        <p className={`mt-1.5 max-w-4xl ${BLURB}`}>The opponent&apos;s defense, the weather and his supporting cast for each charted game, and your calls on a game he left early or played hurt.</p>
      </div>
      <div className={TABLE_BOX}>
        <table className={TABLE}>
          <thead>
            <tr className={HEAD_ROW}>
              <th className={TH}>Game</th>
              <th className={`${TH} text-right`} title="Opponent's defensive SP+ that season (points allowed per game vs an average offense; lower is tougher) and its national rank">Opp D</th>
              <th className={TH} title="Game-window weather (Open-Meteo archive)">Weather</th>
              <th className={`${TH} text-right`} title="His offensive line's PFF pass-block / run-block grade that game (snap-weighted). Shown only: not in any score.">OL PB / RB</th>
              {!isQB && <th className={TH} title="His quarterback's PFF passing grade that game. Shown only: not in any score.">QB</th>}
              {!isQB && <th className={TH} title="PFF FULL-season grades for that game's season (never the same game's): his line (RB), the opponent's front seven (F7), coverage outside / slot / box (Cov) and missed-tackle rate (MT). The inputs that passed Grading checks count in the AE Score; the rest are shown only.">Season (PFF)</th>}
              <th className={`${TH} text-right`} title="His PFF snaps / the team's offensive snaps">Snaps</th>
              <th className={TH} title="Suggested when his snap share is well under his usual; you confirm">Left early</th>
              <th className={TH} title="Your call: he played this game hurt">Hurt</th>
            </tr>
          </thead>
          <tbody>
            {games.map((g) => {
              const c = log.contexts.get(g.id);
              const charted = opponentSchool(g.opponent);
              const diff = c?.matched && c.opponentSchool && charted != null && charted !== c.opponentSchool;
              return (
                <tr key={g.id} className={ROW}>
                  <td className={`${TD} whitespace-nowrap`}>
                    <span className="text-ink-3">{g.season_year}</span> <span className="text-ink">{g.opponent}</span>
                    {diff && <span className="text-gold" title="The PFF game linked to this charted game is against this team"> → {c!.opponentSchool}</span>}
                    {!c && log.unmatched.has(g.id) && <span className="text-ink-3" title={log.unmatched.get(g.id)}> (no match)</span>}
                  </td>
                  <td className={`${TD} text-right whitespace-nowrap`}>{defenseCell(c)}</td>
                  <td className={`${TD} whitespace-nowrap`}>{weatherCell(c)}</td>
                  <td className={`${TD} text-right whitespace-nowrap text-ink-2`}>
                    {c?.cast ? `${c.cast.olPassBlock?.toFixed(0) ?? "—"} / ${c.cast.olRunBlock?.toFixed(0) ?? "—"}` : <span className="text-ink-3">—</span>}
                  </td>
                  {!isQB && (
                    <td className={`${TD} whitespace-nowrap text-ink-2`}>
                      {c?.cast?.qbPassGrade != null ? <>{c.cast.qbName?.split(" ").slice(-1)[0]} <span className="font-semibold text-ink">{c.cast.qbPassGrade.toFixed(0)}</span></> : <span className="text-ink-3">—</span>}
                    </td>
                  )}
                  {!isQB && <td className={`${TD} whitespace-nowrap`}>{unitsCell(c, position)}</td>}
                  <td className={`${TD} text-right whitespace-nowrap text-ink-2`}>
                    {c?.hisSnaps != null && c.teamSnaps ? `${c.hisSnaps}/${c.teamSnaps} (${Math.round((c.snapShare ?? 0) * 100)}%)` : <span className="text-ink-3">—</span>}
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>{leftEarlyCell(g, log.suggestions.get(g.id), log)}</td>
                  <td className={TD}>
                    <input
                      type="checkbox"
                      checked={g.played_hurt === true}
                      onChange={(e) => void log.patchGame(g.id, { played_hurt: e.target.checked })}
                      aria-label={`Played hurt: ${g.season_year} ${g.opponent}`}
                      className="h-4 w-4 accent-amber-500"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
