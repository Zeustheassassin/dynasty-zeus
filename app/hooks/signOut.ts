import { supabase } from "../../lib/supabaseclient";
import { getLocalStorageItem, removeLocalStorageItem, removeLocalStorageItemsByPrefix } from "@/lib/hooks/useLocalStorage";
import type { useAlerts } from "../../hooks/useAlerts";
import { ROOKIE_BOARD_RESET_KEY, ROOKIE_BOARD_VERSION } from "../../hooks/useRookieBoardState";
import type { useSleeperUser } from "../../hooks/useSleeperUser";
import { LAST_LOGIN_EMAIL_KEY, type useAuthState } from "./useAuthState";
import { PICK_VALUE_OVERRIDES_KEY, type usePickValueOverrides } from "./usePickValueOverrides";
import type { usePlayerAnnotations } from "./usePlayerAnnotations";

type Auth = ReturnType<typeof useAuthState>;
type Alerts = ReturnType<typeof useAlerts>;
type Annotations = ReturnType<typeof usePlayerAnnotations>;

/**
 * Sign-out: ends the Supabase session, empties the signed-in user's state held in memory, clears their data from
 * this device, and disconnects Sleeper. Moved whole out of useAppState (follow-up F8, 2026-12-04); built again on
 * each render there, as the function it replaces was.
 */
export function createSignOut({
  setSupabaseUser, setDashboardAlerts, setDismissedAlertIds,
  setLoginEmail, setLoginPassword, setLoginLoading, setResetLoading, setShowLoginPassword, setSupabaseError, setSupabaseMessage,
  setPlayerStances, setDiscardedTrades, setDirectionLanes, setOwnerHolds, setLineupAvailabilityOverrides, setPickValueOverrides,
  alertStorageKey, alertSnapshotStorageKey, dismissedAlertStorageKey, alertStoreScope,
  disconnectSleeper,
}: Pick<Auth, "setSupabaseUser" | "setLoginEmail" | "setLoginPassword" | "setLoginLoading" | "setResetLoading" | "setShowLoginPassword" | "setSupabaseError" | "setSupabaseMessage">
  & Pick<Alerts, "setDashboardAlerts" | "setDismissedAlertIds" | "alertStorageKey" | "dismissedAlertStorageKey" | "alertStoreScope">
  & Pick<Annotations, "setPlayerStances" | "setDiscardedTrades" | "setDirectionLanes" | "setOwnerHolds" | "setLineupAvailabilityOverrides">
  & Pick<ReturnType<typeof usePickValueOverrides>, "setPickValueOverrides">
  & Pick<ReturnType<typeof useSleeperUser>, "disconnectSleeper">
  & {
    /** This device's key for the last-seen player snapshot (the status / team alerts' baseline). */
    alertSnapshotStorageKey: string;
  }) {
  return async () => {
      await supabase.auth.signOut();
      // onAuthStateChange will fire and set supabaseUser to null, but also set it
      // explicitly here so the UI updates immediately without waiting for the event
      setSupabaseUser(null);
      // (The Management rows belong to the account: useManagementState shows none once it is signed out.)
      setDashboardAlerts([]);
      setDismissedAlertIds([]);
      setLoginEmail(getLocalStorageItem(LAST_LOGIN_EMAIL_KEY, ""));
      setLoginPassword("");
      setLoginLoading(false);
      setResetLoading(false);
      setShowLoginPassword(false);
      setSupabaseError("");
      setSupabaseMessage("");
      // Reset in-memory annotation/ranking state — without this, the next login's
      // Supabase load effect merges the new user's rows onto this user's leftover
      // state ({...prev, ...map}), and if the new user has zero rows for a given
      // table the merge is skipped entirely, leaving this user's data on screen.
      setPlayerStances({});
      setDiscardedTrades({});
      setDirectionLanes({});
      setOwnerHolds({});
      setLineupAvailabilityOverrides({});
      setPickValueOverrides({});
      // Clear localStorage user-specific data so next user starts fresh (shared-
      // computer sign-out/sign-in must not leak the previous user's tags, notes,
      // rankings, or committed sim state to whoever logs in next).
      removeLocalStorageItem(`rookieBoard_${ROOKIE_BOARD_VERSION}`);
      removeLocalStorageItem(ROOKIE_BOARD_RESET_KEY);
      removeLocalStorageItem(alertStorageKey);
      removeLocalStorageItem(alertSnapshotStorageKey);
      removeLocalStorageItem(dismissedAlertStorageKey);
      // Copies kept by features retired in the site revamp's R3 (league notes, player notes, the watchlist, the rookie
      // board overrides): cleared so an old device forgets them.
      removeLocalStorageItem("leagueNotes");
      removeLocalStorageItem("playerNotes_v1");
      removeLocalStorageItem(`watchlists_v1_${alertStoreScope}`);
      removeLocalStorageItem(`rookieBoardOverrides_${ROOKIE_BOARD_VERSION}`);
      removeLocalStorageItem("leaguePlayerTags_v1");
      removeLocalStorageItem("noInterestPlayers_v1");
      removeLocalStorageItem("discardedFinderTrades_v1");
      removeLocalStorageItem("playerStances_v1");
      removeLocalStorageItem("ownerHolds_v1");
      removeLocalStorageItem("lineupAvailability_v1");
      removeLocalStorageItem("ignoredOwnerIds");
      removeLocalStorageItem("ignoredOwnerIdsSynced_v1");
      // The retired Personal rankings view's copy (stage 29 of the Finder rework): cleared so an old device forgets it.
      removeLocalStorageItem("personalRankings_v1");
      removeLocalStorageItem(PICK_VALUE_OVERRIDES_KEY);
      removeLocalStorageItem("committedSimRows_v2");
      // The Settings page's device copy (R17; the account keeps its own) and R15a's tanking-swap points before it.
      removeLocalStorageItem("dz:settings_v1");
      removeLocalStorageItem("todoTankSwapMinGain_v1");
      removeLocalStorageItemsByPrefix("draftPicks_");
      // Disconnect Sleeper so the app returns fully to the logged-out state
      disconnectSleeper();
  };
}
