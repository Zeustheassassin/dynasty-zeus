"use client";
// His call on one pick of the coming NFL draft, as one select: QB / RB / WR /
// TE (plain, receiving or blocking: his 2026-12-28 ask) / Not a skill player.
// Used by a team's pick strip (DepthChartTeamHead.tsx) and the mock draft
// (DepthChartMock.tsx), so both make the same call (lib/depthChartBuilder.ts
// setPickChoice).

import React from "react";
import { TE_KIND_LABEL, TE_KINDS, type TeKind } from "../../lib/depthChartBuilder";
import { choiceValue, parseChoiceValue } from "../../lib/mockDraft";
import { ROOM_POSITIONS, type RoomPos } from "../../lib/nflRooms";

interface Props {
  choice: RoomPos | "none" | null;
  teKind: TeKind | null;
  onChange: (choice: RoomPos | "none" | null, teKind: TeKind | null) => void;
  /** For screen readers: "1.07: who ATL take there". */
  label: string;
  className?: string;
}

function PickCallSelect({ choice, teKind, onChange, label, className }: Props) {
  return (
    <select value={choiceValue(choice, teKind)} aria-label={label} className={className}
      onChange={(ev) => { const v = parseChoiceValue(ev.target.value); onChange(v.choice, v.teKind); }}>
      <option value="">pick?</option>
      {ROOM_POSITIONS.map((pos) => <option key={pos} value={pos}>{pos}</option>)}
      {TE_KINDS.map((k) => <option key={k} value={`TE:${k}`}>TE ({TE_KIND_LABEL[k].toLowerCase()})</option>)}
      <option value="none">Not a skill player</option>
    </select>
  );
}

export default React.memo(PickCallSelect);
