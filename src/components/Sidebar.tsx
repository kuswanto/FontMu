import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Collection, LibrarySummary, SmartCollection } from "../types/font";
import {
  FONT_DRAG_TYPE,
  folderName,
  sectionKey,
  type Section,
} from "../lib/sections";
import { useExtensions } from "../lib/extensions";
import {
  IconCollection,
  IconDownload,
  IconFolder,
  IconGear,
  IconGlobe,
  IconGrid,
  IconPerson,
  IconPlus,
  IconSidebar,
} from "./Icons";

interface SidebarProps {
  section: Section;
  onSelect: (section: Section) => void;
  collections: Collection[];
  smartCollections: SmartCollection[];
  onCreateSmartCollection: () => void;
  onSmartCollectionMenu: (collection: SmartCollection) => void;
  folders: string[];
  summary: LibrarySummary;
  scanning: boolean;
  googleInstalledCount: number;
  renamingId: string | null;
  onRenameDone: (id: string, name: string | null) => void;
  onCreateCollection: () => void;
  onCollectionMenu: (collection: Collection) => void;
  onDropFonts: (collectionId: string, fontIds: string[]) => void;
  onAddFolder: () => void;
  onFolderMenu: (path: string) => void;
  onToggleSidebar: () => void;
}

export function Sidebar(props: SidebarProps) {
  const { section, onSelect } = props;
  const selectedKey = sectionKey(section);
  const extensions = useExtensions();

  const item = (
    target: Section,
    label: string,
    icon: ReactNode,
    extra?: Partial<ItemProps>,
  ) => (
    <SidebarItem
      key={sectionKey(target)}
      label={label}
      icon={icon}
      selected={selectedKey === sectionKey(target)}
      onClick={() => onSelect(target)}
      {...extra}
    />
  );

  return (
    <aside className="sidebar-panel flex h-full w-full flex-col overflow-hidden">
      {/* Header row shares space with the traffic lights. */}
      <div data-tauri-drag-region className="flex h-[52px] shrink-0 items-center justify-end px-2">
        <button
          className="glass-button !h-8 !min-w-8 secondary"
          onClick={props.onToggleSidebar}
          title="Hide Sidebar (⌃⌘S)"
          aria-label="Hide sidebar"
        >
          <IconSidebar size={17} />
        </button>
      </div>

      <nav className="scroll-area flex-1 px-3 pb-3" aria-label="Library">
        <Heading>Fonts</Heading>
        {item({ kind: "all" }, "All Fonts", <IconGrid />)}
        {item({ kind: "mine" }, "My Fonts", <IconPerson />)}

        <Heading>Google Fonts</Heading>
        {item({ kind: "google" }, "Browse Catalog", <IconGlobe />)}
        {item(
          { kind: "google-installed" },
          "Installed",
          <IconDownload />,
          props.googleInstalledCount ? { badge: props.googleInstalledCount } : {},
        )}

        {extensions.sidebarItems?.length ? (
          <>
            {extensions.sidebarHeading && <Heading>{extensions.sidebarHeading}</Heading>}
            {extensions.sidebarItems.map((x) => item({ kind: "ext", id: x.id }, x.label, x.icon))}
          </>
        ) : null}

        <Heading action={{ label: "New Collection", onClick: props.onCreateCollection }}>
          Collections
        </Heading>
        {props.collections.length === 0 && (
          <button className="sidebar-item tertiary" onClick={props.onCreateCollection}>
            <IconPlus className="shrink-0" />
            <span>New Collection</span>
          </button>
        )}
        {props.collections.map((c) =>
          props.renamingId === c.id ? (
            <RenameField
              key={c.id}
              initial={c.name}
              onDone={(name) => props.onRenameDone(c.id, name)}
            />
          ) : (
            item({ kind: "collection", id: c.id }, c.name, <IconCollection />, {
              onContextMenu: () => props.onCollectionMenu(c),
              onDropFonts: (ids) => props.onDropFonts(c.id, ids),
              badge: c.font_ids.length || undefined,
            })
          ),
        )}

        <Heading action={{ label: "New Smart Collection…", onClick: props.onCreateSmartCollection }}>
          Smart Collections
        </Heading>
        {props.smartCollections.map((sc) =>
          props.renamingId === sc.id ? (
            <RenameField
              key={sc.id}
              icon={<IconGear />}
              initial={sc.name}
              onDone={(name) => props.onRenameDone(sc.id, name)}
            />
          ) : (
            item({ kind: "smart-custom", id: sc.id }, sc.name, <IconGear />, {
              onContextMenu: () => props.onSmartCollectionMenu(sc),
            })
          ),
        )}

        {extensions.watchedFolders && (
          <>
            <Heading action={{ label: "Add Folder…", onClick: props.onAddFolder }}>
              Folders
            </Heading>
            {props.folders.length === 0 && (
              <button className="sidebar-item tertiary" onClick={props.onAddFolder}>
                <IconPlus className="shrink-0" />
                <span>Watch a Folder…</span>
              </button>
            )}
            {props.folders.map((path) =>
              item({ kind: "folder", path }, folderName(path), <IconFolder />, {
                title: path,
                onContextMenu: () => props.onFolderMenu(path),
              }),
            )}
          </>
        )}
      </nav>

      <div className="shrink-0 px-4 pb-3 pt-1 text-[11px] secondary">
        {props.scanning ? (
          <span className="flex items-center gap-2">
            <span className="spinner" /> Updating library…
          </span>
        ) : props.summary.inactive_fonts > 0 ? (
          <span title="Estimated memory not spent on inactive fonts">
            {props.summary.inactive_fonts.toLocaleString()} inactive · ~
            {Math.round(props.summary.estimated_memory_saved_mb)} MB saved
          </span>
        ) : (
          <span>{props.summary.total_fonts.toLocaleString()} fonts, all active</span>
        )}
      </div>
    </aside>
  );
}

function Heading({
  children,
  action,
}: {
  children: ReactNode;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="sidebar-heading">
      <span>{children}</span>
      {action && (
        <button onClick={action.onClick} title={action.label} aria-label={action.label}>
          <IconPlus size={14} />
        </button>
      )}
    </div>
  );
}

interface ItemProps {
  label: string;
  icon: ReactNode;
  selected: boolean;
  onClick: () => void;
  onContextMenu?: () => void;
  onDropFonts?: (fontIds: string[]) => void;
  badge?: number;
  title?: string;
}

function SidebarItem(p: ItemProps) {
  const [dropping, setDropping] = useState(false);
  const accepts = (e: React.DragEvent) =>
    !!p.onDropFonts && e.dataTransfer.types.includes(FONT_DRAG_TYPE);

  return (
    <button
      className="sidebar-item"
      data-selected={p.selected}
      data-drop={dropping}
      title={p.title}
      onClick={p.onClick}
      onContextMenu={(e) => {
        if (!p.onContextMenu) return;
        e.preventDefault();
        p.onContextMenu();
      }}
      onDragOver={(e) => {
        if (!accepts(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDropping(true);
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => {
        setDropping(false);
        if (!accepts(e)) return;
        e.preventDefault();
        try {
          const ids = JSON.parse(e.dataTransfer.getData(FONT_DRAG_TYPE)) as string[];
          p.onDropFonts?.(ids);
        } catch {
          // Ignore malformed drops.
        }
      }}
    >
      <span className="sidebar-icon flex w-[18px] justify-center">{p.icon}</span>
      <span className="min-w-0 flex-1 truncate">{p.label}</span>
      {p.badge !== undefined && (
        <span className={`text-[11px] tabular-nums ${p.selected ? "" : "secondary"}`}>
          {p.badge}
        </span>
      )}
    </button>
  );
}

function RenameField({
  initial,
  onDone,
  icon = <IconCollection />,
}: {
  initial: string;
  icon?: ReactNode;
  onDone: (name: string | null) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  return (
    <div className="sidebar-item" data-selected="true">
      <span className="sidebar-icon flex w-[18px] justify-center">{icon}</span>
      <input
        ref={ref}
        type="text"
        defaultValue={initial}
        aria-label="Collection name"
        className="rename-field min-w-0 flex-1"
        onKeyDown={(e) => {
          if (e.key === "Enter") finish(e.currentTarget.value);
          if (e.key === "Escape") finish(null);
          e.stopPropagation();
        }}
        onBlur={(e) => finish(e.currentTarget.value)}
      />
    </div>
  );
}
