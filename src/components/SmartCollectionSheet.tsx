import { useEffect, useMemo, useRef, useState } from "react";
import type { Font, SmartCollection, SmartField, SmartOp, SmartRule } from "../types/font";
import { FIELD_ORDER, SMART_FIELDS, defaultRule, opLabel, smartMatches } from "../lib/smart";
import { IconPlus } from "./Icons";

interface SmartCollectionSheetProps {
  /** Existing collection to edit, or a starting point for a new one. */
  initial: Pick<SmartCollection, "name" | "match_all" | "rules"> & { id?: string };
  fonts: Font[];
  onSave: (value: { name: string; match_all: boolean; rules: SmartRule[] }) => void;
  onCancel: () => void;
}

/** Font Book–style sheet for defining a smart collection's rules, with a live match count. */
export function SmartCollectionSheet({ initial, fonts, onSave, onCancel }: SmartCollectionSheetProps) {
  const [name, setName] = useState(initial.name);
  const [matchAll, setMatchAll] = useState(initial.match_all);
  const [rules, setRules] = useState<SmartRule[]>(
    initial.rules.length ? initial.rules : [defaultRule()],
  );
  const nameRef = useRef<HTMLInputElement>(null);
  const isNew = !initial.id;

  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, []);

  const matches = useMemo(() => {
    // Rules still waiting for a value match nothing, so the count is not misleading.
    const ready = rules.filter(
      (r) => SMART_FIELDS[r.field].type === "enum" || r.value.trim() !== "",
    );
    const matched = fonts.filter((f) => smartMatches(f, { match_all: matchAll, rules: ready }));
    const families = new Set(matched.map((f) => f.family.toLowerCase()));
    const names = [...new Set(matched.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
    return { faces: matched.length, families: families.size, names };
  }, [fonts, matchAll, rules]);

  const incomplete = rules.some(
    (r) => SMART_FIELDS[r.field].type !== "enum" && r.value.trim() === "",
  );
  const canSave = name.trim() !== "" && rules.length > 0 && !incomplete;

  const update = (index: number, patch: Partial<SmartRule>) =>
    setRules((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  const changeField = (index: number, field: SmartField) =>
    setRules((prev) => prev.map((r, i) => (i === index ? defaultRule(field) : r)));

  const save = () => {
    if (canSave) onSave({ name: name.trim(), match_all: matchAll, rules });
  };

  return (
    <div
      className="sheet-backdrop fixed inset-0 z-40 flex items-start justify-center pt-[60px]"
      onMouseDown={(e) => e.target === e.currentTarget && onCancel()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onCancel();
        if (e.key === "Enter" && (e.metaKey || (e.target as HTMLElement).tagName === "INPUT")) {
          e.preventDefault();
          save();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="smart-sheet-title"
        className="sheet flex max-h-[calc(100%-84px)] w-[min(640px,calc(100%-48px))] flex-col overflow-hidden rounded-[20px]"
      >
        <div className="px-6 pt-5">
          <h2 id="smart-sheet-title" className="text-[15px] font-bold">
            {isNew ? "New Smart Collection" : "Edit Smart Collection"}
          </h2>
          <label className="mt-4 flex items-center gap-3 text-[13px]">
            <span className="w-24 shrink-0 text-right secondary">Name</span>
            <input
              ref={nameRef}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="field flex-1"
              aria-label="Smart collection name"
            />
          </label>
          <div className="mt-4 flex items-center gap-2 text-[13px]">
            <span>Match</span>
            <select
              className="select"
              value={matchAll ? "all" : "any"}
              onChange={(e) => setMatchAll(e.target.value === "all")}
              aria-label="Match all or any rules"
            >
              <option value="all">all</option>
              <option value="any">any</option>
            </select>
            <span>of the following conditions:</span>
          </div>
        </div>

        <div className="scroll-area mt-3 min-h-0 px-6">
          <div className="rounded-xl bg-[var(--tile-bg)] p-2">
            {rules.map((rule, i) => (
              <RuleRow
                key={i}
                rule={rule}
                onField={(f) => changeField(i, f)}
                onOp={(op) => update(i, { op })}
                onValue={(value) => update(i, { value })}
                onRemove={rules.length > 1 ? () => setRules((prev) => prev.filter((_, j) => j !== i)) : undefined}
                onAdd={() =>
                  setRules((prev) => [...prev.slice(0, i + 1), defaultRule(), ...prev.slice(i + 1)])
                }
              />
            ))}
          </div>
        </div>

        <div className="mt-1 border-t border-[var(--separator)] px-6 pb-5 pt-3">
          <p className="text-[12px] leading-snug secondary" aria-live="polite">
            {matches.faces === 0 ? (
              "No fonts match these conditions."
            ) : (
              <>
                Matches <strong className="text-[var(--text)]">{matches.families.toLocaleString()}</strong>{" "}
                {matches.families === 1 ? "family" : "families"} ({matches.faces.toLocaleString()}{" "}
                {matches.faces === 1 ? "style" : "styles"})
                {": "}
                <span className="tertiary">
                  {matches.names.slice(0, 6).join(", ")}
                  {matches.names.length > 6 && `, and ${matches.names.length - 6} more`}
                </span>
              </>
            )}
          </p>
          <div className="mt-3 flex justify-end gap-2">
            <button className="push-button !h-7 !px-4" onClick={onCancel}>
              Cancel
            </button>
            <button className="push-button primary !h-7 !px-4" onClick={save} disabled={!canSave}>
              {isNew ? "Create" : "Save"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function RuleRow({
  rule,
  onField,
  onOp,
  onValue,
  onRemove,
  onAdd,
}: {
  rule: SmartRule;
  onField: (f: SmartField) => void;
  onOp: (op: SmartOp) => void;
  onValue: (v: string) => void;
  onRemove?: () => void;
  onAdd: () => void;
}) {
  const def = SMART_FIELDS[rule.field];
  return (
    <div className="flex items-center gap-2 px-1 py-1">
      <select
        className="select w-[150px] shrink-0"
        value={rule.field}
        onChange={(e) => onField(e.target.value as SmartField)}
        aria-label="Attribute"
      >
        {FIELD_ORDER.map((f) => (
          <option key={f} value={f}>
            {SMART_FIELDS[f].label}
          </option>
        ))}
      </select>
      <select
        className="select w-[150px] shrink-0"
        value={rule.op}
        onChange={(e) => onOp(e.target.value as SmartOp)}
        aria-label="Comparison"
        disabled={def.ops.length === 1}
      >
        {def.ops.map((op) => (
          <option key={op} value={op}>
            {opLabel(rule.field, op)}
          </option>
        ))}
      </select>
      {def.type === "enum" ? (
        <select
          className="select min-w-0 flex-1"
          value={rule.value}
          onChange={(e) => onValue(e.target.value)}
          aria-label="Value"
        >
          {def.options!.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      ) : (
        <input
          type={def.type === "number" ? "number" : "text"}
          value={rule.value}
          onChange={(e) => onValue(e.target.value)}
          className="field min-w-0 flex-1"
          placeholder={def.type === "number" ? "400" : "Text"}
          aria-label="Value"
        />
      )}
      <button
        className="round-button"
        onClick={onRemove}
        disabled={!onRemove}
        aria-label="Remove condition"
        title="Remove condition"
      >
        <span className="block h-[1.5px] w-2.5 rounded bg-current" />
      </button>
      <button className="round-button" onClick={onAdd} aria-label="Add condition" title="Add condition">
        <IconPlus size={12} />
      </button>
    </div>
  );
}
