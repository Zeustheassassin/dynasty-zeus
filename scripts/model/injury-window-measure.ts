// ============================================================
// Offline: does the player layer run low on a player around an injury?
// (2026-12-04, the user: "we are paying a little too much attention to the
// previous four weeks when a player is injured … the game that the player
// gets injured should essentially be thrown out".)
// ============================================================
//   npx jiti scripts/model/injury-window-measure.ts [firstTest=2022] [lastTest=2025] [--variant=vegas] [--from=<folder>] [--dry]
// (--from: read the season files from .model-data/backtest/<folder> instead, e.g. the copy kept from before a refit)
//
// Reads each test season's saved lines (.model-data/backtest/player-layer-<S>.json,
// written by fit-player-layer.ts: who played is known, so this grades the line
// "given he plays", not the chance to play) and grades them by what the
// player's last few games looked like. A missed game is never in the model's
// window (it counts his games, not his team's), so the question is the games
// he did play around the injury:
//   the game he left hurt   a regular (30%+ of the snaps over his last games:
//                           the model's own REGULAR_SNAPS / SHORT_GAME) whose
//                           snaps fell under 60% of that, and who then missed
//                           his team's next game or was on the next week's
//                           injury report
//   a low-snap game, not hurt   the same drop with neither: a benching, a
//                           blowout, a lost job (the contrast: that game IS
//                           news about his role)
// Groups (a regular's games, week 3 on; the first that fits):
//   back N, left hurt       his Nth game back after missing 1+ of his team's
//                           games, the game before the absence one he left hurt
//   back N, other           … the game before it a full one
//   after leaving hurt, no miss   his last game was one he left hurt; he didn't miss a game
//   after a low-snap game, not hurt
//   hurt game still in the window   a game he left hurt among his last 4 games (none of the above)
//   everyone else           the control
// For each: games, the model's average line, the real average, the lean
// (line − real: negative = the model ran low) and the average miss, with
// RotoWire's on the games it also projected.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import { modelPosition, REGULAR_SNAPS, SHORT_GAME, USUAL_GAMES } from "../../lib/projections/playerLayer";
import type { PlayerGameRow } from "../../lib/nflverse/ingest";
import { BACKTEST_DIR, loadInjuries, loadPlayerGames, loadRotowire, playedGame, playerLayerFile, type PlayerLayerSeasonFile } from "./history";

const args = process.argv.slice(2);
const [firstTest = 2022, lastTest = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const VARIANT = (args.find((a) => a.startsWith("--variant="))?.slice("--variant=".length) ?? "vegas") as keyof PlayerLayerSeasonFile["variants"];
const DRY = args.includes("--dry");
const FROM = args.find((a) => a.startsWith("--from="))?.slice("--from=".length) ?? null;

/** The model's own marks (lib playerLayer.ts markShortGames). */
const REGULAR = REGULAR_SNAPS;
const SHORT = SHORT_GAME;
const NORM_GAMES = USUAL_GAMES;

const GROUPS = [
  "back 1, left hurt", "back 2, left hurt", "back 3, left hurt",
  "back 1, other", "back 2, other", "back 3, other",
  "after leaving hurt, no miss", "after a low-snap game, not hurt", "hurt game still in the window", "everyone else",
] as const;
type Group = (typeof GROUPS)[number];

interface Cell { n: number; proj: number; real: number; abs: number; rwN: number; rwProj: number; rwReal: number; rwAbs: number; mAbsOnRw: number; mProjOnRw: number }
const cell = (): Cell => ({ n: 0, proj: 0, real: 0, abs: 0, rwN: 0, rwProj: 0, rwReal: 0, rwAbs: 0, mAbsOnRw: 0, mProjOnRw: 0 });

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN;
};

function main() {
  const cells = new Map<string, Cell>();
  const at = (key: string) => cells.get(key) ?? cells.set(key, cell()).get(key)!;
  const examples: string[] = [];

  for (let S = firstTest; S <= lastTest; S++) {
    const file = JSON.parse(fs.readFileSync(FROM ? path.join(BACKTEST_DIR, FROM, path.basename(playerLayerFile(S))) : playerLayerFile(S), "utf8")) as PlayerLayerSeasonFile;
    const lines = file.variants[VARIANT];
    if (!lines) throw new Error(`player-layer-${S}.json has no "${VARIANT}" lines`);
    const rotowire = loadRotowire(S);
    const rwBy = new Map<string, Record<string, number>>();
    for (const [week, list] of Object.entries(rotowire.weeks)) for (const r of list) rwBy.set(`${week}|${r.id}`, r.stats);
    const listed = new Set(loadInjuries(S).map((r) => `${r.week}|${r.gsis_id}`));

    const rows = loadPlayerGames(S).filter((g) => modelPosition(g.position) && g.team && playedGame(g));
    const teamWeeks = new Map<string, number[]>();
    for (const g of rows) {
      const list = teamWeeks.get(g.team!) ?? teamWeeks.set(g.team!, []).get(g.team!)!;
      if (!list.includes(g.week)) list.push(g.week);
    }
    for (const list of teamWeeks.values()) list.sort((a, b) => a - b);
    const byPlayer = new Map<string, PlayerGameRow[]>();
    for (const g of rows) (byPlayer.get(g.gsis_id) ?? byPlayer.set(g.gsis_id, []).get(g.gsis_id)!).push(g);

    for (const games of byPlayer.values()) {
      games.sort((a, b) => a.week - b.week);
      const pos = modelPosition(games[0].position)!;
      /** Per game: his usual snap share before it, and what kind of game it was. */
      const kind: ("full" | "hurt" | "low")[] = [];
      const norms: number[] = [];
      games.forEach((g, i) => {
        const before = games.slice(0, i).filter((_, j) => kind[j] === "full" && games[j].offense_pct != null).slice(-NORM_GAMES).map((x) => x.offense_pct!);
        const norm = before.length >= 2 ? median(before) : NaN;
        norms.push(norm);
        const short = Number.isFinite(norm) && norm >= REGULAR && g.offense_pct != null && g.offense_pct < SHORT * norm;
        if (!short) { kind.push("full"); return; }
        const next = (teamWeeks.get(g.team!) ?? []).find((w) => w > g.week);
        const missedNext = next != null && !games.some((x) => x.week === next);
        // The report of the week after: listed with any status or practice line.
        kind.push(missedNext || listed.has(`${g.week + 1}|${g.gsis_id}`) || (next != null && listed.has(`${next}|${g.gsis_id}`)) ? "hurt" : "low");
      });

      games.forEach((g, i) => {
        if (g.week < 3 || i === 0 || !g.sleeper_id) return;
        const line = lines[String(g.week)]?.[g.sleeper_id];
        if (!line) return;
        const norm = norms[i];
        if (!(norm >= REGULAR)) return;
        const prev = games[i - 1];
        if (prev.team !== g.team) return;
        // His team's games missed just before this one, and his games since the last absence.
        const missedBefore = (j: number) => (teamWeeks.get(games[j].team!) ?? []).filter((w) => w > games[j - 1].week && w < games[j].week).length;
        let back = 0, beforeAbsence = -1;
        for (let j = i; j >= 1 && i - j < 3; j--) {
          if (games[j].team !== games[j - 1].team) break;
          if (missedBefore(j) >= 1) { back = i - j + 1; beforeAbsence = j - 1; break; }
        }
        let group: Group;
        if (back >= 1) group = `back ${back as 1 | 2 | 3}, ${kind[beforeAbsence] === "hurt" ? "left hurt" : "other"}`;
        else if (kind[i - 1] === "hurt") group = "after leaving hurt, no miss";
        else if (kind[i - 1] === "low") group = "after a low-snap game, not hurt";
        else if (kind.slice(Math.max(0, i - 4), i).includes("hurt")) group = "hurt game still in the window";
        else group = "everyone else";

        const proj = computeLeagueFpts(line, DEFAULT_SCORING, pos);
        const real = computeLeagueFpts(g.stats ?? {}, DEFAULT_SCORING, pos);
        const rwStats = rwBy.get(`${g.week}|${g.sleeper_id}`);
        const rw = rwStats ? computeLeagueFpts(rwStats, DEFAULT_SCORING, pos) : null;
        for (const key of [`all|${group}`, `${pos === "QB" ? "QB" : "RB/WR/TE"}|${group}`, ...(proj >= 8 ? [`8+|${group}`] : [])]) {
          const c = at(key);
          c.n++; c.proj += proj; c.real += real; c.abs += Math.abs(proj - real);
          if (rw != null) { c.rwN++; c.rwProj += rw; c.rwReal += real; c.rwAbs += Math.abs(rw - real); c.mAbsOnRw += Math.abs(proj - real); c.mProjOnRw += proj; }
        }
        if (group === "back 1, left hurt" && proj >= 8 && S === lastTest && examples.length < 14) {
          examples.push(`  ${S} wk ${g.week} ${g.name} (${g.team}): line ${proj.toFixed(1)}, RotoWire ${rw?.toFixed(1) ?? "–"}, real ${real.toFixed(1)} · snaps ${Math.round((g.offense_pct ?? 0) * 100)}% vs usual ${Math.round(norm * 100)}%`);
        }
      });
    }
  }

  const f = (x: number, d = 2) => (Number.isFinite(x) ? (x >= 0 ? "+" : "") + x.toFixed(d) : "–");
  const line = (label: string, c: Cell) => c.n === 0 ? `  ${label.padEnd(34)}     0` :
    `  ${label.padEnd(34)} ${String(c.n).padStart(5)}   line ${(c.proj / c.n).toFixed(2).padStart(5)}  real ${(c.real / c.n).toFixed(2).padStart(5)}  lean ${f((c.proj - c.real) / c.n).padStart(6)}  miss ${(c.abs / c.n).toFixed(2)}`
    + `   | RotoWire's ${String(c.rwN).padStart(5)}: lean ${f((c.rwProj - c.rwReal) / c.rwN).padStart(6)} miss ${(c.rwAbs / c.rwN).toFixed(2)} (model there: lean ${f((c.mProjOnRw - c.rwReal) / c.rwN)} miss ${(c.mAbsOnRw / c.rwN).toFixed(2)})`;
  const block = (title: string, prefix: string) => [title, ...GROUPS.map((g) => line(g, at(`${prefix}|${g}`))), ""];
  const out = [
    `The line around an injury, ${firstTest}–${lastTest} ("${VARIANT}" lines${FROM ? ` from ${FROM}` : ""}: who played is known), regulars (${REGULAR * 100}%+ of the snaps), week 3 on, full PPR`,
    "",
    ...block("Everyone:", "all"),
    ...block("A line of 8+ points:", "8+"),
    ...block("RB / WR / TE:", "RB/WR/TE"),
    ...block("QB:", "QB"),
    `${lastTest}, first game back after a game he left hurt (line 8+):`,
    ...examples,
  ];
  console.log(out.join("\n"));
  if (DRY) return;
  const file = path.join(BACKTEST_DIR, `injury-window-${firstTest}-${lastTest}${VARIANT === "vegas" ? "" : `-${VARIANT}`}${FROM ? `-${FROM}` : ""}.md`);
  fs.writeFileSync(file, "```\n" + out.join("\n") + "\n```\n");
  console.log(`\nWrote ${path.basename(file)}`);
}

main();
