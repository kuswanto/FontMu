import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Axis, Font, GoogleFontEntry } from "../types/font";
import type { Family } from "../lib/families";
import { SCRIPT_NAMES, formatBytes, fontKind, sourceLabel, stylesLabel } from "../lib/families";
import { useFontFamily } from "../lib/fontLoader";
import { googleSample, useGoogleFont } from "../lib/googleFonts";
import { FontSample } from "./FontSample";
import { IconDownload, IconExternal, IconFolder, IconLock } from "./Icons";
import { Switch } from "./Switch";

function Panel({ children }: { children: ReactNode }) {
  return (
    <aside className="inspector-panel flex h-full w-full flex-col overflow-hidden" aria-label="Font info">
      <div className="scroll-area flex-1 px-4 pb-4 pt-4">{children}</div>
    </aside>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <div className="grid grid-cols-[84px_minmax(0,1fr)] gap-2 py-[3px] text-[12px]">
      <span className="text-right secondary">{label}</span>
      <span className="min-w-0 break-words select-text">{children}</span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-4">
      <h3 className="mb-1.5 text-[11px] font-semibold secondary">{title}</h3>
      {children}
    </section>
  );
}

function AxisSliders({
  axes,
  values,
  onChange,
}: {
  axes: Axis[];
  values: Record<string, number>;
  onChange: (tag: string, value: number) => void;
}) {
  return (
    <div className="space-y-2">
      {axes.map((axis) => {
        const value = values[axis.tag] ?? axis.default_value;
        const range = axis.max_value - axis.min_value || 1;
        const fill = ((value - axis.min_value) / range) * 100;
        return (
          <label key={axis.tag} className="block text-[11px]">
            <span className="flex justify-between">
              <span>{axis.name}</span>
              <span className="tabular-nums secondary">{Math.round(value * 10) / 10}</span>
            </span>
            <input
              type="range"
              className="mac-range mt-1 w-full"
              min={axis.min_value}
              max={axis.max_value}
              step={range > 20 ? 1 : 0.1}
              value={value}
              style={{ ["--fill" as string]: `${fill}%` }}
              onChange={(e) => onChange(axis.tag, Number(e.target.value))}
            />
          </label>
        );
      })}
    </div>
  );
}

function variationSettings(values: Record<string, number>): string | undefined {
  const parts = Object.entries(values).map(([tag, v]) => `"${tag}" ${v}`);
  return parts.length ? parts.join(", ") : undefined;
}

// ---- Library family -------------------------------------------------------------------

interface FontInspectorProps {
  family: Family;
  previewText: string;
  onPreviewText: (text: string) => void;
  onToggle: (family: Family) => void;
  onReveal: (font: Font) => void;
  collectionNames: string[];
}

export function FontInspector({
  family,
  previewText,
  onPreviewText,
  onToggle,
  onReveal,
  collectionNames,
}: FontInspectorProps) {
  const [faceId, setFaceId] = useState(family.rep.id);
  const [axisValues, setAxisValues] = useState<Record<string, number>>({});
  useEffect(() => {
    setFaceId(family.rep.id);
  }, [family.key, family.rep.id]);
  const font = family.fonts.find((f) => f.id === faceId) ?? family.rep;
  useEffect(() => setAxisValues({}), [font.id]);

  const { fontFamily, state } = useFontFamily(font, true);
  const switchValue =
    family.status === "active" ? true : family.status === "inactive" ? false : ("mixed" as const);

  return (
    <Panel>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[17px] font-bold select-text">{family.name}</h2>
          <div className="text-[11px] secondary">
            {stylesLabel(family.fonts.length)} · {family.sources.map(sourceLabel).join(", ")}
          </div>
        </div>
        {family.isProtected ? (
          <span className="mt-1 inline-flex items-center gap-1 text-[11px] secondary" title="System fonts can’t be deactivated">
            <IconLock size={11} /> System
          </span>
        ) : (
          <div className="mt-1 flex items-center gap-2 text-[11px] secondary">
            {family.status === "partial"
              ? `${family.activeCount}/${family.fonts.length}`
              : family.status === "active"
                ? "Active"
                : "Inactive"}
            <Switch value={switchValue} onChange={() => onToggle(family)} label={`Activate ${family.name}`} />
          </div>
        )}
      </div>

      <textarea
        value={previewText}
        placeholder={font.sample_text}
        onChange={(e) => onPreviewText(e.target.value)}
        spellCheck={false}
        rows={3}
        aria-label="Preview text"
        className="sample mt-3 w-full resize-none rounded-xl bg-[var(--tile-bg)] p-3 leading-[1.2] outline-none focus:ring-2 focus:ring-[var(--accent-soft)]"
        data-state={state === "failed" ? "ready" : state}
        style={{
          fontFamily,
          fontSize: 30,
          fontVariationSettings: variationSettings(axisValues),
          opacity: font.is_active ? undefined : 0.75,
        }}
      />

      {font.axes.length > 0 && (
        <Section title="Variable Axes">
          <AxisSliders
            axes={font.axes}
            values={axisValues}
            onChange={(tag, v) => setAxisValues((prev) => ({ ...prev, [tag]: v }))}
          />
        </Section>
      )}

      <Section title="Styles">
        <div className="-mx-1 max-h-[220px] overflow-y-auto">
          {family.fonts.map((f) => (
            <button
              key={f.id}
              className="row flex h-[26px] w-full items-center gap-2 rounded-md px-1.5 text-left text-[13px] hover:bg-[var(--hover)]"
              data-selected={f.id === font.id}
              onClick={() => setFaceId(f.id)}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${f.is_active ? "bg-[#30d158]" : "bg-[var(--switch-off)]"}`}
                title={f.is_active ? "Active" : "Inactive"}
              />
              <FontSample font={f} text={f.style} enabled className="min-w-0 flex-1 truncate" />
              <span className="secondary text-[11px] tabular-nums">{f.weight}</span>
            </button>
          ))}
        </div>
      </Section>

      <Section title="Info">
        <Row label="Style">{font.style}</Row>
        <Row label="Full name">{font.full_name}</Row>
        <Row label="PostScript">{font.postscript_name}</Row>
        <Row label="Kind">{fontKind(font)}</Row>
        <Row label="Version">{font.version?.replace(/^Version\s*/i, "")}</Row>
        <Row label="Designer">{font.designer}</Row>
        <Row label="Glyphs">{font.glyph_count ? font.glyph_count.toLocaleString() : null}</Row>
        <Row label="Fixed width">{font.is_monospaced ? "Yes" : null}</Row>
        <Row label="Languages">
          {font.scripts.length ? font.scripts.map((s) => SCRIPT_NAMES[s] ?? s).join(", ") : null}
        </Row>
        <Row label="Collections">{collectionNames.length ? collectionNames.join(", ") : null}</Row>
        <Row label="Size">{font.file_size ? formatBytes(font.file_size) : null}</Row>
        <Row label="Location">
          <span className="block truncate text-[11px] secondary" title={font.path}>
            {font.path}
          </span>
          <button className="push-button mt-1 !h-6" onClick={() => onReveal(font)}>
            <IconFolder size={12} /> Show in Finder
          </button>
        </Row>
      </Section>

      {font.license && (
        <Section title="License">
          <p className="max-h-[120px] overflow-y-auto whitespace-pre-wrap text-[11px] leading-snug secondary select-text">
            {font.license}
          </p>
        </Section>
      )}
    </Panel>
  );
}

// ---- Google family --------------------------------------------------------------------------

interface GoogleInspectorProps {
  entry: GoogleFontEntry;
  previewText: string;
  onPreviewText: (text: string) => void;
  installing: boolean;
  onInstall: () => void;
  onUninstall: () => void;
  onOpenWeb: () => void;
}

export function GoogleInspector({
  entry,
  previewText,
  onPreviewText,
  installing,
  onInstall,
  onUninstall,
  onOpenWeb,
}: GoogleInspectorProps) {
  const variable = entry.axes.length > 0;
  const { state, fontFamily } = useGoogleFont(entry, true, { mode: "axes" });
  const [axisValues, setAxisValues] = useState<Record<string, number>>({});
  useEffect(() => setAxisValues({}), [entry.family]);
  const sample = googleSample(entry);

  const styles = useMemo(
    () =>
      entry.variants.map((v) => {
        const italic = v.endsWith("i");
        const weight = Number(v.replace(/i$/, "")) || 400;
        return { key: v, italic, weight };
      }),
    [entry.variants],
  );

  return (
    <Panel>
      <h2 className="text-[17px] font-bold select-text">{entry.family}</h2>
      <div className="text-[11px] secondary">
        {entry.category} · {stylesLabel(entry.variants.length)}
        {variable && " · Variable"}
      </div>

      <div className="mt-3 flex gap-2">
        {entry.is_installed ? (
          <button className="push-button" onClick={onUninstall} disabled={installing}>
            {installing ? <span className="spinner" /> : null}
            {entry.installed_elsewhere ? "Turn Off" : "Remove"}
          </button>
        ) : (
          <button className="push-button primary" onClick={onInstall} disabled={installing}>
            {installing ? <span className="spinner" /> : <IconDownload size={13} />}
            {installing ? "Installing…" : "Install"}
          </button>
        )}
        <button className="push-button" onClick={onOpenWeb}>
          <IconExternal size={12} /> Google Fonts
        </button>
      </div>
      {entry.installed_elsewhere && (
        <p className="mt-2 text-[11px] secondary">
          Installed by your other FontMu app. Remove it there to delete its files.
        </p>
      )}
      {entry.in_library && !entry.is_installed && (
        <p className="mt-2 text-[11px] secondary">
          A family with this name is already in your library.
        </p>
      )}

      <textarea
        value={previewText}
        placeholder={sample}
        onChange={(e) => onPreviewText(e.target.value)}
        spellCheck={false}
        rows={3}
        aria-label="Preview text"
        className="sample mt-3 w-full resize-none rounded-xl bg-[var(--tile-bg)] p-3 leading-[1.2] outline-none focus:ring-2 focus:ring-[var(--accent-soft)]"
        data-state={state === "idle" ? "loading" : "ready"}
        style={{
          fontFamily,
          fontSize: 30,
          fontVariationSettings: variationSettings(axisValues),
        }}
      />

      {variable && (
        <Section title="Variable Axes">
          <AxisSliders
            axes={entry.axes}
            values={axisValues}
            onChange={(tag, v) => setAxisValues((prev) => ({ ...prev, [tag]: v }))}
          />
        </Section>
      )}

      <Section title="Styles">
        <div className="-mx-1 max-h-[220px] overflow-y-auto">
          {styles.map((s) => (
            <div key={s.key} className="flex h-[26px] items-center justify-between px-1.5 text-[13px]">
              <span
                style={{
                  fontFamily,
                  fontWeight: s.weight,
                  fontStyle: s.italic ? "italic" : undefined,
                }}
              >
                {weightName(s.weight)}
                {s.italic ? " Italic" : ""}
              </span>
              <span className="text-[11px] tabular-nums secondary">{s.weight}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Info">
        <Row label="Designers">{entry.designers.join(", ")}</Row>
        <Row label="Languages">{entry.subsets.join(", ")}</Row>
        <Row label="Added">{entry.date_added}</Row>
        <Row label="Updated">{entry.last_modified}</Row>
        <Row label="Popularity">{entry.popularity ? `#${entry.popularity}` : null}</Row>
        <Row label="License">Open source (OFL / Apache)</Row>
      </Section>
    </Panel>
  );
}

function weightName(weight: number): string {
  const names: Record<number, string> = {
    100: "Thin",
    200: "ExtraLight",
    300: "Light",
    400: "Regular",
    500: "Medium",
    600: "SemiBold",
    700: "Bold",
    800: "ExtraBold",
    900: "Black",
  };
  return names[weight] ?? String(weight);
}

// ---- Multiple selection / empty ------------------------------------------------------------

export function SelectionInspector({
  families,
  onActivate,
  onDeactivate,
}: {
  families: Family[];
  onActivate: () => void;
  onDeactivate: () => void;
}) {
  const fonts = families.reduce((n, f) => n + f.fonts.length, 0);
  const anyEditable = families.some((f) => !f.isProtected);
  return (
    <Panel>
      <h2 className="text-[17px] font-bold">{families.length} families selected</h2>
      <div className="text-[11px] secondary">{stylesLabel(fonts)}</div>
      <div className="mt-3 flex gap-2">
        <button className="push-button primary" onClick={onActivate} disabled={!anyEditable}>
          Activate All
        </button>
        <button className="push-button" onClick={onDeactivate} disabled={!anyEditable}>
          Deactivate All
        </button>
      </div>
      <p className="mt-3 text-[11px] secondary">
        Drag the selection onto a collection in the sidebar, or right-click for more actions.
      </p>
    </Panel>
  );
}

export function EmptyInspector() {
  return (
    <Panel>
      <div className="pt-16 text-center text-[12px] secondary">Select a font to see its details.</div>
    </Panel>
  );
}
