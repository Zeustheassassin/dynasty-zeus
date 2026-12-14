import { describe, it, expect } from "vitest";
import type { SavedRoles } from "../../lib/types";
import { chartRoleOf, isOutOfPosition, positionChip, positionDetail, positionLine, readPosition, roleDynastyText, roleFitsText, roleReadFirstClass, ROLE_LINE, type ProspectRoles } from "../../lib/outOfPosition";

const roles = (x: number, z: number, slot: number, xProven = true, dyn: [number | null, number | null, number | null] = [null, null, null]): SavedRoles => ({
  n: 220,
  x: { fit: x, proven: xProven, dyn: dyn[0] },
  z: { fit: z, proven: true, dyn: dyn[1] },
  slot: { fit: slot, proven: true, dyn: dyn[2] },
});

describe("chartRoleOf", () => {
  it("reads only the three starting places", () => {
    expect(chartRoleOf("X")).toBe("x");
    expect(chartRoleOf("Z")).toBe("z");
    expect(chartRoleOf("Slot")).toBe("slot");
    for (const p of ["Backup X", "Backup Z", "Backup Slot", "WR7", "QB1", null, undefined]) expect(chartRoleOf(p)).toBeNull();
  });
});

describe("readPosition", () => {
  it("says nothing for a backup or a deeper receiver (his call: backups are a hard guess)", () => {
    expect(readPosition("Backup X", roles(40, 40, 80))).toEqual({ kind: "none" });
    expect(readPosition("WR8", roles(40, 40, 80))).toEqual({ kind: "none" });
  });

  it("flags a weak X whose Slot is proven over the line (T.J. Moore's shape)", () => {
    const r = readPosition("X", roles(48, 55, 72));
    expect(r.kind).toBe("out");
    expect(isOutOfPosition(r)).toBe(true);
    if (r.kind !== "out") throw new Error();
    expect(r.better.map((b) => b.role)).toEqual(["slot"]);
    expect(positionLine(r)).toBe("Out of position at X (48): Slot 72");
  });

  it("doesn't flag a receiver good everywhere, however much higher his best role reads", () => {
    const r = readPosition("X", roles(62, 70, 88));
    expect(r.kind).toBe("fits");
    expect(positionLine(r)).toBe("Fits X (62)");
  });

  it("counts the line itself as fine", () => {
    expect(readPosition("Z", roles(30, ROLE_LINE, 90)).kind).toBe("fits");
    expect(readPosition("Z", roles(30, ROLE_LINE - 1, 90)).kind).toBe("out");
  });

  it("lists every proven role over the line, best first", () => {
    const r = readPosition("Slot", roles(65, 80, 40));
    if (r.kind !== "out") throw new Error(r.kind);
    expect(r.better.map((b) => `${b.role} ${b.fit}`)).toEqual(["z 80", "x 65"]);
  });

  it("an unproven chart role is not enough tape, never a flag", () => {
    const r = readPosition("X", roles(30, 50, 85, false));
    expect(r.kind).toBe("thin");
    expect(positionLine(r)).toBe("Not enough tape at X");
  });

  it("an unproven role over the line doesn't make him out of position", () => {
    const r = readPosition("Slot", roles(75, 50, 45, false));
    expect(r.kind).toBe("under");
    expect(positionLine(r)).toBe("Under 60 at Slot (45), no proven role at 60+");
  });

  it("under the line everywhere is no flag", () => {
    expect(readPosition("Z", roles(40, 45, 50)).kind).toBe("under");
  });

  it("no saved role read", () => {
    expect(readPosition("X", null)).toEqual({ kind: "no-read", role: "x" });
    expect(readPosition("X", undefined)).toEqual({ kind: "no-read", role: "x" });
  });
});

describe("text", () => {
  it("lists the fits with a ? on an unproven role", () => {
    expect(roleFitsText(roles(48, 55, 72, false))).toBe("X? 48 · Z 55 · Slot 72");
  });

  it("gives Dynasty by role at his chart role and the better ones", () => {
    const r = readPosition("X", roles(48, 55, 72, true, [-1, 0.1, 0.77]));
    expect(roleDynastyText(r)).toBe("as an X −1.00, at Slot +0.77");
    expect(roleDynastyText(readPosition("Slot", roles(40, 50, 70, true, [null, null, 0.5])))).toBe("as a Slot +0.50");
    expect(roleDynastyText(readPosition("X", roles(48, 55, 72)))).toBeNull();
  });
});

describe("shown (D7c)", () => {
  const who = (r: SavedRoles, savedAt: string | null = "2026-12-13T15:00:00Z"): ProspectRoles =>
    ({ prospectId: "p1", name: "T.J. Moore", classYear: 2027, roles: r, savedAt });

  it("a row shows the flag and thin tape only", () => {
    expect(positionChip(readPosition("X", roles(48, 55, 72)))).toEqual({ text: "Out of position at X", tone: "warning" });
    expect(positionChip(readPosition("X", roles(70, 55, 72, false)))).toEqual({ text: "Thin at X", tone: "neutral" });
    expect(positionChip(readPosition("X", roles(62, 70, 88)))).toBeNull();
    expect(positionChip(readPosition("Z", roles(40, 45, 50)))).toBeNull();
    expect(positionChip(readPosition("Backup X", roles(40, 40, 80)))).toBeNull();
    expect(positionChip(readPosition("X", null))).toBeNull();
  });

  it("the detail says where he is, his fits, Dynasty by role and the save's date", () => {
    const r = roles(48, 55, 72, true, [-1, null, 0.77]);
    const lines = positionDetail(readPosition("X", r), who(r));
    expect(lines[0]).toBe("You have him at X. Out of position at X (48): Slot 72.");
    expect(lines[1]).toBe("College role fits: X 48 · Z 55 · Slot 72 (220 routes; ? = not proven at that role yet).");
    expect(lines[2]).toBe("Dynasty by role: as an X −1.00, at Slot +0.77.");
    expect(lines[3]).toContain("as of Dec 13, 2026");
    expect(lines[3]).toContain("moves no value");
  });

  it("a backup or a room he hasn't set shows the fits without a read of the place", () => {
    const r = roles(48, 55, 72);
    const lines = positionDetail(readPosition(null, r), who(r, null));
    expect(lines[0]).toMatch(/^College role fits: /);
    expect(lines.some((l) => l.startsWith("You have him"))).toBe(false);
    expect(lines[lines.length - 1]).toMatch(/^From the Scouting Big Board\. /);
  });

  it("a chart reads its own spring's class and the one before", () => {
    expect(roleReadFirstClass(2027)).toBe(2026);
  });
});
