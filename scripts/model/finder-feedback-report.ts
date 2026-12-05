// ============================================================
// Offline: the user's "Makes no sense" answers on Finder offers, grouped by
// reason and set beside the generator's check each one is about.
// ============================================================
//   npx jiti scripts/model/finder-feedback-report.ts [--examples 10]
//
// Reads finder_feedback (migration 133) read-only (psql inside BEGIN
// TRANSACTION READ ONLY), keeps the rows under .model-data/finder/
// feedback.jsonl, and writes .model-data/backtest/finder-feedback.md (both
// git-ignored: the report names leaguemates and prints the user's offers).
// The report itself is lib/helpers/generator/noSenseReport.ts.
//
// How it is used: the user answers a batch of offers on the Trade screen,
// then a session runs this, reads the report and proposes changes to the
// generator's cuts and weights (each with a before / after on the user's
// boards: scripts/model/fit-generator.ts --boards). Nothing is retuned here.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { feedbackReport, type FeedbackRecord } from "../../lib/helpers/generator/noSenseReport";
import { BACKTEST_DIR, MODEL_DATA, dbUrl, queryJson } from "./history";

const arg = (name: string): string | null => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] ?? null : null; };
const examples = Number(arg("--examples")) || 6;

const rows = queryJson<FeedbackRecord>(dbUrl(),
  "select coalesce(json_agg(x order by x.created_at), '[]'::json) from (select league_id, partner_roster_id, offer_key, reasons, offer, created_at from finder_feedback) x");

const dir = path.join(MODEL_DATA, "finder");
fs.mkdirSync(dir, { recursive: true });
fs.mkdirSync(BACKTEST_DIR, { recursive: true });
fs.writeFileSync(path.join(dir, "feedback.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
const report = path.join(BACKTEST_DIR, "finder-feedback.md");
fs.writeFileSync(report, feedbackReport(rows, { examples }).join("\n") + "\n");
console.log(`${rows.length} answers read`);
console.log(`report: ${report}`);
