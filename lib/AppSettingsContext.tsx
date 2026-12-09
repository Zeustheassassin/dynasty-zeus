"use client";
// The Settings page's choices for every screen (site revamp R17). Provided by AppProviders from useAppState's
// useAppSettings; anything rendered outside it (read-only spy mode, a test) gets the defaults and a no-op setter.
import { createContext, useContext } from "react";
import { DEFAULT_SETTINGS } from "./settings/appSettings";
import type { UseAppSettings } from "../hooks/useAppSettings";

const FALLBACK: UseAppSettings = { settings: DEFAULT_SETTINGS, saveState: "device", updateSettings: () => {}, whenSaved: () => Promise.resolve() };

export const AppSettingsContext = createContext<UseAppSettings>(FALLBACK);

export function useAppSettingsContext(): UseAppSettings {
  return useContext(AppSettingsContext);
}
