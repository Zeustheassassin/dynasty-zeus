"use client";
import { isTaggedPlay, type PlayTagSpec, type TagPosition, type TagStep } from "../../../lib/scouting/playEra";
import { tagBadges, tagForced, tagOptions, toggleTag, visibleTags, type PlayFacts } from "../../../lib/scouting/playTags";
import type { PlayTags } from "./hooks/usePlayTags";
import { Choice } from "./boardParts";
import { LABEL } from "./look";

// Every board: a choice made is green (the user, 2026-12-03: "anything selected should be green"); the buttons are
// boardParts.tsx's Choice (follow-up F5). `accent` is kept for the callers; both accents are green.

interface Props {
  tags: PlayTags;
  facts: PlayFacts;
  /** "situation" = the four situation tags (top of the logger); "play" = the position's tags that apply. */
  part: "situation" | "play";
  /** The play tags of one logger step, shown beside that step's field with no
   *  heading of their own; absent = the Tags row after the play (lib/scouting/playEra.ts). */
  step?: TagStep;
  accent: "blue" | "green";
  /** Full-height (40px) buttons, to match a logger whose other buttons are; otherwise the dense 36px. */
  tall?: boolean;
}

/**
 * The per-play tag buttons (tape-grading expansion, Stage 3). Toggles for
 * on/off tags; a row of choices for a tag with values, already set when it
 * has a preset and outlined in amber while a required one is unpicked. Only
 * tags that apply to the play show. While editing a play charted before the
 * tags, nothing shows (its tags are never written).
 */
export default function PlayTagControls({ tags, facts, part, step, tall = false }: Props) {
  const dense = !tall;
  if (tags.editingUntagged) {
    return part === "situation" ? (
      <div className="rounded-[9px] border border-line-strong bg-raised px-3 py-2 text-[13px] text-ink-3">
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
      <Choice key={spec.column} on={on} dense={dense} disabled={forced}
        onClick={() => { for (const [column, value] of Object.entries(toggleTag(spec, !on))) tags.set(column, value); }}
        title={forced ? `${spec.label}: ${note}`
          : spec.entry === "sticky" ? `${spec.label}: stays on for the next play until you turn it off` : spec.label}>
        {spec.label}
      </Choice>
    );
  };

  return (
    <div className="space-y-2">
      {!step && (
        <div className={LABEL}>
          {part === "situation" ? "Situation" : "Tags"}
          {sticky.length > 0 && <span className="ml-2 text-[12px] font-normal normal-case tracking-normal"> {sticky.join(" and ")} stay on for the next play</span>}
        </div>
      )}
      {groups.map((group) => (
        <div key={group} role="group" aria-label={group} className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[13px] text-ink-3">{group}</span>
          {toggles.filter((s) => s.group === group).map(toggle)}
        </div>
      ))}
      {loose.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {loose.map(toggle)}
        </div>
      )}
      {pickers.map((spec) => (
        <TagPicker key={spec.column} spec={spec} tags={tags} dense={dense} />
      ))}
    </div>
  );
}

function TagPicker({ spec, tags, dense }: { spec: PlayTagSpec; tags: PlayTags; dense: boolean }) {
  const value = tags.values[spec.column] ?? null;
  const unpicked = spec.required && value == null;
  return (
    <div role="group" aria-label={spec.label} className="flex flex-wrap items-center gap-1.5">
      <span className={`mr-1 text-[13px] ${unpicked ? "text-gold" : "text-ink-3"}`}>{spec.label}</span>
      {tagOptions(spec).map((opt) => (
        <Choice key={String(opt.value)} on={value === opt.value} dense={dense} needed={unpicked}
          onClick={() => tags.set(spec.column, opt.value)}>
          {opt.label}
        </Choice>
      ))}
      {unpicked && <span className="text-[12px] text-gold">pick one to log</span>}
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
    <span className="flex min-w-0 items-center gap-2 overflow-hidden whitespace-nowrap">
      <span className="text-ink-3" title="Charted with per-play tags" aria-label="Tagged play">•</span>
      {tagBadges(play, position).map((b) => (
        <span key={b.column} className="text-ink" title={b.title}>{b.text}</span>
      ))}
    </span>
  );
}
