import { useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { IconCheck, IconExternal, IconLock } from "./Icons";

/** FontMu Pro's page: buy on the web or get it from the Mac App Store. */
export const PRO_URL = "https://fontmu.wanto.work/pro.html";

const PRO_FEATURES = [
  ["Watched Folders", "Add project and client font folders to your library. New and removed fonts show up each time FontMu rescans."],
  ["Web Export", "Ready-to-paste @font-face CSS and Tailwind config for any family."],
  ["Smart Rules", "Preview and apply bulk deactivation, like “keep only this project’s fonts”."],
  ["Client Reports", "Export a CSV of fonts and their licenses for handoff."],
] as const;

/** The open-source app's "Upgrade to Pro" page. */
export function UpgradeView() {
  const [error, setError] = useState<string | null>(null);
  const open = () => openUrl(PRO_URL).catch((e) => setError(String(e)));

  return (
    <div className="h-full overflow-y-auto px-8 py-10">
      <div className="mx-auto max-w-[520px]">
        <div className="flex items-center gap-2 text-[22px] font-bold">
          <IconLock size={20} /> FontMu Pro
        </div>
        <p className="secondary mt-2 text-[13px] leading-relaxed">
          Everything in this app, plus professional tools for web and client work. A one-time
          purchase, available on the web and the Mac App Store.
        </p>
        <ul className="mt-5 space-y-3">
          {PRO_FEATURES.map(([name, detail]) => (
            <li key={name} className="flex gap-2.5 text-[13px]">
              <IconCheck size={15} className="mt-[2px] shrink-0 text-[var(--accent)]" />
              <span>
                <span className="font-medium">{name}.</span> <span className="secondary">{detail}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="secondary mt-5 text-[12px]">
          Your library, collections and Google Fonts carry over when you switch to Pro.
        </p>
        <button className="push-button primary mt-5" onClick={() => void open()}>
          <IconExternal size={12} /> Get FontMu Pro
        </button>
        {error && <p className="mt-2 text-[11px] text-[#ff453a]">{error}</p>}
      </div>
    </div>
  );
}
