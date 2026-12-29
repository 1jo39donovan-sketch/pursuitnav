import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { NoSuchTeamError, randomId, TeamStore } from "../../src/teams.js";

const T = "t".repeat(40);
const OTHER = "o".repeat(40);

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "teams-"));
  file = join(dir, "teams.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("teams survive a server restart (5 Dec 2026: every deploy wiped them)", () => {
  it("a restart mid-team brings it back as it was: end time, members, messages, live EMER", () => {
    let now = 1_000_000;
    const before = new TeamStore(() => now, file);
    const team = randomId();
    const a = randomId();
    const b = randomId();
    const { expiresAt } = before.put(team, a, T, "sealed-a", true);
    before.put(team, b, OTHER, "sealed-b");
    const emer = before.postMessage(team, a, T, "sealed EMER", 3600_000, "emer-12345678");
    before.postMessage(team, b, OTHER, "sealed note");
    before.saveNow();

    now += 60_000;
    const after = new TeamStore(() => now, file);
    const t = after.get(team);
    expect(t.expiresAt).toBe(expiresAt);
    expect(t.members.map((m) => m.blob).sort()).toEqual(["sealed-a", "sealed-b"]);
    expect(t.messages.map((m) => m.blob)).toEqual(["sealed EMER", "sealed note"]);
    expect(t.messages[0]!.id).toBe(emer.id);
    // Tokens still work: the right one writes, a wrong one is refused.
    after.put(team, a, T, "sealed-a2");
    expect(() => after.put(team, a, OTHER, "forged")).toThrow();
  });

  it("no duplicate EMERs: a retry of the same press after the restart is stored once", () => {
    let now = 1_000_000;
    const before = new TeamStore(() => now, file);
    const team = randomId();
    const a = randomId();
    before.put(team, a, T, "sealed-a", true);
    const first = before.postMessage(team, a, T, "sealed EMER", 3600_000, "emer-12345678");
    before.saveNow();
    now += 5_000;
    const after = new TeamStore(() => now, file);
    const retry = after.postMessage(team, a, T, "sealed EMER", 3600_000, "emer-12345678");
    expect(retry.id).toBe(first.id);
    expect(after.get(team).messages).toHaveLength(1);
  });

  it("a stand-down (a withdrawn message) stays withdrawn after the restart", () => {
    let now = 1_000_000;
    const before = new TeamStore(() => now, file);
    const team = randomId();
    const a = randomId();
    before.put(team, a, T, "sealed-a", true);
    const m = before.postMessage(team, a, T, "sealed EMER");
    before.deleteMessage(team, m.id, a, T);
    before.saveNow();
    const after = new TeamStore(() => now, file);
    expect(after.get(team).messages).toEqual([]);
  });

  it("an expired team is gone after a restart, from the file too, and its code stays dead", () => {
    let now = 1_000_000;
    const before = new TeamStore(() => now, file);
    const team = randomId();
    const a = randomId();
    before.put(team, a, T, "sealed-a", true);
    before.postMessage(team, a, T, "sealed note");
    before.saveNow();
    now += 12 * 3600_000 + 1;
    const after = new TeamStore(() => now, file);
    expect(() => after.get(team)).toThrow(NoSuchTeamError);
    expect(readFileSync(file, "utf8")).not.toContain("sealed");
    expect(() => after.put(team, a, T, "again", true)).toThrow(NoSuchTeamError);
  });

  it("saves a change within a second by itself, and a team that ends is deleted from the file", async () => {
    let now = Date.now();
    const store = new TeamStore(() => now, file);
    const team = randomId();
    store.put(team, randomId(), T, "sealed-a", true);
    await new Promise((r) => setTimeout(r, 1_100));
    expect(readFileSync(file, "utf8")).toContain("sealed-a");
    now += 12 * 3600_000 + 1;
    store.sweepNow();
    store.saveNow();
    expect(readFileSync(file, "utf8")).not.toContain("sealed-a");
  });

  it("keeps only what it holds in memory: sealed blobs and hashed tokens, never a token itself", () => {
    const store = new TeamStore(undefined, file);
    store.put(randomId(), randomId(), T, "sealed-a", true);
    store.saveNow();
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain(T);
  });

  it("a damaged file: starts empty rather than failing to start", () => {
    writeFileSync(file, "{not json");
    const store = new TeamStore(undefined, file);
    expect(() => store.get(randomId())).toThrow(NoSuchTeamError);
  });

  it("without a file (tests, or none set), nothing is written", () => {
    const store = new TeamStore();
    store.put(randomId(), randomId(), T, "sealed-a", true);
    store.saveNow();
    expect(existsSync(file)).toBe(false);
  });
});
