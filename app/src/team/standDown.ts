// The stand-down confirm, tied to one EMER (stress test, 4 Dec: with several
// EMERs live, a repeated tap landed on a confirm that had moved to another
// row). The confirm names the EMER, and closes if the list changes at all
// (an EMER added, ended or moved): a tap can only ever stand down the EMER it
// was opened for. Pure, so it can be tested.
import type { EmerState } from "./signals";

export interface StandDownConfirm {
  emerId: string;
  /** The live EMERs, in order, when the confirm was opened. */
  listKey: string;
}

export const emerListKey = (emers: readonly EmerState[]) => emers.map((e) => e.emer.id).join(",");

export function openStandDown(emerId: string, emers: readonly EmerState[]): StandDownConfirm {
  return { emerId, listKey: emerListKey(emers) };
}

/** The EMER the confirm is for, or null when the confirm no longer holds (close it). */
export function standDownTarget(confirm: StandDownConfirm | null, emers: readonly EmerState[]): EmerState | null {
  if (!confirm || emerListKey(emers) !== confirm.listKey) return null;
  return emers.find((e) => e.emer.id === confirm.emerId) ?? null;
}

/** "Stand down EMER TEST-6, Upper Street?" */
export function standDownQuestion(e: EmerState): string {
  return `Stand down EMER ${e.who}${e.emer.place?.label ? `, ${e.emer.place.label}` : ""}?`;
}

/** The confirm button, the same everywhere (W33). */
export const STAND_DOWN_YES = "Yes, stand down for everyone";
