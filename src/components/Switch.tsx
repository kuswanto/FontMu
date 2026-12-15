interface SwitchProps {
  value: boolean | "mixed";
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}

/** macOS-style toggle switch. "mixed" means some styles in a family are active. */
export function Switch({ value, onChange, disabled, label }: SwitchProps) {
  return (
    <button
      role="switch"
      aria-checked={value === "mixed" ? "mixed" : value}
      aria-label={label}
      className="switch"
      data-on={String(value)}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onChange(value !== true);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  );
}
