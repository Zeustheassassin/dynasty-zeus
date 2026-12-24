"use client";
import { useMemo, useState } from "react";
import { isTaggedPlay, type PlayTagSpec, type TagPosition } from "../../../../lib/scouting/playEra";
import {
  blankTags, carriedStickyValues, defaultTagValues, forcedTagPayload, keepBlank, missingTags, tagPayload, tagSpecs, tagValuesFromPlay,
  type PlayFacts, type TagValue, type TagValues,
} from "../../../../lib/scouting/playTags";

export interface PlayTags {
  position: TagPosition;
  /** The values on screen: the play being edited, or the next play to log. */
  values: TagValues;
  /** Editing a play charted before the tags: nothing is shown or written. */
  editingUntagged: boolean;
  set: (column: string, value: TagValue) => void;
  /** After a log, or to leave an edit: back to a fresh play (sticky tags keep their value).
   *  `overrides` pre-fill the fresh play past the tags' own defaults (the TE board's
   *  blocked defender by alignment). */
  reset: (overrides?: Record<string, TagValue>) => void;
  /** `charted`: the play's facts as it was charted. Given them, an on/off tag that applied to the play and is
   *  blank on it (a carry whose down and distance were filled in later has no Hit behind the line: not known,
   *  which isn't "no") stays blank through the edit unless it's turned on. */
  startEdit: (play: object, charted?: PlayFacts) => void;
  /** Tag columns to spread into the insert / update. Only the forced ones (RPO play action) while editing an untagged play. */
  payload: (facts: PlayFacts) => Record<string, TagValue>;
  /** Required tags still to pick (blocks Log Play / Save Edit). */
  missing: (facts: PlayFacts) => readonly PlayTagSpec[];
}

const NONE: readonly PlayTagSpec[] = [];

/**
 * Tag state for one charting board. A sticky tag (red zone, garbage time)
 * starts each game at the value of the game's last charted play and then
 * keeps whatever the charter last set while they stay on that game; every
 * other tag goes back to its default after each logged play.
 * `gamePlays` = the selected game's plays in charting order.
 */
export function usePlayTags(
  position: TagPosition,
  gameId: string | null,
  gamePlays: readonly object[],
): PlayTags {
  const [draft, setDraft] = useState<Record<string, TagValue>>(() => defaultTagValues(position));
  // The charter's own sticky picks, for the game they were made in.
  const [stickyPicks, setStickyPicks] = useState<{ gameId: string | null; values: Record<string, TagValue> }>(
    { gameId: null, values: {} },
  );
  const [edit, setEdit] = useState<{ untagged: boolean; values: Record<string, TagValue>; blank: readonly string[] } | null>(null);

  const stickyColumns = useMemo(
    () => new Set(tagSpecs(position).filter((s) => s.entry === "sticky").map((s) => s.column)),
    [position],
  );
  const carried = useMemo(() => carriedStickyValues(position, gamePlays), [position, gamePlays]);

  const values = useMemo<TagValues>(() => {
    if (edit) return edit.values;
    const picks = stickyPicks.gameId === gameId ? stickyPicks.values : {};
    return { ...draft, ...carried, ...picks };
  }, [edit, draft, carried, stickyPicks, gameId]);

  const editingUntagged = edit?.untagged === true;

  return {
    position,
    values,
    editingUntagged,
    set(column, value) {
      if (edit) {
        // Functional, so one click that sets two tags (Low turns High off) keeps both.
        if (!edit.untagged) setEdit((e) => (e && !e.untagged ? { ...e, values: { ...e.values, [column]: value } } : e));
        return;
      }
      if (stickyColumns.has(column)) {
        setStickyPicks((p) => ({ gameId, values: { ...(p.gameId === gameId ? p.values : {}), [column]: value } }));
      } else {
        setDraft((d) => ({ ...d, [column]: value }));
      }
    },
    reset(overrides) {
      setEdit(null);
      setDraft({ ...defaultTagValues(position), ...overrides });
    },
    startEdit(play, charted) {
      const untagged = !isTaggedPlay(play, position);
      setEdit({
        untagged,
        values: untagged ? {} : tagValuesFromPlay(play, position),
        blank: untagged || !charted ? [] : blankTags(position, play, charted),
      });
    },
    payload(facts) {
      if (editingUntagged) return forcedTagPayload(position, facts);
      return keepBlank(tagPayload(position, values, facts), edit?.blank ?? []);
    },
    missing(facts) {
      return editingUntagged ? NONE : missingTags(position, values, facts);
    },
  };
}
