import type { FontMuExtensions } from "./lib/extensions";
import { IconLock } from "./components/Icons";
import { UpgradeView } from "./components/UpgradeView";

/** The open-source app's only extension: a sidebar link to FontMu Pro. FontMu Pro replaces
 *  these with its own extensions, so the link never shows there. */
export const upgradeExtensions: FontMuExtensions = {
  sidebarHeading: "Pro",
  sidebarItems: [
    {
      id: "upgrade",
      label: "Upgrade to Pro",
      icon: <IconLock />,
      subtitle: "Web export, smart rules and client reports",
      render: () => <UpgradeView />,
    },
  ],
};
