import type { CSSProperties } from "react";
import type { Font } from "../types/font";
import { useFontFamily } from "../lib/fontLoader";

interface FontSampleProps {
  font: Font | undefined;
  text: string;
  enabled: boolean;
  className?: string;
  style?: CSSProperties;
}

/** Renders `text` in one specific face, fading in once the face is loaded. */
export function FontSample({ font, text, enabled, className = "", style }: FontSampleProps) {
  const { fontFamily, state } = useFontFamily(font, enabled);
  return (
    <span
      className={`sample ${className}`}
      data-state={state === "failed" ? "ready" : state}
      style={{ fontFamily, ...style }}
    >
      {text}
    </span>
  );
}
