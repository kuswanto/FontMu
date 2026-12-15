import {
  CheckMenuItem,
  Menu,
  MenuItem,
  PredefinedMenuItem,
  Submenu,
} from "@tauri-apps/api/menu";
import { isTauri } from "./tauri";

export type MenuSpec =
  | "separator"
  | {
      label: string;
      action?: () => void;
      enabled?: boolean;
      checked?: boolean;
      accelerator?: string;
      items?: MenuSpec[];
    };

type BuiltItem = MenuItem | CheckMenuItem | Submenu | PredefinedMenuItem;

async function build(spec: MenuSpec): Promise<BuiltItem> {
  if (spec === "separator") {
    return PredefinedMenuItem.new({ item: "Separator" });
  }
  if (spec.items) {
    return Submenu.new({
      text: spec.label,
      enabled: spec.enabled ?? true,
      items: await Promise.all(spec.items.map(build)),
    });
  }
  if (spec.checked !== undefined) {
    return CheckMenuItem.new({
      text: spec.label,
      checked: spec.checked,
      enabled: spec.enabled ?? true,
      action: spec.action,
    });
  }
  return MenuItem.new({
    text: spec.label,
    enabled: spec.enabled ?? true,
    accelerator: spec.accelerator,
    action: spec.action,
  });
}

/** Shows a native macOS context menu at the cursor. */
export async function popupMenu(items: MenuSpec[]): Promise<void> {
  if (!isTauri() || items.length === 0) return;
  const menu = await Menu.new({ items: await Promise.all(items.map(build)) });
  await menu.popup();
}
