import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildApp, MOVES_PER_MINUTE } from "../../src/app.js";
import type { ServerConfig } from "../../src/config.js";
import {
  MAX_MOVES,
  MEMBER_STALE_MS,
  NoSuchTeamError,
  randomId,
  TeamExistsError,
  TeamStore,
  TeamTokenError,
  TooManyMovesError,
} from "../../src/teams.js";

const config = { bounds: [-1, 51, 1, 52], placesFile: "/nonexistent", rateLimitPerMinute: 0 } as unknown as ServerConfig;
const router = { route: async () => ({}) as never, traceEdges: async () => [] };
const newMe = () => ({ memberId: randomId(), token: randomId() + randomId().slice(0, 16) });
type Me = ReturnType<typeof newMe>;

/** The requests the app makes. `older`: as versions up to 29 Dec 2026 make them, with no header. */
function phone(app: ReturnType<typeof buildApp>, older = false, me: Me = newMe()) {
  const headers = older ? {} : { authorization: `Bearer ${me.memberId}.${me.token}` };
  return {
    me,
    share: (team: string, create = false) =>
      app.inject({
        method: "PUT",
        url: `/v1/teams/${team}/members/${me.memberId}`,
        headers,
        payload: { token: me.token, blob: `sealed-${me.memberId}`, create },
      }),
    load: (team: string) => app.inject({ method: "GET", url: `/v1/teams/${team}`, headers }),
    wait: (team: string, since: number) => app.inject({ method: "GET", url: `/v1/teams/${team}/wait?since=${since}`, headers }),
    post: (team: string, blob: string) =>
      app.inject({ method: "POST", url: `/v1/teams/${team}/messages`, payload: { ...me, blob } }),
    withdraw: (team: string, id: string) =>
      app.inject({ method: "DELETE", url: `/v1/teams/${team}/messages/${id}`, payload: me }),
    leave: (team: string) =>
      app.inject({ method: "DELETE", url: `/v1/teams/${team}/members/${me.memberId}`, payload: { token: me.token } }),
    move: (team: string, to: string, keep: string[]) =>
      app.inject({
        method: "POST",
        url: `/v1/teams/${team}/move`,
        payload: { ...me, to, keep, sealedCode: "new code, sealed", before: "old codes, sealed" },
      }),
  };
}

describe("loading a team", () => {
  it("is for its members", async () => {
    const app = buildApp(config, router);
    const [team, starter, joiner, outsider] = [randomId(), phone(app), phone(app), phone(app)];
    await starter.share(team, true);
    await joiner.share(team);
    for (const p of [starter, joiner]) {
      const res = await p.load(team);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ lead: starter.me.memberId });
      expect(res.json().members).toHaveLength(2);
      expect((await p.wait(team, -1)).statusCode).toBe(200);
    }
    const wrongToken = phone(app, false, { ...starter.me, token: outsider.me.token });
    for (const p of [outsider, wrongToken, phone(app, true)]) {
      for (const res of [await p.load(team), await p.wait(team, -1)]) {
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe("not-in-team");
        expect(res.body).not.toContain("sealed-");
      }
    }
    for (const authorization of ["", "Bearer", "Bearer x.y", `Basic ${starter.me.memberId}.${starter.me.token}`]) {
      const res = await app.inject({ method: "GET", url: `/v1/teams/${team}`, headers: { authorization } });
      expect(res.statusCode).toBe(403);
    }
    await joiner.leave(team);
    expect((await joiner.load(team)).statusCode).toBe(403);
  });

  it("an older app starts, joins, loads, waits, posts and withdraws as before, with newer ones too", async () => {
    const app = buildApp(config, router);
    for (const [first, second] of [
      [phone(app, true), phone(app, true)],
      [phone(app, true), phone(app)],
      [phone(app), phone(app, true)],
    ] as const) {
      const team = randomId();
      expect((await first.share(team, true)).statusCode).toBe(200);
      expect((await second.share(team)).statusCode).toBe(200);
      for (const p of [first, second]) {
        expect((await p.load(team)).json().members).toHaveLength(2);
        expect((await p.wait(team, -1)).json()).toEqual({ version: 0 });
      }
      const id = (await first.post(team, "emer")).json().id;
      expect((await second.load(team)).json().messages).toMatchObject([{ id, blob: "emer" }]);
      expect((await first.withdraw(team, id)).statusCode).toBe(200);
    }
  });

  it("once the older app has left, been updated, or dropped off, the token is needed again", async () => {
    let now = 0;
    const app = buildApp(config, router, undefined, undefined, undefined, new TeamStore(() => now));
    const [team, starter, older] = [randomId(), phone(app), phone(app, true)];
    await starter.share(team, true);
    await older.share(team);
    expect((await older.load(team)).statusCode).toBe(200);
    await phone(app, false, older.me).share(team);
    expect((await older.load(team)).statusCode).toBe(403);
    await older.share(team);
    expect((await older.load(team)).statusCode).toBe(200);
    now += MEMBER_STALE_MS + 1;
    await starter.share(team);
    expect((await older.load(team)).statusCode).toBe(403);
    // Back again: its next share is all it takes.
    await older.share(team);
    expect((await older.load(team)).statusCode).toBe(200);
    await older.leave(team);
    expect((await older.load(team)).statusCode).toBe(403);
  });

  it("lets the web app send its token (CORS)", async () => {
    const res = await buildApp(config, router).inject({
      method: "OPTIONS",
      url: `/v1/teams/${randomId()}`,
      headers: {
        origin: "https://bluerouteapp.com",
        "access-control-request-method": "GET",
        "access-control-request-headers": "authorization,x-app-version",
      },
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers["access-control-allow-headers"]).toContain("authorization");
  });
});

describe("changing the code, and removing someone", () => {
  async function team3() {
    const app = buildApp(config, router);
    const [team, to, a, b, c] = [randomId(), randomId(), phone(app), phone(app), phone(app)];
    await a.share(team, true);
    await b.share(team);
    await c.share(team);
    return { app, team, to, a, b, c };
  }

  it("those kept are told the new code; the one removed isn't, and the old ID is finished with", async () => {
    const { team, to, a, b, c } = await team3();
    const endsAt = (await a.load(team)).json().expiresAt;
    const res = await a.move(team, to, [b.me.memberId]);
    expect(res.json()).toEqual({ expiresAt: endsAt });
    for (const p of [a, b]) {
      expect((await p.load(team)).json()).toEqual({ expiresAt: endsAt, members: [], messages: [], moved: "new code, sealed" });
      expect((await p.share(to)).json()).toEqual({ expiresAt: endsAt });
    }
    expect((await b.load(to)).json()).toMatchObject({ lead: a.me.memberId, before: "old codes, sealed" });
    expect((await b.load(to)).json().members).toHaveLength(2);
    expect((await c.load(team)).statusCode).toBe(404);
    expect((await c.share(team, true)).statusCode).toBe(404);
    expect((await c.post(team, "x")).statusCode).toBe(404);
    expect((await c.load(to)).statusCode).toBe(403);
    expect((await c.post(to, "x")).statusCode).toBe(403);
  });

  it("keeps live messages from those kept, and one sent to the old ID just after still arrives", async () => {
    const { team, to, a, b, c } = await team3();
    const kept = (await b.post(team, "emer")).json().id;
    await c.post(team, "from c");
    await a.move(team, to, [b.me.memberId]);
    const late = await b.post(team, "late emer");
    expect(late.statusCode).toBe(200);
    await a.share(to);
    const blobs = () => a.load(to).then((r) => r.json().messages.map((m: { blob: string }) => m.blob));
    expect(await blobs()).toEqual(["emer", "late emer"]);
    expect((await b.withdraw(team, kept)).statusCode).toBe(200);
    expect(await blobs()).toEqual(["late emer"]);
  });

  it("an EMER's address sent to the old ID after the change reaches the team once, and goes when the EMER does", () => {
    let now = 0;
    const store = new TeamStore(() => now);
    const [team, to] = [randomId(), randomId()];
    const [a, b, c] = [newMe(), newMe(), newMe()];
    for (const m of [a, b, c]) store.put(team, m.memberId, m.token, "sealed", m === a);
    const hour = 3600_000;
    const emer = store.postMessage(team, b.memberId, b.token, "emer", hour, "rid-emer-0001");
    store.move(team, a, to, [b.memberId], "x", "y");
    now = 5000;
    const send = () => store.postMessage(team, b.memberId, b.token, "address", hour - 5000 - 60_000, "rid-addr-0001");
    send();
    send();
    const blobs = () => store.get(to).messages.map((m) => m.blob);
    expect(blobs()).toEqual(["emer", "address"]);
    expect(store.get(to).messages[1]!.expiresAt).toBeLessThan(emer.expiresAt);
    // Someone removed can't add one.
    expect(() => store.postMessage(team, c.memberId, c.token, "address", hour, "rid-addr-0002")).toThrow(NoSuchTeamError);
    now = emer.expiresAt + 1;
    expect(blobs()).toEqual([]);
  });

  it("only the phone that started the team can, and a retry is done once", async () => {
    const { team, to, a, b } = await team3();
    expect((await b.move(team, to, [])).statusCode).toBe(403);
    expect((await a.move(team, to, [b.me.memberId])).statusCode).toBe(200);
    expect((await a.move(team, to, [b.me.memberId])).statusCode).toBe(200);
    expect((await a.move(team, randomId(), [])).statusCode).toBe(404);
    expect((await a.move(randomId(), randomId(), [])).statusCode).toBe(404);
  });

  it("wakes the phones waiting, so they move at once", async () => {
    const { team, to, a, b } = await team3();
    const waiting = b.wait(team, 0);
    await new Promise((r) => setTimeout(r, 50));
    await a.move(team, to, [b.me.memberId]);
    expect((await waiting).json()).toEqual({ version: 1 });
  });
});

describe("changing the code too often", () => {
  it("is limited by address, without limiting anything else", async () => {
    const app = buildApp({ ...config, rateLimitPerMinute: undefined }, router);
    const [team, a] = [randomId(), phone(app)];
    await a.share(team, true);
    for (let i = 0; i < MOVES_PER_MINUTE; i++) expect((await a.move(randomId(), randomId(), [])).statusCode).toBe(404);
    const res = await a.move(team, randomId(), []);
    expect(res.statusCode).toBe(429);
    expect(res.headers["retry-after"]).toBe("60");
    expect((await a.load(team)).statusCode).toBe(200);
    expect((await a.post(team, "emer")).statusCode).toBe(200);
  });
});

describe("TeamStore: moves", () => {
  const sealed = ["code", "before"] as const;

  it("a phone that was away through two changes gets there, one step at a time", () => {
    let now = 0;
    const store = new TeamStore(() => now);
    const [t1, t2, t3, a, b] = [randomId(), randomId(), randomId(), newMe(), newMe()];
    store.put(t1, a.memberId, a.token, "a", true);
    store.put(t1, b.memberId, b.token, "b");
    now += MEMBER_STALE_MS + 60_001;
    store.put(t1, a.memberId, a.token, "a");
    expect(store.load(t1, a).members).toHaveLength(1);
    store.move(t1, a, t2, [b.memberId], ...sealed);
    store.put(t2, a.memberId, a.token, "a");
    store.move(t2, a, t3, [b.memberId], "code 3", "before");
    expect(store.load(t1, b).moved).toBe("code");
    expect(store.load(t2, b).moved).toBe("code 3");
    // Something it sends before it gets there arrives too.
    expect(store.postMessage(t1, b.memberId, b.token, "emer").from).toBe(b.memberId);
    store.put(t3, b.memberId, b.token, "b");
    expect(store.load(t3, b).messages).toHaveLength(1);
  });

  it("a member's ID stays its own while it's away", () => {
    let now = 0;
    const store = new TeamStore(() => now);
    const [team, a, b] = [randomId(), newMe(), newMe()];
    store.put(team, a.memberId, a.token, "a", true);
    store.put(team, b.memberId, b.token, "b");
    now += MEMBER_STALE_MS + 60_001;
    store.sweepNow();
    for (const m of [a, b]) {
      expect(() => store.put(team, m.memberId, newMe().token, "x")).toThrow(TeamTokenError);
      store.put(team, m.memberId, m.token, "back");
    }
    expect(store.get(team).members).toHaveLength(2);
  });

  it("won't move onto a team that's there, or has been", () => {
    const store = new TeamStore();
    const [t1, t2, t3, a, b] = [randomId(), randomId(), randomId(), newMe(), newMe()];
    store.put(t1, a.memberId, a.token, "a", true);
    store.put(t2, b.memberId, b.token, "b", true);
    expect(() => store.move(t1, a, t2, [], ...sealed)).toThrow(TeamExistsError);
    expect(() => store.move(t1, a, t1, [], ...sealed)).toThrow(TeamExistsError);
    store.move(t2, b, t3, [], ...sealed);
    expect(() => store.move(t1, a, t2, [], ...sealed)).toThrow(TeamExistsError);
    expect(store.load(t1, a).members).toHaveLength(1);
  });

  it("carries on after a restart, and is gone when the team ends", () => {
    let now = 1;
    const file = join(mkdtempSync(join(tmpdir(), "teams-")), "teams.json");
    const store = new TeamStore(() => now, file);
    const [t1, t2, a, b] = [randomId(), randomId(), newMe(), newMe()];
    store.put(t1, a.memberId, a.token, "a", true, undefined, true);
    store.put(t1, b.memberId, b.token, "b", false, undefined, true);
    store.move(t1, a, t2, [b.memberId], ...sealed);
    store.put(t2, a.memberId, a.token, "a", false, undefined, true);
    store.saveNow();
    const again = new TeamStore(() => now, file);
    expect(again.load(t1, b).moved).toBe("code");
    expect(again.load(t2, a)).toMatchObject({ lead: a.memberId, before: "before" });
    expect(() => again.load(t2)).toThrow(TeamTokenError);
    expect(() => again.put(t2, b.memberId, newMe().token, "x")).toThrow(TeamTokenError);
    now += 12 * 3600_000 + 1;
    again.sweepNow();
    expect(() => again.load(t1, b)).toThrow(NoSuchTeamError);
    expect(() => again.load(t2, a)).toThrow(NoSuchTeamError);
  });

  it("a team's code changes MAX_MOVES times at most, counted through a restart; a retry isn't one", () => {
    const file = join(mkdtempSync(join(tmpdir(), "teams-")), "teams.json");
    let store = new TeamStore(undefined, file);
    const a = newMe();
    let at = randomId();
    store.put(at, a.memberId, a.token, "a", true);
    for (let i = 0; i < MAX_MOVES; i++) {
      const to = randomId();
      store.move(at, a, to, [], ...sealed);
      store.move(at, a, to, [], ...sealed);
      at = to;
      if (i === 5) {
        store.saveNow();
        store = new TeamStore(undefined, file);
      }
    }
    expect(() => store.move(at, a, randomId(), [], ...sealed)).toThrow(TooManyMovesError);
    // The team itself carries on.
    store.put(at, a.memberId, a.token, "a");
    expect(store.load(at, a).members).toHaveLength(1);
  });

  it("a stored hash of the wrong length is refused, not a server error", () => {
    const file = join(mkdtempSync(join(tmpdir(), "teams-")), "teams.json");
    const store = new TeamStore(undefined, file);
    const [team, a] = [randomId(), newMe()];
    store.put(team, a.memberId, a.token, "a", true);
    store.saveNow();
    const saved = JSON.parse(readFileSync(file, "utf8"));
    saved.teams[0].members[0].tokenHash = "abcd";
    writeFileSync(file, JSON.stringify(saved));
    const again = new TeamStore(undefined, file);
    expect(() => again.load(team, a)).toThrow(TeamTokenError);
    expect(() => again.put(team, a.memberId, a.token, "a")).toThrow(TeamTokenError);
  });

  it("leaving before moving takes the phone out of both", () => {
    const store = new TeamStore();
    const [t1, t2, a, b] = [randomId(), randomId(), newMe(), newMe()];
    store.put(t1, a.memberId, a.token, "a", true);
    store.put(t1, b.memberId, b.token, "b");
    store.move(t1, a, t2, [b.memberId], ...sealed);
    store.remove(t1, b.memberId, b.token);
    expect(() => store.load(t1, b)).toThrow(NoSuchTeamError);
    expect(() => store.postMessage(t2, b.memberId, b.token, "x")).toThrow(TeamTokenError);
  });
});
