import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import type { StandingAnswer } from "../../api/standing";
import { newPhoneKeys, openBox, sealTo } from "../box";
import { openEarlierCodes, openNewCode } from "../codeChange";
import { codeIn, newTeamCode, teamKeys } from "../crypto";
import {
  approval,
  brokenInvite,
  inviteIn,
  inviteKeys,
  inviteMessage,
  myInfo,
  newAsk,
  newInvite,
  newStanding,
  parseSaved,
  readStanding,
  removal,
  sealInvite,
  SIGN_OFF_AFTER_MS,
  SIGN_OFF_WARN_MS,
  signOffDue,
  type SavedStanding,
} from "../standing";

const random = (n: number) => new Uint8Array(randomBytes(n));
type Loaded = Extract<StandingAnswer, { waiting: false }>;

describe("sealing to one phone", () => {
  it("opens only on that phone, and not once tampered with", () => {
    const [a, b] = [newPhoneKeys(random), newPhoneKeys(random)];
    const box = sealTo(a.pub, { code: "x" }, random);
    expect(openBox(a, box)).toEqual({ code: "x" });
    expect(openBox(b, box)).toBeNull();
    expect(openBox(a, `${box.slice(0, -6)}AAAAAA`)).toBeNull();
    expect(openBox(a, "")).toBeNull();
    expect(openBox(a, "zz")).toBeNull();
    expect(() => sealTo("00".repeat(32), {}, random)).toThrow();
  });
});

describe("invites", () => {
  it("are found in the whole message, and never taken for a code", () => {
    const invite = newInvite(random);
    const secret = invite.replace("TEAM-", "").replace(/-/g, "");
    for (const text of [invite, invite.toLowerCase(), inviteMessage(invite, "Response A"), invite.replace(/-/g, " "), ` ${invite}\n`])
      expect(inviteIn(text)).toBe(secret);
    const code = newTeamCode(random);
    expect(inviteIn(code)).toBeNull();
    expect(codeIn(code)).not.toBeNull();
    // A team called something with "team" in it, in front of an ordinary code.
    expect(inviteIn(`Join my BlueRoute team: paste this.\n\nCode: ${code}`)).toBeNull();
    expect(inviteIn("TEAM-1234")).toBeNull();
  });

  it("cut short, or run into other text, are called broken and never taken for a code", () => {
    const invite = newInvite(random);
    for (const text of [invite.slice(0, -5), invite.slice(0, -1), `${invite}Thanks`, `Invite: ${invite.slice(0, -5)}\n`, "TEAM-1234"]) {
      expect(inviteIn(text)).toBeNull();
      expect(codeIn(text)).toBeNull();
      expect(brokenInvite(text)).toBe(true);
    }
    expect(brokenInvite(inviteMessage(invite, "Response A"))).toBe(false);
    expect(brokenInvite("Join my BlueRoute team, no code here")).toBe(false);
    expect(brokenInvite(newTeamCode(random))).toBe(false);
  });

  it("give the server an ID that doesn't open them", () => {
    const secret = inviteIn(newInvite(random))!;
    const { inviteId, key } = inviteKeys(secret);
    expect(inviteId).toMatch(/^[0-9a-f]{32}$/);
    expect(Buffer.from(key).toString("hex")).not.toContain(inviteId);
  });
});

/** The server's side of it, as far as these need: it only passes on what it's given. */
function team() {
  const lead = newStanding("  Response A  ", "NI-31", newPhoneKeys(random), random);
  const answer: Loaded = {
    waiting: false,
    rev: 1,
    teamId: lead.first.teamId,
    name: lead.first.name,
    key: lead.first.key,
    admin: true,
    members: [{ memberId: lead.saved.memberId, admin: true, info: lead.first.info }],
    asks: [],
  };
  const keys = new Map([[lead.saved.memberId, lead.first.key]]);
  const add = (cs: string, tamper?: (blob: string) => string) => {
    const invite = newInvite(random);
    const { me, blob } = newAsk(inviteIn(invite)!, cs, newPhoneKeys(random), random);
    const saved: SavedStanding = { ...me, id: lead.saved.id, code: null, name: "" };
    answer.asks = [{ memberId: me.memberId, blob: tamper ? tamper(blob) : blob, invite: sealInvite(lead.saved.code!, invite, random) }];
    const yes = approval(lead.saved.code!, answer, me.memberId, random);
    if (yes) {
      answer.members.push({ memberId: me.memberId, admin: false, info: yes.info });
      keys.set(me.memberId, yes.key);
      answer.asks = [];
    }
    return { saved, yes };
  };
  const as = (s: SavedStanding): Loaded => ({ ...answer, key: keys.get(s.memberId) ?? "" });
  return { lead: lead.saved as SavedStanding & { code: string }, answer, add, as };
}

describe("a permanent team", () => {
  it("is read the same by everyone let in", () => {
    const t = team();
    const { saved } = t.add("NI-32");
    const [a, b] = [readStanding(t.lead, t.as(t.lead))!, readStanding(saved, t.as(saved))!];
    expect(a.name).toBe("Response A");
    expect(b.code).toBe(t.lead.code);
    expect(b.members.map((m) => [m.callsign, m.me])).toEqual([["NI-31", false], ["NI-32", true]]);
    // Nothing the server holds says who anyone is.
    expect(JSON.stringify(t.answer)).not.toMatch(/NI-3|Response/);
  });

  it("shows an admin who's waiting, and won't let in what it can't check", () => {
    const t = team();
    const other = inviteIn(newInvite(random))!;
    // The server puts someone else's details, or its own, in place of theirs.
    const swapped = t.add("NI-33", () => newAsk(other, "NI-33", newPhoneKeys(random), random).blob);
    expect(swapped.yes).toBeNull();
    expect(readStanding(t.lead, t.as(t.lead))!.asks).toEqual([{ memberId: swapped.saved.memberId, callsign: null }]);
  });

  it("can't be read with a key sealed to another phone", () => {
    const t = team();
    const { saved } = t.add("NI-32");
    expect(readStanding(saved, t.as(t.lead))).toBeNull();
  });

  it("has a new key once someone's removed, for everyone but them", () => {
    const t = team();
    const [b, c] = [t.add("NI-32").saved, t.add("NI-33").saved];
    const earlier = newTeamCode(random);
    const { code, body, unreadable } = removal(t.lead.code, [earlier], t.as(t.lead), c.memberId, "Response A", random);
    expect(unreadable).toBe(0);
    expect(code).not.toBe(t.lead.code);
    expect(body.keys.map((k) => k.memberId)).toEqual([t.lead.memberId, b.memberId]);
    const after = (s: SavedStanding, key: string): Loaded => ({
      ...t.as(s),
      teamId: body.teamId,
      name: body.name,
      key,
      members: body.keys.map((k) => ({ memberId: k.memberId, admin: false, info: k.info })),
    });
    const read = readStanding(b, after(b, body.keys[1]!.key))!;
    expect(read).toMatchObject({ code, name: "Response A" });
    expect(read.members.map((m) => m.callsign)).toEqual(["NI-31", "NI-32"]);
    for (const k of body.keys) expect(readStanding(c, after(c, k.key))).toBeNull();
    // Phones signed on move as they do for a code change.
    expect(openNewCode(teamKeys(t.lead.code).key, body.sealedCode)).toBe(code);
    expect(openEarlierCodes(teamKeys(code).key, body.before)[0]).toBe(t.lead.code);
  });

  it("isn't changed while a member can't be read, who'd be locked out", () => {
    const t = team();
    const [b, c] = [t.add("NI-32").saved, t.add("NI-33").saved];
    t.answer.members.find((m) => m.memberId === b.memberId)!.info = "nonsense";
    expect(removal(t.lead.code, [], t.as(t.lead), c.memberId, "x", random).unreadable).toBe(1);
    expect(removal(t.lead.code, [], t.as(t.lead), b.memberId, "x", random).unreadable).toBe(0);
  });

  it("shows a member's new callsign", () => {
    const t = team();
    t.answer.members[0]!.info = myInfo(t.lead, t.lead.code, "NI-99", random).info;
    expect(readStanding(t.lead, t.as(t.lead))!.members[0]!.callsign).toBe("NI-99");
  });

  it("is kept on the phone, and nonsense isn't", () => {
    const { lead } = team();
    expect(parseSaved(JSON.stringify(lead))).toEqual(lead);
    expect(parseSaved(JSON.stringify({ ...lead, code: null }))!.code).toBeNull();
    for (const text of ["", "{", "null", "{}", JSON.stringify({ ...lead, token: 1 })]) expect(parseSaved(text)).toBeNull();
    // Secure storage takes about 2 KB.
    expect(JSON.stringify(lead).length).toBeLessThan(1_000);
  });
});

describe("signing off by itself", () => {
  const due = (h: number, inEmer = false) => signOffDue({ signedOnAt: 1_000, now: 1_000 + h * 3600_000, inEmer });
  it("is after 12 hours, said 15 minutes before, and never in an EMER", () => {
    expect(due(0)).toBe("no");
    expect(due(11.7)).toBe("no");
    expect(due((SIGN_OFF_AFTER_MS - SIGN_OFF_WARN_MS) / 3600_000)).toBe("soon");
    expect(due(12)).toBe("now");
    expect(due(30)).toBe("now");
    expect(due(12.5, true)).toBe("no");
  });
});
