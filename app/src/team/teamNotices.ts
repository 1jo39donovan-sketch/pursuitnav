// Notifications the phone makes itself (iPhone), for when BlueRoute is running
// but another app is on screen, or the phone is locked: it already hears the
// team then (duty.ts), but only made a sound. Nothing here goes through Apple or
// our server. A swiped-closed app can't do this: that's the push alert
// (pushAlerts.ts), for an EMER only.
//
// They can be read on a locked phone, so they say what kind of thing it is and
// never who, where or what.
import type { MessageKind } from "./messages";

export type NoticeKind = "emer" | "message" | "search";
/** The ones that can be turned off (Account). An EMER always notifies while signed on. */
export type NoticeChoice = Exclude<NoticeKind, "emer">;
export type NoticeChoices = Record<NoticeChoice, boolean>;

export interface TeamNotice {
  /** One of each kind at a time: a newer one takes its place. The EMER's is the push alert's too (server/src/push.ts). */
  id: NoticeKind;
  title: string;
  body: string;
  /** False: BlueRoute itself sounds it, and two sounds at once would blur both. */
  sound: boolean;
  /** Gets through Focus. */
  urgent: boolean;
}

const MESSAGE_TITLES: Record<MessageKind, string> = {
  go: "Team message: go to a place",
  caution: "Team message: caution",
  note: "New team message",
};

/**
 * Whether a team message is read out as it arrives: with voice on, unless
 * BlueRoute is off screen and team messages are turned off (Josh, 1 Jan 2027).
 * An EMER isn't asked about here: it's always heard.
 */
export const readsMessagesAloud = (i: { onScreen: boolean; choices: NoticeChoices; voice: boolean }) =>
  i.voice && (i.onScreen || i.choices.message);

/** What to notify, from what has just arrived from colleagues. Nothing while BlueRoute is on screen. */
export function noticesFor(i: {
  onScreen: boolean;
  choices: NoticeChoices;
  /** Voice on: messages are read out as they arrive. */
  voice: boolean;
  emers: number;
  /** Newest first. */
  messages: readonly MessageKind[];
  searches: number;
}): TeamNotice[] {
  if (i.onScreen) return [];
  const out: TeamNotice[] = [];
  if (i.emers > 0)
    out.push({ id: "emer", title: "EMER", body: "A colleague needs urgent assistance. Open BlueRoute.", sound: false, urgent: true });
  if (i.choices.message && i.messages.length) {
    // A caution isn't hidden behind a later note.
    const kind = i.messages.includes("caution") ? "caution" : i.messages[0]!;
    out.push({
      id: "message",
      title: i.messages.length > 1 && kind !== "caution" ? `${i.messages.length} new team messages` : MESSAGE_TITLES[kind],
      body: `Open BlueRoute to read ${i.messages.length > 1 ? "them" : "it"}.`,
      sound: !i.voice && !i.emers,
      urgent: false,
    });
  }
  if (i.choices.search && i.searches > 0)
    out.push({
      id: "search",
      title: "Area search started",
      body: "Open BlueRoute to join.",
      sound: !i.emers && !(readsMessagesAloud(i) && i.messages.length),
      urgent: false,
    });
  return out;
}

const KEYS: Record<NoticeChoice, string> = { message: "notifyMessages", search: "notifySearches" };
interface Settings {
  getSetting: (key: string) => string | null;
  setSetting: (key: string, value: string) => void;
}
/** On unless turned off. */
export const readChoices = (s: Settings): NoticeChoices => ({
  message: s.getSetting(KEYS.message) !== "0",
  search: s.getSetting(KEYS.search) !== "0",
});
export const saveChoice = (s: Settings, kind: NoticeChoice, on: boolean) => s.setSetting(KEYS[kind], on ? "" : "0");
