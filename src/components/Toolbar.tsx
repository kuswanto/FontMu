import type { RefObject } from "react";
import {
  IconFilter,
  IconGrid,
  IconInfo,
  IconList,
  IconRefresh,
  IconSearch,
  IconSidebar,
  IconStrips,
  IconTextLarge,
  IconTextSmall,
} from "./Icons";

export type ViewMode = "grid" | "strips" | "list";

interface ToolbarProps {
  title: string;
  subtitle: string;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  viewMode: ViewMode;
  onViewMode: (mode: ViewMode) => void;
  size: number;
  onSize: (size: number) => void;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  query: string;
  onQuery: (q: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  onFilterMenu: () => void;
  filtersActive: boolean;
  onRefresh: () => void;
  refreshing: boolean;
  refreshLabel: string;
}

const VIEWS: { id: ViewMode; label: string; icon: typeof IconGrid }[] = [
  { id: "grid", label: "Grid (⌘1)", icon: IconGrid },
  { id: "strips", label: "Samples (⌘2)", icon: IconStrips },
  { id: "list", label: "List (⌘3)", icon: IconList },
];

export function Toolbar(p: ToolbarProps) {
  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[72px]">
      <div data-tauri-drag-region className="toolbar-edge pointer-events-auto absolute inset-0" />
      <div
        data-tauri-drag-region
        className="pointer-events-auto relative flex h-[56px] items-center gap-2.5 pr-3"
        style={{ paddingLeft: p.sidebarOpen ? 20 : 88 }}
      >
        {!p.sidebarOpen && (
          <div className="glass-capsule mr-1.5">
            <button
              className="glass-button"
              onClick={p.onToggleSidebar}
              title="Show Sidebar (⌃⌘S)"
              aria-label="Show sidebar"
            >
              <IconSidebar size={17} />
            </button>
          </div>
        )}

        <div data-tauri-drag-region className="min-w-0 flex-1 leading-tight">
          <div data-tauri-drag-region className="truncate text-[15px] font-bold">
            {p.title}
          </div>
          <div data-tauri-drag-region className="truncate text-[11px] secondary">
            {p.subtitle}
          </div>
        </div>

        <div className="glass-capsule">
          <button
            className="glass-button"
            data-tint={p.filtersActive}
            onClick={p.onFilterMenu}
            title="Filter"
            aria-label="Filter"
          >
            <IconFilter size={17} />
          </button>
        </div>

        <div className="glass-capsule gap-0.5 px-1" role="radiogroup" aria-label="View">
          {VIEWS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              role="radio"
              aria-checked={p.viewMode === id}
              aria-label={label}
              title={label}
              className="segment"
              data-on={p.viewMode === id}
              onClick={() => p.onViewMode(id)}
            >
              <Icon size={16} />
            </button>
          ))}
        </div>

        <div className="glass-capsule hidden gap-1.5 px-3 min-[1000px]:inline-flex">
          <IconTextSmall className="secondary" />
          <input
            type="range"
            className="mac-range w-[76px]"
            min={0}
            max={100}
            value={p.size}
            aria-label="Preview size"
            style={{ ["--fill" as string]: `${p.size}%` }}
            onChange={(e) => p.onSize(Number(e.target.value))}
          />
          <IconTextLarge className="secondary" />
        </div>

        <div className="glass-capsule">
          <button
            className="glass-button"
            data-on={p.inspectorOpen}
            onClick={p.onToggleInspector}
            title="Show Info (⌘I)"
            aria-label="Toggle info panel"
            aria-pressed={p.inspectorOpen}
          >
            <IconInfo size={17} />
          </button>
        </div>

        <div className="glass-capsule">
          <button
            className="glass-button"
            onClick={p.onRefresh}
            disabled={p.refreshing}
            title={p.refreshLabel}
            aria-label={p.refreshLabel}
          >
            {p.refreshing ? <span className="spinner" /> : <IconRefresh size={16} />}
          </button>
        </div>

        <label className="glass-capsule w-[clamp(150px,20vw,260px)] gap-2 px-3">
          <IconSearch size={15} className="shrink-0 secondary" />
          <input
            ref={p.searchRef}
            type="search"
            value={p.query}
            onChange={(e) => p.onQuery(e.target.value)}
            placeholder="Search"
            aria-label="Search fonts"
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-[var(--text-secondary)] [&::-webkit-search-cancel-button]:opacity-60"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                p.onQuery("");
                e.currentTarget.blur();
              }
            }}
          />
        </label>
      </div>
    </header>
  );
}
