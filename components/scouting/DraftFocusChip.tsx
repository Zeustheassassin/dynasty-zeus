import { STATUS_CLASSES } from "../../lib/uiTheme";
import { IN_DRAFT_WHY, type DraftFocus, type InDraftWhy } from "../../lib/scouting/declarationLists";

const CHIP = "flex-shrink-0 items-center rounded border px-1.5 py-px text-[12px] font-medium leading-4 whitespace-nowrap";

/**
 * The Prospects lists' Draft column: "In draft" (Declared, an all-star invite, or a senior out of eligibility),
 * "Back" for one returning to college, nothing for the rest. The sheet's Focus Tag showed here for the rest
 * until 2027-01-01, when the user had it taken out of the app.
 */
export function DraftFocusChip({ focus, why, className = "" }: { focus: DraftFocus; why: InDraftWhy | null; className?: string }) {
  if (focus === "in_draft") {
    return (
      <span className={`${CHIP} ${STATUS_CLASSES.good} ${className}`}
        title={`In the draft: ${why ? IN_DRAFT_WHY[why].toLowerCase() : "declared"}. Charted first.`}>
        In draft
      </span>
    );
  }
  if (focus === "back") {
    return (
      <span className={`${CHIP} border-line-strong text-ink-3 ${className}`}
        title="Back in college next season (Returning or Transferred): not in this draft">
        Back
      </span>
    );
  }
  return null;
}
