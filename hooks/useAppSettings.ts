"use client";
// ============================================================
// The Settings page's choices, kept on the device and saved to the account
// (stage R17 of the 2026-12-02 site revamp plan; lib/settings/appSettings.ts).
// ============================================================
// The first render uses the defaults (it has to match the server's), then the
// device's copy is read, then the account's row (`user_settings`, migration
// 130) replaces it. An account with no row yet takes this device's copy when
// it differs from the defaults (and the R15a tanking-swap points a device kept
// under `todoTankSwapMinGain_v1`). Until migration 130 has run the read fails:
// the choices stay on this device and the page says so.
//
// The Consensus | Model pick was kept on each device until 2026-12-09
// (`dz.lineup.projectionSource`). A device that holds one hands it to the
// account once: it fills the device's copy while the account hasn't been read,
// goes to an account that has no pick of its own (stamped now, so the saved
// odds are run again on it), and is then removed from the device.
//
// The Big Board's Dynasty weights were kept on each device until 2026-12-18
// (`dynastyScoreWeights`). A device that holds moved sliders hands them to an
// account that has none, the same way; the first such device to open the app
// sets the account's, and every device follows from then on. The device's key
// stays: the Big Board keeps it in step as this device's copy
// (components/scouting/shared/hooks/useProspectScores.ts).
//
// A change made while the account's row is still being read wins over the row.
// Saves go out one at a time, in order, so a quick run of changes can't land
// out of order.
// ============================================================
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { getLocalStorageItem, removeLocalStorageItem, setLocalStorageItem } from "../lib/hooks/useLocalStorage";
import {
  DEFAULT_SETTINGS, isDefaultSettings, normalizeDynastyWeights, normalizeSettings, sameDynastyWeights, withDynastyWeights, withProjectionSource,
  type AppSettings,
} from "../lib/settings/appSettings";
import { DEFAULT_DYNASTY_WEIGHTS, type DynastyWeights } from "../lib/scouting/dynastyScore";
import { isLineupSource, type LineupSource } from "../lib/projections/lineupModel";

const log = logger("hooks/useAppSettings");
const LOCAL_KEY = "dz:settings_v1";
/** R15a kept the tanking-swap points on the device under this key; read once into the settings. */
const LEGACY_TANK_KEY = "todoTankSwapMinGain_v1";
/** The Consensus | Model pick was kept on the device under this key; handed to the account once, then removed. */
export const LEGACY_SOURCE_KEY = "dz.lineup.projectionSource";

/** The pick this device still holds from before the account kept it (null: none). */
function legacySource(): LineupSource | null {
  const stored = getLocalStorageItem<unknown>(LEGACY_SOURCE_KEY, null);
  return isLineupSource(stored) ? stored : null;
}
const dropLegacySource = () => removeLocalStorageItem(LEGACY_SOURCE_KEY);
/** The Big Board's Dynasty weights were kept on the device under this key; handed to an account that has none. */
export const LEGACY_WEIGHTS_KEY = "dynastyScoreWeights";

/** The moved sliders this device holds (null: none, or all at their defaults). */
function legacyWeights(): DynastyWeights | null {
  const stored = normalizeDynastyWeights(getLocalStorageItem<unknown>(LEGACY_WEIGHTS_KEY, null));
  return stored && !sameDynastyWeights(stored, DEFAULT_DYNASTY_WEIGHTS) ? stored : null;
}
/** The settings with this device's old pick and its Dynasty weights, where they hold none of their own. */
function withLegacySource(s: AppSettings): AppSettings {
  const legacy = s.projectionSource == null ? legacySource() : null;
  const picked = legacy ? withProjectionSource(s, legacy) : s;
  const weights = picked.dynastyWeights == null ? legacyWeights() : null;
  return weights ? withDynastyWeights(picked, weights) : picked;
}

/** Where the choices are saved: "account" once the row has been read (or written), "device" when the table isn't
 *  there (migration 130 not run) or the read failed, "loading" before. */
export type SettingsSaveState = "loading" | "account" | "device";

export interface UseAppSettings {
  settings: AppSettings;
  saveState: SettingsSaveState;
  /** Change the settings: the function gets the current ones and returns the new ones. */
  updateSettings: (change: (prev: AppSettings) => AppSettings) => void;
  /** Resolves once every change made so far has been saved to the account (or the save has failed). */
  whenSaved: () => Promise<void>;
}

function readLocal(): AppSettings {
  const stored = getLocalStorageItem<unknown>(LOCAL_KEY, null);
  if (stored !== null) return withLegacySource(normalizeSettings(stored));
  const legacyGain = getLocalStorageItem<unknown>(LEGACY_TANK_KEY, null);
  return withLegacySource(normalizeSettings(legacyGain === null ? {} : { tankSwapMinGain: legacyGain }));
}

export function useAppSettings(uid: string | null | undefined): UseAppSettings {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [saveState, setSaveState] = useState<SettingsSaveState>("loading");
  const settingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  /** Bumped by every change, so an account read that started before one doesn't undo it. */
  const changesRef = useRef(0);
  const saveChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const uidRef = useRef<string | null>(uid ?? null);
  useEffect(() => { uidRef.current = uid ?? null; }, [uid]);

  const apply = useCallback((next: AppSettings) => {
    settingsRef.current = next;
    setSettings(next);
    setLocalStorageItem(LOCAL_KEY, next);
  }, []);

  const saveToAccount = useCallback((next: AppSettings) => {
    const owner = uidRef.current;
    if (!owner) return;
    saveChainRef.current = saveChainRef.current.then(async () => {
      const { error } = await supabase
        .from("user_settings")
        .upsert({ user_id: owner, settings: next, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
      if (error) {
        log.warn("settings not saved to the account; kept on this device (is migration 130 applied?)", { code: error.code, message: error.message });
        setSaveState("device");
      } else {
        setSaveState("account");
      }
    }).catch((err: unknown) => log.error("settings save failed", { err: String(err) }));
  }, []);

  // The device's copy, once mounted.
  useEffect(() => {
    const local = readLocal();
    settingsRef.current = local;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is read after hydration: the server renders the defaults
    setSettings(local);
  }, []);

  // The account's row, whenever the signed-in account changes.
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    const startedAt = changesRef.current;
    supabase
      .from("user_settings")
      .select("settings")
      .eq("user_id", uid)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          log.warn("settings not read from the account; using this device's (is migration 130 applied?)", { code: error.code, message: error.message });
          setSaveState("device");
          return;
        }
        // A change made while the row was being read is newer: it has been (or is being) saved over the row.
        if (changesRef.current !== startedAt) return;
        if (data?.settings != null) {
          // An account with no pick of its own takes the one this device held before the account kept it.
          const saved = normalizeSettings(data.settings);
          const next = withLegacySource(saved);
          apply(next);
          if (next !== saved) saveToAccount(next);
          else setSaveState("account");
          dropLegacySource();
          return;
        }
        // No row yet: this device's copy (a fresh account after a sign-out on this device gets the defaults).
        const local = readLocal();
        apply(local);
        if (!isDefaultSettings(local)) saveToAccount(local);
        else setSaveState("account");
        dropLegacySource();
      }, (err: unknown) => {
        if (cancelled) return;
        log.error("settings read failed", { err: String(err) });
        setSaveState("device");
      });
    return () => { cancelled = true; };
  }, [uid, apply, saveToAccount]);

  const updateSettings = useCallback((change: (prev: AppSettings) => AppSettings) => {
    const prev = settingsRef.current;
    const next = normalizeSettings(change(prev));
    // A pick made here is the newest: the one this device held from before must not come back over it.
    if (next.projectionSource !== prev.projectionSource) dropLegacySource();
    changesRef.current += 1;
    apply(next);
    saveToAccount(next);
  }, [apply, saveToAccount]);

  const whenSaved = useCallback(() => saveChainRef.current.then(() => undefined, () => undefined), []);

  return useMemo(() => ({ settings, saveState, updateSettings, whenSaved }), [settings, saveState, updateSettings, whenSaved]);
}
