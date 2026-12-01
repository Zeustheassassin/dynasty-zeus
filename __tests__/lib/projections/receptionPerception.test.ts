import { describe, expect, it } from "vitest";
import {
  cleanRpName, matchRpPlayers, parseCsv, parseRpFiles, percentileOf, rpFileKind, rpImportDiff, rpNameKey, rpRole, rpRoleLabel, rpRoleScale, rpUsable,
  rpDbRow, type RpSeason,
} from "../../../lib/projections/receptionPerception";

// Made-up players and numbers in the files' layout (the real files are paid data and never enter the repo).
const ALIGN_HEADER = `"Player","Year","Snaps","Outside%","LWide%","RWide%","Slot%","Backfield%","Off LOS%","On LOS%"`;
const alignRow = (name: string, year: number, outside: number, onLos: number) =>
  `"${name}","${year}","400","${outside}","${outside / 2}","${outside / 2}","${100 - outside}","0.0","${100 - onLos}","${onLos}"`;
const ROUTE_HEADER = `"Player","Year","Total Routes","Screen","Slant","Curl","Dig","Post","Nine","Corner","Out","Comeback","Flat","Other"`;
const COVERAGE_HEADER = `"Player","Year","Man Att","SR v Man","Zone Att","SR v Zone","Dbl Att","SR v Dlbl","Press Att","SR v Press","Routes","Press%","Man%","Zone%","Double%"`;

const files = () => [
  { name: "Alignment Data - Full History.csv", text: [ALIGN_HEADER, alignRow("Al Outside*", 2024, 90, 88), alignRow("Al Outside", 2025, 90, 88), alignRow("Zed Flanker Jr.", 2025, 80, 40), alignRow("Sam Slot", 2025, 20, 10)].join("\n") },
  { name: "Route Percentage - Full History.csv", text: [ROUTE_HEADER,
    `"https://receptionperception.com/al-outside-2025-player-profile/||Al Outside","2025","300","0.0","10.0","20.0","20.0","10.0","20.0","5.0","10.0","3.0","1.0","1.0"`,
    `"Al Outside","2024","280","1.0","11.0","19.0","20.0","10.0","19.0","5.0","10.0","3.0","1.0","1.0"`,
    `"Zed Flanker Jr","2025","250","2.0","20.0","20.0","10.0","8.0","10.0","5.0","15.0","3.0","5.0","2.0"`].join("\r\n") },
  { name: "export (3).csv", text: [ROUTE_HEADER,
    `"Al Outside","2025","300","50.0","80.0","75.0","70.0","65.0","60.0","55.0","72.0","71.0","90.0","0.0"`,
    `"Al Outside","2024","280","50.0","80.0","75.0","70.0","65.0","60.0","55.0","72.0","71.0","90.0","0.0"`].join("\n") },
  { name: "Success Rate vs. Coverage - Full History.csv", text: [COVERAGE_HEADER,
    `"Al Outside","2025","100","75.0","150","82.0","30","60.0","70","74.0","250","28.0","40.0","60.0","12.0"`,
    // His 2024 coverage row dated a year early in this one file.
    `"Al Outside","2023","90","70.0","140","80.0","25","55.0","60","70.0","230","26.0","39.0","61.0","11.0"`].join("\n") },
];

describe("parseCsv", () => {
  it("reads quoted fields with commas, doubled quotes and line breaks", () => {
    expect(parseCsv('﻿"a","b,c"\r\n"say ""hi""",3\n\n')).toEqual([["a", "b,c"], ['say "hi"', "3"]]);
  });
});

describe("names", () => {
  it("splits the profile link and the partial-season mark off the name", () => {
    expect(cleanRpName("https://receptionperception.com/x-2025-player-profile/||Al Outside")).toEqual({ name: "Al Outside", url: "https://receptionperception.com/x-2025-player-profile/", partial: false });
    expect(cleanRpName("Al Outside*")).toEqual({ name: "Al Outside", url: null, partial: true });
  });
  it("keeps one key through the files' spelling changes", () => {
    expect(rpNameKey("Marvin Harrison Jr.")).toBe(rpNameKey("Marvin Harrison Jr"));
    expect(rpNameKey("D.K. Metcalf")).toBe(rpNameKey("DK Metcalf"));
    expect(rpNameKey("Gabriel Davis")).toBe(rpNameKey("Gabe Davis"));
    expect(rpNameKey("Odell Beckham Jr.")).toBe(rpNameKey("Odell Beckham"));
    expect(rpNameKey("Amon-Ra St. Brown")).toBe("amon ra st brown");
  });
});

describe("parseRpFiles", () => {
  const parsed = parseRpFiles(files());
  const of = (key: string, season: number) => parsed.seasons.find((s) => s.key === key && s.season === season);

  it("tells the files apart by their headers, the two route files by name or by their numbers", () => {
    expect(Object.keys(parsed.files).sort()).toEqual(["alignment", "coverage", "routePct", "routeSuccess"]);
    expect(parsed.files.routeSuccess?.name).toBe("export (3).csv");
    expect(parsed.missing.sort()).toEqual(["contested", "tackle", "target"]);
    expect(rpFileKind("notes.csv", [["a", "b"]])).toBeNull();
  });

  it("joins the files into one record per player-season", () => {
    const s = of("al outside", 2025)!;
    expect(s.url).toContain("al-outside-2025");
    expect(s.routes).toBe(300);
    expect(s.routePct?.dig).toBe(20);
    expect(s.routeSuccess?.slant).toBe(80);
    expect(s.coverage?.manSr).toBe(75);
    expect(s.alignment?.onLos).toBe(88);
    expect(of("al outside", 2024)?.partial).toBe(true);
    expect(of("zed flanker", 2025)?.routePct?.slant).toBe(20);
  });

  it("folds a row dated a year off in one file into the season his other tables carry", () => {
    expect(of("al outside", 2023)).toBeUndefined();
    expect(of("al outside", 2024)?.coverage?.manSr).toBe(70);
    expect(parsed.issues.some((i) => i.includes("dated 2023 read as 2024"))).toBe(true);
  });

  it("flags a table that repeats an earlier season, and blanks it for fits", () => {
    expect(of("al outside", 2025)?.copied).toEqual({ routeSuccess: 2024, alignment: 2024 });
    const usable = rpUsable(parsed.seasons).find((s) => s.key === "al outside" && s.season === 2025)!;
    expect(usable.routeSuccess).toBeNull();
    expect(usable.alignment).toBeNull();
    expect(usable.routePct?.dig).toBe(20);
  });
});

describe("roles", () => {
  const season = (name: string, outside: number, onLos: number): RpSeason => ({
    key: rpNameKey(name), name, season: 2025, partial: false, url: null, copied: {}, routes: null, routePct: null, routeSuccess: null, coverage: null, target: null,
    contested: null, tackle: null,
    alignment: { snaps: 400, outside, lwide: outside / 2, rwide: outside / 2, slot: 100 - outside, backfield: 0, offLos: 100 - onLos, onLos },
  });
  // Ten outside receivers on the line 50% … 95% of outside snaps, and three slot receivers who never are.
  const league = [...Array.from({ length: 10 }, (_, i) => season(`Out ${i}`, 100, 50 + 5 * i)), season("Slot A", 20, 16), season("Slot B", 30, 24), season("Slot C", 10, 8)];
  const scale = rpRoleScale(league);

  it("fits the league's on-the-line rates outside and in the slot", () => {
    expect(scale.insideOnLine).toBeCloseTo(0, 1);
    expect(scale.rates).toHaveLength(10);
  });
  it("reads X / Z by where he falls among outside receivers, and Slot by where he lines up", () => {
    expect(rpRoleLabel(rpRole(season("x", 100, 95).alignment, scale))).toBe("X");
    expect(rpRoleLabel(rpRole(season("z", 100, 50).alignment, scale))).toBe("Z");
    expect(rpRoleLabel(rpRole(season("both", 100, 70).alignment, scale))).toBe("X / Z");
    expect(rpRole(season("slot", 20, 16).alignment, scale)?.role).toBe("Slot");
    expect(rpRoleLabel(rpRole(season("x slot", 65, 62).alignment, scale))).toBe("X / Slot");
    expect(rpRole(null, scale)).toBeNull();
  });
  it("percentileOf counts ties half", () => {
    expect(percentileOf([1, 2, 2, 3], 2)).toBe(50);
    expect(percentileOf([], 2)).toBeNull();
  });
});

describe("matching and the import", () => {
  const parsed = parseRpFiles(files());
  it("matches by name, and two players with one name by who had the targets", () => {
    const { ids, unmatched } = matchRpPlayers(parsed.seasons, [
      { id: "g1", name: "Al Outside", position: "WR", targets: new Map([[2025, 120], [2024, 100]]) },
      { id: "g2", name: "Al Outside", position: "WR", targets: new Map([[2025, 10]]) },
      { id: "g3", name: "Zed Flanker", position: "WR" },
    ]);
    expect(ids.get("al outside|2025")).toBe("g1");
    expect(ids.get("zed flanker|2025")).toBe("g3");
    expect(unmatched.map((s) => s.key)).toEqual(["sam slot"]);
  });
  it("says what an import would add or change", () => {
    const scale = rpRoleScale(rpUsable(parsed.seasons));
    const rows = parsed.seasons.map((s) => rpDbRow(s, { gsis: null, sleeper: null }, scale));
    const saved = rows.slice(1).map((r, i) => (i === 0 ? { ...r, partial: !r.partial } : r));
    const diff = rpImportDiff(saved, rows);
    expect(diff.added).toHaveLength(1);
    expect(diff.changed).toHaveLength(1);
    expect(diff.same).toBe(rows.length - 2);
  });
});
