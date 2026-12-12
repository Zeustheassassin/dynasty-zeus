// ============================================================
// The Settings page's choices (stage R17 of the 2026-12-02 site revamp plan). Pure.
// ============================================================
// One small object per account, saved to `user_settings` (migration 130) and
// mirrored on the device (hooks/useAppSettings.ts), so a choice made on the
// computer holds on the phone. Anything read from storage goes through
// `normalizeSettings`: an unknown key, a kind that no longer exists or a value
// out of range falls back to the default instead of breaking a screen.
//
//   todoKindsOff     To-Do kinds the user switched off (the user's A-9). An item
//                    of a kind that is off is gone everywhere the list is read:
//                    To-Do, Home's Needs doing, the sidebar's dot, the stepper.
//   tankSwapMinGain  points a swap in a tanking league has to gain (R15a; was
//                    the device-only `todoTankSwapMinGain_v1`).
//   phoneSlots       the phone bar's two middle slots: Home and Leagues stay
//                    put, "season" follows the time of year (lib/siteNav.ts).
//   upkeepDone       Upkeep's Done marks: chore key -> when it was marked.
//   projectionSource the Consensus | Model switch (the user, 2026-12-09: "If its
//                    set to Model in one location i want it to be model in all
//                    locations"). The account's one pick: the lineup tools,
//                    the Simulator and its trade previews on every device,
//                    and the server's saved sims for the account's leagues
//                    (lib/server/simRun.ts). Null = the switch rule's pick.
//                    Was kept on each device (`dz.lineup.projectionSource`).
//   projectionSourceAt  when that pick last changed: a league whose saved
//                    odds are older is due a run (lib/helpers/simSchedule.ts).
//   startupCalls     the user's call on what a startup took (startup draft
//                    plan S2): draft id -> kickers | rookies, over
//                    what the picks say (lib/helpers/startupClass.ts). No
//                    entry = the picks' read.
//   startupRoomBoard the board the other teams of a startup are read on
//                    (the user, 2026-12-12: "can we make a toggle that turns
//                    it off and follows essentially fantasy calcs values"):
//                    "adp" = Sleeper's ADP mixed with FantasyCalc's order,
//                    "market" = FantasyCalc's order alone, moved by what his
//                    past startups say (lib/helpers/startupMarketBoard.ts).
// ============================================================
import type { ActionKind } from "../helpers/actionQueue";
import { TANK_SWAP_MIN_GAIN_DEFAULT } from "../helpers/actionQueue";
import type { LineupSource } from "../projections/lineupModel";
import type { SectionId } from "../siteNav";
import { isStartupClass, type StartupClass } from "../helpers/startupClass";
import { isRoomBoard, type RoomBoard } from "../helpers/startupMarketBoard";

/** A phone bar slot: a fixed section, or "season" (Gameday in season, Draft in draft season, Scouting otherwise). */
export type PhoneSlot = "season" | Exclude<SectionId, "home" | "leagues">;

export interface AppSettings {
  todoKindsOff: ActionKind[];
  tankSwapMinGain: number;
  phoneSlots: [PhoneSlot, PhoneSlot];
  upkeepDone: Record<string, string>;
  /** The account's Consensus | Model pick (null: the switch rule's), and when it last changed (ISO; null: never). */
  projectionSource: LineupSource | null;
  projectionSourceAt: string | null;
  /** The user's call on what each startup took, by draft id (none: the picks' read). */
  startupCalls: Record<string, StartupClass>;
  /** The board a startup's room is read on: Sleeper's ADP with FantasyCalc ("adp"), or FantasyCalc alone ("market"). */
  startupRoomBoard: RoomBoard;
}

export const PHONE_SLOT_CHOICES: readonly PhoneSlot[] = ["season", "trade", "gameday", "draft", "scouting", "players", "management"];

export const DEFAULT_PHONE_SLOTS: [PhoneSlot, PhoneSlot] = ["trade", "season"];

export const DEFAULT_SETTINGS: AppSettings = {
  todoKindsOff: [],
  tankSwapMinGain: TANK_SWAP_MIN_GAIN_DEFAULT,
  phoneSlots: DEFAULT_PHONE_SLOTS,
  upkeepDone: {},
  projectionSource: null,
  projectionSourceAt: null,
  startupCalls: {},
  startupRoomBoard: "adp",
};

/** Every To-Do kind, grouped the way the To-Do screen's tabs are, with what switching it off drops. */
export const TODO_KIND_CHOICES: readonly { kind: ActionKind; label: string; what: string }[] = [
  { kind: "lineup", label: "Lineup changes", what: "A better starter on your bench. Also lights the league's dot in the sidebar." },
  { kind: "emptySlot", label: "Empty starting slots", what: "A starting slot with nobody (or nobody who plays) in it. Also lights the dot." },
  { kind: "pivotRisk", label: "Late risks", what: "A questionable starter in a late game with no later backup on your bench." },
  { kind: "irEligible", label: "Move to IR", what: "A player Sleeper lists as IR-eligible who isn't in an IR slot." },
  { kind: "irStale", label: "Off IR", what: "A player in an IR slot who is no longer eligible for it." },
  { kind: "overLimit", label: "Over the roster limit", what: "More players than the league allows." },
  { kind: "pickup", label: "Pickups", what: "A free agent the model sees breaking out, in a league you're pushing in." },
  { kind: "sellWindow", label: "Sell windows", what: "A player of yours in his usual sell window, where your team isn't pushing." },
  { kind: "offer", label: "Offers waiting", what: "An offer another owner sent that you logged and haven't answered." },
  { kind: "draftClock", label: "On the clock", what: "Your pick is up in a rookie draft. Also lights the dot." },
  { kind: "myDues", label: "Your dues", what: "Dues you owe in a league." },
  { kind: "commDues", label: "Dues owed to you (commissioner)", what: "Owners who owe dues in a league you run, traded picks included." },
  { kind: "commLineup", label: "Lineups not set (commissioner)", what: "Owners who left a starter out last week in a league you run." },
];

const ALL_KINDS = new Set<string>(TODO_KIND_CHOICES.map((c) => c.kind));
const SLOT_SET = new Set<string>(PHONE_SLOT_CHOICES);
/** Startup calls kept: far more than an account's startups in a few seasons (34 since 2024 on the user's). */
export const MAX_STARTUP_CALLS = 300;

/** Points a tanking swap can be asked for: 0 to 20. */
const MAX_TANK_GAIN = 20;

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

/** Settings read from storage (the account's row or the device's copy), each value checked; anything off is the default. */
export function normalizeSettings(raw: unknown): AppSettings {
  if (!isRecord(raw)) return { ...DEFAULT_SETTINGS, phoneSlots: [...DEFAULT_PHONE_SLOTS], upkeepDone: {}, startupCalls: {} };
  const projectionSource: LineupSource | null = raw.projectionSource === "model" || raw.projectionSource === "consensus" ? raw.projectionSource : null;
  const projectionSourceAt = typeof raw.projectionSourceAt === "string" && Number.isFinite(Date.parse(raw.projectionSourceAt)) ? raw.projectionSourceAt : null;
  const kinds = Array.isArray(raw.todoKindsOff)
    ? [...new Set(raw.todoKindsOff.filter((k): k is ActionKind => typeof k === "string" && ALL_KINDS.has(k)))]
    : [];
  const gainRaw = Number(raw.tankSwapMinGain);
  const tankSwapMinGain = Number.isFinite(gainRaw) && gainRaw >= 0 && gainRaw <= MAX_TANK_GAIN ? gainRaw : DEFAULT_SETTINGS.tankSwapMinGain;
  const slotsRaw = Array.isArray(raw.phoneSlots) ? raw.phoneSlots : [];
  const slotAt = (i: 0 | 1): PhoneSlot => {
    const v = slotsRaw[i];
    return typeof v === "string" && SLOT_SET.has(v) ? (v as PhoneSlot) : DEFAULT_PHONE_SLOTS[i];
  };
  let phoneSlots: [PhoneSlot, PhoneSlot] = [slotAt(0), slotAt(1)];
  // The same screen twice would waste a slot: the second goes back to its default (or the other default).
  if (phoneSlots[0] === phoneSlots[1]) {
    const second = DEFAULT_PHONE_SLOTS[1] !== phoneSlots[0] ? DEFAULT_PHONE_SLOTS[1] : DEFAULT_PHONE_SLOTS[0];
    phoneSlots = [phoneSlots[0], second];
  }
  const upkeepDone: Record<string, string> = {};
  if (isRecord(raw.upkeepDone)) {
    for (const [key, at] of Object.entries(raw.upkeepDone)) {
      if (typeof at === "string" && key.length <= 120 && Number.isFinite(Date.parse(at))) upkeepDone[key] = at;
    }
  }
  const startupCalls: Record<string, StartupClass> = {};
  if (isRecord(raw.startupCalls)) {
    for (const [draftId, call] of Object.entries(raw.startupCalls)) {
      if (Object.keys(startupCalls).length >= MAX_STARTUP_CALLS) break;
      if (/^\d{1,25}$/.test(draftId) && isStartupClass(call)) startupCalls[draftId] = call;
    }
  }
  const startupRoomBoard: RoomBoard = isRoomBoard(raw.startupRoomBoard) ? raw.startupRoomBoard : DEFAULT_SETTINGS.startupRoomBoard;
  return { todoKindsOff: kinds, tankSwapMinGain, phoneSlots, upkeepDone, projectionSource, projectionSourceAt, startupCalls, startupRoomBoard };
}

/** The settings with one startup's call set (null: back to what its picks say). The same object back when nothing
 *  changes. */
export function withStartupCall(s: AppSettings, draftId: string, call: StartupClass | null): AppSettings {
  if ((s.startupCalls[draftId] ?? null) === call) return s;
  const startupCalls = { ...s.startupCalls };
  if (call) startupCalls[draftId] = call;
  else delete startupCalls[draftId];
  return { ...s, startupCalls };
}

/** The settings with the startup room's board changed. The same object back when it is the one already held. */
export function withStartupRoomBoard(s: AppSettings, board: RoomBoard): AppSettings {
  return s.startupRoomBoard === board ? s : { ...s, startupRoomBoard: board };
}

/** The settings with the Consensus | Model pick changed (null: back to the switch rule's), stamped `at`. The same
 *  object back when the pick is the one already held. */
export function withProjectionSource(s: AppSettings, source: LineupSource | null, at: number = Date.now()): AppSettings {
  return s.projectionSource === source ? s : { ...s, projectionSource: source, projectionSourceAt: new Date(at).toISOString() };
}

/** Whether the settings differ from the defaults (a device's copy worth saving to an account that has none). */
export function isDefaultSettings(s: AppSettings): boolean {
  return s.todoKindsOff.length === 0
    && s.tankSwapMinGain === DEFAULT_SETTINGS.tankSwapMinGain
    && s.phoneSlots[0] === DEFAULT_PHONE_SLOTS[0] && s.phoneSlots[1] === DEFAULT_PHONE_SLOTS[1]
    && Object.keys(s.upkeepDone).length === 0
    && s.projectionSource === null && s.projectionSourceAt === null
    && Object.keys(s.startupCalls).length === 0
    && s.startupRoomBoard === DEFAULT_SETTINGS.startupRoomBoard;
}

/** The To-Do list without the kinds switched off. The same array back when nothing is off. */
export function withoutKindsOff<T extends { kind: ActionKind }>(items: T[], off: readonly ActionKind[]): T[] {
  if (off.length === 0) return items;
  const set = new Set(off);
  const kept = items.filter((i) => !set.has(i.kind));
  return kept.length === items.length ? items : kept;
}
