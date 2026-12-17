import { useEffect, useState, type ReactNode } from "react";
import { appDataDir, join } from "@tauri-apps/api/path";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { emit } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  CATALOG_CHANGED,
  LIBRARY_CHANGED,
  getGoogleFonts,
  isTauri,
  loadLibrary,
  notifyLibraryChanged,
  rescanLibrary,
} from "../lib/tauri";
import { useAppearance } from "../lib/appearance";
import { PREFS, useSetting } from "../hooks/usePref";
import type { LibrarySnapshot } from "../types/font";
import { IconDownload, IconFolder, IconGear, IconGlobe, IconGrid } from "./Icons";
import { Switch } from "./Switch";
import { useExtensions } from "../lib/extensions";

type Tab = string;

const BUILT_IN_TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "general", label: "General", icon: <IconGear size={22} /> },
  { id: "library", label: "Library", icon: <IconGrid size={22} /> },
  { id: "google", label: "Google Fonts", icon: <IconGlobe size={22} /> },
];

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function SettingsWindow() {
  const [tab, setTab] = useState<Tab>("general");
  useAppearance();
  const extensions = useExtensions();
  const extraTabs = extensions.settingsTabs ?? [];
  const TABS = [...BUILT_IN_TABS, ...extraTabs];
  const extraTab = extraTabs.find((t) => t.id === tab);

  useEffect(() => {
    document.documentElement.classList.add("is-tauri", "settings-window");
    if (isTauri()) {
      void getCurrentWindow().setTitle(TABS.find((t) => t.id === tab)?.label ?? "Settings");
    }
  }, [tab, TABS]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && e.key === "w" && isTauri()) {
        e.preventDefault();
        void getCurrentWindow().close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="settings-root flex h-full flex-col">
      <nav className="flex shrink-0 justify-center gap-1 border-b border-[var(--separator)] px-4 pb-2 pt-2" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className="settings-tab"
            data-on={tab === t.id}
            onClick={() => setTab(t.id)}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
      <div className="scroll-area flex-1 px-6 py-5">
        {tab === "general" && <GeneralPane />}
        {tab === "library" && <LibraryPane />}
        {tab === "google" && <GooglePane />}
        {extraTab?.render()}
      </div>
    </div>
  );
}

// ---- Layout primitives --------------------------------------------------------------------

export function Group({ title, children, footer }: { title?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <section className="mb-5">
      {title && <h2 className="mb-1.5 px-1 text-[12px] font-semibold secondary">{title}</h2>}
      <div className="settings-group">{children}</div>
      {footer && <p className="mt-1.5 px-1 text-[11px] leading-snug secondary">{footer}</p>}
    </section>
  );
}

export function Row({ label, detail, children }: { label: string; detail?: ReactNode; children: ReactNode }) {
  return (
    <div className="settings-row">
      <div className="min-w-0 flex-1">
        <div className="text-[13px]">{label}</div>
        {detail && <div className="mt-0.5 text-[11px] leading-snug secondary">{detail}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} role="radio" aria-checked={value === v} data-on={value === v} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

function Status({ message }: { message: { text: string; error?: boolean } | null }) {
  if (!message) return null;
  return (
    <span className={`text-[11px] ${message.error ? "text-[#ff453a]" : "secondary"}`} role="status">
      {message.text}
    </span>
  );
}

// ---- Panes --------------------------------------------------------------------------------

function GeneralPane() {
  const [appearance, setAppearance] = useSetting(PREFS.appearance);
  const [previewText, setPreviewText] = useSetting(PREFS.previewText);
  const [rescanOnLaunch, setRescanOnLaunch] = useSetting(PREFS.rescanOnLaunch);

  const revealData = async () => {
    const dir = await appDataDir();
    await revealItemInDir(await join(dir, "library.sqlite"));
  };

  return (
    <>
      <Group title="Appearance">
        <Row label="Appearance">
          <Segmented
            label="Appearance"
            value={appearance}
            onChange={setAppearance}
            options={[
              ["system", "Auto"],
              ["light", "Light"],
              ["dark", "Dark"],
            ]}
          />
        </Row>
        <Row label="Preview text" detail="Used for samples and the info panel. Leave empty to show each font’s name.">
          <input
            type="text"
            className="field w-[240px]"
            value={previewText}
            onChange={(e) => setPreviewText(e.target.value)}
            aria-label="Preview text"
          />
        </Row>
      </Group>

      <Group title="Startup">
        <Row
          label="Check for font changes when FontMu opens"
          detail="Rescans font folders in the background. Only changed files are read."
        >
          <Switch value={rescanOnLaunch} onChange={setRescanOnLaunch} label="Check for font changes on launch" />
        </Row>
      </Group>

      <Group title="Data" footer="Holds your library index, collections and the Google Fonts catalog cache.">
        <Row label="FontMu data folder">
          <button className="push-button" onClick={() => void revealData()}>
            <IconFolder size={12} /> Show in Finder
          </button>
        </Row>
      </Group>
    </>
  );
}

function LibraryPane() {
  const watched = useExtensions().watchedFolders;
  const [showSystem, setShowSystem] = useSetting(PREFS.showSystemFonts);
  const [confirmBulk, setConfirmBulk] = useSetting(PREFS.confirmBulkDeactivate);
  const [snapshot, setSnapshot] = useState<LibrarySnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    loadLibrary().then(setSnapshot).catch(() => {});
    if (!isTauri()) return;
    let stop: (() => void) | undefined;
    import("@tauri-apps/api/event").then(({ listen }) =>
      listen<LibrarySnapshot>(LIBRARY_CHANGED, (e) => setSnapshot(e.payload)).then((u) => (stop = u)),
    );
    return () => stop?.();
  }, []);

  const run = async (task: () => Promise<LibrarySnapshot>, done: string) => {
    setBusy(true);
    setMessage(null);
    try {
      const next = await task();
      setSnapshot(next);
      await notifyLibraryChanged(next);
      setMessage({ text: done });
    } catch (e) {
      setMessage({ text: errorText(e), error: true });
    } finally {
      setBusy(false);
    }
  };

  const addFolder = async () => {
    if (!watched) return;
    try {
      await watched.beforeAdd?.();
    } catch (e) {
      setMessage({ text: errorText(e), error: true });
      return;
    }
    const path = await openDialog({ directory: true, multiple: false, title: "Watch a Font Folder" });
    if (typeof path === "string") await run(() => watched.add(path), "Folder added.");
  };

  const folders = snapshot?.watched_folders ?? [];
  const summary = snapshot?.summary;

  return (
    <>
      <Group title="Display">
        <Row label="Show system fonts in All Fonts" detail="System fonts stay available to apps either way.">
          <Switch value={showSystem} onChange={setShowSystem} label="Show system fonts" />
        </Row>
      </Group>

      <Group title="Activation">
        <Row
          label="Ask before deactivating many fonts"
          detail="Confirm when deactivating more than 20 families at once."
        >
          <Switch value={confirmBulk} onChange={setConfirmBulk} label="Ask before deactivating many fonts" />
        </Row>
      </Group>

      {watched && (
        <Group
          title="Watched Folders"
          footer="Fonts in watched folders appear in your library. macOS doesn’t load them automatically, so they start inactive."
        >
          {folders.length === 0 && (
            <div className="settings-row text-[12px] secondary">No watched folders yet.</div>
          )}
          {folders.map((path) => (
            <div key={path} className="settings-row">
              <IconFolder size={15} className="shrink-0 text-[var(--accent)]" />
              <span className="min-w-0 flex-1 truncate text-[13px]" title={path}>
                {path}
              </span>
              <button className="push-button" onClick={() => void revealItemInDir(path)}>
                Show
              </button>
              <button
                className="push-button"
                disabled={busy}
                onClick={() => void run(() => watched.remove(path), "Folder removed.")}
              >
                Remove
              </button>
            </div>
          ))}
          <div className="settings-row justify-end">
            <button className="push-button" disabled={busy} onClick={() => void addFolder()}>
              Add Folder…
            </button>
          </div>
        </Group>
      )}

      <Group title="Index">
        <Row
          label="Library"
          detail={
            summary
              ? `${summary.total_families.toLocaleString()} families · ${summary.total_fonts.toLocaleString()} styles · ${summary.inactive_fonts.toLocaleString()} inactive`
              : "Loading…"
          }
        >
          <Status message={message} />
          <button className="push-button" disabled={busy} onClick={() => void run(rescanLibrary, "Library is up to date.")}>
            {busy && <span className="spinner" />} Rescan Now
          </button>
        </Row>
      </Group>
    </>
  );
}

function GooglePane() {
  const [format, setFormat] = useSetting(PREFS.googleInstallFormat);
  const [count, setCount] = useState<number | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [installDir, setInstallDir] = useState<string>("");

  useEffect(() => {
    getGoogleFonts({ cachedOnly: true })
      .then((c) => {
        setCount(c.entries.length);
        setStale(c.is_stale);
      })
      .catch(() => {});
    if (isTauri()) {
      appDataDir()
        .then((dir) => join(dir, "Google Fonts"))
        .then(setInstallDir)
        .catch(() => {});
    }
  }, []);

  const refresh = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const c = await getGoogleFonts({ forceRefresh: true });
      setCount(c.entries.length);
      setStale(false);
      await emit(CATALOG_CHANGED);
      setMessage({ text: "Catalog updated." });
    } catch (e) {
      setMessage({ text: errorText(e), error: true });
    } finally {
      setBusy(false);
    }
  };

  const reveal = async () => {
    try {
      await revealItemInDir(installDir);
    } catch {
      // Nothing installed yet: show the data folder instead.
      await revealItemInDir(await appDataDir());
    }
  };

  return (
    <>
      <Group
        title="Installing"
        footer="Variable fonts cover every weight in one file. Static styles work better in older apps that don’t support variable fonts."
      >
        <Row label="Download">
          <Segmented
            label="Install format"
            value={format}
            onChange={setFormat}
            options={[
              ["variable", "Variable when available"],
              ["static", "Static styles"],
            ]}
          />
        </Row>
        <Row label="Install location" detail={<span className="block truncate" title={installDir}>{installDir || "—"}</span>}>
          <button className="push-button" onClick={() => void reveal()}>
            <IconFolder size={12} /> Show in Finder
          </button>
        </Row>
      </Group>

      <Group title="Catalog" footer="FontMu refreshes the catalog automatically once a day when you browse Google Fonts.">
        <Row
          label="Google Fonts catalog"
          detail={
            count === null
              ? "Not downloaded yet"
              : `${count.toLocaleString()} families${stale ? " · older than a day" : ""}`
          }
        >
          <Status message={message} />
          <button className="push-button" disabled={busy} onClick={() => void refresh()}>
            {busy ? <span className="spinner" /> : <IconDownload size={12} />} Refresh Now
          </button>
        </Row>
      </Group>
    </>
  );
}
