// Small SF Symbols–style icons drawn as inline SVG (stroke = currentColor).

import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 16, children, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.35}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...rest}
    >
      {children}
    </svg>
  );
}

export const IconGrid = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2" y="2" width="5" height="5" rx="1.3" />
    <rect x="9" y="2" width="5" height="5" rx="1.3" />
    <rect x="2" y="9" width="5" height="5" rx="1.3" />
    <rect x="9" y="9" width="5" height="5" rx="1.3" />
  </Svg>
);

export const IconStrips = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2" y="2.5" width="12" height="4.5" rx="1.3" />
    <rect x="2" y="9" width="12" height="4.5" rx="1.3" />
  </Svg>
);

export const IconList = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="2.8" cy="4" r=".6" fill="currentColor" />
    <circle cx="2.8" cy="8" r=".6" fill="currentColor" />
    <circle cx="2.8" cy="12" r=".6" fill="currentColor" />
    <path d="M5.5 4h8M5.5 8h8M5.5 12h8" />
  </Svg>
);

export const IconFilter = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2 4.5h12M4.25 8h7.5M6.5 11.5h3" />
  </Svg>
);

export const IconInfo = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="6.3" />
    <path d="M8 7.2v4" />
    <circle cx="8" cy="4.9" r=".5" fill="currentColor" />
  </Svg>
);

export const IconSearch = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="m10.4 10.4 3.4 3.4" />
  </Svg>
);

export const IconSidebar = (p: IconProps) => (
  <Svg {...p}>
    <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2.2" />
    <path d="M6 2.75v10.5" />
    <path d="M3.4 5.3h1M3.4 7.2h1" />
  </Svg>
);

export const IconPerson = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="6.3" />
    <circle cx="8" cy="6.6" r="2.1" />
    <path d="M4.2 12.4c.9-1.5 2.2-2.2 3.8-2.2s2.9.7 3.8 2.2" />
  </Svg>
);

export const IconGlobe = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="6.3" />
    <path d="M1.7 8h12.6M8 1.7c1.8 1.8 2.6 3.9 2.6 6.3S9.8 12.5 8 14.3C6.2 12.5 5.4 10.4 5.4 8S6.2 3.5 8 1.7Z" />
  </Svg>
);

export const IconDownload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 2.5v7.5M5 7.3 8 10.3l3-3" />
    <path d="M3 11.5v1a1.5 1.5 0 0 0 1.5 1.5h7a1.5 1.5 0 0 0 1.5-1.5v-1" />
  </Svg>
);

export const IconCollection = (p: IconProps) => (
  <Svg {...p}>
    <rect x="4.5" y="4.5" width="9" height="9" rx="1.8" />
    <path d="M11.5 2.5H4.3a1.8 1.8 0 0 0-1.8 1.8v7.2" />
  </Svg>
);

export const IconGear = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="2.1" />
    <path d="M8 1.8v1.6M8 12.6v1.6M14.2 8h-1.6M3.4 8H1.8M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1M12.4 12.4l-1.1-1.1M4.7 4.7 3.6 3.6" />
    <circle cx="8" cy="8" r="4.6" />
  </Svg>
);

export const IconFolder = (p: IconProps) => (
  <Svg {...p}>
    <path d="M1.8 4.6c0-.9.7-1.6 1.6-1.6h2.7l1.5 1.6h5c.9 0 1.6.7 1.6 1.6v5.6c0 .9-.7 1.6-1.6 1.6H3.4c-.9 0-1.6-.7-1.6-1.6Z" />
    <path d="M1.8 6.6h12.4" />
  </Svg>
);

export const IconPlus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 3v10M3 8h10" />
  </Svg>
);

export const IconChevronLeft = (p: IconProps) => (
  <Svg {...p}>
    <path d="m9.8 3.5-4.5 4.5 4.5 4.5" />
  </Svg>
);

export const IconChevronRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="m6.2 3.5 4.5 4.5-4.5 4.5" />
  </Svg>
);

export const IconLock = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3.5" y="7" width="9" height="7" rx="1.6" fill="currentColor" stroke="none" />
    <path d="M5.3 7V5.2a2.7 2.7 0 0 1 5.4 0V7" />
  </Svg>
);

export const IconCheck = (p: IconProps) => (
  <Svg {...p}>
    <path d="m3.5 8.4 2.9 2.9 6.1-6.6" />
  </Svg>
);

export const IconRefresh = (p: IconProps) => (
  <Svg {...p}>
    <path d="M13.2 7.3A5.3 5.3 0 0 0 3.5 4.9M2.8 8.7a5.3 5.3 0 0 0 9.7 2.4" />
    <path d="M3.3 2.4v2.8h2.8M12.7 13.6v-2.8H9.9" />
  </Svg>
);

export const IconExternal = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5" />
    <path d="M12 9.5v2.7c0 .7-.6 1.3-1.3 1.3H3.8c-.7 0-1.3-.6-1.3-1.3V5.3c0-.7.6-1.3 1.3-1.3h2.7" />
  </Svg>
);

export const IconTextSmall = (p: IconProps) => (
  <svg width={p.size ?? 10} height={p.size ?? 10} viewBox="0 0 10 10" aria-hidden>
    <text x="5" y="8.5" textAnchor="middle" fontSize="9" fill="currentColor" fontFamily="-apple-system">
      A
    </text>
  </svg>
);

export const IconTextLarge = (p: IconProps) => (
  <svg width={p.size ?? 14} height={p.size ?? 14} viewBox="0 0 14 14" aria-hidden>
    <text x="7" y="12" textAnchor="middle" fontSize="13" fill="currentColor" fontFamily="-apple-system">
      A
    </text>
  </svg>
);

export const IconChevronDown = (p: IconProps) => (
  <Svg {...p}>
    <path d="m4 6 4 4 4-4" />
  </Svg>
);

export const IconSlider = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2 5h12M2 11h12" />
    <circle cx="5.5" cy="5" r="1.7" fill="var(--icon-fill, transparent)" />
    <circle cx="10.5" cy="11" r="1.7" fill="var(--icon-fill, transparent)" />
  </Svg>
);
