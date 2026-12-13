"use client";
// The Declared / Returning / Transferred filter the Prospects lists and the Big Board share
// (lib/scouting/collegeStatus.ts passesStatusFilter): any status, one of the three, or no status.
import { FIELD, LABEL } from "../shared/look";
import { STATUS_FILTERS, type StatusFilter } from "../../../lib/scouting/collegeStatus";

export default function StatusFilterPicker({ value, onChange }: { value: StatusFilter; onChange: (v: StatusFilter) => void }) {
  return (
    <label className="inline-flex items-center gap-2">
      <span className={LABEL}>Status</span>
      <select className={FIELD} value={value} onChange={(e) => onChange(e.target.value as StatusFilter)}
        title="Declared, Returning or Transferred this cycle (Scouting → College status)">
        {STATUS_FILTERS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
      </select>
    </label>
  );
}
