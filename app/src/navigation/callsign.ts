// A callsign as it's said on the radio: every letter in the NATO phonetic
// alphabet, every digit a plain English word ("nine", not "niner"), and a BCU
// callsign's trailing E, L or N as the shift: CN21E is "Charlie November two
// one Earlies". The same words are the recorded clips' words, so a callsign
// sounds the same from clips and from the phone's voice. Pure, so it can be
// tested.
import { BCU_CODES } from "../team/bcuCodes";

/** NATO words, by letter, and their clip keys. */
const NATO: Record<string, { word: string; clip: string }> = Object.fromEntries(
  [
    "Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliet", "Kilo", "Lima",
    "Mike", "November", "Oscar", "Papa", "Quebec", "Romeo", "Sierra", "Tango", "Uniform", "Victor", "Whiskey",
    "X-ray", "Yankee", "Zulu",
  ].map((word) => [word.charAt(0), { word, clip: `phonetic-${word.toLowerCase().replace(/-/g, "")}` }]),
);

const DIGITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

/** Shift words, by suffix letter. Plural, as they're said: Earlies, Lates, Nights. */
const SHIFTS: Record<string, { word: string; clip: string }> = {
  E: { word: "Earlies", clip: "shift-earlies" },
  L: { word: "Lates", clip: "shift-lates" },
  N: { word: "Nights", clip: "shift-nights" },
};

/** "cn21e", "CN 21E" and "CN-21-E" all become "CN21E". */
export function normaliseCallsign(callsign: string): string {
  return callsign.trim().replace(/[\s-]+/g, "").toUpperCase();
}

/** A BCU callsign with a shift letter: two letters from BCU_CODES, digits, then E, L or N. */
const BCU_SHIFT = /^([A-Z]{2})(\d+)([ELN])$/;

/** The callsign's spoken words and the clips for them, in order. Characters that aren't letters or digits are left out. */
export function callsignParts(
  callsign: string,
  bcuCodes: readonly string[] = BCU_CODES,
): { words: string[]; clips: string[] } {
  const cs = normaliseCallsign(callsign);
  const words: string[] = [];
  const clips: string[] = [];
  const add = (w: { word: string; clip: string }) => {
    words.push(w.word);
    clips.push(w.clip);
  };
  const m = BCU_SHIFT.exec(cs);
  const shift = m && bcuCodes.includes(m[1]!) ? SHIFTS[m[3]!]! : null;
  const body = shift ? cs.slice(0, -1) : cs;
  for (const ch of body) {
    if (NATO[ch]) add(NATO[ch]!);
    else if (/\d/.test(ch)) add({ word: DIGITS[Number(ch)]!, clip: `phonetic-${DIGITS[Number(ch)]}` });
  }
  if (shift) add(shift);
  return { words, clips };
}

/** "CN21E" → "Charlie November two one Earlies"; a callsign with no letters or digits is said as typed. */
export function spokenCallsign(callsign: string, bcuCodes: readonly string[] = BCU_CODES): string {
  const { words } = callsignParts(callsign, bcuCodes);
  return words.length ? words.join(" ") : callsign;
}

/** Every clip a callsign can use: the 26 NATO words, ten digits and three shifts. */
export const CALLSIGN_CLIP_KEYS: readonly string[] = [
  ...Object.values(NATO).map((n) => n.clip),
  ...DIGITS.map((d) => `phonetic-${d}`),
  ...Object.values(SHIFTS).map((s) => s.clip),
];
