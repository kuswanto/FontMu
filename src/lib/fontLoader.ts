import { useEffect, useState } from "react";
import type { Font } from "../types/font";
import { isTauri, readFontFace } from "./tauri";

/**
 * Loads a specific face into the web view so previews render exactly that face — even
 * when it is inactive, in a watched folder, or inside a `.ttc` collection.
 *
 * Strategy: active fonts are matched by PostScript name via `local()` (no file I/O);
 * otherwise the face bytes are read from disk through the backend.
 */

const MAX_BYTES = 60 * 1024 * 1024;
const CONCURRENCY = 6;

const cache = new Map<string, Promise<string | null>>();
let running = 0;
const waiting: (() => void)[] = [];

async function withSlot<T>(task: () => Promise<T>): Promise<T> {
  if (running >= CONCURRENCY) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  running++;
  try {
    return await task();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

function cssString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

async function tryLoad(alias: string, source: string | ArrayBuffer) {
  const face = new FontFace(alias, source);
  await face.load();
  document.fonts.add(face);
}

async function load(font: Font): Promise<string | null> {
  const alias = `fm-${font.id}`;
  if (font.is_active && font.postscript_name) {
    try {
      await tryLoad(alias, `local(${cssString(font.postscript_name)})`);
      return alias;
    } catch {
      // Fall through to reading the file.
    }
  }
  if (!isTauri() || font.file_size > MAX_BYTES) return null;
  try {
    const bytes = await withSlot(() => readFontFace(font.id));
    await tryLoad(alias, bytes);
    return alias;
  } catch {
    return null;
  }
}

/** Returns the CSS family alias once loaded (cached per face + activation state). */
export function loadFont(font: Font): Promise<string | null> {
  const key = `${font.id}:${font.is_active}`;
  let promise = cache.get(key);
  if (!promise) {
    // A face loaded while active stays usable after deactivation, and vice versa.
    const other = cache.get(`${font.id}:${!font.is_active}`);
    promise = other ?? load(font);
    cache.set(key, promise);
  }
  return promise;
}

export type LoadState = "idle" | "loading" | "ready" | "failed";

/** CSS `font-family` value for a face, loading it when `enabled` becomes true. */
export function useFontFamily(
  font: Font | undefined,
  enabled: boolean,
): { fontFamily: string | undefined; state: LoadState } {
  const [result, setResult] = useState<{
    id?: string;
    family?: string;
    state: LoadState;
  }>({ state: "idle" });

  useEffect(() => {
    if (!font || !enabled) return;
    let cancelled = false;
    if (result.id !== font.id) setResult({ id: font.id, state: "loading" });
    loadFont(font).then((alias) => {
      if (cancelled) return;
      setResult({
        id: font.id,
        family: alias ?? undefined,
        state: alias ? "ready" : "failed",
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [font?.id, font?.is_active, enabled]);

  if (!font || result.id !== font.id) return { fontFamily: undefined, state: "idle" };
  const fallback = `${cssString(font.family)}, system-ui`;
  return {
    fontFamily: result.family ? `${cssString(result.family)}, system-ui` : fallback,
    state: result.state,
  };
}
