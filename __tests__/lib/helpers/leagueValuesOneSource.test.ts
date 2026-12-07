import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

// One way to price a league (league values alignment V1, 2026-12-07).
//
// On 2026-12-05 a league's values became player by player (lib/helpers/scoringValue.ts leagueValues). Only the
// league on screen and the Finder's all-leagues board were moved; User Scout, the Danger list, the server sim and
// the share page went on scaling the market by the flat per-position multipliers (lib/helpers/scoring.ts), each with
// its own copy of the call, and showed other numbers for the same league. This test reads the source: the flat
// multipliers are leagueValues' fallback and nobody else's. If it fails, the new code should call leagueValues with
// the league (and the model's next-season lines), not the multipliers.
const ROOT = path.resolve(__dirname, "../../..");
const FOLDERS = ["app", "components", "hooks", "lib"];
const FLAT = /\b(computeScoringMultipliers|applyScoringMultipliers)\b/;

/** Who may name the flat multipliers, and why. */
const ALLOWED: Record<string, string> = {
  "lib/helpers/scoring.ts": "defines them",
  "lib/helpers/scoringValue.ts": "leagueValues' fallback when no lines can be read",
  // Stage V3 moves the share page onto leagueValues and takes this line out.
  "lib/helpers/publicRoster.ts": "the public roster page: the model's lines aren't readable without a login yet",
};

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== "node_modules" && !entry.name.startsWith(".")) sourceFiles(full, out); }
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** The file without its comments (a header may explain what it replaced). */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");

describe("a league's values have one source", () => {
  const users = FOLDERS.flatMap((folder) => sourceFiles(path.join(ROOT, folder)))
    .filter((file) => FLAT.test(code(fs.readFileSync(file, "utf8"))))
    .map((file) => path.relative(ROOT, file).split(path.sep).join("/"))
    .sort();

  it("only leagueValues (and the share page, until V3) reaches for the flat per-position multipliers", () => {
    expect(users).toEqual(Object.keys(ALLOWED).sort());
  });

  it("the screens that used to are on leagueValues", () => {
    for (const file of ["hooks/useSpyState.ts", "lib/server/simRun.ts", "lib/helpers/generator/allLeagues.ts", "app/hooks/useAppState.ts", "components/LeagueHub/RosterCrunchTab.tsx"]) {
      expect(code(fs.readFileSync(path.join(ROOT, file), "utf8")), file).toMatch(/\bleagueValues\(/);
    }
  });
});
