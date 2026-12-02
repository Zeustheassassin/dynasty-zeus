"use client";
// A setting the app remembers on this device (site revamp R2: tables remember their sort, view,
// columns and filters). Stored in localStorage under "dz:" + key. Read through
// useSyncExternalStore, so the server render and the first client render use the default (no
// hydration mismatch, the R1 gotcha) and the saved value shows right after; every component
// reading the same key stays in step.
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { setLocalStorageItem } from "./useLocalStorage";

const PREFIX = "dz:";
const listeners = new Map<string, Set<() => void>>();

function readRaw(key: string): string | null {
  try {
    return localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

function notify(key: string) {
  listeners.get(key)?.forEach((cb) => cb());
}

export type UseRememberedStateReturn<T> = [T, (next: T | ((prev: T) => T)) => void];

export function useRememberedState<T>(key: string, initial: T): UseRememberedStateReturn<T> {
  // The first default given is the default (callers often pass a fresh literal each render).
  const [initialValue] = useState(initial);
  const subscribe = useCallback(
    (cb: () => void) => {
      let set = listeners.get(key);
      if (!set) listeners.set(key, (set = new Set()));
      set.add(cb);
      const onStorage = (e: StorageEvent) => {
        if (e.key === PREFIX + key) cb();
      };
      window.addEventListener("storage", onStorage);
      return () => {
        set.delete(cb);
        window.removeEventListener("storage", onStorage);
      };
    },
    [key],
  );
  const raw = useSyncExternalStore(subscribe, () => readRaw(key), () => null);
  const value = useMemo<T>(() => {
    if (raw == null) return initialValue;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return initialValue;
    }
  }, [raw, initialValue]);

  const setValue = useCallback(
    (next: T | ((prev: T) => T)) => {
      // The previous value straight from storage, so two quick updates both count.
      let prev = initialValue;
      const cur = readRaw(key);
      if (cur != null) {
        try { prev = JSON.parse(cur) as T; } catch { /* keep the default */ }
      }
      const v = typeof next === "function" ? (next as (prev: T) => T)(prev) : next;
      setLocalStorageItem(PREFIX + key, v);
      notify(key);
    },
    [key, initialValue],
  );
  return [value, setValue];
}
