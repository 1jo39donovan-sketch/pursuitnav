import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/app.js";
import type { ServerConfig } from "../../src/config.js";
import { fairTrim, MAX_MESSAGES, NoSuchTeamError, randomId, TeamStore } from "../../src/teams.js";

const T = "t".repeat(40);
const OTHER = "o".repeat(40);

describe("TeamStore", () => {
  it("keeps each member's sealed blob and only lets them change it", () => {
    const store = new TeamStore();
    const team = randomId();
    const me = randomId();
    store.put(team, me, T, "sealed-1", true);
    expect(() => store.put(team, me, OTHER, "forged")).toThrow();
    store.put(team, me, T, "sealed-2");
    expect(store.get(team).members.map((m) => m.blob)).toEqual(["sealed-2"]);
    expect(() => store.remove(team, me, OTHER)).toThrow();
    store.remove(team, me, T);
    expect(store.get(team).members).toEqual([]);
  });

  it("ends a team 12 hours after it starts, deleting everything, and its code can't start it again", () => {
    let now = 0;
    const store = new TeamStore(() => now);
    const team = randomId();
    const starter = randomId();
    store.put(team, starter, T, "a", true);
    store.postMessage(team, starter, T, "sealed note", 12 * 3600_000);
    now = 11 * 3600_000;
    expect(store.get(team).expiresAt).toBe(12 * 3600_000);
    expect(store.get(team).messages).toHaveLength(1);
    now = 12 * 3600_000 + 1;
    expect(() => store.get(team)).toThrow(NoSuchTeamError);
    // Not even its starter's phone, which normally remakes a team after a server restart.
    expect(() => store.put(team, starter, T, "b", true)).toThrow(NoSuchTeamError);
    expect(() => store.put(team, randomId(), T, "c")).toThrow(NoSuchTeamError);
    // Swept: nothing of it is left but the hashed ID, kept a day so the code stays dead.
    store.sweepNow();
    now += 25 * 3600_000;
    store.sweepNow();
    const fresh = store.put(team, starter, T, "d", true);
    expect(fresh.expiresAt).toBe(now + 12 * 3600_000);
    expect(store.get(team).messages).toEqual([]);
  });

  it("only makes a team when asked: a mistyped code is refused", () => {
    const store = new TeamStore();
    const team = randomId();
    expect(() => store.put(team, randomId(), T, "joiner")).toThrow(NoSuchTeamError);
    expect(() => store.get(team)).toThrow(NoSuchTeamError);
    store.put(team, randomId(), T, "starter", true);
    store.put(team, randomId(), T, "joiner");
    expect(store.get(team).members).toHaveLength(2);
  });
});

describe("team API", () => {
  const config = { bounds: [-1, 51, 1, 52], placesFile: "/nonexistent" } as unknown as ServerConfig;
  const app = buildApp(config, { route: async () => ({}) as never, traceEdges: async () => [] });
  const team = randomId();
  const me = randomId();

  it("stores, lists and deletes", async () => {
    let res = await app.inject({ method: "GET", url: `/v1/teams/${team}` });
    expect(res.statusCode).toBe(404);
    // Joining a code nobody started: refused, and no team is made.
    res = await app.inject({ method: "PUT", url: `/v1/teams/${team}/members/${me}`, payload: { token: T, blob: "x" } });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("no-team");
    res = await app.inject({ method: "GET", url: `/v1/teams/${team}` });
    expect(res.statusCode).toBe(404);
    res = await app.inject({
      method: "PUT",
      url: `/v1/teams/${team}/members/${me}`,
      payload: { token: T, blob: "x", create: true },
    });
    expect(res.statusCode).toBe(200);
    res = await app.inject({ method: "GET", url: `/v1/teams/${team}` });
    expect(res.json().members).toMatchObject([{ memberId: me, blob: "x" }]);
    res = await app.inject({ method: "PUT", url: `/v1/teams/${team}/members/${me}`, payload: { token: OTHER, blob: "y" } });
    expect(res.statusCode).toBe(403);
    res = await app.inject({ method: "DELETE", url: `/v1/teams/${team}/members/${me}`, payload: { token: T } });
    expect(res.statusCode).toBe(200);
  });

  it("posting the same message request twice over HTTP stores it once (H1)", async () => {
    const t = randomId();
    const m = randomId();
    await app.inject({ method: "PUT", url: `/v1/teams/${t}/members/${m}`, payload: { token: T, blob: "x", create: true } });
    const post = () =>
      app.inject({
        method: "POST",
        url: `/v1/teams/${t}/messages`,
        payload: { memberId: m, token: T, blob: "sealed-emer", keepMs: 3600_000, requestId: "rid-test-000001" },
      });
    const [one, two] = [await post(), await post()];
    expect(one.statusCode).toBe(200);
    expect(two.json().id).toBe(one.json().id);
    const res = await app.inject({ method: "GET", url: `/v1/teams/${t}` });
    expect(res.json().messages).toHaveLength(1);
    // A malformed request ID is refused rather than silently ignored.
    const bad = await app.inject({
      method: "POST",
      url: `/v1/teams/${t}/messages`,
      payload: { memberId: m, token: T, blob: "x", requestId: "no!" },
    });
    expect(bad.statusCode).toBe(400);
  });

  it("refuses IDs that aren't the app's random ones", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/teams/1234" });
    expect(res.statusCode).toBe(400);
  });
});

describe("team messages", () => {
  it("only a member can post, and only the sender can withdraw", () => {
    const store = new TeamStore();
    const team = randomId();
    const me = randomId();
    const colleague = randomId();
    store.put(team, me, T, "me", true);
    store.put(team, colleague, OTHER, "them");
    // Someone who isn't in the team (or has the wrong token) can't post.
    expect(() => store.postMessage(team, randomId(), T, "sealed")).toThrow();
    expect(() => store.postMessage(team, me, OTHER, "sealed")).toThrow();
    const m = store.postMessage(team, me, T, "sealed-message");
    expect(store.get(team).messages.map((x) => x.blob)).toEqual(["sealed-message"]);
    expect(store.get(team).messages[0]).toMatchObject({ from: me, id: m.id });
    // A colleague can read it (sealed) but not withdraw it.
    expect(() => store.deleteMessage(team, m.id, colleague, OTHER)).toThrow();
    store.deleteMessage(team, m.id, me, T);
    expect(store.get(team).messages).toEqual([]);
  });

  it("keeps a message 12 hours at most, whatever the phone asks", () => {
    let now = 0;
    const store = new TeamStore(() => now);
    const team = randomId();
    const me = randomId();
    store.put(team, me, T, "me", true);
    const asked = store.postMessage(team, me, T, "for a day", 24 * 3600_000);
    expect(asked.expiresAt).toBe(12 * 3600_000);
    store.postMessage(team, me, T, "for an hour", 3600_000);
    now = 2 * 3600_000;
    store.put(team, me, T, "still here");
    expect(store.get(team).messages.map((m) => m.blob)).toEqual(["for a day"]);
    // At 12 hours the team itself ends (4 Dec), taking its messages with it.
    now = 12 * 3600_000 + 1;
    expect(() => store.put(team, me, T, "still here")).toThrow(NoSuchTeamError);
    expect(() => store.get(team)).toThrow(NoSuchTeamError);
  });

  it("over the API: posted sealed, read back sealed, refused to outsiders", async () => {
    const app = buildApp({ bounds: [-1, 51, 1, 52], placesFile: "/nonexistent" } as unknown as ServerConfig, {
      route: async () => ({}) as never,
      traceEdges: async () => [],
    });
    const team = randomId();
    const me = randomId();
    await app.inject({ method: "PUT", url: `/v1/teams/${team}/members/${me}`, payload: { token: T, blob: "me", create: true } });
    const outsider = await app.inject({
      method: "POST",
      url: `/v1/teams/${team}/messages`,
      payload: { memberId: randomId(), token: T, blob: "x" },
    });
    expect(outsider.statusCode).toBe(403);
    const posted = await app.inject({
      method: "POST",
      url: `/v1/teams/${team}/messages`,
      payload: { memberId: me, token: T, blob: "sealed", keepMs: 3600_000 },
    });
    expect(posted.statusCode).toBe(200);
    const read = (await app.inject({ method: "GET", url: `/v1/teams/${team}` })).json();
    expect(read.messages).toEqual([expect.objectContaining({ blob: "sealed", from: me })]);
    const tooLong = await app.inject({
      method: "POST",
      url: `/v1/teams/${team}/messages`,
      payload: { memberId: me, token: T, blob: "x", keepMs: 24 * 3600_000 },
    });
    expect(tooLong.statusCode).toBe(400);
  });
});

describe("retried messages (stress test, 4 Dec)", () => {
  it("stores one message for the same request sent twice, and two for two requests", () => {
    const store = new TeamStore();
    const team = randomId();
    const me = randomId();
    store.put(team, me, T, "me", true);
    const first = store.postMessage(team, me, T, "EMER", 3600_000, "rid-emer-0001");
    const retry = store.postMessage(team, me, T, "EMER", 3600_000, "rid-emer-0001");
    expect(retry.id).toBe(first.id);
    expect(store.get(team).messages).toHaveLength(1);
    // A new hold is a new request.
    store.postMessage(team, me, T, "EMER", 3600_000, "rid-emer-0002");
    expect(store.get(team).messages).toHaveLength(2);
    // The request ID is never sent out.
    expect(Object.keys(store.get(team).messages[0]!)).not.toContain("requestId");
  });

  it("keeps each member's request IDs apart", () => {
    const store = new TeamStore();
    const team = randomId();
    const [a, b] = [randomId(), randomId()];
    store.put(team, a, T, "a", true);
    store.put(team, b, T, "b");
    store.postMessage(team, a, T, "x", 3600_000, "rid-same-0001");
    store.postMessage(team, b, T, "y", 3600_000, "rid-same-0001");
    expect(store.get(team).messages).toHaveLength(2);
  });
});

describe("a team the server forgot (restart) is remade as it was (H3)", () => {
  it("keeps the original end time when a phone remakes it", () => {
    let now = 0;
    const store = new TeamStore(() => now);
    const team = randomId();
    const endsAt = 12 * 3600_000;
    now = 30 * 60_000;
    // The server restarted: a fresh store. A member remakes it with the end time it knew.
    const r = store.put(team, randomId(), T, "a", true, endsAt);
    expect(r.expiresAt).toBe(endsAt);
    // Never later than 12 hours from now, and a past end time is ignored.
    const other = randomId();
    expect(store.put(other, randomId(), T, "b", true, now + 99 * 3600_000).expiresAt).toBe(now + 12 * 3600_000);
    expect(store.put(randomId(), randomId(), T, "c", true, now - 1).expiresAt).toBe(now + 12 * 3600_000);
  });

  it("drops a member that stopped sharing after 10 minutes, not a day (H4)", () => {
    let now = 0;
    const store = new TeamStore(() => now);
    const team = randomId();
    const old = randomId();
    store.put(team, old, T, "old", true);
    now = 11 * 60_000;
    store.put(team, randomId(), T, "new");
    expect(store.get(team).members.map((m) => m.blob)).toEqual(["new"]);
  });
});

describe("an EMER reaches the team at once (5 Dec: over 15 s before)", () => {
  it("answers a waiting phone as soon as a message is posted, not at the next 15-second check", async () => {
    const store = new TeamStore();
    const team = randomId();
    const me = randomId();
    store.put(team, me, T, "me", true);
    const first = await store.waitForChange(team, -1);
    expect(first).toBe(0);
    let answered: number | null = null;
    const waiting = store.waitForChange(team, first).then((v) => (answered = v));
    await Promise.resolve();
    expect(answered).toBeNull();
    store.postMessage(team, me, T, "sealed EMER");
    await waiting;
    expect(answered).toBe(1);
    expect(store.waitingCount()).toBe(0);
  });

  it("tells a phone at once when it has missed a change, or the server restarted", async () => {
    const store = new TeamStore();
    const team = randomId();
    const me = randomId();
    store.put(team, me, T, "me", true);
    store.postMessage(team, me, T, "a");
    expect(await store.waitForChange(team, 0)).toBe(1);
    // A phone that saw version 7 before a restart.
    expect(await store.waitForChange(team, 7)).toBe(1);
  });

  it("answers with nothing new after the time limit, and lets go when the phone goes away", async () => {
    const store = new TeamStore();
    const team = randomId();
    store.put(team, randomId(), T, "me", true);
    expect(await store.waitForChange(team, 0, 20)).toBe(0);
    let stop: () => void = () => {};
    const gone = store.waitForChange(team, 0, 10_000, (s) => (stop = s));
    expect(store.waitingCount()).toBe(1);
    stop();
    expect(await gone).toBe(0);
    expect(store.waitingCount()).toBe(0);
  });

  it("withdrawing a message counts as a change too (a stand-down)", async () => {
    const store = new TeamStore();
    const team = randomId();
    const me = randomId();
    store.put(team, me, T, "me", true);
    const m = store.postMessage(team, me, T, "a");
    const waiting = store.waitForChange(team, 1);
    store.deleteMessage(team, m.id, me, T);
    expect(await waiting).toBe(2);
  });

  it("a retried post that was already stored wakes nobody", async () => {
    const store = new TeamStore();
    const team = randomId();
    const me = randomId();
    store.put(team, me, T, "me", true);
    store.postMessage(team, me, T, "a", undefined, "req-12345678");
    store.postMessage(team, me, T, "a", undefined, "req-12345678");
    expect(await store.waitForChange(team, -1)).toBe(1);
  });

  it("over HTTP: the wait answers when a colleague posts", async () => {
    const config = { bounds: [-1, 51, 1, 52], placesFile: "/nonexistent" } as unknown as ServerConfig;
    const store = new TeamStore();
    const app = buildApp(
      config,
      { route: async () => ({}) as never, traceEdges: async () => [] },
      undefined,
      undefined,
      undefined,
      store,
    );
    const team = randomId();
    const me = randomId();
    store.put(team, me, T, "me", true);
    const res0 = await app.inject({ method: "GET", url: `/v1/teams/${team}/wait?since=-1` });
    expect(res0.json()).toEqual({ version: 0 });
    const pending = app.inject({ method: "GET", url: `/v1/teams/${team}/wait?since=0` });
    await new Promise((r) => setTimeout(r, 20));
    await app.inject({ method: "POST", url: `/v1/teams/${team}/messages`, payload: { memberId: me, token: T, blob: "sealed" } });
    const res = await pending;
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ version: 1 });
    const gone = await app.inject({ method: "GET", url: `/v1/teams/${randomId()}/wait?since=0` });
    expect(gone.statusCode).toBe(404);
    await app.close();
  });
});

describe("finding 32: a busy member can't push out another's EMER", () => {
  it("over the cap, the oldest message of whoever holds the most goes", () => {
    const msgs = [
      { id: "emer", from: "quiet", at: 1 },
      ...Array.from({ length: 10 }, (_, i) => ({ id: `seen${i}`, from: "busy", at: 2 + i })),
    ];
    const kept = fairTrim(msgs, 6);
    expect(kept.map((m) => m.id)).toEqual(["emer", "seen5", "seen6", "seen7", "seen8", "seen9"]);
  });

  it("under the cap, nothing goes", () => {
    const msgs = [{ id: "a", from: "x", at: 1 }];
    expect(fairTrim(msgs, MAX_MESSAGES)).toBe(msgs);
  });

  it("the store keeps a quiet member's EMER however much a busy one posts", () => {
    const store = new TeamStore();
    const id = randomId();
    const quiet = randomId();
    const busy = randomId();
    store.put(id, quiet, T, "blob", true);
    store.put(id, busy, OTHER, "blob");
    const emer = store.postMessage(id, quiet, T, "emer-blob", 3600_000);
    for (let i = 0; i < MAX_MESSAGES + 50; i++) store.postMessage(id, busy, OTHER, `seen-${i}`, 3600_000);
    const team = store.get(id);
    expect(team.messages).toHaveLength(MAX_MESSAGES);
    expect(team.messages.some((m) => m.id === emer.id)).toBe(true);
  });
});
