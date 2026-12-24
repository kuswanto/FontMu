import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { ask, open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  addFontsToCollection,
  createCollection,
  createSmartCollection,
  deleteCollection,
  deleteSmartCollection,
  updateSmartCollection,
  getGoogleFonts,
  installGoogleFont,
  isTauri,
  CATALOG_CHANGED,
  LIBRARY_CHANGED,
  OPEN_SETTINGS,
  openSettingsWindow,
  loadLibrary,
  removeFontsFromCollection,
  renameCollection,
  rescanLibrary,
  setFontsActive,
  uninstallGoogleFont,
} from "./lib/tauri";
import type { Collection, Font, GoogleFontEntry, LibrarySnapshot, SmartCollection, SmartRule } from "./types/font";
import { smartMatches } from "./lib/smart";
import { SmartCollectionSheet } from "./components/SmartCollectionSheet";
import { groupFamilies, type Family } from "./lib/families";
import { popupMenu, type MenuSpec } from "./lib/menu";
import { GOOGLE_CATEGORIES, googleSpecimenUrl } from "./lib/googleFonts";
import { folderName, sectionKey, type Section } from "./lib/sections";
import { PREFS, usePref, useSetting } from "./hooks/usePref";
import { useAppearance } from "./lib/appearance";
import { Sidebar } from "./components/Sidebar";
import { Toolbar, type ViewMode } from "./components/Toolbar";
import { FontGrid, FontList, FontStrips, type LibraryViewProps } from "./components/LibraryViews";
import { GoogleFontsView, type GoogleFilters } from "./components/GoogleFontsView";
import {
  EmptyInspector,
  FontInspector,
  GoogleInspector,
  SelectionInspector,
} from "./components/Inspector";
import { Toasts, useToasts } from "./components/Toasts";
import { useExtensions } from "./lib/extensions";

type StatusFilter = "all" | "active" | "inactive";

const EMPTY_SNAPSHOT: LibrarySnapshot = {
  fonts: [],
  collections: [],
  smart_collections: [],
  watched_folders: [],
  summary: {
    total_fonts: 0,
    total_families: 0,
    active_fonts: 0,
    inactive_fonts: 0,
    variable_fonts: 0,
    estimated_memory_saved_mb: 0,
  },
};

const KNOWN_SECTION_KINDS = new Set<string>([
  "all",
  "mine",
  "google",
  "google-installed",
  "collection",
  "smart-custom",
  "folder",
  "ext",
]);

const DEFAULT_GOOGLE_FILTERS: GoogleFilters = {
  category: "",
  subset: "",
  sort: "popular",
  variableOnly: false,
};

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
}

export default function App() {
  // ---- State ---------------------------------------------------------------------------
  const [snapshot, setSnapshot] = useState<LibrarySnapshot>(EMPTY_SNAPSHOT);
  const [loaded, setLoaded] = useState(false);
  const [scanning, setScanning] = useState(false);

  const [storedSection, setSectionRaw] = usePref<Section>("section", { kind: "all" });
  // A section saved by an older version (e.g. the removed "language" kind) falls back.
  const section: Section = KNOWN_SECTION_KINDS.has(storedSection?.kind)
    ? storedSection
    : { kind: "all" };
  const [viewMode, setViewMode] = usePref<ViewMode>("viewMode", "grid");
  const [size, setSize] = usePref("size", 25);
  const [sidebarOpen, setSidebarOpen] = usePref("sidebarOpen", true);
  const [inspectorOpen, setInspectorOpen] = usePref("inspectorOpen", false);
  const [previewText, setPreviewText] = useSetting(PREFS.previewText);
  const [rescanOnLaunch] = useSetting(PREFS.rescanOnLaunch);
  const [showSystemFonts] = useSetting(PREFS.showSystemFonts);
  const [confirmBulkDeactivate] = useSetting(PREFS.confirmBulkDeactivate);
  const [installFormat] = useSetting(PREFS.googleInstallFormat);
  useAppearance();
  const [statusFilter, setStatusFilter] = usePref<StatusFilter>("statusFilter", "all");
  const [variableOnly, setVariableOnly] = usePref("variableOnly", false);
  const [monoOnly, setMonoOnly] = usePref("monoOnly", false);
  const [googleFilters, setGoogleFilters] = usePref<GoogleFilters>(
    "googleFilters",
    DEFAULT_GOOGLE_FILTERS,
  );

  const [query, setQuery] = useState("");
  // Filtering runs on a deferred copy so typing in the search field stays responsive.
  const deferredQuery = useDeferredValue(query);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [googleSelected, setGoogleSelected] = useState<string | null>(null);

  const [catalog, setCatalog] = useState<GoogleFontEntry[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [installing, setInstalling] = useState<Set<string>>(new Set());
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [smartSheet, setSmartSheet] = useState<
    (Pick<SmartCollection, "name" | "match_all" | "rules"> & { id?: string }) | null
  >(null);

  const { toasts, toast, dismiss } = useToasts();
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const isGoogle = section.kind === "google";
  const extensions = useExtensions();
  const extView =
    section.kind === "ext" ? extensions.sidebarItems?.find((x) => x.id === section.id) : undefined;

  const setSection = useCallback(
    (next: Section) => {
      setSectionRaw(next);
      setSelected(new Set());
      setAnchor(null);
      setFocusKey(null);
      scrollRef.current?.scrollTo({ top: 0 });
    },
    [setSectionRaw],
  );

  // ---- Loading -------------------------------------------------------------------------
  const rescan = useCallback(async () => {
    setScanning(true);
    try {
      setSnapshot(await rescanLibrary());
    } catch (e) {
      toast(`Couldn’t scan fonts: ${errorText(e)}`, "error");
    } finally {
      setScanning(false);
    }
  }, [toast]);

  useEffect(() => {
    document.documentElement.classList.toggle("is-tauri", isTauri());
    // Show the cached library instantly, then refresh it incrementally.
    loadLibrary()
      .then(setSnapshot)
      .catch((e) => toast(`Couldn’t open library: ${errorText(e)}`, "error"))
      .finally(() => {
        setLoaded(true);
        if (rescanOnLaunch) void rescan();
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Events from the Settings window and the app menu.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    const stops: Promise<() => void>[] = [];
    void import("@tauri-apps/api/event").then(({ listen }) => {
      if (cancelled) return;
      stops.push(listen<LibrarySnapshot>(LIBRARY_CHANGED, (e) => setSnapshot(e.payload)));
      stops.push(
        listen(CATALOG_CHANGED, () =>
          getGoogleFonts()
            .then((c) => {
              setCatalog(c.entries);
              setCatalogStale(c.is_stale);
            })
            .catch(() => {}),
        ),
      );
      stops.push(listen(OPEN_SETTINGS, () => void openSettingsWindow()));
    });
    return () => {
      cancelled = true;
      stops.forEach((p) => void p.then((stop) => stop()));
    };
  }, []);

  const [catalogStale, setCatalogStale] = useState(true);

  const loadCatalog = useCallback(async (force: boolean) => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const result = await getGoogleFonts({ forceRefresh: force });
      setCatalog(result.entries);
      setCatalogStale(result.is_stale);
    } catch (e) {
      setCatalogError(errorText(e));
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  // Warm the catalog from the on-disk cache at startup (no network) so the Google
  // Fonts view opens instantly.
  useEffect(() => {
    getGoogleFonts({ cachedOnly: true })
      .then((result) => {
        if (result.entries.length) {
          setCatalog((current) => (current.length ? current : result.entries));
          setCatalogStale(result.is_stale);
        }
      })
      .catch(() => {});
  }, []);

  // Opening Google Fonts: download if we have nothing; refresh quietly if stale.
  useEffect(() => {
    if (!isGoogle || catalogLoading || catalogError) return;
    if (catalog.length === 0 || catalogStale) void loadCatalog(false);
  }, [isGoogle, catalog.length, catalogStale, catalogLoading, catalogError, loadCatalog]);

  // Fall back to "All Fonts" if a persisted collection/folder no longer exists.
  useEffect(() => {
    if (!loaded) return;
    if (section.kind === "collection" && !snapshot.collections.some((c) => c.id === section.id)) {
      setSection({ kind: "all" });
    }
    if (
      section.kind === "smart-custom" &&
      !snapshot.smart_collections.some((c) => c.id === section.id)
    ) {
      setSection({ kind: "all" });
    }
    if (
      section.kind === "folder" &&
      (!extensions.watchedFolders || !snapshot.watched_folders.includes(section.path))
    ) {
      setSection({ kind: "all" });
    }
    if (section.kind === "ext" && !extView) {
      setSection({ kind: "all" });
    }
  }, [loaded, section, snapshot.collections, snapshot.smart_collections, snapshot.watched_folders, setSection, extView, extensions.watchedFolders]);

  // ---- Derived data --------------------------------------------------------------------
  const allFamilies = useMemo(() => groupFamilies(snapshot.fonts), [snapshot.fonts]);
  const familyByKey = useMemo(() => new Map(allFamilies.map((f) => [f.key, f])), [allFamilies]);

  const sectionFonts = useMemo((): Font[] => {
    const fonts = snapshot.fonts;
    switch (section.kind) {
      case "all":
        return showSystemFonts ? fonts : fonts.filter((f) => f.source !== "system");
      case "google":
        return fonts;
      case "mine":
        return fonts.filter((f) => f.source !== "system");
      case "google-installed":
        return fonts.filter((f) => f.source === "google_fonts");
      case "collection": {
        const ids = new Set(snapshot.collections.find((c) => c.id === section.id)?.font_ids);
        return fonts.filter((f) => ids.has(f.id));
      }
      case "smart-custom": {
        const sc = snapshot.smart_collections.find((c) => c.id === section.id);
        return sc ? fonts.filter((f) => smartMatches(f, sc)) : [];
      }
      case "folder": {
        const prefix = section.path.replace(/\/+$/, "") + "/";
        return fonts.filter((f) => f.path.startsWith(prefix));
      }
      case "ext":
        return [];
    }
  }, [snapshot.fonts, snapshot.collections, snapshot.smart_collections, section, showSystemFonts]);

  const visibleFamilies = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return groupFamilies(sectionFonts).filter((fam) => {
      if (statusFilter === "active" && fam.activeCount === 0) return false;
      if (statusFilter === "inactive" && fam.activeCount === fam.fonts.length) return false;
      if (variableOnly && !fam.isVariable) return false;
      if (monoOnly && !fam.isMonospaced) return false;
      if (!q) return true;
      return (
        fam.name.toLowerCase().includes(q) ||
        fam.fonts.some(
          (f) =>
            f.style.toLowerCase().includes(q) ||
            f.postscript_name?.toLowerCase().includes(q) ||
            f.designer?.toLowerCase().includes(q),
        )
      );
    });
  }, [sectionFonts, statusFilter, variableOnly, monoOnly, deferredQuery]);

  const googleSubsets = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of catalog) for (const s of e.subsets) counts.set(s, (counts.get(s) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [catalog]);

  const visibleGoogle = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    const { category, subset, variableOnly: vf, sort } = googleFilters;
    const list = catalog.filter(
      (e) =>
        (!category || e.category === category) &&
        (!subset || e.subsets.includes(subset)) &&
        (!vf || e.axes.length > 0) &&
        (!q ||
          e.family.toLowerCase().includes(q) ||
          e.designers.some((d) => d.toLowerCase().includes(q))),
    );
    const byPopularity = (a: GoogleFontEntry, b: GoogleFontEntry) =>
      (a.popularity || 1e9) - (b.popularity || 1e9);
    switch (sort) {
      case "trending":
        return list.sort((a, b) => (a.trending || 1e9) - (b.trending || 1e9));
      case "newest":
        return list.sort((a, b) => b.date_added.localeCompare(a.date_added));
      case "name":
        return list.sort((a, b) => a.family.localeCompare(b.family));
      default:
        return list.sort(byPopularity);
    }
  }, [catalog, googleFilters, deferredQuery]);

  const selectedFamilies = useMemo(
    () => visibleFamilies.filter((f) => selected.has(f.key)),
    [visibleFamilies, selected],
  );
  const focusFamily = focusKey ? familyByKey.get(focusKey) : undefined;
  const currentCollection =
    section.kind === "collection"
      ? snapshot.collections.find((c) => c.id === section.id)
      : undefined;
  const googleEntry = googleSelected
    ? catalog.find((e) => e.family === googleSelected)
    : undefined;

  // ---- Actions -------------------------------------------------------------------------
  const toggleFamilies = useCallback(
    async (families: Family[], active?: boolean) => {
      const editable = families.filter((f) => !f.isProtected);
      if (editable.length === 0) {
        toast("System fonts can’t be deactivated.", "info");
        return;
      }
      const target = active ?? !editable.every((f) => f.status === "active");
      if (!target && confirmBulkDeactivate && editable.length > 20) {
        const ok = await ask(
          `Deactivate ${editable.length} font families?\n\nApps won’t be able to use them until you activate them again.`,
          { title: "Deactivate Fonts", kind: "warning", okLabel: "Deactivate" },
        );
        if (!ok) return;
      }
      const ids = editable.flatMap((f) => f.fonts.map((font) => font.id));
      try {
        const report = await setFontsActive(ids, target);
        const updated = new Map(report.fonts.map((f) => [f.id, f]));
        setSnapshot((prev) => ({
          ...prev,
          fonts: prev.fonts.map((f) => updated.get(f.id) ?? f),
          summary: report.summary,
        }));
        if (report.failures.length) {
          const more = report.failures.length > 3 ? ` and ${report.failures.length - 3} more` : "";
          toast(`Some fonts couldn’t be changed: ${report.failures.slice(0, 3).join("; ")}${more}`, "error");
        }
      } catch (e) {
        toast(errorText(e), "error");
      }
    },
    [toast],
  );

  const updateCollections = (collections: Collection[]) =>
    setSnapshot((prev) => ({ ...prev, collections }));

  const newCollection = useCallback(
    async (fontIds: string[] = []) => {
      try {
        const created = await createCollection("Untitled Collection", fontIds);
        setSnapshot((prev) => ({ ...prev, collections: [...prev.collections, created] }));
        setSectionRaw({ kind: "collection", id: created.id });
        setRenamingId(created.id);
      } catch (e) {
        toast(errorText(e), "error");
      }
    },
    [toast, setSectionRaw],
  );

  const finishRename = async (id: string, name: string | null) => {
    setRenamingId(null);
    const trimmed = name?.trim();
    if (!trimmed) return;
    try {
      const current = snapshot.collections.find((c) => c.id === id);
      if (current) {
        if (trimmed !== current.name) updateCollections(await renameCollection(id, trimmed));
        return;
      }
      const smart = snapshot.smart_collections.find((c) => c.id === id);
      if (smart && trimmed !== smart.name) {
        const smart_collections = await updateSmartCollection({ ...smart, name: trimmed });
        setSnapshot((prev) => ({ ...prev, smart_collections }));
      }
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  const addToCollection = async (id: string, fontIds: string[]) => {
    try {
      updateCollections(await addFontsToCollection(id, fontIds));
      const name = snapshot.collections.find((c) => c.id === id)?.name;
      toast(`Added to “${name}”`, "success");
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  const removeFromCollection = async (id: string, families: Family[]) => {
    try {
      const ids = families.flatMap((f) => f.fonts.map((font) => font.id));
      updateCollections(await removeFontsFromCollection(id, ids));
      setSelected(new Set());
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  const confirmDeleteCollection = async (c: Collection) => {
    const ok = await ask(`Delete the collection “${c.name}”?\n\nThe fonts stay installed.`, {
      title: "Delete Collection",
      kind: "warning",
      okLabel: "Delete",
    });
    if (!ok) return;
    try {
      updateCollections(await deleteCollection(c.id));
      if (section.kind === "collection" && section.id === c.id) setSection({ kind: "all" });
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  const addFolder = async () => {
    const watched = extensions.watchedFolders;
    if (!watched) return;
    try {
      await watched.beforeAdd?.();
      const path = await openDialog({ directory: true, multiple: false, title: "Watch a Font Folder" });
      if (typeof path !== "string") return;
      setScanning(true);
      setSnapshot(await watched.add(path));
      setSection({ kind: "folder", path });
      toast(`Watching “${folderName(path)}”. New fonts start inactive until you activate them.`, "info");
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setScanning(false);
    }
  };

  const install = async (family: string) => {
    setInstalling((prev) => new Set(prev).add(family));
    try {
      const result = await installGoogleFont(family, installFormat);
      setSnapshot(result.snapshot);
      setCatalog((prev) =>
        prev.map((e) => (e.family === family ? { ...e, is_installed: true, in_library: true } : e)),
      );
      if (result.failures.length) toast(`${family}: ${result.failures.join("; ")}`, "error");
      else toast(`Installed ${family}`, "success");
    } catch (e) {
      toast(`Couldn’t install ${family}: ${errorText(e)}`, "error");
    } finally {
      setInstalling((prev) => {
        const next = new Set(prev);
        next.delete(family);
        return next;
      });
    }
  };

  const uninstall = async (family: string) => {
    const elsewhere = catalog.some((e) => e.family === family && e.installed_elsewhere);
    const ok = elsewhere
      ? await ask(
          `“${family}” was installed by your other FontMu app, so its files stay there. Turn it off on this Mac?`,
          { title: "Turn Off Google Font", kind: "warning", okLabel: "Turn Off" },
        )
      : await ask(`Remove “${family}” from this Mac?`, {
          title: "Remove Google Font",
          kind: "warning",
          okLabel: "Remove",
        });
    if (!ok) return;
    setInstalling((prev) => new Set(prev).add(family));
    try {
      const next = await uninstallGoogleFont(family);
      setSnapshot(next);
      const stillThere = next.fonts.some((f) => f.family.toLowerCase() === family.toLowerCase());
      setCatalog((prev) =>
        prev.map((e) =>
          e.family !== family
            ? e
            : elsewhere
              ? // Turned off, not deleted: still installed while the app can see it.
                {
                  ...e,
                  is_installed: stillThere,
                  installed_elsewhere: stillThere,
                  in_library: stillThere,
                }
              : { ...e, is_installed: false, in_library: stillThere },
        ),
      );
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setInstalling((prev) => {
        const s = new Set(prev);
        s.delete(family);
        return s;
      });
    }
  };

  const copy = (text: string) => void navigator.clipboard?.writeText(text);

  const openGoogleSpecimen = (family: string) => {
    openUrl(googleSpecimenUrl(family)).catch((e) =>
      toast(`Couldn’t open Google Fonts: ${errorText(e)}`, "error"),
    );
  };

  // ---- Selection -----------------------------------------------------------------------
  const onItemClick = (key: string, e: MouseEvent) => {
    const keys = visibleFamilies.map((f) => f.key);
    if (e.shiftKey && anchor) {
      const [a, b] = [keys.indexOf(anchor), keys.indexOf(key)].sort((x, y) => x - y);
      setSelected(new Set(keys.slice(a, b + 1)));
    } else if (e.metaKey) {
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
      setAnchor(key);
    } else {
      setSelected(new Set([key]));
      setAnchor(key);
    }
    setFocusKey(key);
  };

  const targetsFor = (key: string): Family[] => {
    if (selected.has(key)) return selectedFamilies;
    const fam = familyByKey.get(key);
    return fam ? [fam] : [];
  };

  const dragIds = (key: string) =>
    targetsFor(key).flatMap((f) => f.fonts.map((font) => font.id));

  const onItemContextMenu = (key: string) => {
    if (!selected.has(key)) {
      setSelected(new Set([key]));
      setAnchor(key);
      setFocusKey(key);
    }
    const targets = targetsFor(key);
    const single = targets.length === 1 ? targets[0] : undefined;
    const ids = targets.flatMap((f) => f.fonts.map((font) => font.id));
    const allActive = targets.every((f) => f.status === "active");
    const editable = targets.some((f) => !f.isProtected);
    const label = single ? `“${single.name}”` : `${targets.length} Families`;

    const items: MenuSpec[] = [
      {
        label: `${allActive ? "Deactivate" : "Activate"} ${label}`,
        enabled: editable,
        action: () => void toggleFamilies(targets, !allActive),
      },
      "separator",
      {
        label: "Add to Collection",
        items: [
          ...snapshot.collections.map((c) => ({
            label: c.name,
            action: () => void addToCollection(c.id, ids),
          })),
          ...(snapshot.collections.length ? (["separator"] as MenuSpec[]) : []),
          { label: "New Collection with Selection", action: () => void newCollection(ids) },
        ],
      },
    ];
    if (currentCollection) {
      items.push({
        label: `Remove from “${currentCollection.name}”`,
        action: () => void removeFromCollection(currentCollection.id, targets),
      });
    }
    items.push("separator");
    if (single) {
      items.push(
        { label: "Show in Finder", action: () => void revealItemInDir(single.rep.path) },
        { label: "Copy Family Name", action: () => copy(single.name) },
      );
      if (single.rep.postscript_name) {
        const ps = single.rep.postscript_name;
        items.push({ label: "Copy PostScript Name", action: () => copy(ps) });
      }
    }
    items.push({ label: "Show Info", action: () => setInspectorOpen(true) });
    void popupMenu(items);
  };

  const onGoogleContextMenu = (entry: GoogleFontEntry) => {
    void popupMenu([
      entry.is_installed
        ? {
            label: `${entry.installed_elsewhere ? "Turn Off" : "Remove"} “${entry.family}”`,
            action: () => void uninstall(entry.family),
          }
        : {
            label: `Install “${entry.family}”`,
            enabled: !installing.has(entry.family),
            action: () => void install(entry.family),
          },
      "separator",
      { label: "View on Google Fonts", action: () => openGoogleSpecimen(entry.family) },
      { label: "Copy Family Name", action: () => copy(entry.family) },
      { label: "Show Info", action: () => setInspectorOpen(true) },
    ]);
  };

  const saveSmartCollection = async (value: {
    name: string;
    match_all: boolean;
    rules: SmartRule[];
  }) => {
    const editing = smartSheet?.id;
    try {
      if (editing) {
        const smart_collections = await updateSmartCollection({ id: editing, ...value });
        setSnapshot((prev) => ({ ...prev, smart_collections }));
      } else {
        const created = await createSmartCollection(value.name, value.match_all, value.rules);
        setSnapshot((prev) => ({
          ...prev,
          smart_collections: [...prev.smart_collections, created],
        }));
        setSectionRaw({ kind: "smart-custom", id: created.id });
        setSelected(new Set());
      }
      setSmartSheet(null);
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  // Activate / deactivate / collect whatever a smart collection currently matches.
  const smartFontItems = (fonts: Font[]): MenuSpec[] => {
    const fams = groupFamilies(fonts);
    const ids = fonts.map((f) => f.id);
    return [
      { label: "Activate All Fonts", enabled: fams.length > 0, action: () => void toggleFamilies(fams, true) },
      { label: "Deactivate All Fonts", enabled: fams.length > 0, action: () => void toggleFamilies(fams, false) },
      "separator",
      { label: "New Collection with These Fonts", enabled: ids.length > 0, action: () => void newCollection(ids) },
    ];
  };

  const duplicateSmartCollection = async (c: SmartCollection) => {
    try {
      const created = await createSmartCollection(`${c.name} Copy`, c.match_all, c.rules);
      setSnapshot((prev) => ({
        ...prev,
        smart_collections: [...prev.smart_collections, created],
      }));
      setSectionRaw({ kind: "smart-custom", id: created.id });
      setSelected(new Set());
      setRenamingId(created.id);
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  const onSmartCollectionMenu = (c: SmartCollection) => {
    void popupMenu([
      { label: "Rename", action: () => setRenamingId(c.id) },
      { label: "Edit Conditions…", action: () => setSmartSheet(c) },
      { label: "Duplicate", action: () => void duplicateSmartCollection(c) },
      "separator",
      ...smartFontItems(snapshot.fonts.filter((f) => smartMatches(f, c))),
      "separator",
      {
        label: "Delete Smart Collection…",
        action: async () => {
          const ok = await ask(`Delete the smart collection “${c.name}”?\n\nNo fonts are affected.`, {
            title: "Delete Smart Collection",
            kind: "warning",
            okLabel: "Delete",
          });
          if (!ok) return;
          try {
            const smart_collections = await deleteSmartCollection(c.id);
            setSnapshot((prev) => ({ ...prev, smart_collections }));
          } catch (e) {
            toast(errorText(e), "error");
          }
        },
      },
    ]);
  };

  const newSmartCollection = () =>
    setSmartSheet({
      name: "Untitled Smart Collection",
      match_all: true,
      rules: [],
    });

  const onCollectionMenu = (c: Collection) => {
    const fams = groupFamilies(snapshot.fonts.filter((f) => c.font_ids.includes(f.id)));
    void popupMenu([
      { label: "Rename", action: () => setRenamingId(c.id) },
      "separator",
      { label: "Activate All Fonts", enabled: fams.length > 0, action: () => void toggleFamilies(fams, true) },
      { label: "Deactivate All Fonts", enabled: fams.length > 0, action: () => void toggleFamilies(fams, false) },
      "separator",
      { label: "Delete Collection…", action: () => void confirmDeleteCollection(c) },
    ]);
  };

  const onFolderMenu = (path: string) => {
    const watched = extensions.watchedFolders;
    if (!watched) return;
    void popupMenu([
      { label: "Show in Finder", action: () => void revealItemInDir(path) },
      { label: "Rescan", action: () => void rescan() },
      "separator",
      {
        label: "Stop Watching",
        action: async () => {
          try {
            setSnapshot(await watched.remove(path));
            if (section.kind === "folder" && section.path === path) setSection({ kind: "all" });
          } catch (e) {
            toast(errorText(e), "error");
          }
        },
      },
    ]);
  };

  const libraryFiltersActive = statusFilter !== "all" || variableOnly || monoOnly;
  const googleFiltersActive =
    googleFilters.category !== "" || googleFilters.subset !== "" || googleFilters.variableOnly;

  const onFilterMenu = () => {
    if (isGoogle) {
      const set = (patch: Partial<GoogleFilters>) => setGoogleFilters({ ...googleFilters, ...patch });
      void popupMenu([
        { label: "All Categories", checked: googleFilters.category === "", action: () => set({ category: "" }) },
        ...GOOGLE_CATEGORIES.map((c) => ({
          label: c,
          checked: googleFilters.category === c,
          action: () => set({ category: c }),
        })),
        "separator",
        { label: "Variable Fonts Only", checked: googleFilters.variableOnly, action: () => set({ variableOnly: !googleFilters.variableOnly }) },
        "separator",
        { label: "Clear Filters", enabled: googleFiltersActive, action: () => setGoogleFilters({ ...DEFAULT_GOOGLE_FILTERS, sort: googleFilters.sort }) },
      ]);
      return;
    }
    void popupMenu([
      { label: "All Fonts", checked: statusFilter === "all", action: () => setStatusFilter("all") },
      { label: "Active Fonts", checked: statusFilter === "active", action: () => setStatusFilter("active") },
      { label: "Inactive Fonts", checked: statusFilter === "inactive", action: () => setStatusFilter("inactive") },
      "separator",
      { label: "Variable Fonts Only", checked: variableOnly, action: () => setVariableOnly(!variableOnly) },
      { label: "Fixed Width Only", checked: monoOnly, action: () => setMonoOnly(!monoOnly) },
      "separator",
      {
        label: "Clear Filters",
        enabled: libraryFiltersActive,
        action: () => {
          setStatusFilter("all");
          setVariableOnly(false);
          setMonoOnly(false);
        },
      },
    ]);
  };

  // ---- Keyboard ------------------------------------------------------------------------
  const moveFocus = useCallback(
    (dir: "left" | "right" | "up" | "down") => {
      const items = [...document.querySelectorAll<HTMLElement>("[data-family-key]")];
      if (items.length === 0) return;
      const current = isGoogle ? googleSelected : focusKey;
      const idx = items.findIndex((el) => el.dataset.familyKey === current);
      let next = idx;
      if (idx < 0) next = 0;
      else if (dir === "left") next = Math.max(0, idx - 1);
      else if (dir === "right") next = Math.min(items.length - 1, idx + 1);
      else {
        const r = items[idx].getBoundingClientRect();
        let best = -1;
        let bestScore = Infinity;
        items.forEach((el, i) => {
          const o = el.getBoundingClientRect();
          const dy = dir === "down" ? o.top - r.top : r.top - o.top;
          if (dy <= 4) return;
          const score = dy * 4 + Math.abs(o.left - r.left);
          if (score < bestScore) {
            bestScore = score;
            best = i;
          }
        });
        if (best >= 0) next = best;
      }
      const key = items[next].dataset.familyKey!;
      items[next].scrollIntoView({ block: "nearest" });
      if (isGoogle) setGoogleSelected(key);
      else {
        setSelected(new Set([key]));
        setAnchor(key);
        setFocusKey(key);
      }
    },
    [isGoogle, googleSelected, focusKey],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const cmd = e.metaKey;
      if (cmd && (e.key === "f" || e.key === "k")) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (cmd && e.ctrlKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
        return;
      }
      if (cmd && ["1", "2", "3"].includes(e.key)) {
        e.preventDefault();
        setViewMode((["grid", "strips", "list"] as const)[Number(e.key) - 1]);
        return;
      }
      if (cmd && e.key === "i") {
        e.preventDefault();
        setInspectorOpen((v) => !v);
        return;
      }
      if (cmd && e.key === "r") {
        e.preventDefault(); // Never reload the web view.
        if (isGoogle) void loadCatalog(true);
        else void rescan();
        return;
      }
      if (cmd && e.code === "KeyN" && e.altKey) {
        e.preventDefault();
        newSmartCollection();
        return;
      }
      if (cmd && e.key === "n" && !e.shiftKey) {
        e.preventDefault();
        void newCollection();
        return;
      }
      if (isEditable(e.target)) return;

      if (cmd && e.key === "a" && !isGoogle) {
        e.preventDefault();
        setSelected(new Set(visibleFamilies.map((f) => f.key)));
        return;
      }
      const arrows: Record<string, "left" | "right" | "up" | "down"> = {
        ArrowLeft: "left",
        ArrowRight: "right",
        ArrowUp: "up",
        ArrowDown: "down",
      };
      if (arrows[e.key]) {
        e.preventDefault();
        moveFocus(viewMode === "grid" ? arrows[e.key] : e.key === "ArrowUp" ? "left" : e.key === "ArrowDown" ? "right" : arrows[e.key]);
        return;
      }
      if (e.key === " " && !isGoogle && selectedFamilies.length) {
        e.preventDefault();
        void toggleFamilies(selectedFamilies);
        return;
      }
      if (e.key === "Enter" && (selectedFamilies.length || googleSelected)) {
        e.preventDefault();
        setInspectorOpen(true);
        return;
      }
      if ((e.key === "Backspace" || e.key === "Delete") && currentCollection && selectedFamilies.length) {
        e.preventDefault();
        void removeFromCollection(currentCollection.id, selectedFamilies);
        return;
      }
      if (e.key === "Escape") {
        setSelected(new Set());
        setGoogleSelected(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ---- Titles --------------------------------------------------------------------------
  const typefaces = (n: number) => `${n.toLocaleString()} ${n === 1 ? "typeface" : "typefaces"}`;
  let title = "All Fonts";
  let subtitle = typefaces(visibleFamilies.length);
  switch (section.kind) {
    case "mine":
      title = "My Fonts";
      break;
    case "google":
      title = "Google Fonts";
      subtitle = catalogLoading && catalog.length === 0
        ? "Loading catalog…"
        : `${visibleGoogle.length.toLocaleString()} families`;
      break;
    case "google-installed":
      title = "Installed from Google Fonts";
      break;
    case "collection":
      title = currentCollection?.name ?? "Collection";
      break;
    case "smart-custom":
      title = snapshot.smart_collections.find((c) => c.id === section.id)?.name ?? "Smart Collection";
      break;
    case "folder":
      title = folderName(section.path);
      subtitle = `${subtitle} · ${section.path}`;
      break;
    case "ext":
      title = extView?.label ?? "";
      subtitle = extView?.subtitle ?? "";
      break;
  }

  // ---- Render --------------------------------------------------------------------------
  const viewProps: LibraryViewProps = {
    families: visibleFamilies,
    selected,
    size,
    previewText,
    onItemClick,
    onItemDoubleClick: (key) => {
      setFocusKey(key);
      setInspectorOpen(true);
    },
    onItemContextMenu: (key) => onItemContextMenu(key),
    onToggle: (family) => void toggleFamilies(selected.has(family.key) ? selectedFamilies : [family]),
    dragIds,
  };

  let inspector = <EmptyInspector />;
  if (isGoogle && googleEntry) {
    inspector = (
      <GoogleInspector
        entry={googleEntry}
        previewText={previewText}
        onPreviewText={setPreviewText}
        installing={installing.has(googleEntry.family)}
        onInstall={() => void install(googleEntry.family)}
        onUninstall={() => void uninstall(googleEntry.family)}
        onOpenWeb={() => openGoogleSpecimen(googleEntry.family)}
      />
    );
  } else if (!isGoogle && selectedFamilies.length > 1) {
    inspector = (
      <SelectionInspector
        families={selectedFamilies}
        onActivate={() => void toggleFamilies(selectedFamilies, true)}
        onDeactivate={() => void toggleFamilies(selectedFamilies, false)}
      />
    );
  } else if (!isGoogle && focusFamily) {
    const ids = new Set(focusFamily.fonts.map((f) => f.id));
    inspector = (
      <FontInspector
        family={focusFamily}
        previewText={previewText}
        onPreviewText={setPreviewText}
        onToggle={(f) => void toggleFamilies([f])}
        onReveal={(font) => void revealItemInDir(font.path)}
        collectionNames={snapshot.collections
          .filter((c) => c.font_ids.some((id) => ids.has(id)))
          .map((c) => c.name)}
      />
    );
  }

  const emptyMessage = (() => {
    if (!loaded || (scanning && snapshot.fonts.length === 0)) return "Indexing your fonts…";
    if (query.trim()) return `No fonts match “${query.trim()}”.`;
    if (libraryFiltersActive) return "No fonts match the current filters.";
    switch (section.kind) {
      case "collection":
        return "This collection is empty. Drag fonts here, or right-click a font and choose Add to Collection.";
      case "folder":
        return "No fonts found in this folder.";
      case "google-installed":
        return "You haven’t installed any Google Fonts yet. Browse the catalog to add some.";
      case "smart-custom":
        return "No fonts match this smart collection’s conditions.";
      default:
        return isTauri() ? "No fonts found." : "Run inside Tauri (`pnpm tauri dev`) to scan your Mac’s fonts.";
    }
  })();

  return (
    <div className="window flex h-full">
      {sidebarOpen && (
        <div className="h-full w-[228px] shrink-0">
          <Sidebar
            section={section}
            onSelect={(s) => {
              if (sectionKey(s) !== sectionKey(section)) setSection(s);
            }}
            collections={snapshot.collections}
            smartCollections={snapshot.smart_collections}
            onCreateSmartCollection={newSmartCollection}
            onSmartCollectionMenu={onSmartCollectionMenu}
            folders={snapshot.watched_folders}
            summary={snapshot.summary}
            scanning={scanning}
            googleInstalledCount={new Set(
              snapshot.fonts.filter((f) => f.source === "google_fonts").map((f) => f.family),
            ).size}
            renamingId={renamingId}
            onRenameDone={(id, name) => void finishRename(id, name)}
            onCreateCollection={() => void newCollection()}
            onCollectionMenu={onCollectionMenu}
            onDropFonts={(id, ids) => void addToCollection(id, ids)}
            onAddFolder={() => void addFolder()}
            onFolderMenu={onFolderMenu}
            onToggleSidebar={() => setSidebarOpen(false)}
          />
        </div>
      )}

      <main className="relative flex min-w-0 flex-1">
        <Toolbar
          title={title}
          subtitle={subtitle}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen(true)}
          viewMode={viewMode}
          onViewMode={setViewMode}
          size={size}
          onSize={setSize}
          inspectorOpen={inspectorOpen}
          onToggleInspector={() => setInspectorOpen((v) => !v)}
          query={query}
          onQuery={setQuery}
          searchRef={searchRef}
          onFilterMenu={onFilterMenu}
          filtersActive={isGoogle ? googleFiltersActive : libraryFiltersActive}
          onRefresh={() => void (isGoogle ? loadCatalog(true) : rescan())}
          refreshing={isGoogle ? catalogLoading : scanning}
          refreshLabel={isGoogle ? "Refresh Catalog (⌘R)" : "Rescan Fonts (⌘R)"}
        />

        <div
          ref={scrollRef}
          className="content-surface scroll-area h-full min-w-0 flex-1 pb-8"
          onClick={() => {
            setSelected(new Set());
            setGoogleSelected(null);
          }}
          role="listbox"
          aria-label={title}
          aria-multiselectable={!isGoogle}
        >
          {/* Spacer under the floating toolbar (padding would offset sticky headers in WebKit). */}
          <div className="h-[64px]" aria-hidden />
          {extView ? (
            <div onClick={(e) => e.stopPropagation()}>
              {extView.render({ snapshot, setSnapshot, toast })}
            </div>
          ) : isGoogle ? (
            <GoogleFontsView
              entries={visibleGoogle}
              totalCount={catalog.length}
              subsets={googleSubsets}
              filters={googleFilters}
              onFilters={setGoogleFilters}
              loading={catalogLoading}
              error={catalogError}
              onRetry={() => void loadCatalog(true)}
              selected={googleSelected}
              onSelect={setGoogleSelected}
              onOpen={(family) => {
                setGoogleSelected(family);
                setInspectorOpen(true);
              }}
              onContextMenu={onGoogleContextMenu}
              installing={installing}
              onInstall={(family) => void install(family)}
              viewMode={viewMode}
              size={size}
              previewText={previewText}
            />
          ) : visibleFamilies.length === 0 ? (
            <div className="flex h-[calc(100%-64px)] items-center justify-center px-10 pb-16 text-center text-[13px] secondary">
              <div className="max-w-sm">
                {emptyMessage}
                {section.kind === "google-installed" && loaded && (
                  <div className="mt-3">
                    <button className="push-button primary" onClick={() => setSection({ kind: "google" })}>
                      Browse Google Fonts
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : viewMode === "grid" ? (
            <FontGrid {...viewProps} />
          ) : viewMode === "strips" ? (
            <FontStrips {...viewProps} />
          ) : (
            <FontList {...viewProps} />
          )}
        </div>

        {inspectorOpen && (
          <div className="content-surface h-full w-[300px] shrink-0 pt-[56px]">{inspector}</div>
        )}
      </main>

      {smartSheet && (
        <SmartCollectionSheet
          initial={smartSheet}
          fonts={snapshot.fonts}
          onSave={(v) => void saveSmartCollection(v)}
          onCancel={() => setSmartSheet(null)}
        />
      )}
      <Toasts toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}
