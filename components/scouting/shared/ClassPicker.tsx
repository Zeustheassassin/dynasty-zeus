"use client";
// The draft class filter every Scouting tab shares (site revamp R16): "Class" then All and each class year, drawn
// as the site's one switch (components/ui/Segmented.tsx) in place of the eleven hand-built chip rows it replaces.
// On most tabs the value is ScoutingHub's draftYearFilter, so a class picked on one tab stays picked on the others.
import Segmented from "../../ui/Segmented";

const ALL = "all";

type Props = {
  years: readonly number[];
  className?: string;
} & (
  /** All and each class: null = every class. */
  | { value: number | null; onChange: (year: number | null) => void; requireOne?: false }
  /** One class at a time (Chart Next, Post-Draft, the NFL report card): no All. */
  | { value: number; onChange: (year: number) => void; requireOne: true }
);

export default function ClassPicker(props: Props) {
  const { years, value, className = "" } = props;
  // A class picked that has no prospects on file (yet) still shows, so the filter is never hidden from view.
  const shown = value != null && !years.includes(value) ? [...years, value].sort((a, b) => a - b) : years;
  const options = [
    ...(props.requireOne ? [] : [{ id: ALL, label: "All" }]),
    ...shown.map((y) => ({ id: String(y), label: String(y) })),
  ];
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <span className="text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">Class</span>
      <Segmented
        label="Draft class"
        value={value == null ? ALL : String(value)}
        onChange={(id) => {
          if (props.requireOne) { if (id !== ALL) props.onChange(Number(id)); return; }
          props.onChange(id === ALL ? null : Number(id));
        }}
        options={options}
      />
    </span>
  );
}
