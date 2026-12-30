import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/app.js";
import type { ServerConfig } from "../../src/config.js";
import { DoorStore } from "../../src/doors.js";
import { ASK_MS, INVITE_MS, LAPSE_DAYS, MAX_NEW_TEAMS_PER_HOUR, StandingStore } from "../../src/standing.js";
import { NEW_TEAMS_PER_HOUR, NEW_TEAMS_PER_SITE } from "../../src/standingRoutes.js";
import { randomId, TeamStore } from "../../src/teams.js";

const config = { bounds: [-1, 51, 1, 52], placesFile: "/nonexistent", rateLimitPerMinute: 0 } as unknown as ServerConfig;
const router = { route: async () => ({}) as never, traceEdges: async () => [] };
const HOUR = 3600_000;
const DAY = 24 * HOUR;

function world(dir?: string, perMinute = 0) {
  const clock = { now: Date.UTC(2027, 0, 1) };
  const files = dir ? { teams: join(dir, "teams.json"), standing: join(dir, "standing.json") } : undefined;
  const teams = new TeamStore(() => clock.now, files?.teams);
  const store = new StandingStore(teams, () => clock.now, files?.standing);
  const app = buildApp({ ...config, rateLimitPerMinute: perMinute }, router, undefined, undefined, undefined, teams, undefined, undefined, undefined, undefined, store);
  const phone = () => {
    const me = { memberId: randomId(), token: randomId() + randomId().slice(0, 16) };
    const headers = { authorization: `Bearer ${me.memberId}.${me.token}` };
    const call = (method: "GET" | "PUT" | "POST" | "DELETE", url: string, payload?: object) =>
      app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
    return {
      me,
      call,
      load: (id: string) => call("GET", `/v1/standing/${id}`),
      share: (teamId: string, create = false) =>
        call("PUT", `/v1/teams/${teamId}/members/${me.memberId}`, { token: me.token, blob: `at-${me.memberId}`, create }),
      team: (teamId: string) => call("GET", `/v1/teams/${teamId}`),
      post: (teamId: string, blob: string) => call("POST", `/v1/teams/${teamId}/messages`, { ...me, blob }),
    };
  };
  type Phone = ReturnType<typeof phone>;
  const start = async () => {
    const [id, teamId, a] = [randomId(), randomId(), phone()];
    expect((await a.call("PUT", `/v1/standing/${id}`, { teamId, name: "name", key: "key-a", info: "info-a" })).statusCode).toBe(200);
    return { id, teamId, a };
  };
  const ask = async (id: string, by: Phone, who = phone()) => {
    const inviteId = randomId();
    expect((await by.call("POST", `/v1/standing/${id}/invites`, { inviteId, sealed: "invite" })).statusCode).toBe(200);
    const res = await who.call("POST", "/v1/standing-invites", { inviteId, blob: "me" });
    expect(res.json()).toEqual({ id });
    return { who, inviteId };
  };
  const letIn = (id: string, teamId: string, admin: Phone, who: Phone) =>
    admin.call("POST", `/v1/standing/${id}/asks/${who.me.memberId}`, { teamId, key: "their-key", info: "their-info" });
  const join_ = async (id: string, teamId: string, admin: Phone) => {
    const { who } = await ask(id, admin);
    expect((await letIn(id, teamId, admin, who)).statusCode).toBe(200);
    return who;
  };
  const remove = (id: string, admin: Phone, gone: Phone, stay: Phone[], to = randomId()) =>
    admin.call("POST", `/v1/standing/${id}/members/${gone.me.memberId}/remove`, {
      teamId: to,
      name: "name-2",
      keys: stay.map((p) => ({ memberId: p.me.memberId, key: `new-${p.me.memberId}`, info: "info-2" })),
      sealedCode: "new code",
      before: "old codes",
    });
  return { clock, teams, store, app, phone, start, ask, letIn, join: join_, remove };
}

describe("starting permanent teams in bulk", () => {
  const first = () => ({ teamId: randomId(), name: "n", key: "k", info: "i" });

  it("is limited for everyone together, for an hour, and a repeat isn't counted", () => {
    const { store, clock } = world();
    const who = () => ({ memberId: randomId(), token: "t".repeat(48) });
    const [id, me, body] = [randomId(), who(), first()];
    for (let i = 0; i < 5; i++) store.create(id, me, body);
    for (let i = 1; i < MAX_NEW_TEAMS_PER_HOUR; i++) store.create(randomId(), who(), first());
    expect(() => store.create(randomId(), who(), first())).toThrow("Try again in an hour");
    clock.now += HOUR;
    store.create(randomId(), who(), first());
  });

  it("is limited per connection, whichever of its IPv6 addresses is used", async () => {
    const { app, phone } = world(undefined, 1000);
    const start = async (ip: string) => {
      const { me } = phone();
      return (await app.inject({
        method: "PUT", url: `/v1/standing/${randomId()}`, payload: first(),
        headers: { authorization: `Bearer ${me.memberId}.${me.token}`, "x-forwarded-for": ip },
      })).statusCode;
    };
    const codes = [];
    for (let i = 1; i <= NEW_TEAMS_PER_HOUR + 1; i++) codes.push(await start(`2001:db8:1:2::${i}`));
    expect(codes).toEqual([...Array(NEW_TEAMS_PER_HOUR).fill(200), 429]);
    // The rest of its /48 shares a second limit; the next /48 has its own.
    const site = [];
    for (let i = 0; i <= NEW_TEAMS_PER_SITE - NEW_TEAMS_PER_HOUR; i++) site.push(await start(`2001:db8:1:${i + 3}::1`));
    expect(site).toEqual([...Array(NEW_TEAMS_PER_SITE - NEW_TEAMS_PER_HOUR).fill(200), 429]);
    expect(await start("2001:db8:2:1::1")).toBe(200);
  });
});

describe("joining a permanent team", () => {
  it("takes an invite and an admin's yes", async () => {
    const w = world();
    const { id, teamId, a } = await w.start();
    const { who: b, inviteId } = await w.ask(id, a);
    // Waiting: nothing about the team, and no way into what it shares.
    expect((await b.load(id)).json()).toEqual({ waiting: true });
    expect((await b.share(teamId, true)).statusCode).toBe(403);
    expect((await b.team(teamId)).statusCode).toBe(403);
    expect((await a.load(id)).json().asks).toEqual([{ memberId: b.me.memberId, blob: "me", invite: "invite" }]);
    // One use.
    expect((await w.phone().call("POST", "/v1/standing-invites", { inviteId, blob: "me" })).statusCode).toBe(404);
    expect((await w.letIn(id, teamId, a, b)).statusCode).toBe(200);
    expect((await b.load(id)).json()).toMatchObject({ waiting: false, teamId, key: "their-key", admin: false, asks: [] });
    expect((await b.share(teamId)).statusCode).toBe(200);
    expect((await a.team(teamId)).json().members).toHaveLength(1);
  });

  it("lets any member invite, but only an admin let someone in", async () => {
    const w = world();
    const { id, teamId, a } = await w.start();
    const b = await w.join(id, teamId, a);
    const { who: c } = await w.ask(id, b);
    expect((await b.load(id)).json().asks).toEqual([]);
    expect((await w.letIn(id, teamId, b, c)).statusCode).toBe(403);
    expect((await w.letIn(id, teamId, c, c)).statusCode).toBe(403);
    expect((await a.call("DELETE", `/v1/standing/${id}/asks/${c.me.memberId}`)).statusCode).toBe(200);
    expect((await c.load(id)).statusCode).toBe(403);
  });

  it("stops invites after 24 hours, and waiting after 7 days", async () => {
    const w = world();
    const { id, teamId, a } = await w.start();
    const inviteId = randomId();
    await a.call("POST", `/v1/standing/${id}/invites`, { inviteId, sealed: "invite" });
    const { who: b } = await w.ask(id, a);
    w.clock.now += INVITE_MS;
    expect((await w.phone().call("POST", "/v1/standing-invites", { inviteId, blob: "me" })).statusCode).toBe(404);
    w.clock.now += ASK_MS - INVITE_MS;
    w.store.sweep();
    expect((await a.load(id)).json().asks).toEqual([]);
    expect((await w.letIn(id, teamId, a, b)).statusCode).toBe(404);
    expect((await b.load(id)).statusCode).toBe(403);
  });

  it("can't be done with someone else's token, or none", async () => {
    const w = world();
    const { id, teamId, a } = await w.start();
    const outsider = w.phone();
    const fake = { authorization: `Bearer ${a.me.memberId}.${outsider.me.token}` };
    for (const headers of [{}, fake]) {
      for (const url of [`/v1/standing/${id}`, `/v1/teams/${teamId}`, `/v1/teams/${teamId}/wait?since=-1`])
        expect((await w.app.inject({ method: "GET", url, headers })).statusCode).toBe(403);
    }
    expect((await outsider.call("DELETE", `/v1/standing/${id}`)).statusCode).toBe(403);
    expect((await outsider.post(teamId, "hello")).statusCode).toBe(403);
    // Nor can the team's ID be used to start a 12-hour team.
    expect((await outsider.share(teamId, true)).statusCode).toBe(403);
  });
});

describe("what a permanent team shares", () => {
  it("goes within 12 hours, and the team is still there", async () => {
    const w = world();
    const { id, teamId, a } = await w.start();
    const b = await w.join(id, teamId, a);
    await a.share(teamId);
    const posted = await a.post(teamId, "caution");
    expect(posted.json().expiresAt - w.clock.now).toBeLessThanOrEqual(12 * HOUR);
    // Kept in use by b all along: a's message still goes on time.
    for (let h = 0; h < 13; h++) {
      w.clock.now += HOUR;
      await b.share(teamId);
    }
    const later = (await b.team(teamId)).json();
    expect(later.messages).toEqual([]);
    expect(later.members.map((m: { memberId: string }) => m.memberId)).toEqual([b.me.memberId]);
    w.clock.now += 13 * HOUR;
    w.teams.sweepNow();
    expect((await a.team(teamId)).json()).toMatchObject({ members: [], messages: [] });
    expect((await a.share(teamId)).statusCode).toBe(200);
    expect((await b.team(teamId)).json().members).toHaveLength(1);
  });

  it("forgets a push alert's token 12 hours after signing on", async () => {
    const w = world();
    const { teamId, a } = await w.start();
    await a.share(teamId);
    w.teams.setPush(teamId, a.me.memberId, a.me.token, "ab".repeat(32), w.clock.now);
    w.clock.now += 12 * HOUR + 60_001;
    w.teams.sweepNow();
    const held = (w.teams as unknown as { teams: Map<string, { push: Map<string, unknown> }> }).teams.get(teamId);
    expect(held?.push.size ?? 0).toBe(0);
  });

  it("tells phones when the members change", async () => {
    const w = world();
    const { id, teamId, a } = await w.start();
    await a.share(teamId);
    const before = (await a.team(teamId)).json().standing;
    const since = (await a.call("GET", `/v1/teams/${teamId}/wait?since=-1`)).json().version;
    const waiting = a.call("GET", `/v1/teams/${teamId}/wait?since=${since}`);
    await w.ask(id, a);
    expect((await waiting).json().version).toBeGreaterThan(since);
    expect((await a.team(teamId)).json().standing).toBeGreaterThan(before);
  });
});

describe("admins", () => {
  it("can make others admins, and the last one can't step down or leave", async () => {
    const w = world();
    const { id, teamId, a } = await w.start();
    const b = await w.join(id, teamId, a);
    const set = (by: typeof a, who: typeof a, admin: boolean) =>
      by.call("PUT", `/v1/standing/${id}/members/${who.me.memberId}/admin`, { admin });
    expect((await set(b, b, true)).statusCode).toBe(403);
    expect((await set(a, a, false)).json().error).toBe("last-admin");
    expect((await a.call("DELETE", `/v1/standing/${id}/me`)).json().error).toBe("last-admin");
    expect((await set(a, b, true)).statusCode).toBe(200);
    expect((await a.call("DELETE", `/v1/standing/${id}/me`)).statusCode).toBe(200);
    expect((await a.load(id)).statusCode).toBe(403);
    expect((await a.team(teamId)).statusCode).toBe(403);
    expect((await b.load(id)).json()).toMatchObject({ admin: true, members: [{ memberId: b.me.memberId }] });
  });

  it("remove someone, with a new key for the rest and a live message kept", async () => {
    const w = world();
    const { id, teamId, a } = await w.start();
    const [b, c, off] = [await w.join(id, teamId, a), await w.join(id, teamId, a), await w.join(id, teamId, a)];
    const { who: waiting } = await w.ask(id, b);
    for (const p of [a, b, c]) await p.share(teamId);
    await b.post(teamId, "emer");
    await c.post(teamId, "from c");
    const to = randomId();
    expect((await w.remove(id, b, c, [a, b, off], to)).statusCode).toBe(403);
    // Someone left out of the new keys would be locked out: refused.
    expect((await w.remove(id, a, c, [a, b], to)).json().error).toBe("changed");
    expect((await w.remove(id, a, c, [a, b, off], to)).statusCode).toBe(200);
    expect((await w.remove(id, a, c, [a, b, off], to)).statusCode).toBe(200);
    for (const res of [await c.load(id), await c.team(to), await c.share(to, true), await c.post(to, "x")])
      expect(res.statusCode).toBe(403);
    expect((await c.team(teamId)).statusCode).toBe(404);
    expect((await c.share(teamId, true)).statusCode).toBe(404);
    expect((await waiting.load(id)).statusCode).toBe(403);
    // Signed on: told where to go. Off for a month: gets its own copy of the key.
    expect((await b.team(teamId)).json().moved).toBe("new code");
    expect((await b.team(to)).json().messages.map((m: { blob: string }) => m.blob)).toEqual(["emer"]);
    w.clock.now += 30 * DAY;
    w.teams.sweepNow();
    w.store.sweep();
    expect((await off.load(id)).json()).toMatchObject({ teamId: to, key: `new-${off.me.memberId}` });
    expect((await off.share(to)).statusCode).toBe(200);
  });

  it("don't remove anyone who was let in since they looked", async () => {
    const w = world();
    const { id, teamId, a } = await w.start();
    const b = await w.join(id, teamId, a);
    const { who: c } = await w.ask(id, a);
    const to = randomId();
    expect((await w.remove(id, a, b, [a], to)).statusCode).toBe(200);
    expect((await w.letIn(id, teamId, a, c)).statusCode).toBe(409);
  });

  it("can end the team for everyone", async () => {
    const w = world();
    const { id, teamId, a } = await w.start();
    const b = await w.join(id, teamId, a);
    await b.share(teamId);
    expect((await b.call("DELETE", `/v1/standing/${id}`)).statusCode).toBe(403);
    expect((await a.call("DELETE", `/v1/standing/${id}`)).statusCode).toBe(200);
    expect((await b.load(id)).statusCode).toBe(410);
    expect((await b.team(teamId)).statusCode).toBe(404);
    expect((await b.share(teamId, true)).statusCode).toBe(404);
    expect((await b.load(randomId())).statusCode).toBe(404);
  });
});

describe("a membership not used", () => {
  it("lapses after 90 days, and an admin is always left", async () => {
    const w = world();
    const { id, teamId, a } = await w.start();
    const [b, c] = [await w.join(id, teamId, a), await w.join(id, teamId, a)];
    w.clock.now += LAPSE_DAYS * DAY;
    await b.share(teamId);
    await c.load(id);
    w.store.sweep();
    expect((await b.load(id)).json().members).toHaveLength(3);
    w.clock.now += DAY;
    w.store.sweep();
    expect((await a.load(id)).statusCode).toBe(403);
    expect((await b.load(id)).json()).toMatchObject({ admin: true });
    expect((await c.load(id)).json()).toMatchObject({ admin: false });
    w.clock.now += (LAPSE_DAYS + 1) * DAY;
    w.store.sweep();
    expect((await b.load(id)).statusCode).toBe(410);
  });
});

describe("a restart", () => {
  it("brings permanent teams back, and never a removed member", async () => {
    const dir = mkdtempSync(join(tmpdir(), "standing-"));
    const w = world(dir);
    const { id, teamId, a } = await w.start();
    const b = await w.join(id, teamId, a);
    await a.share(teamId);
    await b.share(teamId);
    w.teams.saveNow();
    const old = readFileSync(join(dir, "teams.json"));
    const to = randomId();
    await w.remove(id, a, b, [a], to);
    const file = readFileSync(join(dir, "standing.json"), "utf8");
    for (const p of [a, b]) expect(file).not.toContain(p.me.token);
    expect(file).not.toContain(b.me.memberId);
    // The live teams' file as it was a moment before the removal (a crash in between).
    writeFileSync(join(dir, "teams.json"), old);
    const again = world(dir);
    again.clock.now = w.clock.now;
    const as = (p: typeof a, url: string) =>
      again.app.inject({ method: "GET", url, headers: { authorization: `Bearer ${p.me.memberId}.${p.me.token}` } });
    expect((await as(a, `/v1/standing/${id}`)).json()).toMatchObject({ teamId: to, admin: true });
    expect((await as(a, `/v1/teams/${to}`)).statusCode).toBe(200);
    expect((await as(b, `/v1/teams/${teamId}`)).statusCode).toBe(404);
  });

  it("keeps a file it can't read, rather than writing over it", () => {
    const dir = mkdtempSync(join(tmpdir(), "standing-"));
    writeFileSync(join(dir, "standing.json"), "{half");
    const w = world(dir);
    w.store.saveNow();
    expect(JSON.parse(readFileSync(join(dir, "standing.json"), "utf8")).teams).toEqual([]);
  });
});

describe("a permanent team's door numbers", () => {
  const setUp = async (dir?: string) => {
    const w = world(dir);
    w.store.doors = new DoorStore(dir ? join(dir, "doors.sqlite") : undefined);
    const t = await w.start();
    const b = await w.join(t.id, t.teamId, t.a);
    const [one, two] = [randomId(), randomId()];
    const at = `/v1/standing/${t.id}/doors`;
    const add = (who: typeof b, doorId: string, first?: object) =>
      who.call("PUT", `${at}/${doorId}`, { blob: `sealed-${doorId}`, ...(first ? { first } : {}) });
    const list = async (who: typeof b) => (await who.call("GET", at)).json().doors?.map((d: { id: string }) => d.id);
    return { ...w, ...t, b, one, two, at, add, list, key: { teamId: t.teamId, key: "door-key" } };
  };

  it("are the team's: any member adds and takes off, and nobody else can even read them", async () => {
    const t = await setUp();
    expect((await t.a.load(t.id)).json().doors).toEqual({ rev: 0, key: null });
    expect((await t.add(t.a, t.one, t.key)).statusCode).toBe(200);
    expect((await t.add(t.b, t.two)).statusCode).toBe(200);
    expect((await t.b.load(t.id)).json().doors).toEqual({ rev: 2, key: "door-key" });
    expect((await t.list(t.b)).sort()).toEqual([t.one, t.two].sort());
    const { who: waiting } = await t.ask(t.id, t.a);
    for (const who of [t.phone(), waiting]) {
      expect((await who.call("GET", t.at)).statusCode).toBe(403);
      expect((await t.add(who, randomId())).statusCode).toBe(403);
      expect((await who.call("DELETE", `${t.at}/${t.one}`)).statusCode).toBe(403);
    }
    expect((await t.b.call("DELETE", `${t.at}/${t.one}`)).statusCode).toBe(200);
    expect(await t.list(t.a)).toEqual([t.two]);
  });

  it("have one key: a second first number, or one for an old team key, is asked again", async () => {
    const t = await setUp();
    expect((await t.add(t.a, t.one)).statusCode).toBe(409);
    expect((await t.add(t.a, t.one, { ...t.key, teamId: randomId() })).statusCode).toBe(409);
    expect((await t.add(t.a, t.one, t.key)).statusCode).toBe(200);
    expect((await t.add(t.a, t.one, t.key)).statusCode).toBe(200); // No answer the first time.
    expect((await t.add(t.b, t.two, { ...t.key, key: "other" })).statusCode).toBe(409);
    expect((await t.a.load(t.id)).json().doors).toEqual({ rev: 1, key: "door-key" });
  });

  it("stay when someone's removed, under the new team key, and that person can't get them", async () => {
    const t = await setUp();
    await t.add(t.b, t.one, t.key);
    const path = `/v1/standing/${t.id}/members/${t.b.me.memberId}/remove`;
    const body = { teamId: randomId(), name: "n", keys: [{ memberId: t.a.me.memberId, key: "k", info: "i" }], sealedCode: "c", before: "b" };
    // A phone without this yet would lose them.
    expect((await t.a.call("POST", path, body)).statusCode).toBe(409);
    expect((await t.a.call("POST", path, { ...body, doorKey: "door-key-2" })).statusCode).toBe(200);
    expect((await t.a.load(t.id)).json().doors.key).toBe("door-key-2");
    expect(await t.list(t.a)).toEqual([t.one]);
    expect((await t.b.call("GET", t.at)).statusCode).toBe(403);
  });

  it("go when nobody can open them any more, and when the team ends", async () => {
    const t = await setUp();
    await t.add(t.a, t.one, t.key);
    const body = { teamId: randomId(), name: "n", keys: [{ memberId: t.a.me.memberId, key: "k", info: "i" }], sealedCode: "c", before: "b", doorKey: "" };
    expect((await t.a.call("POST", `/v1/standing/${t.id}/members/${t.b.me.memberId}/remove`, body)).statusCode).toBe(200);
    expect((await t.a.load(t.id)).json().doors).toEqual({ rev: 2, key: null });
    expect(await t.list(t.a)).toEqual([]);
    await t.add(t.a, t.two, { teamId: body.teamId, key: "again" });
    expect((await t.a.call("DELETE", `/v1/standing/${t.id}`)).statusCode).toBe(200);
    expect(t.store.doors!.list(t.id)).toEqual([]);
  });

  it("are there after a restart, and off where the server doesn't keep them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "doors-"));
    const t = await setUp(dir);
    await t.add(t.a, t.one, t.key);
    const again = world(dir);
    const load = async () => (await again.app.inject({ url: `/v1/standing/${t.id}`, headers: { authorization: `Bearer ${t.a.me.memberId}.${t.a.me.token}` } })).json();
    expect((await load()).doors).toBeUndefined();
    again.store.doors = new DoorStore(join(dir, "doors.sqlite"));
    expect((await load()).doors).toEqual({ rev: 1, key: "door-key" });
    expect(again.store.doors.list(t.id)).toHaveLength(1);
  });
});
