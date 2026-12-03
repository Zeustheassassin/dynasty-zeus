"use client";
import { isTaggedPlay, type PlayTagSpec, type TagPosition, type TagStep } from "../../../lib/scouting/playEra";
import { tagBadges, tagForced, tagOptions, toggleTag, visibleTags, type PlayFacts } from "../../../lib/scouting/playTags";
import type { PlayTags } from "./hooks/usePlayTags";

// Every board: a choice made is green (the user, 2026-12-03: "anything selected should be green").
const ACTIVE = { blue: "bg-green-700 text-white", green: "bg-green-700 text-white" } as const;
const IDLE = "bg-slate-800 text-slate-400 hover:bg-slate-700";

interface Props {
  tags: PlayTags;
  facts: PlayFacts;
  /** "situation" = the four situation tags (top of the logger); "play" = the position's tags that apply. */
  part: "situation" | "play";
  /** The play tags of one logger step, shown beside that step's field with no
   *  heading of their own; absent = the Tags row after the play (lib/scouting/playEra.ts). */
  step?: TagStep;
  accent: "blue" | "green";
  /** Full-height (h-10) buttons, to match a logger whose other buttons are h-10. */
  tall?: boolean;
}

/**
 * The per-play tag buttons (tape-grading expansion, Stage 3). Toggles for
 * on/off tags; a row of choices for a tag with values, already set when it
 * has a preset and outlined in amber while a required one is unpicked. Only
 * tags that apply to the play show. While editing a play charted before the
 * tags, nothing shows (its tags are never written).
 */
export default function PlayTagControls({ tags, facts, part, step, accent, tall = false }: Props) {
  const height = tall ? "h-10" : "py-1.5";
  if (tags.editingUntagged) {
    return part === "situation" ? (
      <div className="px-3 py-1.5 rounded bg-slate-900 border border-slate-800 text-xs text-slate-500">
        Charted before per-play tags. Saving this edit leaves its tags blank.
      </div>
    ) : null;
  }
  const specs = visibleTags(tags.position, facts, part, step);
  if (specs.length === 0) return null;
  const toggles = specs.filter((s) => !s.values && !s.required);
  const loose = toggles.filter((s) => !s.group);
  // Grouped on/off tags (Ball placement) get a labelled row of their own.
  const groups = [...new Set(toggles.flatMap((s) => (s.group ? [s.group] : [])))];
  const pickers = specs.filter((s) => s.values || s.required);
  const sticky = specs.filter((s) => s.entry === "sticky").map((s) => s.label);

  const toggle = (spec: PlayTagSpec) => {
    // A forced tag (play action on an RPO, Outside frame with High / Low /
    // In front / Behind) shows on and can't be turned off.
    const forced = tagForced(spec, facts, tags.values);
    const on = forced || tags.values[spec.column] === true;
    const note = spec.forced?.note ?? (spec.onWith ? "on with High, Low, In front or Behind" : "");
    return (
      <button key={spec.column} type="button" aria-pressed={on} disabled={forced}
        onClick={() => { for (const [column, value] of Object.entries(toggleTag(spec, !on))) tags.set(column, value); }}
        title={forced ? `${spec.label}: ${note}`
          : spec.entry === "sticky" ? `${spec.label}: stays on for the next play until you turn it off` : spec.label}
        className={`flex-1 whitespace-nowrap px-3 ${height} rounded text-xs font-medium transition ${on ? ACTIVE[accent] : IDLE} ${forced ? "cursor-default" : ""}`}>
        {spec.label}
      </button>
    );
  };

  return (
    <div className="space-y-2">
      {!step && (
        <div className="text-xs text-slate-500">
          {part === "situation" ? "Situation" : "Tags"}
          {sticky.length > 0 && <span className="text-slate-600"> · {sticky.join(" and ")} stay on for the next play</span>}
        </div>
      )}
      {groups.map((group) => (
        <div key={group} role="group" aria-label={group} className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs mr-1 text-slate-500">{group}</span>
          {toggles.filter((s) => s.group === group).map(toggle)}
        </div>
      ))}
      {loose.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {loose.map(toggle)}
        </div>
      )}
      {pickers.map((spec) => (
        <TagPicker key={spec.column} spec={spec} tags={tags} accent={accent} height={height} />
      ))}
    </div>
  );
}

function TagPicker({ spec, tags, accent, height }: { spec: PlayTagSpec; tags: PlayTags; accent: "blue" | "green"; height: string }) {
  const value = tags.values[spec.column] ?? null;
  const unpicked = spec.required && value == null;
  return (
    <div role="group" aria-label={spec.label} className="flex flex-wrap items-center gap-1.5">
      <span className={`text-xs mr-1 ${unpicked ? "text-amber-400" : "text-slate-500"}`}>{spec.label}</span>
      {tagOptions(spec).map((opt) => {
        const on = value === opt.value;
        return (
          <button key={String(opt.value)} type="button" aria-pressed={on}
            onClick={() => tags.set(spec.column, opt.value)}
            className={`flex-1 whitespace-nowrap px-3 ${height} rounded text-xs font-medium transition ${on ? ACTIVE[accent] : IDLE} ${unpicked ? "ring-1 ring-amber-500/70" : ""}`}>
            {opt.label}
          </button>
        );
      })}
      {unpicked && <span className="text-[12px] text-amber-400">pick one to log</span>}
    </div>
  );
}

/**
 * Play-list marks for a tagged play: a dot, then its notable tags. Nothing for
 * an untagged play. One shrinkable box, so on a phone the badges clip instead
 * of pushing the row's edit / delete buttons out of view.
 */
export function PlayTagBadges({ play, position }: { play: object; position: TagPosition }) {
  if (!isTaggedPlay(play, position)) return null;
  return (
    <span className="flex items-center gap-2 min-w-0 overflow-hidden whitespace-nowrap">
      <span className="text-sky-500" title="Charted with per-play tags" aria-label="Tagged play">•</span>
      {tagBadges(play, position).map((b) => (
        <span key={b.column} className="text-sky-300" title={b.title}>{b.text}</span>
      ))}
    </span>
  );
}
