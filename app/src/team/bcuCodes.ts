// The BCU codes whose callsigns end in a shift letter: E (Earlies), L (Lates)
// or N (Nights), as in CN21E or AW71L. Only callsigns made of exactly one of
// these codes, then digits, then that one letter, have the letter read as the
// shift; anything else is read letter by letter (F25N is "Foxtrot two five
// November").
//
// To add a BCU, add its two-letter code here: nothing else needs changing.
// Seeded with CN and AW only, pending the full list from Josh.
export const BCU_CODES: readonly string[] = ["CN", "AW"];
