// ============================================================
// Offline: will he still be there? (stage 29 of the 2026-11-30 Trade Finder
// rework plan: draft-night mode and the slot premium, the user's 7.2 and V7.)
// ============================================================
//   npx jiti scripts/model/fit-draft-night.ts
//
// Reads the completed rookie drafts of the newest class in the saved league
// files (.model-data/finder/leagues, written by fetch-finder-data.ts) and
// measures one thing: a rookie who is the market's m-th best player left in
// a draft, how often is he still on the board d picks later?
//
// The market's order for a draft is every OTHER draft's average pick (a
// rookie not taken in a draft counts as one past its last pick), so no draft
// is read against itself. Every moment of every draft is a sample: before
// each pick, each of the first MAX_PLACE players left, each look-ahead d.
// The fit is a logistic in ln(m), ln(d) and how far he has already slid
// (ln of 1 + the picks made past his place in the class's market order: a
// player the room has passed on keeps being passed on, and without it the
// market's best player left reads as gone within three picks when he is
// still there 38% of the time). Checked with whole drafts held out (five
// folds), against the plain rule "he is there if m > d".
//
// Writes lib/helpers/draftNight/models/draftNight.json (`there`) and
// .model-data/backtest/draft-night-<class>.md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { fitLogistic, type LogisticRow } from "./logisticFit";
import { loadLeagues, SEASON } from "./finderData";
import { BACKTEST_DIR } from "./history";

const MAX_PLACE = 36;
const AHEADS = [1, 2, 3, 4, 6, 8, 12, 16, 24];
const MIN_PICKS = 24;
const FOLDS = 5;
const MODEL_FILE = path.join(process.cwd(), "lib", "helpers", "draftNight", "models", "draftNight.json");

interface Draft { id: string; picks: string[] }

const drafts: Draft[] = [];
for (const lg of loadLeagues().values()) {
  for (const d of lg.file.drafts) {
    if (Number(d.season) !== SEASON || d.status !== "complete" || (d.settings?.rounds ?? 99) > 6) continue;
    const picks = [...(lg.file.draftPicks[d.draft_id] ?? [])].filter((p) => p.player_id).sort((a, b) => a.pick_no - b.pick_no);
    if (picks.length < MIN_PICKS) continue;
    drafts.push({ id: d.draft_id, picks: picks.map((p) => String(p.player_id)) });
  }
}
drafts.sort((a, b) => a.id.localeCompare(b.id));
if (drafts.length < 10) throw new Error(`only ${drafts.length} completed ${SEASON} rookie drafts on file: run fetch-finder-data.ts`);

/** The market's order for one draft: the average pick in every other draft. */
function marketFor(skip: Draft): Map<string, number> {
  const sums = new Map<string, { total: number; n: number }>();
  let others = 0, pastSum = 0;
  for (const d of drafts) {
    if (d === skip) continue;
    others++;
    pastSum += d.picks.length + 1;
    d.picks.forEach((id, i) => {
      const s = sums.get(id) ?? { total: 0, n: 0 };
      s.total += i + 1; s.n++;
      sums.set(id, s);
    });
  }
  const past = pastSum / Math.max(1, others);
  return new Map([...sums].map(([id, s]) => [id, (s.total + (others - s.n) * past) / others]));
}

interface Sample { draft: number; m: number; d: number; slide: number; there: 0 | 1 }
const samples: Sample[] = [];
drafts.forEach((draft, k) => {
  const adp = marketFor(draft);
  const pool = [...new Set([...adp.keys(), ...draft.picks])].sort((a, b) => (adp.get(a) ?? 999) - (adp.get(b) ?? 999) || a.localeCompare(b));
  const classPlace = new Map(pool.map((id, i) => [id, i + 1]));
  const takenAt = new Map(draft.picks.map((id, i) => [id, i]));
  for (let t = 0; t < draft.picks.length; t++) {
    const left = pool.filter((id) => (takenAt.get(id) ?? Infinity) >= t).slice(0, MAX_PLACE);
    left.forEach((id, i) => {
      const at = takenAt.get(id) ?? Infinity;
      const slide = Math.max(0, t + 1 - classPlace.get(id)!);
      for (const d of AHEADS) if (t + d <= draft.picks.length) samples.push({ draft: k, m: i + 1, d, slide, there: at >= t + d ? 1 : 0 });
    });
  }
});

const rowOf = (s: Sample): LogisticRow => ({ x: { lnM: Math.log(s.m), lnD: Math.log(s.d), slide: Math.log(1 + s.slide) }, y: s.there });
const FEATURES = ["lnM", "lnD", "slide"];
const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const predictWith = (fit: { intercept: number; features: string[]; coef: number[] }, s: Sample) => {
  const x = rowOf(s).x;
  return sigmoid(fit.features.reduce((z, f, i) => z + fit.coef[i] * (x[f] ?? 0), fit.intercept));
};
const logLoss = (p: number, y: number) => -(y ? Math.log(Math.max(p, 1e-9)) : Math.log(Math.max(1 - p, 1e-9)));

// Held out by draft.
let heldModel = 0, heldPlain = 0, heldBase = 0, heldN = 0, brierModel = 0, brierPlain = 0;
const rate = samples.reduce((s, x) => s + x.there, 0) / samples.length;
for (let f = 0; f < FOLDS; f++) {
  const train = samples.filter((s) => s.draft % FOLDS !== f), test = samples.filter((s) => s.draft % FOLDS === f);
  const fit = fitLogistic(train.map(rowOf), FEATURES, 1e-3);
  for (const s of test) {
    const p = predictWith(fit, s), plain = s.m > s.d ? 0.9 : 0.1;
    heldModel += logLoss(p, s.there); heldPlain += logLoss(plain, s.there); heldBase += logLoss(rate, s.there);
    brierModel += (p - s.there) ** 2; brierPlain += ((s.m > s.d ? 1 : 0) - s.there) ** 2;
    heldN++;
  }
}

const full = fitLogistic(samples.map(rowOf), FEATURES, 1e-3);
const coefOf = (f: string) => Math.round(full.coef[full.features.indexOf(f)] * 1000) / 1000;
const there = { intercept: Math.round(full.intercept * 1000) / 1000, lnPlace: coefOf("lnM"), lnAhead: coefOf("lnD"), slide: coefOf("slide") };

// The table: real against fitted, by place and look-ahead.
const PLACES: Array<[number, number]> = [[1, 1], [2, 2], [3, 3], [4, 5], [6, 8], [9, 12], [13, 18], [19, 24], [25, 36]];
const pct = (x: number) => `${Math.round(100 * x)}%`;
const lines: string[] = [
  `# Draft night: will he still be there? (${SEASON} class)`, "",
  `${drafts.length} completed rookie drafts on file, ${drafts.reduce((s, d) => s + d.picks.length, 0).toLocaleString("en-US")} picks, ${samples.length.toLocaleString("en-US")} samples (a moment of a draft × a player left × a look-ahead).`, "",
  `**The fit:** chance = 1 ÷ (1 + e^−z), z = ${there.intercept} + ${there.lnPlace} × ln(his place among those left) + ${there.lnAhead} × ln(picks before yours) + ${there.slide} × ln(1 + picks already made past his place in the class).`, "",
  `**Held out by draft (${FOLDS} folds):** log loss ${(heldModel / heldN).toFixed(4)} against ${(heldPlain / heldN).toFixed(4)} for "there if his place is past the picks ahead" (read as 90% / 10%) and ${(heldBase / heldN).toFixed(4)} for one flat rate (${pct(rate)}); Brier ${(brierModel / heldN).toFixed(4)} against ${(brierPlain / heldN).toFixed(4)} for the plain rule as a yes / no.`, "",
  "**Real share still there (fitted in brackets), by his place among those left and the picks before yours:**", "",
  `| place | ${AHEADS.map((d) => `${d} ahead`).join(" | ")} |`, `| --- | ${AHEADS.map(() => "---").join(" | ")} |`,
];
for (const [lo, hi] of PLACES) {
  const cells = AHEADS.map((d) => {
    const hit = samples.filter((s) => s.m >= lo && s.m <= hi && s.d === d);
    if (hit.length < 30) return "–";
    const real = hit.reduce((s, x) => s + x.there, 0) / hit.length;
    const fitted = hit.reduce((s, x) => s + predictWith(full, x), 0) / hit.length;
    return `${pct(real)} (${pct(fitted)})`;
  });
  lines.push(`| ${lo === hi ? lo : `${lo}–${hi}`} | ${cells.join(" | ")} |`);
}
lines.push("", "One class of drafts, slow drafts in Superflex leagues for the most part. The market here is the other drafts' average pick, which is sharper than FantasyCalc's order before a class has been drafted anywhere: early in draft season the real chances are a little closer to 50% than these.");

fs.mkdirSync(BACKTEST_DIR, { recursive: true });
const report = path.join(BACKTEST_DIR, `draft-night-${SEASON}.md`);
fs.writeFileSync(report, lines.join("\n") + "\n");

const prev = fs.existsSync(MODEL_FILE) ? JSON.parse(fs.readFileSync(MODEL_FILE, "utf8")) as Record<string, unknown> : {};
const next = {
  ...prev,
  fitted: JSON.stringify(prev.there) === JSON.stringify(there) && prev.fitted ? prev.fitted : new Date().toISOString().slice(0, 10),
  note: "scripts/model/fit-draft-night.ts: `there` is measured on the newest class's completed rookie drafts; the rest are calls (the cap is the user's V7 answer)",
  classYear: SEASON,
  drafts: drafts.length,
  there,
};
fs.mkdirSync(path.dirname(MODEL_FILE), { recursive: true });
fs.writeFileSync(MODEL_FILE, JSON.stringify(next, null, 2) + "\n");
console.log(lines.slice(2, 8).join("\n"));
console.log(lines.slice(8).join("\n"));
console.log(`\nwrote ${path.relative(process.cwd(), MODEL_FILE)} and ${path.relative(process.cwd(), report)}`);
