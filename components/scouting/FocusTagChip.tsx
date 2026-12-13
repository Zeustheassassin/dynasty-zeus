import { focusTagDef } from "../../lib/scouting/focusTag";
import { STATUS_CLASSES } from "../../lib/uiTheme";
import { IN_DRAFT_WHY, type DraftFocus, type InDraftWhy } from "../../lib/scouting/declarationLists";

/**
 * The Focus column once declarations are in: "In draft" (Declared, an all-star invite, or a senior out of
 * eligibility), "Back" for one returning to college, else his Focus Tag as before.
 */
export function DraftFocusChip({ focus, why, tag, className = "" }: {
  focus: DraftFocus; why: InDraftWhy | null; tag: string | null | undefined; className?: string;
}) {
  if (focus === "in_draft") {
    return (
      <span className={`flex-shrink-0 items-center rounded border px-1.5 py-px text-[12px] font-medium leading-4 whitespace-nowrap ${STATUS_CLASSES.good} ${className}`}
        title={`In the draft: ${why ? IN_DRAFT_WHY[why].toLowerCase() : "declared"}. Charted ahead of the Focus tags.`}>
        In draft
      </span>
    );
  }
  if (focus === "back") {
    return (
      <span className={`flex-shrink-0 items-center rounded border border-line-strong px-1.5 py-px text-[12px] font-medium leading-4 whitespace-nowrap text-ink-3 ${className}`}
        title="Back in college next season (Returning or Transferred): not in this draft">
        Back
      </span>
    );
  }
  return <FocusTagChip tag={tag} className={className} />;
}

/** Small pill for a prospect's Focus Tag (migration 084). Renders nothing when untagged. */
export default function FocusTagChip({ tag, className = "" }: { tag: string | null | undefined; className?: string }) {
  const def = focusTagDef(tag);
  if (!def) return null;
  return (
    <span
      className={`flex-shrink-0 items-center rounded border px-1.5 py-px text-[12px] font-medium leading-4 whitespace-nowrap ${def.classes} ${className}`}
      title={`Focus Tag: ${def.label}`}
    >
      {def.chip}
    </span>
  );
}
