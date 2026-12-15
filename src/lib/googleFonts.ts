import { useEffect, useState } from "react";
import type { GoogleFontEntry } from "../types/font";

/** Sample glyphs for catalog families that do not cover Latin. */
const SUBSET_SAMPLES: Record<string, string> = {
  japanese: "あ",
  korean: "한",
  "chinese-simplified": "漢",
  "chinese-traditional": "漢",
  "chinese-hongkong": "漢",
  arabic: "ع",
  hebrew: "א",
  devanagari: "क",
  bengali: "ক",
  gujarati: "ક",
  gurmukhi: "ਕ",
  tamil: "க",
  telugu: "క",
  kannada: "ಕ",
  malayalam: "ക",
  oriya: "କ",
  sinhala: "ක",
  thai: "ก",
  lao: "ກ",
  khmer: "ក",
  myanmar: "က",
  tibetan: "ཀ",
  georgian: "ა",
  armenian: "Աա",
  ethiopic: "አ",
  cyrillic: "Бб",
  greek: "Αα",
  emoji: "😀",
  math: "∑∫",
  symbols: "☀︎★",
  symbols2: "☀︎★",
  music: "𝄞",
};

export function googleSample(entry: GoogleFontEntry): string {
  if (entry.subsets.includes("latin") || entry.subsets.length === 0) return "Aa";
  for (const subset of entry.subsets) {
    if (SUBSET_SAMPLES[subset]) return SUBSET_SAMPLES[subset];
  }
  return "Aa";
}

/**
 * How a catalog preview is loaded:
 * - `subset`: only the glyphs in `text` (Google's `text=` API) — ~1–2 KB per family,
 *   ideal for tiles and list rows.
 * - `full`: the default style with all subsets (unicode-range), for free-form previews.
 * - `axes`: the full design space (variable axes, or every static style) for the inspector.
 */
export type GoogleLoad = { mode: "subset"; text: string } | { mode: "full" } | { mode: "axes" };

function hashText(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** CSS family alias for a preview (prefixed so it never clashes with local fonts). */
export function googleFontAlias(entry: GoogleFontEntry, load: GoogleLoad): string {
  switch (load.mode) {
    case "subset":
      return `gf-${hashText(load.text)}-${entry.family}`;
    case "axes":
      return `gf-vf-${entry.family}`;
    default:
      return `gf-${entry.family}`;
  }
}

function defaultVariant(entry: GoogleFontEntry): string {
  if (entry.variants.includes("400")) return "400";
  return (
    entry.variants.find((v) => !v.endsWith("i")) ?? entry.variants[0] ?? "400"
  );
}

/** The `family=` value for one family in a CSS2 API request. */
function familySpec(entry: GoogleFontEntry, withAxes: boolean): string {
  let spec = encodeURIComponent(entry.family).replace(/%20/g, "+");
  if (withAxes && entry.axes.length > 0) {
    // CSS2 requires axes sorted: lowercase tags first, then alphabetical.
    const axes = [...entry.axes].sort((a, b) => {
      const al = a.tag === a.tag.toLowerCase();
      const bl = b.tag === b.tag.toLowerCase();
      if (al !== bl) return al ? -1 : 1;
      return a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0;
    });
    spec += `:${axes.map((a) => a.tag).join(",")}@${axes
      .map((a) => `${a.min_value}..${a.max_value}`)
      .join(",")}`;
  } else if (withAxes && entry.variants.length > 1) {
    // Static family: request every style so the inspector shows real weights.
    const tuples = entry.variants
      .map((v) => [v.endsWith("i") ? 1 : 0, Number(v.replace(/i$/, "")) || 400] as const)
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    spec += `:ital,wght@${tuples.map(([i, w]) => `${i},${w}`).join(";")}`;
  } else {
    const v = defaultVariant(entry);
    const italic = v.endsWith("i");
    const weight = v.replace(/i$/, "");
    if (italic) spec += `:ital,wght@1,${weight}`;
    else if (weight !== "400") spec += `:wght@${weight}`;
  }
  return spec;
}

// ---- Batched loader ----------------------------------------------------------------------
//
// Visible tiles request previews at nearly the same time. Requests are collected for a
// few milliseconds and sent as one CSS2 call per group of up to BATCH_SIZE families
// (the API accepts many `family=` params and skips unknown families), instead of one
// round trip per tile.

const BATCH_SIZE = 24;
const BATCH_DELAY_MS = 16;

interface PendingLoad {
  entry: GoogleFontEntry;
  load: GoogleLoad;
  alias: string;
  resolve: (ok: boolean) => void;
}

const loads = new Map<string, Promise<boolean>>();
let queue: PendingLoad[] = [];
let timer: number | undefined;

function cssUrl(specs: string[], text?: string): string {
  const families = specs.map((s) => `family=${s}`).join("&");
  const textParam = text ? `&text=${encodeURIComponent(text)}` : "";
  return `https://fonts.googleapis.com/css2?${families}${textParam}&display=block`;
}

async function loadBatch(batch: PendingLoad[]): Promise<void> {
  const first = batch[0].load;
  const text = first.mode === "subset" ? first.text : undefined;
  const specs = batch.map((p) => familySpec(p.entry, p.load.mode === "axes"));
  let css: string;
  try {
    const response = await fetch(cssUrl(specs, text));
    if (!response.ok) throw new Error(String(response.status));
    css = await response.text();
  } catch {
    if (batch.length > 1) {
      // Isolate a bad family (or a transient failure) by retrying individually.
      await Promise.all(batch.map((p) => loadBatch([p])));
    } else {
      batch[0].resolve(false);
    }
    return;
  }

  // Rename each family to its alias so previews never pick up installed local fonts.
  const byFamily = new Map(batch.map((p) => [p.entry.family, p]));
  const renamed = css.replace(/font-family:\s*'([^']*)'/g, (match, family: string) => {
    const pending = byFamily.get(family);
    return pending ? `font-family: '${pending.alias.replace(/'/g, "\\'")}'` : match;
  });
  const style = document.createElement("style");
  style.textContent = renamed;
  document.head.appendChild(style);

  await Promise.all(
    batch.map(async (p) => {
      try {
        const sample = p.load.mode === "subset" ? p.load.text : googleSample(p.entry);
        const faces = await document.fonts.load(`32px "${p.alias}"`, sample);
        p.resolve(faces.length > 0);
      } catch {
        p.resolve(false);
      }
    }),
  );
}

function flush() {
  timer = undefined;
  const pending = queue;
  queue = [];
  const groups = new Map<string, PendingLoad[]>();
  for (const p of pending) {
    const key = p.load.mode === "subset" ? `subset:${p.load.text}` : p.load.mode;
    const group = groups.get(key);
    if (group) group.push(p);
    else groups.set(key, [p]);
  }
  for (const group of groups.values()) {
    for (let i = 0; i < group.length; i += BATCH_SIZE) {
      void loadBatch(group.slice(i, i + BATCH_SIZE));
    }
  }
}

/** Loads a preview font; resolves to whether it rendered. Results are cached. */
export function loadGoogleFont(entry: GoogleFontEntry, load: GoogleLoad): Promise<boolean> {
  const alias = googleFontAlias(entry, load);
  let promise = loads.get(alias);
  if (!promise) {
    promise = new Promise<boolean>((resolve) => {
      queue.push({ entry, load, alias, resolve });
      timer ??= window.setTimeout(flush, BATCH_DELAY_MS);
    });
    loads.set(alias, promise);
  }
  return promise;
}

/** Loads a catalog family's preview when `enabled`; returns its CSS family and state. */
export function useGoogleFont(
  entry: GoogleFontEntry | undefined,
  enabled: boolean,
  load: GoogleLoad,
): { state: "idle" | "ready" | "failed"; fontFamily: string | undefined } {
  const alias = entry ? googleFontAlias(entry, load) : undefined;
  const [state, setState] = useState<{ alias?: string; value: "idle" | "ready" | "failed" }>({
    value: "idle",
  });
  useEffect(() => {
    if (!entry || !enabled) return;
    let cancelled = false;
    loadGoogleFont(entry, load).then((ok) => {
      if (!cancelled) setState({ alias, value: ok ? "ready" : "failed" });
    });
    return () => {
      cancelled = true;
    };
  }, [alias, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    state: state.alias === alias ? state.value : "idle",
    fontFamily: alias ? `"${alias}", system-ui` : undefined,
  };
}

export function googleSpecimenUrl(family: string): string {
  return `https://fonts.google.com/specimen/${encodeURIComponent(family).replace(/%20/g, "+")}`;
}

export const GOOGLE_CATEGORIES = [
  "Sans Serif",
  "Serif",
  "Display",
  "Handwriting",
  "Monospace",
] as const;
