"use client";

import type { EntityType } from "@/lib/cinejaal/types";

/** The four entity marks, matching exactly what the canvas draws. */
export function EntityMark({ type, size = 10, color }: { type: EntityType; size?: number; color?: string }) {
  const fill = color ?? (
    type === "movie" ? "var(--accent)"
      : type === "production-house" ? "var(--accent-2)"
        : type === "franchise" ? "var(--accent-3)"
          : "var(--ink)"
  );
  const half = size / 2;
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" className="toggle-mark" aria-hidden="true" style={{ width: size, height: size }}>
      {type === "movie" && <circle cx="5" cy="5" r="4" fill={fill} />}
      {type === "person" && (
        <>
          <circle cx="5" cy="5" r="3.4" fill="none" stroke={fill} strokeWidth="1.6" />
          <circle cx="5" cy="5" r="1" fill={fill} />
        </>
      )}
      {type === "production-house" && <rect x="1.2" y="1.2" width="7.6" height="7.6" fill={fill} />}
      {type === "franchise" && <path d="M5 0.6 9.4 5 5 9.4 0.6 5Z" fill={fill} />}
      <desc>{`${type} mark at ${half * 2}px`}</desc>
    </svg>
  );
}

export function Chevron({ dir = "right", size = 12 }: { dir?: "right" | "left" | "down"; size?: number }) {
  const rotate = dir === "left" ? 180 : dir === "down" ? 90 : 0;
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true" style={{ transform: `rotate(${rotate}deg)` }}>
      <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function Close({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" aria-hidden="true">
      <path d="M2 2l10 10M12 2L2 12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function SearchIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="6" cy="6" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M9.2 9.2 12.5 12.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function FilterIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" aria-hidden="true">
      <path d="M1.5 3h11M3.5 7h7M5.5 11h3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function InfoIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="5.6" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M7 6.2v4M7 4.1v.9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function SwapIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" aria-hidden="true">
      <path d="M2 5h9l-2.4-2.4M12 9H3l2.4 2.4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
