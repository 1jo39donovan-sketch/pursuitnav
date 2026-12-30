import { describe, expect, it } from "vitest";

import { createSecrets } from "../secretStore";

function phone(settings: Record<string, string> = {}, keychain: Record<string, string> = {}) {
  const db = new Map(Object.entries(settings));
  const secure = new Map(Object.entries(keychain));
  const state = { broken: false };
  const launch = () =>
    createSecrets(
      { getSetting: (k) => db.get(k) ?? null, setSetting: (k, v) => void db.set(k, v) },
      {
        getItem: (k) => {
          if (state.broken) throw new Error("locked");
          return secure.get(k) ?? null;
        },
        setItem: (k, v) => {
          if (state.broken) throw new Error("locked");
          secure.set(k, v);
        },
      },
    );
  return { db, secure, state, launch };
}

describe("team codes in secure storage", () => {
  it("keeps the code out of the database, across launches", () => {
    const p = phone();
    p.launch().setSecret("teamCode", "ABCD2345");
    expect([...p.db.values()]).not.toContain("ABCD2345");
    expect(p.launch().getSecret("teamCode")).toBe("ABCD2345");
  });

  it("moves a team joined before the update, without losing it", () => {
    const p = phone({ teamCode: "ABCD2345", teamToken: "t0ken", teamEarlierCodes: '["OLD"]' });
    const s = p.launch();
    expect(s.getSecret("teamCode")).toBe("ABCD2345");
    expect(s.getSecret("teamToken")).toBe("t0ken");
    expect(s.getSecret("teamEarlierCodes")).toBe('["OLD"]');
    expect(p.db.get("teamCode")).toBe("");
    expect(p.db.get("teamToken")).toBe("");
    expect(p.launch().getSecret("teamCode")).toBe("ABCD2345");
  });

  it("stays in the team when secure storage fails, and moves it later", () => {
    const p = phone({ teamCode: "ABCD2345" });
    p.state.broken = true;
    expect(p.launch().getSecret("teamCode")).toBe("ABCD2345");
    expect(p.db.get("teamCode")).toBe("ABCD2345");
    p.state.broken = false;
    const s = p.launch();
    expect(s.getSecret("teamCode")).toBe("ABCD2345");
    expect(s.storageFailed()).toBe(false);
    expect(p.db.get("teamCode")).toBe("");
  });

  it("never writes a new code to the database, or goes back to an older one, when secure storage fails", () => {
    const p = phone();
    p.launch().setSecret("teamCode", "OLDCODE1");
    p.state.broken = true;
    const s = p.launch();
    s.setSecret("teamCode", "NEWCODE2");
    expect(s.getSecret("teamCode")).toBe("NEWCODE2");
    expect([...p.db.values()]).not.toContain("NEWCODE2");
    p.state.broken = false;
    expect(p.launch().getSecret("teamCode")).toBe("");
    expect(p.secure.get("teamCode")).toBe("");
  });

  it("clears on leaving, even if secure storage fails then", () => {
    const p = phone();
    p.launch().setSecret("teamCode", "ABCD2345");
    p.state.broken = true;
    p.launch().setSecret("teamCode", "");
    p.state.broken = false;
    expect(p.launch().getSecret("teamCode")).toBe("");
    expect(p.secure.get("teamCode")).toBe("");
  });

  it("says when secure storage fails, so the crew can be told", () => {
    const p = phone({ teamCode: "ABCD2345" });
    p.state.broken = true;
    const moving = p.launch();
    moving.getSecret("teamCode");
    expect(moving.storageFailed()).toBe(true);
    const joining = p.launch();
    joining.setSecret("teamCode", "NEWCODE2");
    expect(joining.storageFailed()).toBe(true);
    joining.setSecret("teamCode", "");
    expect(joining.storageFailed()).toBe(false);
  });

  it("doesn't rejoin a team left in the Keychain by a deleted install", () => {
    const p = phone({}, { teamCode: "ABCD2345" });
    expect(p.launch().getSecret("teamCode")).toBe("");
    expect(p.secure.get("teamCode")).toBe("");
  });

  it("keeps the code for the next launch when it can't be read now", () => {
    const p = phone();
    p.launch().setSecret("teamCode", "ABCD2345");
    p.state.broken = true;
    expect(p.launch().getSecret("teamCode")).toBe("");
    p.state.broken = false;
    expect(p.launch().getSecret("teamCode")).toBe("ABCD2345");
  });
});
