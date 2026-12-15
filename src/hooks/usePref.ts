import { useEffect, useState } from "react";

/** `useState` persisted to localStorage. */
export function usePref<T>(key: string, initial: T) {
  const storageKey = `fontmu:${key}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      // Storage may be unavailable; preferences then last for the session only.
    }
  }, [storageKey, value]);
  return [value, setValue] as const;
}
