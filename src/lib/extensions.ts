import { createContext, useContext, type ReactNode } from "react";
import type { LibrarySnapshot } from "../types/font";
import type { ToastKind } from "../components/Toasts";

/**
 * Extension points used by FontMu Pro, which renders this app with extra sidebar views and
 * settings tabs. The open-source build provides none, so everything here is optional.
 */
export interface ExtensionViewContext {
  snapshot: LibrarySnapshot;
  /** Replaces the app's library state, for example after an extension changes activation. */
  setSnapshot: (snapshot: LibrarySnapshot) => void;
  toast: (message: string, kind?: ToastKind) => void;
}

export interface SidebarExtension {
  id: string;
  label: string;
  icon: ReactNode;
  /** Shown under the title in the toolbar. */
  subtitle?: string;
  render: (ctx: ExtensionViewContext) => ReactNode;
}

export interface SettingsExtension {
  id: string;
  label: string;
  icon: ReactNode;
  render: () => ReactNode;
}

export interface FontMuExtensions {
  /** Sidebar heading above `sidebarItems`. */
  sidebarHeading?: string;
  sidebarItems?: SidebarExtension[];
  settingsTabs?: SettingsExtension[];
}

export const ExtensionsContext = createContext<FontMuExtensions>({});

export const useExtensions = () => useContext(ExtensionsContext);
