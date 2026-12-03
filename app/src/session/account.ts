// The one-line summaries on Session and Account. Pure, so it can be tested.

export interface ProfileParts {
  service: string | null;
  vehicle: string | null;
  /** The BCU (police) or first borough; null when none is chosen. */
  area: string | null;
  /** Further boroughs beyond the first, when not shown as a BCU. */
  moreAreas: number;
  roads: "main" | "any";
}

/** "Police · Car · Central North · main roads", or what's still to set. */
export function accountSummary(p: ProfileParts): string {
  return [
    p.service ?? "No service",
    p.vehicle,
    p.area ? `${p.area}${p.moreAreas > 0 ? ` +${p.moreAreas}` : ""}` : "No area",
    p.roads === "main" ? "main roads" : "any roads",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What's missing before routes and searches work well; empty when the profile is set. */
export function profileMissing(p: { service: string | null; areas: number }): string[] {
  const missing: string[] = [];
  if (!p.service) missing.push("service");
  if (p.areas === 0) missing.push("area");
  return missing;
}

/** Session's line for the start of shift: "NI-31 · blue light on". */
export function shiftSummary(callsign: string, blueLight: boolean): string {
  return `${callsign || "No callsign"} · ${blueLight ? "blue light on" : "blue light off"}`;
}
