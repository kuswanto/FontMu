import type { Font, FontSource } from "../types/font";

export type FamilyStatus = "active" | "inactive" | "partial";

export interface Family {
  key: string;
  name: string;
  fonts: Font[];
  /** Face used for tiles: closest to Regular. */
  rep: Font;
  activeCount: number;
  status: FamilyStatus;
  isProtected: boolean;
  isVariable: boolean;
  isMonospaced: boolean;
  sources: FontSource[];
  scripts: string[];
}

function regularScore(f: Font): number {
  return (
    Math.abs(f.weight - 400) +
    Math.abs(f.width - 5) * 50 +
    (f.is_italic ? 1000 : 0) +
    (f.style.toLowerCase() === "regular" ? -1 : 0)
  );
}

export function familyKey(name: string): string {
  return name.toLowerCase();
}

/** Groups faces into families, sorted by name. Fonts must already be face-sorted. */
export function groupFamilies(fonts: Font[]): Family[] {
  const map = new Map<string, Font[]>();
  for (const font of fonts) {
    const key = familyKey(font.family);
    const list = map.get(key);
    if (list) list.push(font);
    else map.set(key, [font]);
  }

  const families: Family[] = [];
  for (const [key, list] of map) {
    const rep = list.reduce((best, f) =>
      regularScore(f) < regularScore(best) ? f : best,
    );
    const activeCount = list.filter((f) => f.is_active).length;
    families.push({
      key,
      name: rep.family,
      fonts: list,
      rep,
      activeCount,
      status:
        activeCount === list.length
          ? "active"
          : activeCount === 0
            ? "inactive"
            : "partial",
      isProtected: list.every((f) => f.is_system_protected),
      isVariable: list.some((f) => f.is_variable),
      isMonospaced: list.every((f) => f.is_monospaced),
      sources: [...new Set(list.map((f) => f.source))],
      scripts: [...new Set(list.flatMap((f) => f.scripts))],
    });
  }
  return families.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
}

export function stylesLabel(n: number): string {
  return `${n} ${n === 1 ? "style" : "styles"}`;
}

export function sourceLabel(source: FontSource): string {
  switch (source) {
    case "system":
      return "System";
    case "google_fonts":
      return "Google Fonts";
    default:
      return "User";
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function fontKind(font: Font): string {
  const ext = font.path.split(".").pop()?.toLowerCase() ?? "";
  const names: Record<string, string> = {
    ttf: "TrueType",
    otf: "OpenType PostScript",
    ttc: "TrueType Collection",
    otc: "OpenType Collection",
    woff: "WOFF",
    woff2: "WOFF2",
    dfont: "Datafork TrueType",
  };
  const base = names[ext] ?? ext.toUpperCase();
  return font.is_variable ? `${base} (Variable)` : base;
}

export const SCRIPT_NAMES: Record<string, string> = {
  latin: "Latin",
  greek: "Greek",
  cyrillic: "Cyrillic",
  arabic: "Arabic",
  hebrew: "Hebrew",
  devanagari: "Devanagari",
  bengali: "Bengali",
  gurmukhi: "Gurmukhi",
  gujarati: "Gujarati",
  oriya: "Odia",
  tamil: "Tamil",
  telugu: "Telugu",
  kannada: "Kannada",
  malayalam: "Malayalam",
  sinhala: "Sinhala",
  thai: "Thai",
  lao: "Lao",
  khmer: "Khmer",
  myanmar: "Myanmar",
  tibetan: "Tibetan",
  georgian: "Georgian",
  armenian: "Armenian",
  ethiopic: "Ethiopic",
  kana: "Japanese Kana",
  hangul: "Korean Hangul",
  han: "Chinese (Han)",
};

/** Sample phrases for fonts that cannot render the Latin preview text. */
const SCRIPT_PHRASES: Record<string, string> = {
  arabic: "أبجد هوز حطي كلمن سعفص قرشت",
  hebrew: "דג סקרן שט בים מאוכזב ולפתע מצא חברה",
  devanagari: "ऋषियों को सताने वाले दुष्ट राक्षसों के राजा रावण",
  bengali: "আমার সোনার বাংলা, আমি তোমায় ভালোবাসি",
  gurmukhi: "ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ",
  gujarati: "ગુજરાતી ભાષા",
  oriya: "ଓଡ଼ିଆ ଭାଷା",
  tamil: "யாமறிந்த மொழிகளிலே தமிழ்மொழி போல்",
  telugu: "దేశ భాషలందు తెలుగు లెస్స",
  kannada: "ಕನ್ನಡ ನಾಡು ನುಡಿ",
  malayalam: "മലയാളം ഭാഷ",
  sinhala: "සිංහල භාෂාව",
  thai: "เป็นมนุษย์สุดประเสริฐเลิศคุณค่า",
  lao: "ພາສາລາວ",
  khmer: "ភាសាខ្មែរ",
  myanmar: "မြန်မာဘာသာ",
  tibetan: "བོད་ཀྱི་སྐད་ཡིག",
  georgian: "ქართული ენა",
  armenian: "Հայերեն լեզու",
  ethiopic: "ግዕዝ ቋንቋ",
  kana: "いろはにほへと ちりぬるを",
  hangul: "다람쥐 헌 쳇바퀴에 타고파",
  han: "天地玄黃 宇宙洪荒",
  greek: "Ξεσκεπάζω την ψυχοφθόρα βδελυγμία",
  cyrillic: "Съешь же ещё этих мягких французских булок",
};

/** Preview text for a face: the user's text, unless the font cannot show Latin. */
export function previewTextFor(font: Font, text: string): string {
  if (font.scripts.includes("latin") || font.scripts.length === 0) return text;
  const native = font.scripts.find((s) => SCRIPT_PHRASES[s]);
  return native ? SCRIPT_PHRASES[native] : font.sample_text || text;
}
