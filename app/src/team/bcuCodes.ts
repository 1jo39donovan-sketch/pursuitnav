// The BCU codes whose callsigns end in a shift letter: E (Earlies), L (Lates)
// or N (Nights), as in CN21E or SE21L. Only callsigns made of exactly one of
// these codes, then digits, then that one letter, have the letter read as the
// shift; anything else is read letter by letter (F25N is "Foxtrot two five
// November"; CE5 is "Charlie Echo five").
//
// All 12 Met BCUs (Josh, 5 Dec 2026), from the one list that also groups the
// boroughs for the operating area (search/boroughGroups.ts), so the two can't
// drift apart. The City of London isn't a Met BCU.
import { BCUS } from "../search/boroughGroups";

export const BCU_CODES: readonly string[] = BCUS.map((b) => b.code);
