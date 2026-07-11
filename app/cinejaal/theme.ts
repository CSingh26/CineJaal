import type { CSSProperties } from "react";

export interface EraTheme {
  key: string;
  label: string;
  mood: string;
  start: number;
  bg: string;
  panel: string;
  ink: string;
  accent: string;
  secondary: string;
  trace: string;
}

export const ERA_THEMES: EraTheme[] = [
  {
    key: "1970s",
    label: "Vintage grit",
    mood: "Raw · analogue · rebellious",
    start: 1970,
    bg: "#211712",
    panel: "#33251C",
    ink: "#F3E6C6",
    accent: "#D4672D",
    secondary: "#D0A328",
    trace: "#B8443C",
  },
  {
    key: "1980s",
    label: "Masala energy",
    mood: "Bold · theatrical · electric",
    start: 1980,
    bg: "#130F16",
    panel: "#28142F",
    ink: "#FFF0CE",
    accent: "#E93491",
    secondary: "#2F7DF4",
    trace: "#E2B445",
  },
  {
    key: "1990s",
    label: "Romantic Bollywood",
    mood: "Lush · dreamy · sentimental",
    start: 1990,
    bg: "#2E1420",
    panel: "#4A2030",
    ink: "#FFF2DF",
    accent: "#D94C67",
    secondary: "#78BDE3",
    trace: "#F0A987",
  },
  {
    key: "2000s",
    label: "Multiplex modernity",
    mood: "Sleek · global · polished",
    start: 2000,
    bg: "#081A2A",
    panel: "#12313A",
    ink: "#F5F8FA",
    accent: "#159A98",
    secondary: "#AAB7C4",
    trace: "#C63A50",
  },
  {
    key: "2010s",
    label: "Modern cinematic",
    mood: "Mature · urban · refined",
    start: 2010,
    bg: "#111419",
    panel: "#1A2632",
    ink: "#F2EFE7",
    accent: "#D39534",
    secondary: "#70808F",
    trace: "#B89A61",
  },
  {
    key: "2020s",
    label: "Streaming now",
    mood: "Minimal · sharp · digital",
    start: 2020,
    bg: "#07090B",
    panel: "#15191E",
    ink: "#F4F1EA",
    accent: "#FF3D48",
    secondary: "#46CDE1",
    trace: "#A0AAB4",
  },
];

function hexToRgb(hex: string): [number, number, number] {
  const normalized = hex.replace("#", "");
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

function rgbToHex(rgb: [number, number, number]): string {
  return (
    "#" +
    rgb
      .map((channel) => Math.round(channel).toString(16).padStart(2, "0"))
      .join("")
  );
}

function mixColor(first: string, second: string, amount: number): string {
  const a = hexToRgb(first);
  const b = hexToRgb(second);
  return rgbToHex([
    a[0] + (b[0] - a[0]) * amount,
    a[1] + (b[1] - a[1]) * amount,
    a[2] + (b[2] - a[2]) * amount,
  ]);
}

export function eraForYear(year: number): EraTheme {
  const index = Math.max(
    0,
    ERA_THEMES.findLastIndex((theme) => year >= theme.start),
  );
  return ERA_THEMES[index];
}

export function eraStyleForYear(year: number): CSSProperties {
  const index = Math.max(
    0,
    ERA_THEMES.findLastIndex((theme) => year >= theme.start),
  );
  const current = ERA_THEMES[index];
  const next = ERA_THEMES[Math.min(index + 1, ERA_THEMES.length - 1)];
  const transitionStart = next.start - 0.75;
  const transitionEnd = next.start + 0.75;
  const mix =
    next === current
      ? 0
      : Math.max(0, Math.min(1, (year - transitionStart) / (transitionEnd - transitionStart)));
  return {
    "--era-bg": mixColor(current.bg, next.bg, mix),
    "--era-panel": mixColor(current.panel, next.panel, mix),
    "--era-ink": mixColor(current.ink, next.ink, mix),
    "--era-accent": mixColor(current.accent, next.accent, mix),
    "--era-secondary": mixColor(current.secondary, next.secondary, mix),
    "--era-trace": mixColor(current.trace, next.trace, mix),
  } as CSSProperties;
}
