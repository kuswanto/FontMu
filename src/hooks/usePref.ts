import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { isTauri } from "../lib/tauri";

const PREF_EVENT = "fontmu://pref";

interface PrefEvent {
  key: string;
  json: string;
}

function read<T>(storageKey: string, initial: T): T {
  try {
    const raw = localStorage.getItem(storageKey);
    return raw === null ? initial : (JSON.parse(raw) as T);
  } catch {
    return initial;
  }
}

/**
 * `useState` persisted to localStorage and kept in sync across FontMu windows
 * (e.g. a change in Settings updates the main window immediately).
 */
export function usePref<T>(key: string, initial: T) {
  const storageKey = `fontmu:${key}`;
  const [value, setValueState] = useState<T>(() => read(storageKey, initial));
  const json = useRef(JSON.stringify(value));

  const setValue = useCallback(
    (action: SetStateAction<T>) => {
      setValueState((prev) => {
        const next =
          typeof action === "function" ? (action as (p: T) => T)(prev) : action;
        const nextJson = JSON.stringify(next);
        if (nextJson !== json.current) {
          json.current = nextJson;
          try {
            localStorage.setItem(storageKey, nextJson);
          } catch {
            // Storage may be unavailable; the preference then lasts for the session.
          }
          if (isTauri()) void emit(PREF_EVENT, { key, json: nextJson } satisfies PrefEvent);
        }
        return next;
      });
    },
    [key, storageKey],
  );

  useEffect(() => {
    if (!isTauri()) return;
    const unlisten = listen<PrefEvent>(PREF_EVENT, ({ payload }) => {
      if (payload.key !== key || payload.json === json.current) return;
      json.current = payload.json;
      try {
        setValueState(JSON.parse(payload.json) as T);
      } catch {
        // Ignore malformed payloads.
      }
    });
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, [key]);

  return [value, setValue] as const;
}

interface PrefDef<T> {
  key: string;
  initial: T;
}

const pref = <T,>(key: string, initial: T): PrefDef<T> => ({ key, initial });

export type Appearance = "system" | "light" | "dark";
export type InstallFormat = "variable" | "static";

/** Preference keys and defaults shared by the main and Settings windows. */
export const PREFS = {
  appearance: pref<Appearance>("appearance", "system"),
  previewText: pref("previewText", "The quick brown fox jumps over the lazy dog"),
  rescanOnLaunch: pref("rescanOnLaunch", true),
  showSystemFonts: pref("showSystemFonts", true),
  confirmBulkDeactivate: pref("confirmBulkDeactivate", true),
  googleInstallFormat: pref<InstallFormat>("googleInstallFormat", "variable"),
};

/** `usePref` for a shared setting from `PREFS`. */
export function useSetting<T>(def: PrefDef<T>) {
  return usePref(def.key, def.initial);
}
