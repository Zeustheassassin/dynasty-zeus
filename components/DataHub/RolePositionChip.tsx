"use client";
// The out-of-position chip (offseason depth chart plan D7c): a receiver at X /
// Z / Slot on the user's chart whose college role fit there is under the line
// while another proven role is over it, or "Thin at X" when the tape can't say.
// Its title holds the whole read. The rule: lib/outOfPosition.ts.

import { positionChip, positionDetail, readPosition, type ProspectRoles } from "../../lib/outOfPosition";
import { STATUS_CLASSES } from "../../lib/uiTheme";

const CHIP = "text-[11px] font-semibold px-1.5 rounded border whitespace-nowrap";

export default function RolePositionChip({ place, reads }: { place: string | null | undefined; reads: ProspectRoles | undefined }) {
  if (!reads) return null;
  const read = readPosition(place, reads.roles);
  const chip = positionChip(read);
  if (!chip) return null;
  return (
    <span className={`${CHIP} ${chip.tone === "warning" ? STATUS_CLASSES.warning : "border-line-strong text-ink-3"}`}
      title={positionDetail(read, reads).join("\n")}>
      {chip.text}
    </span>
  );
}
