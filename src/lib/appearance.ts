import { useEffect } from "react";
import { PREFS, useSetting } from "../hooks/usePref";
import { isTauri } from "./tauri";

/** Applies the Appearance setting (Auto / Light / Dark) to every FontMu window. */
export function useAppearance() {
  const [appearance] = useSetting(PREFS.appearance);
  useEffect(() => {
    if (!isTauri()) return;
    import("@tauri-apps/api/app")
      .then(({ setTheme }) => setTheme(appearance === "system" ? null : appearance))
      .catch(() => {});
  }, [appearance]);
}
