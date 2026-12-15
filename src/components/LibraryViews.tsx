import { useState, type MouseEvent } from "react";
import type { Family } from "../lib/families";
import { fontKind, previewTextFor, sourceLabel, stylesLabel } from "../lib/families";
import { FONT_DRAG_TYPE } from "../lib/sections";
import { useInView } from "../hooks/useInView";
import { FontSample } from "./FontSample";
import { IconChevronLeft, IconChevronRight, IconLock } from "./Icons";
import { Switch } from "./Switch";

export interface LibraryViewProps {
  families: Family[];
  selected: Set<string>;
  size: number;
  previewText: string;
  onItemClick: (key: string, e: MouseEvent) => void;
  onItemDoubleClick: (key: string) => void;
  onItemContextMenu: (key: string, e: MouseEvent) => void;
  onToggle: (family: Family) => void;
  dragIds: (key: string) => string[];
}

function itemHandlers(p: LibraryViewProps, family: Family) {
  return {
    "data-family-key": family.key,
    onClick: (e: MouseEvent) => {
      e.stopPropagation();
      p.onItemClick(family.key, e);
    },
    onDoubleClick: () => p.onItemDoubleClick(family.key),
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      p.onItemContextMenu(family.key, e);
    },
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(FONT_DRAG_TYPE, JSON.stringify(p.dragIds(family.key)));
      e.dataTransfer.effectAllowed = "copy";
    },
  };
}

// ---- Grid -----------------------------------------------------------------------------

export function FontGrid(p: LibraryViewProps) {
  const tile = Math.round(88 + (p.size / 100) * 112);
  return (
    <div
      className="grid justify-items-center gap-x-2 gap-y-4 px-5"
      style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${tile + 18}px, 1fr))` }}
    >
      {p.families.map((family) => (
        <FontTile
          key={family.key}
          family={family}
          tile={tile}
          selected={p.selected.has(family.key)}
          handlers={itemHandlers(p, family)}
        />
      ))}
    </div>
  );
}

function FontTile({
  family,
  tile,
  selected,
  handlers,
}: {
  family: Family;
  tile: number;
  selected: boolean;
  handlers: ReturnType<typeof itemHandlers>;
}) {
  const [ref, inView] = useInView<HTMLDivElement>();
  const [faceIndex, setFaceIndex] = useState<number | null>(null);
  const font = faceIndex === null ? family.rep : family.fonts[faceIndex];
  const current = family.fonts.indexOf(font);
  const step = (delta: number) => (e: MouseEvent) => {
    e.stopPropagation();
    const n = family.fonts.length;
    setFaceIndex((current + delta + n) % n);
  };

  return (
    <div
      ref={ref}
      className="tile-wrap cv-auto flex flex-col items-center gap-1.5"
      style={{ width: tile + 12, containIntrinsicSize: `${tile + 12}px ${tile + 28}px` }}
      data-selected={selected}
      data-inactive={family.status === "inactive"}
      aria-selected={selected}
      role="option"
      title={`${family.name} — ${stylesLabel(family.fonts.length)}`}
      {...handlers}
    >
      <div className="tile" style={{ width: tile, height: tile }}>
        <FontSample
          font={font}
          text={font.sample_text || "Aa"}
          enabled={inView}
          className="tile-sample -mt-3 max-w-full overflow-hidden whitespace-nowrap px-2 leading-none"
          style={{ fontSize: Math.round(tile * 0.4) }}
        />
        {family.isProtected && (
          <IconLock size={11} className="absolute right-2.5 top-2.5 tertiary" />
        )}
        {family.status === "partial" && (
          <span
            className="absolute left-2.5 top-2.5 h-1.5 w-1.5 rounded-full bg-amber-400"
            title={`${family.activeCount} of ${family.fonts.length} styles active`}
          />
        )}
        <div className="tile-caption absolute inset-x-0 bottom-2 text-center text-[11px] secondary">
          {stylesLabel(family.fonts.length)}
        </div>
        <div className="tile-controls absolute inset-x-1.5 bottom-1.5 flex items-center justify-between text-[11px] secondary">
          {family.fonts.length > 1 ? (
            <button
              className="rounded-full p-0.5 hover:bg-[var(--hover)]"
              onClick={step(-1)}
              aria-label="Previous style"
            >
              <IconChevronLeft size={12} />
            </button>
          ) : (
            <span />
          )}
          <span className="min-w-0 truncate px-1">{font.style}</span>
          {family.fonts.length > 1 ? (
            <button
              className="rounded-full p-0.5 hover:bg-[var(--hover)]"
              onClick={step(1)}
              aria-label="Next style"
            >
              <IconChevronRight size={12} />
            </button>
          ) : (
            <span />
          )}
        </div>
      </div>
      <div className="tile-name">{family.name}</div>
    </div>
  );
}

// ---- Sample strips ----------------------------------------------------------------------

export function FontStrips(p: LibraryViewProps) {
  const fontSize = Math.round(20 + (p.size / 100) * 76);
  return (
    <div className="px-3">
      {p.families.map((family) => (
        <FontStrip
          key={family.key}
          family={family}
          fontSize={fontSize}
          text={p.previewText}
          selected={p.selected.has(family.key)}
          onToggle={() => p.onToggle(family)}
          handlers={itemHandlers(p, family)}
        />
      ))}
    </div>
  );
}

function FontStrip({
  family,
  fontSize,
  text,
  selected,
  onToggle,
  handlers,
}: {
  family: Family;
  fontSize: number;
  text: string;
  selected: boolean;
  onToggle: () => void;
  handlers: ReturnType<typeof itemHandlers>;
}) {
  const [ref, inView] = useInView<HTMLDivElement>();
  return (
    <div
      ref={ref}
      className="cv-auto group rounded-xl px-4 py-3 hover:bg-[var(--hover)] data-[selected=true]:bg-[var(--accent-soft)]"
      style={{ containIntrinsicSize: `auto ${fontSize * 1.4 + 40}px` }}
      data-selected={selected}
      aria-selected={selected}
      role="option"
      {...handlers}
    >
      <div className="flex items-center gap-2 text-[12px]">
        <span className="font-semibold">{family.name}</span>
        <span className="secondary">
          {stylesLabel(family.fonts.length)}
          {family.isVariable && " · Variable"}
        </span>
        {family.isProtected && <IconLock size={10} className="tertiary" />}
        <span className="flex-1" />
        <Switch
          value={family.status === "active" ? true : family.status === "inactive" ? false : "mixed"}
          disabled={family.isProtected}
          onChange={onToggle}
          label={`Activate ${family.name}`}
        />
      </div>
      <div
        className={`mt-1 overflow-hidden text-ellipsis whitespace-nowrap leading-[1.25] ${
          family.status === "inactive" ? "opacity-35" : ""
        }`}
      >
        <FontSample
          font={family.rep}
          text={previewTextFor(family.rep, text || family.name)}
          enabled={inView}
          style={{ fontSize }}
        />
      </div>
    </div>
  );
}

// ---- List ---------------------------------------------------------------------------------

export function FontList(p: LibraryViewProps) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggleExpand = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="px-5" role="listbox" aria-multiselectable>
      <div className="sticky top-[64px] z-10 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-[64px] before:bg-[var(--content-bg)] before:content-[''] grid grid-cols-[22px_minmax(0,2.2fr)_70px_minmax(0,1.2fr)_110px_60px] items-center gap-3 border-b border-[var(--separator)] bg-[var(--content-bg)] px-2 py-1.5 text-[11px] font-semibold secondary">
        <span />
        <span>Name</span>
        <span>Styles</span>
        <span>Kind</span>
        <span>Source</span>
        <span className="text-right">Active</span>
      </div>
      {p.families.map((family, i) => (
        <ListRow
          key={family.key}
          family={family}
          striped={i % 2 === 1}
          selected={p.selected.has(family.key)}
          expanded={expanded.has(family.key)}
          onExpand={() => toggleExpand(family.key)}
          onToggle={() => p.onToggle(family)}
          handlers={itemHandlers(p, family)}
        />
      ))}
    </div>
  );
}

function ListRow({
  family,
  striped,
  selected,
  expanded,
  onExpand,
  onToggle,
  handlers,
}: {
  family: Family;
  striped: boolean;
  selected: boolean;
  expanded: boolean;
  onExpand: () => void;
  onToggle: () => void;
  handlers: ReturnType<typeof itemHandlers>;
}) {
  const [ref, inView] = useInView<HTMLDivElement>();
  const inactive = family.status === "inactive";
  return (
    <div ref={ref} className="cv-auto" style={{ containIntrinsicSize: "auto 30px" }}>
      <div
        className="row grid h-[30px] grid-cols-[22px_minmax(0,2.2fr)_70px_minmax(0,1.2fr)_110px_60px] items-center gap-3 rounded-md px-2 text-[13px]"
        style={{ background: striped ? "var(--row-alt)" : undefined }}
        data-selected={selected}
        aria-selected={selected}
        role="option"
        {...handlers}
      >
        <button
          className="flex h-5 w-5 items-center justify-center rounded secondary hover:bg-[var(--hover)]"
          onClick={(e) => {
            e.stopPropagation();
            onExpand();
          }}
          aria-label={expanded ? "Collapse" : "Expand"}
          aria-expanded={expanded}
        >
          <IconChevronRight
            size={11}
            style={{ transform: expanded ? "rotate(90deg)" : undefined, transition: "transform 120ms" }}
          />
        </button>
        <span className={`flex min-w-0 items-center gap-2 ${inactive ? "secondary" : ""}`}>
          <FontSample
            font={family.rep}
            text={family.rep.sample_text || "Aa"}
            enabled={inView}
            className={`w-8 shrink-0 text-center text-[15px] ${inactive ? "opacity-40" : ""}`}
          />
          <span className="truncate">{family.name}</span>
          {family.isProtected && <IconLock size={10} className="shrink-0 tertiary" />}
        </span>
        <span className="secondary tabular-nums">{family.fonts.length}</span>
        <span className="truncate secondary">{fontKind(family.rep)}</span>
        <span className="truncate secondary">
          {family.sources.map(sourceLabel).join(", ")}
        </span>
        <span className="flex justify-end">
          <Switch
            value={family.status === "active" ? true : inactive ? false : "mixed"}
            disabled={family.isProtected}
            onChange={onToggle}
            label={`Activate ${family.name}`}
          />
        </span>
      </div>
      {expanded &&
        family.fonts.map((font) => (
          <div
            key={font.id}
            className="grid h-[28px] grid-cols-[22px_minmax(0,2.2fr)_70px_minmax(0,1.2fr)_110px_60px] items-center gap-3 px-2 text-[12px]"
          >
            <span />
            <span className={`truncate pl-10 ${font.is_active ? "" : "secondary"}`}>
              <FontSample font={font} text={font.style} enabled={inView} />
            </span>
            <span className="secondary tabular-nums">{font.weight}</span>
            <span className="truncate secondary">{font.postscript_name ?? ""}</span>
            <span className="secondary">{font.is_active ? "Active" : "Inactive"}</span>
            <span />
          </div>
        ))}
    </div>
  );
}
