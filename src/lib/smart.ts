import type { Font, SmartCollection, SmartField, SmartOp, SmartRule } from "../types/font";
import { SCRIPT_NAMES } from "./families";

/** How a rule field is edited and compared. */
export interface FieldDef {
  label: string;
  type: "text" | "number" | "enum";
  ops: SmartOp[];
  /** Choices for `enum` fields: [value, label]. */
  options?: [string, string][];
}

const TEXT_OPS: SmartOp[] = ["contains", "not_contains", "is", "is_not", "begins_with", "ends_with"];
const NUMBER_OPS: SmartOp[] = ["is", "greater_than", "less_than"];
const ENUM_OPS: SmartOp[] = ["is", "is_not"];

export const SMART_FIELDS: Record<SmartField, FieldDef> = {
  family: { label: "Family Name", type: "text", ops: TEXT_OPS },
  style: { label: "Style Name", type: "text", ops: TEXT_OPS },
  postscript_name: { label: "PostScript Name", type: "text", ops: TEXT_OPS },
  designer: { label: "Designer", type: "text", ops: TEXT_OPS },
  license: { label: "License", type: "text", ops: ["contains", "not_contains"] },
  language: {
    label: "Language",
    type: "enum",
    ops: ENUM_OPS,
    options: Object.entries(SCRIPT_NAMES),
  },
  source: {
    label: "Source",
    type: "enum",
    ops: ENUM_OPS,
    options: [
      ["system", "System"],
      ["local", "User"],
      ["google_fonts", "Google Fonts"],
    ],
  },
  status: {
    label: "Status",
    type: "enum",
    ops: ["is"],
    options: [
      ["active", "Active"],
      ["inactive", "Inactive"],
    ],
  },
  kind: {
    label: "Kind",
    type: "enum",
    ops: ENUM_OPS,
    options: [
      ["variable", "Variable"],
      ["fixed_width", "Fixed Width"],
      ["italic", "Italic"],
      ["protected", "System Protected"],
    ],
  },
  format: {
    label: "Format",
    type: "enum",
    ops: ENUM_OPS,
    options: [
      ["ttf", "TrueType (.ttf)"],
      ["otf", "OpenType (.otf)"],
      ["ttc", "TrueType Collection (.ttc)"],
      ["otc", "OpenType Collection (.otc)"],
      ["woff", "WOFF"],
      ["woff2", "WOFF2"],
      ["dfont", "Datafork (.dfont)"],
    ],
  },
  weight: { label: "Weight", type: "number", ops: NUMBER_OPS },
  glyph_count: { label: "Glyph Count", type: "number", ops: NUMBER_OPS },
};

export const FIELD_ORDER: SmartField[] = [
  "family",
  "style",
  "postscript_name",
  "designer",
  "language",
  "kind",
  "status",
  "source",
  "format",
  "weight",
  "glyph_count",
  "license",
];

export function opLabel(field: SmartField, op: SmartOp): string {
  const def = SMART_FIELDS[field];
  if (field === "language") return op === "is" ? "includes" : "does not include";
  switch (op) {
    case "contains":
      return "contains";
    case "not_contains":
      return "does not contain";
    case "is":
      return def.type === "number" ? "is" : "is";
    case "is_not":
      return "is not";
    case "begins_with":
      return "begins with";
    case "ends_with":
      return "ends with";
    case "greater_than":
      return "is greater than";
    case "less_than":
      return "is less than";
  }
}

/** A sensible starting rule for a field. */
export function defaultRule(field: SmartField = "family"): SmartRule {
  const def = SMART_FIELDS[field];
  return {
    field,
    op: def.ops[0],
    value: def.type === "enum" ? def.options![0][0] : def.type === "number" ? "400" : "",
  };
}

function textOf(font: Font, field: SmartField): string {
  switch (field) {
    case "family":
      return font.family;
    case "style":
      return font.style;
    case "postscript_name":
      return font.postscript_name ?? "";
    case "designer":
      return font.designer ?? "";
    case "license":
      return font.license ?? "";
    default:
      return "";
  }
}

function hasValue(font: Font, field: SmartField, value: string): boolean {
  switch (field) {
    case "language":
      return font.scripts.includes(value);
    case "source":
      return font.source === value;
    case "status":
      return value === "active" ? font.is_active : !font.is_active;
    case "kind":
      return value === "variable"
        ? font.is_variable
        : value === "fixed_width"
          ? font.is_monospaced
          : value === "italic"
            ? font.is_italic
            : font.is_system_protected;
    case "format":
      return font.path.toLowerCase().endsWith(`.${value}`);
    default:
      return false;
  }
}

export function ruleMatches(font: Font, rule: SmartRule): boolean {
  const def = SMART_FIELDS[rule.field];
  if (!def) return false;

  if (def.type === "enum") {
    const has = hasValue(font, rule.field, rule.value);
    return rule.op === "is_not" ? !has : has;
  }

  if (def.type === "number") {
    const actual = rule.field === "weight" ? font.weight : font.glyph_count;
    const target = Number(rule.value);
    if (!Number.isFinite(target)) return false;
    if (rule.op === "greater_than") return actual > target;
    if (rule.op === "less_than") return actual < target;
    return actual === target;
  }

  const actual = textOf(font, rule.field).toLowerCase();
  const target = rule.value.trim().toLowerCase();
  switch (rule.op) {
    case "contains":
      return actual.includes(target);
    case "not_contains":
      return !actual.includes(target);
    case "is":
      return actual === target;
    case "is_not":
      return actual !== target;
    case "begins_with":
      return actual.startsWith(target);
    case "ends_with":
      return actual.endsWith(target);
    default:
      return false;
  }
}

/** Faces matching a smart collection (all or any of its rules). */
export function smartMatches(font: Font, collection: Pick<SmartCollection, "match_all" | "rules">) {
  if (collection.rules.length === 0) return false;
  return collection.match_all
    ? collection.rules.every((r) => ruleMatches(font, r))
    : collection.rules.some((r) => ruleMatches(font, r));
}
