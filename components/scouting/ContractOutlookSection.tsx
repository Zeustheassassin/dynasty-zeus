"use client";
// Post-Draft tab: each drafted rookie's year-2 path read from his NFL team's
// contracts (lib/contractSituation.ts contractPathHint), saved on his row as
// landing_inputs.contract, which Dynasty+'s Path by year 2 suggestion reads
// (teamLanding.ts). Inputs only: Dynasty+'s weights are untouched, and the
// user's own Path entry always wins.

import { useMemo } from "react";
import { buttonClass } from "../ui/Button";
import { CARD_PART, SectionCard } from "./shared/look";
import { useContractSituation } from "../../hooks/useContractSituation";
import { contractPathHint, sameName, type ContractPathHint, type PlayerSituation } from "../../lib/contractSituation";
import { nflTeamId } from "../../lib/nflDraft";
import type { RoomPos } from "../../lib/nflRooms";
import { PATH_LABEL, contractHint, type LandingSaved, type TeamLanding } from "../../lib/scouting/teamLanding";
import type { Prospect } from "../../lib/types";

const isRoomPos = (pos: string): pos is RoomPos => pos === "QB" || pos === "RB" || pos === "WR" || pos === "TE";
const same = (a: ContractPathHint | null, b: ContractPathHint | null) => (a?.call ?? null) === (b?.call ?? null) && (a?.why ?? null) === (b?.why ?? null);

export function ContractOutlookSection({ classYear, drafted, team, busy, onSave }: {
  classYear: number;
  drafted: readonly Prospect[];
  team: ReadonlyMap<string, TeamLanding | null>;
  busy: boolean;
  onSave?: (rows: readonly { p: Prospect; patch: Partial<LandingSaved> }[], what: string) => void;
}) {
  const { situation, overrides, loading, error } = useContractSituation();
  const year2 = classYear + 1;

  const rows = useMemo(() => {
    if (!situation || situation.season !== year2) return [];
    return drafted.flatMap((p) => {
      const teamId = nflTeamId(p.draft_team);
      const t = team.get(p.id);
      if (teamId == null || !isRoomPos(p.position)) return [];
      const room = situation.teams.find((x) => x.teamId === teamId)?.rooms[p.position];
      const roomPlayers = (room?.players ?? []).map((id) => situation.players[id]).filter((x): x is PlayerSituation => !!x);
      // His vets ahead as the saved PFF room has them, found in his team's contracts by name.
      const ahead = (t?.vetsAhead?.ahead ?? []).flatMap((v) => roomPlayers.filter((c) => sameName(c.name, v.name)));
      const hint = contractPathHint({ classYear, pos: p.position, teamId, ahead, situation, overrides });
      const saved = contractHint(p.landing_inputs?.contract, classYear);
      return [{ p, hint, saved, changed: !same(hint, saved) }];
    });
  }, [situation, overrides, drafted, team, classYear, year2]);

  const changed = rows.filter((r) => r.changed);
  const title = `Contract outlook for ${year2} (year 2)`;

  if (!situation) {
    return (
      <SectionCard id="pd-contracts" title={title}>
        <p className={`${CARD_PART} text-[13px] text-ink-3`}>{error ? `Contracts didn't load: ${error}` : loading ? "Loading contracts…" : "—"}</p>
      </SectionCard>
    );
  }
  if (situation.season !== year2) {
    return (
      <SectionCard id="pd-contracts" title={title}>
        <p className={`${CARD_PART} text-[13px] text-ink-3`}>
          The contract outlook looks at the {situation.season} season right now; it reaches {year2} once the {classYear} draft is done (May {classYear}).
        </p>
      </SectionCard>
    );
  }

  return (
    <SectionCard
      id="pd-contracts" title={title}
      action={(
        <button type="button" onClick={() => onSave?.(changed.map(({ p, hint }) => ({ p, patch: { contract: hint } })), "Contract outlooks")}
          disabled={busy || !onSave || changed.length === 0}
          className={buttonClass("primary", "sm")}>
          Save contract outlooks ({changed.length})
        </button>
      )}
      note={(
        <>
          Path by year 2 from his team&apos;s contracts: a vet ahead who&apos;s a likely cut or likely gone opens it; a team in the top quarter
          of the league for adding a day 1–2 pick or an invested veteran at his position closes it. A suggestion only: your Path entry wins.
        </>
      )}
    >
      <ul className="border-t border-line text-[13px]">
        {rows.map(({ p, hint, saved, changed: c }) => (
          <li key={p.id} className="flex flex-wrap items-baseline gap-x-2 border-b border-line px-4 py-2 last:border-b-0">
            <span className="font-semibold text-ink">{p.name}</span>
            <span className="text-ink-3">{p.position} · {p.draft_team}</span>
            <span className={hint ? "text-ink-2" : "text-ink-3"}>{hint ? `${PATH_LABEL[hint.call]}: ${hint.why}` : "no contract signal"}</span>
            {c && saved && <span className="text-gold">(saved: {PATH_LABEL[saved.call]})</span>}
            {!c && saved && <span className="text-ink-3">(saved)</span>}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
