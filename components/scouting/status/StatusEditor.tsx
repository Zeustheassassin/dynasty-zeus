"use client";
// One prospect's Declared / Returning / Transferred status, set by hand (lib/scouting/collegeStatus.ts): the
// status, the day it was announced and, for a transfer, the new school. Used on Scouting → College status and on
// his page.
import { useState } from "react";
import { buttonClass } from "../../ui/Button";
import { FIELD_SM } from "../shared/look";
import { COLLEGE_STATUSES, STATUS_LABEL, type CollegeStatus, type CollegeStatusKind } from "../../../lib/scouting/collegeStatus";

interface Props {
  name: string;
  /** His status of this cycle, if any. */
  status: CollegeStatus | null;
  /** The day a new status starts on (today). */
  today: string;
  busy?: boolean;
  onSave: (kind: CollegeStatusKind, on: string | null, to: string | null) => void;
  onClear?: () => void;
  onCancel?: () => void;
}

export default function StatusEditor({ name, status, today, busy = false, onSave, onClear, onCancel }: Props) {
  const [kind, setKind] = useState<CollegeStatusKind>(status?.status ?? "declared");
  const [on, setOn] = useState<string>(status ? status.on ?? "" : today);
  const [to, setTo] = useState<string>(status?.to ?? "");
  return (
    <span className="flex flex-wrap items-center gap-2">
      <select className={FIELD_SM} aria-label={`Status for ${name}`} value={kind} onChange={(e) => setKind(e.target.value as CollegeStatusKind)}>
        {COLLEGE_STATUSES.map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
      </select>
      <input type="date" className={FIELD_SM} aria-label={`The day it was announced, for ${name}`} title="The day it was announced (a transfer: the day he entered the portal). Blank = not known."
        value={on} onChange={(e) => setOn(e.target.value)} />
      {kind === "transferred" && (
        <input className={`${FIELD_SM} w-44`} aria-label={`New school for ${name}`} placeholder="New school (blank = none yet)"
          value={to} onChange={(e) => setTo(e.target.value)} />
      )}
      <button type="button" disabled={busy} onClick={() => onSave(kind, on || null, kind === "transferred" ? to.trim() || null : null)} className={buttonClass("primary", "sm")}>
        {busy ? "Saving…" : "Save"}
      </button>
      {status && onClear && (
        <button type="button" disabled={busy} onClick={onClear} className={buttonClass("ghost", "sm")} title="Take the status off">No status</button>
      )}
      {onCancel && <button type="button" disabled={busy} onClick={onCancel} className={buttonClass("ghost", "sm")}>Cancel</button>}
    </span>
  );
}
