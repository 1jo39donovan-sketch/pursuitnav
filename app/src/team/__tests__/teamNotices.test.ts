import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { noticesFor, readChoices, saveChoice } from "../teamNotices";

const on = { message: true, search: true };
const away = { onScreen: false, choices: on, voice: true, emers: 0, messages: [], searches: 0 } as const;

describe("notifications while in another app or locked", () => {
  it("one each for an EMER, a team message and an area search", () => {
    expect(noticesFor({ ...away, emers: 1, messages: ["note"], searches: 1 }).map((n) => n.id)).toEqual(["emer", "message", "search"]);
  });
  it("none with BlueRoute on screen, or when nothing's new", () => {
    expect(noticesFor({ ...away, onScreen: true, emers: 1, messages: ["note"], searches: 1 })).toEqual([]);
    expect(noticesFor(away)).toEqual([]);
  });
  it("messages and searches can be turned off; an EMER can't", () => {
    const got = noticesFor({ ...away, choices: { message: false, search: false }, emers: 1, messages: ["go"], searches: 1 });
    expect(got.map((n) => n.id)).toEqual(["emer"]);
    expect(noticesFor({ ...away, choices: { message: false, search: true }, messages: ["go"], searches: 1 }).map((n) => n.id)).toEqual(["search"]);
  });
  it("a caution is named even when a later note came with it", () => {
    expect(noticesFor({ ...away, messages: ["note", "caution"] })[0]).toMatchObject({ title: "Team message: caution", body: "Open BlueRoute to read them." });
    expect(noticesFor({ ...away, messages: ["note", "go"] })[0]!.title).toBe("2 new team messages");
  });
  it("only sounds where BlueRoute isn't making its own sound", () => {
    const sounds = (i: Partial<Parameters<typeof noticesFor>[0]>) => noticesFor({ ...away, ...i }).map((n) => n.sound);
    expect(sounds({ emers: 1, messages: ["note"], searches: 1, voice: false })).toEqual([false, false, false]);
    expect(sounds({ messages: ["note"] })).toEqual([false]);
    expect(sounds({ messages: ["note"], voice: false })).toEqual([true]);
    expect(sounds({ searches: 1 })).toEqual([true]);
  });
  it("only an EMER gets through Focus", () => {
    expect(noticesFor({ ...away, emers: 1, messages: ["note"], searches: 1 }).map((n) => n.urgent)).toEqual([true, false, false]);
  });
  it("the EMER's takes the place of the push alert's, not a second one beside it", () => {
    const server = readFileSync(join(__dirname, "../../../../server/src/push.ts"), "utf8");
    expect(server).toContain(`"apns-collapse-id": "${noticesFor({ ...away, emers: 1 })[0]!.id}"`);
  });
  it("on until turned off, and kept", () => {
    const kept = new Map<string, string>();
    const s = { getSetting: (k: string) => kept.get(k) ?? null, setSetting: (k: string, v: string) => void kept.set(k, v) };
    expect(readChoices(s)).toEqual(on);
    saveChoice(s, "message", false);
    expect(readChoices(s)).toEqual({ message: false, search: true });
    saveChoice(s, "message", true);
    expect(readChoices(s)).toEqual(on);
  });
});
