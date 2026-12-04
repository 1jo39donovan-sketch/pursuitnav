import { useEffect, useState } from "react";

import { FLASH_MS } from "./mapShared";

/** Flips between true and false about every 0.7 s while `on`: an EMER's red and white. */
export function useFlash(on: boolean): boolean {
  const [flash, setFlash] = useState(true);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setFlash((f) => !f), FLASH_MS);
    return () => clearInterval(t);
  }, [on]);
  return flash;
}

/** Whether a team collection has an EMER in it. */
export function hasEmer(team: GeoJSON.FeatureCollection | undefined | null): boolean {
  return !!team?.features.some((f) => f.properties?.emer === true);
}
