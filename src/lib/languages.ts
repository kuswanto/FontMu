/** Maps the user's preferred languages to the scripts FontMu detects in fonts. */

const LANGUAGE_SCRIPTS: Record<string, string> = {
  ru: "cyrillic", uk: "cyrillic", bg: "cyrillic", sr: "cyrillic", mk: "cyrillic",
  be: "cyrillic", kk: "cyrillic", ky: "cyrillic", mn: "cyrillic", tg: "cyrillic",
  el: "greek",
  ar: "arabic", fa: "arabic", ur: "arabic", ps: "arabic", ug: "arabic",
  he: "hebrew", yi: "hebrew",
  hi: "devanagari", mr: "devanagari", ne: "devanagari", sa: "devanagari",
  bn: "bengali", as: "bengali",
  pa: "gurmukhi", gu: "gujarati", or: "oriya", ta: "tamil", te: "telugu",
  kn: "kannada", ml: "malayalam", si: "sinhala",
  th: "thai", lo: "lao", km: "khmer", my: "myanmar", bo: "tibetan",
  ka: "georgian", hy: "armenian", am: "ethiopic", ti: "ethiopic",
  ja: "kana", ko: "hangul", zh: "han",
};

export interface PreferredLanguage {
  code: string;
  name: string;
  script: string;
}

export function preferredLanguages(): PreferredLanguage[] {
  const raw =
    typeof navigator !== "undefined" && navigator.languages?.length
      ? navigator.languages
      : ["en"];
  let display: Intl.DisplayNames | undefined;
  try {
    display = new Intl.DisplayNames(undefined, { type: "language" });
  } catch {
    display = undefined;
  }
  const seen = new Set<string>();
  const result: PreferredLanguage[] = [];
  for (const tag of raw) {
    const code = tag.split("-")[0].toLowerCase();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    result.push({
      code,
      name: display?.of(code) ?? code,
      script: LANGUAGE_SCRIPTS[code] ?? "latin",
    });
  }
  return result;
}
