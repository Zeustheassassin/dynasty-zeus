"use client";
// Saves each startup draft the user is in on its own (startup draft plan S8, 2026-12-10): hooks/useAutoStartupSnapshots.ts.
// A component and not a call in useAppState because the board it saves is built from the league's values, the players
// and the draft watch as the screens read them (the contexts under AppProviders). It draws nothing.
import { useAutoStartupSnapshots, type UseAutoStartupSnapshotsArgs } from "../hooks/useAutoStartupSnapshots";

export default function StartupAutoSave(props: UseAutoStartupSnapshotsArgs) {
  useAutoStartupSnapshots(props);
  return null;
}
