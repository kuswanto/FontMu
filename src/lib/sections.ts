export type SmartId = "active" | "inactive" | "variable" | "monospaced";

export type Section =
  | { kind: "all" }
  | { kind: "mine" }
  | { kind: "google" }
  | { kind: "google-installed" }
  | { kind: "language"; code: string; script: string; name: string }
  | { kind: "collection"; id: string }
  | { kind: "smart"; id: SmartId }
  | { kind: "smart-custom"; id: string }
  | { kind: "folder"; path: string };

export const SMART_COLLECTIONS: { id: SmartId; label: string }[] = [
  { id: "active", label: "Active" },
  { id: "inactive", label: "Inactive" },
  { id: "variable", label: "Variable Fonts" },
  { id: "monospaced", label: "Fixed Width" },
];

export function sectionKey(s: Section): string {
  switch (s.kind) {
    case "language":
      return `language:${s.code}`;
    case "collection":
      return `collection:${s.id}`;
    case "smart":
      return `smart:${s.id}`;
    case "smart-custom":
      return `smart-custom:${s.id}`;
    case "folder":
      return `folder:${s.path}`;
    default:
      return s.kind;
  }
}

export function folderName(path: string): string {
  return path.replace(/\/+$/, "").split("/").pop() || path;
}

/** MIME type used when dragging fonts onto collections. */
export const FONT_DRAG_TYPE = "application/x-fontmu-fonts";
