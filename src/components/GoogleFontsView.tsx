import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { GoogleFontEntry } from "../types/font";
import { GOOGLE_CATEGORIES, googleSample, useGoogleFont } from "../lib/googleFonts";
import { stylesLabel } from "../lib/families";
import { useInView } from "../hooks/useInView";
import type { ViewMode } from "./Toolbar";
import { IconCheck, IconDownload } from "./Icons";

export type GoogleSort = "popular" | "trending" | "newest" | "name";

export interface GoogleFilters {
  category: string; // "" = all
  subset: string; // "" = any
  sort: GoogleSort;
  variableOnly: boolean;
}

interface GoogleFontsViewProps {
  entries: GoogleFontEntry[];
  totalCount: number;
  subsets: [string, number][];
  filters: GoogleFilters;
  onFilters: (f: GoogleFilters) => void;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  selected: string | null;
  onSelect: (family: string) => void;
  onOpen: (family: string) => void;
  onContextMenu: (entry: GoogleFontEntry) => void;
  installing: Set<string>;
  onInstall: (family: string) => void;
  viewMode: ViewMode;
  size: number;
  previewText: string;
}

function subsetLabel(subset: string): string {
  return subset
    .split("-")
    .map((w) => (w === "ext" ? "Extended" : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

/** Families rendered per page; more are appended as the user scrolls. */
const PAGE_SIZE = 120;

export function GoogleFontsView(props: GoogleFontsViewProps) {
  const set = (patch: Partial<GoogleFilters>) => props.onFilters({ ...props.filters, ...patch });
  // Rendering all ~2,000 families at once makes the first paint and every filter change
  // slow, so render progressively and reset when the result set changes.
  const [limit, setLimit] = useState(PAGE_SIZE);
  useEffect(() => setLimit(PAGE_SIZE), [props.entries]);
  const p = { ...props, entries: props.entries.slice(0, limit) };
  const hasMore = limit < props.entries.length;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5 px-5 pb-4">
        <button className="pill" data-on={p.filters.category === ""} onClick={() => set({ category: "" })}>
          All
        </button>
        {GOOGLE_CATEGORIES.map((c) => (
          <button
            key={c}
            className="pill"
            data-on={p.filters.category === c}
            onClick={() => set({ category: p.filters.category === c ? "" : c })}
          >
            {c}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-[var(--separator)]" />
        <button
          className="pill"
          data-on={p.filters.variableOnly}
          onClick={() => set({ variableOnly: !p.filters.variableOnly })}
        >
          Variable
        </button>
        <select
          className="select"
          value={p.filters.subset}
          onChange={(e) => set({ subset: e.target.value })}
          aria-label="Language support"
        >
          <option value="">Any language</option>
          {p.subsets.map(([s, n]) => (
            <option key={s} value={s}>
              {subsetLabel(s)} ({n})
            </option>
          ))}
        </select>
        <select
          className="select"
          value={p.filters.sort}
          onChange={(e) => set({ sort: e.target.value as GoogleSort })}
          aria-label="Sort"
        >
          <option value="popular">Most popular</option>
          <option value="trending">Trending</option>
          <option value="newest">Newest</option>
          <option value="name">Name</option>
        </select>
        <span className="ml-auto text-[11px] secondary">
          {props.entries.length === p.totalCount
            ? `${p.totalCount.toLocaleString()} families`
            : `${props.entries.length.toLocaleString()} of ${p.totalCount.toLocaleString()}`}
        </span>
      </div>

      {p.error && p.totalCount === 0 ? (
        <div className="flex flex-col items-center gap-3 py-24 text-center">
          <div className="text-[15px] font-semibold">Couldn’t load Google Fonts</div>
          <div className="max-w-sm text-[12px] secondary">{p.error}</div>
          <button className="push-button primary" onClick={p.onRetry}>
            Try Again
          </button>
        </div>
      ) : p.loading && p.totalCount === 0 ? (
        <div className="flex items-center justify-center gap-2 py-24 secondary">
          <span className="spinner" /> Loading the Google Fonts catalog…
        </div>
      ) : p.entries.length === 0 ? (
        <div className="py-24 text-center secondary">No Google Fonts match these filters.</div>
      ) : p.viewMode === "grid" ? (
        <GoogleGrid {...p} />
      ) : p.viewMode === "strips" ? (
        <div className="px-3">
          {p.entries.map((e) => (
            <GoogleStrip key={e.family} entry={e} {...rowProps(p, e)} />
          ))}
        </div>
      ) : (
        <GoogleTable {...p} />
      )}
      {hasMore && <LoadMore onVisible={() => setLimit((l) => l + PAGE_SIZE)} deps={limit} />}
    </div>
  );
}

/** Sentinel that asks for more items while it is near the viewport. */
function LoadMore({ onVisible, deps }: { onVisible: () => void; deps: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Re-created after each page so it fires again if the sentinel is still visible.
    const observer = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && onVisible(),
      { rootMargin: "800px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={ref} className="h-px" aria-hidden />;
}

function rowProps(p: GoogleFontsViewProps, entry: GoogleFontEntry) {
  return {
    selected: p.selected === entry.family,
    installing: p.installing.has(entry.family),
    onInstall: () => p.onInstall(entry.family),
    size: p.size,
    previewText: p.previewText,
    handlers: {
      "data-family-key": entry.family,
      onClick: (e: MouseEvent) => {
        e.stopPropagation();
        p.onSelect(entry.family);
      },
      onDoubleClick: () => p.onOpen(entry.family),
      onContextMenu: (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        p.onSelect(entry.family);
        p.onContextMenu(entry);
      },
    },
  };
}

type RowProps = ReturnType<typeof rowProps> & { entry: GoogleFontEntry };

function InstallButton({
  entry,
  installing,
  onInstall,
  compact,
}: {
  entry: GoogleFontEntry;
  installing: boolean;
  onInstall: () => void;
  compact?: boolean;
}) {
  if (entry.is_installed) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#30a14e] dark:text-[#32d74b]">
        <IconCheck size={13} /> {compact ? "" : "Installed"}
      </span>
    );
  }
  return (
    <button
      className={`push-button ${compact ? "!h-7 !w-7 !p-0" : ""}`}
      disabled={installing}
      onClick={(e) => {
        e.stopPropagation();
        onInstall();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      title={entry.in_library ? "A font with this name is already in your library" : "Install"}
      aria-label={`Install ${entry.family}`}
    >
      {installing ? <span className="spinner" /> : <IconDownload size={13} />}
      {!compact && (installing ? "Installing…" : "Install")}
    </button>
  );
}

function GoogleGrid(p: GoogleFontsViewProps) {
  const tile = Math.round(88 + (p.size / 100) * 112);
  return (
    <div
      className="grid justify-items-center gap-x-2 gap-y-4 px-5"
      style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${tile + 18}px, 1fr))` }}
    >
      {p.entries.map((e) => (
        <GoogleTile key={e.family} entry={e} tile={tile} {...rowProps(p, e)} />
      ))}
    </div>
  );
}

function GoogleTile({ entry, tile, selected, installing, onInstall, handlers }: RowProps & { tile: number }) {
  const [ref, inView] = useInView<HTMLDivElement>();
  const sample = googleSample(entry);
  const { state, fontFamily } = useGoogleFont(entry, inView, { mode: "subset", text: sample });
  const variants = entry.axes.length > 0 ? "Variable" : stylesLabel(entry.variants.length);
  return (
    <div
      ref={ref}
      className="tile-wrap cv-auto flex flex-col items-center gap-1.5"
      style={{ width: tile + 12, containIntrinsicSize: `${tile + 12}px ${tile + 28}px` }}
      data-selected={selected}
      aria-selected={selected}
      role="option"
      title={`${entry.family} — ${entry.category}`}
      {...handlers}
    >
      <div className="tile" style={{ width: tile, height: tile }}>
        <span
          className="sample tile-sample -mt-3 leading-none"
          data-state={state === "idle" ? "loading" : "ready"}
          style={{
            fontFamily,
            fontSize: Math.round(tile * 0.4),
          }}
        >
          {sample}
        </span>
        <div className="absolute right-2 top-2">
          {entry.is_installed ? (
            <InstallButton entry={entry} installing={installing} onInstall={onInstall} compact />
          ) : (
            <div className="tile-controls">
              <InstallButton entry={entry} installing={installing} onInstall={onInstall} compact />
            </div>
          )}
        </div>
        <div className="absolute inset-x-0 bottom-2 text-center text-[11px] secondary">{variants}</div>
      </div>
      <div className="tile-name">{entry.family}</div>
    </div>
  );
}

function GoogleStrip({ entry, selected, installing, onInstall, size, previewText, handlers }: RowProps) {
  const [ref, inView] = useInView<HTMLDivElement>();
  // Full font (not a text subset) so typing new preview text never refetches.
  const { state, fontFamily } = useGoogleFont(entry, inView, { mode: "full" });
  const fontSize = Math.round(20 + (size / 100) * 76);
  return (
    <div
      ref={ref}
      className="cv-auto rounded-xl px-4 py-3 hover:bg-[var(--hover)] data-[selected=true]:bg-[var(--accent-soft)]"
      style={{ containIntrinsicSize: `auto ${fontSize * 1.4 + 40}px` }}
      data-selected={selected}
      aria-selected={selected}
      role="option"
      {...handlers}
    >
      <div className="flex items-center gap-2 text-[12px]">
        <span className="font-semibold">{entry.family}</span>
        <span className="secondary">
          {entry.category} · {entry.axes.length ? "Variable" : stylesLabel(entry.variants.length)}
          {entry.designers.length > 0 && ` · ${entry.designers.join(", ")}`}
        </span>
        <span className="flex-1" />
        <InstallButton entry={entry} installing={installing} onInstall={onInstall} />
      </div>
      <div className="mt-1 overflow-hidden text-ellipsis whitespace-nowrap leading-[1.25]">
        <span
          className="sample"
          data-state={state === "idle" ? "loading" : "ready"}
          style={{ fontFamily, fontSize }}
        >
          {googleSample(entry) === "Aa" ? previewText || entry.family : googleSample(entry)}
        </span>
      </div>
    </div>
  );
}

function GoogleTable(p: GoogleFontsViewProps) {
  return (
    <div className="px-5">
      <div className="sticky top-[64px] z-10 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-[64px] before:bg-[var(--content-bg)] before:content-[''] grid grid-cols-[minmax(0,2fr)_110px_80px_minmax(0,1.5fr)_96px] items-center gap-3 border-b border-[var(--separator)] bg-[var(--content-bg)] px-2 py-1.5 text-[11px] font-semibold secondary">
        <span>Name</span>
        <span>Category</span>
        <span>Styles</span>
        <span>Languages</span>
        <span className="text-right">Status</span>
      </div>
      {p.entries.map((e, i) => (
        <GoogleRow key={e.family} entry={e} striped={i % 2 === 1} {...rowProps(p, e)} />
      ))}
    </div>
  );
}

function GoogleRow({ entry, striped, selected, installing, onInstall, handlers }: RowProps & { striped: boolean }) {
  const [ref, inView] = useInView<HTMLDivElement>();
  const sample = googleSample(entry);
  const { state, fontFamily } = useGoogleFont(entry, inView, { mode: "subset", text: sample });
  return (
    <div
      ref={ref}
      className="row cv-auto grid h-[30px] grid-cols-[minmax(0,2fr)_110px_80px_minmax(0,1.5fr)_96px] items-center gap-3 rounded-md px-2 text-[13px]"
      style={{ background: striped ? "var(--row-alt)" : undefined, containIntrinsicSize: "auto 30px" }}
      data-selected={selected}
      aria-selected={selected}
      role="option"
      {...handlers}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span
          className="sample w-8 shrink-0 text-center text-[15px]"
          data-state={state === "idle" ? "loading" : "ready"}
          style={{ fontFamily }}
        >
          {sample}
        </span>
        <span className="truncate">{entry.family}</span>
      </span>
      <span className="truncate secondary">{entry.category}</span>
      <span className="secondary">{entry.axes.length ? "Variable" : entry.variants.length}</span>
      <span className="truncate secondary">{entry.subsets.map(subsetLabel).join(", ")}</span>
      <span className="flex justify-end">
        <InstallButton entry={entry} installing={installing} onInstall={onInstall} />
      </span>
    </div>
  );
}
