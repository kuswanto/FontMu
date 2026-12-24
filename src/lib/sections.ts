export type Section =
  | { kind: "all" }
  | { kind: "mine" }
  | { kind: "google" }
  | { kind: "google-installed" }
  | { kind: "collection"; id: string }
  | { kind: "smart-custom"; id: string }
  | { kind: "folder"; path: string }
  /** A view contributed through `FontMuExtensions` (FontMu Pro). */
  | { kind: "ext"; id: string };

export function sectionKey(s: Section): string {
  switch (s.kind) {
    case "collection":
      return `collection:${s.id}`;
    case "smart-custom":
      return `smart-custom:${s.id}`;
    case "folder":
      return `folder:${s.path}`;
    case "ext":
      return `ext:${s.id}`;
    default:
      return s.kind;
  }
}

export function folderName(path: string): string {
  return path.replace(/\/+$/, "").split("/").pop() || path;
}

/** MIME type used when dragging fonts onto collections. */
export const FONT_DRAG_TYPE = "application/x-fontmu-fonts";
