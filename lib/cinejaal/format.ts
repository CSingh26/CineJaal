/** Display helpers shared by every view. */

export function formatVotes(votes?: number | null): string {
  if (!votes) return "—";
  if (votes >= 1_000_000) return `${(votes / 1_000_000).toFixed(1)}M`;
  if (votes >= 1000) return `${Math.round(votes / 1000)}K`;
  return String(votes);
}

export function formatRating(rating?: number | null): string {
  return rating ? rating.toFixed(1) : "—";
}

export function formatRuntime(minutes?: number | null): string {
  if (!minutes) return "—";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h ${m.toString().padStart(2, "0")}m` : `${m}m`;
}

/** Indian-format money: crore above 1e7, lakh above 1e5. */
export function formatMoney(rupees?: number): string {
  if (!rupees) return "—";
  if (rupees >= 1e9) return `₹${(rupees / 1e9).toFixed(rupees >= 1e10 ? 0 : 1)}bn`;
  if (rupees >= 1e7) return `₹${(rupees / 1e7).toFixed(rupees >= 1e8 ? 0 : 1)} cr`;
  if (rupees >= 1e5) return `₹${(rupees / 1e5).toFixed(0)} lakh`;
  return `₹${rupees.toLocaleString("en-IN")}`;
}

export function formatLifespan(birth?: number, death?: number): string {
  if (!birth && !death) return "";
  if (birth && death) return `${birth}–${death}`;
  if (birth) return `b. ${birth}`;
  return `d. ${death}`;
}

export function formatYearRange(from?: number, to?: number): string {
  if (!from) return "";
  if (!to || to === from) return String(from);
  return `${from}–${to}`;
}

export function decadeLabel(decade: number): string {
  return `${decade}s`;
}

export function ordinal(n: number): string {
  const suffix = ["th", "st", "nd", "rd"][(n % 100 > 10 && n % 100 < 14) || n % 10 > 3 ? 0 : n % 10];
  return `${n}${suffix}`;
}

/** "A, B and C" — used everywhere credits are listed in prose. */
export function joinNames(names: string[], limit = 3): string {
  const shown = names.slice(0, limit);
  const rest = names.length - shown.length;
  const base =
    shown.length <= 1
      ? shown.join("")
      : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
  return rest > 0 ? `${base} +${rest}` : base;
}
