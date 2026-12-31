import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Http2Server } from "node:http2";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildApp } from "../../src/app.js";
import { ApnsSender } from "../../src/push.js";
import { ALERT_EVERY_MS, MEMBER_STALE_MS, randomId, TeamStore } from "../../src/teams.js";

const T = "t".repeat(48);
const phone = (c: string) => c.repeat(64);

describe("push alerts from a team", () => {
  let now = 1_000_000;
  let at = 0;
  const setUp = (file?: string) => {
    const teams = new TeamStore(() => now, file);
    const sent = vi.fn();
    teams.onAlert = sent;
    const [team, a, b, c] = [randomId(), randomId(), randomId(), randomId()];
    teams.put(team, a!, T, "blob", true);
    teams.put(team, b!, T, "blob");
    teams.put(team, c!, T, "blob");
    return { teams, sent, team: team!, a: a!, b: b!, c: c! };
  };

  it("alerts every phone that asked, bar the sender's, and only when the sender says so", () => {
    const { teams, sent, team, a, b, c } = setUp();
    teams.setPush(team, a, T, phone("a"), ++at);
    teams.setPush(team, b, T, phone("b"), ++at);
    teams.postMessage(team, a, T, "note");
    expect(sent).not.toHaveBeenCalled();
    const m = teams.postMessage(team, a, T, "emer", 3600_000, "request-1", true);
    expect(sent).toHaveBeenCalledWith([phone("b")], m.expiresAt);
    // A retry of the same EMER doesn't sound twice.
    now += ALERT_EVERY_MS;
    teams.postMessage(team, a, T, "emer", 3600_000, "request-1", true);
    expect(sent).toHaveBeenCalledTimes(1);
    // Nor does the same member straight after; another member's does.
    teams.postMessage(team, a, T, "emer", 3600_000, "request-2", true);
    teams.postMessage(team, a, T, "emer", 3600_000, "request-3", true);
    expect(sent).toHaveBeenCalledTimes(2);
    teams.postMessage(team, c, T, "emer", 3600_000, "request-4", true);
    expect(sent).toHaveBeenLastCalledWith([phone("a"), phone("b")], expect.any(Number));
  });

  it("still alerts a phone locked so long it dropped off the list", () => {
    const { teams, sent, team, a, b } = setUp();
    teams.setPush(team, b, T, phone("b"), ++at);
    now += MEMBER_STALE_MS + 60_000;
    teams.put(team, a, T, "blob");
    expect(teams.get(team).members.map((m) => m.memberId)).toEqual([a]);
    teams.postMessage(team, a, T, "emer", 3600_000, "request-1", true);
    expect(sent).toHaveBeenCalledWith([phone("b")], expect.any(Number));
  });

  it("stops on signing off, leaving, removal from the team, or Apple saying the phone's gone", () => {
    const { teams, sent, team, a, b, c } = setUp();
    const emer = () => {
      now += ALERT_EVERY_MS;
      teams.postMessage(team, a, T, "emer", 3600_000, randomId(), true);
    };
    teams.setPush(team, b, T, phone("b"), ++at);
    teams.setPush(team, b, T, null, ++at);
    teams.setPush(team, c, T, phone("c"), ++at);
    teams.remove(team, c, T);
    emer();
    teams.put(team, c, T, "blob");
    teams.setPush(team, c, T, phone("c"), ++at);
    teams.forgetPush([phone("c")]);
    emer();
    expect(sent).not.toHaveBeenCalled();
    teams.setPush(team, b, T, phone("b"), ++at);
    teams.setPush(team, c, T, phone("c"), ++at);
    now += ALERT_EVERY_MS;
    const next = randomId();
    teams.move(team, { memberId: a, token: T }, next, [b], "sealed", "before");
    teams.postMessage(next, a, T, "emer", 3600_000, "request-9", true);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent).toHaveBeenCalledWith([phone("b")], expect.any(Number));
  });

  it("signing off holds when an earlier request arrives after it, across a code change and a restart too", () => {
    const file = join(mkdtempSync(join(tmpdir(), "push-")), "teams.json");
    const { teams, sent, team, a, b } = setUp(file);
    teams.setPush(team, b, T, null, 20);
    teams.setPush(team, b, T, phone("b"), 10);
    const next = randomId();
    teams.move(team, { memberId: a, token: T }, next, [b], "sealed", "before");
    teams.setPush(next, b, T, phone("b"), 11);
    teams.saveNow();
    const again = new TeamStore(() => now, file);
    again.onAlert = sent;
    again.setPush(next, b, T, phone("b"), 12);
    again.postMessage(next, a, T, "emer", 3600_000, "request-1", true);
    expect(sent).not.toHaveBeenCalled();
    // Signed on again after the change: an "off" for the old code that turns up now is ignored.
    again.setPush(next, b, T, phone("b"), 30);
    again.setPush(team, b, T, null, 25);
    now += ALERT_EVERY_MS;
    again.postMessage(next, a, T, "emer", 3600_000, "request-2", true);
    expect(sent).toHaveBeenCalledWith([phone("b")], expect.any(Number));
  });

  it("signing off counts even after a phone's clock that was ahead is put right", () => {
    const { teams, sent, team, a, b } = setUp();
    teams.setPush(team, b, T, phone("b"), Number.MAX_SAFE_INTEGER);
    now += 1;
    teams.setPush(team, b, T, null, now);
    teams.postMessage(team, a, T, "emer", 3600_000, "request-1", true);
    expect(sent).not.toHaveBeenCalled();
  });

  it("only the phone itself can turn its alerts on, and it isn't alerted twice after joining again", () => {
    const { teams, sent, team, a, b, c } = setUp();
    expect(() => teams.setPush(team, b, "x".repeat(48), phone("b"), ++at)).toThrow("Not in this team.");
    teams.setPush(team, b, T, phone("b"), ++at);
    teams.setPush(team, c, T, phone("b"), ++at);
    teams.postMessage(team, a, T, "emer", 3600_000, "request-1", true);
    expect(sent.mock.calls[0]![0]).toEqual([phone("b")]);
  });

  it("comes back after a restart, and goes from the saved file when the team ends", () => {
    const file = join(mkdtempSync(join(tmpdir(), "push-")), "teams.json");
    const { teams, team, a, b } = setUp(file);
    teams.setPush(team, b, T, phone("b"), ++at);
    teams.saveNow();
    const again = new TeamStore(() => now, file);
    const sent = vi.fn();
    again.onAlert = sent;
    again.postMessage(team, a, T, "emer", 3600_000, "request-1", true);
    expect(sent).toHaveBeenCalledTimes(1);
    now += 13 * 3600_000;
    again.sweepNow();
    again.saveNow();
    expect(readFileSync(file, "utf8")).not.toContain(phone("b"));
  });

  it("over the API: checks the token's shape and who's asking, and never sends it back", async () => {
    const { teams, sent, team, a, b } = setUp();
    const app = buildApp({ bounds: [-1, 50, 2, 53] } as never, {} as never, undefined, undefined, undefined, teams);
    const put = (payload: object, id = b) => app.inject({ method: "PUT", url: `/v1/teams/${team}/members/${id}/push`, payload });
    expect((await put({ token: T, push: "../evil", at: 1 })).statusCode).toBe(400);
    expect((await put({ token: "x".repeat(48), push: phone("b"), at: 1 })).statusCode).toBe(403);
    expect((await put({ token: T, push: phone("b"), at: 1 })).statusCode).toBe(200);
    const load = await app.inject({ url: `/v1/teams/${team}`, headers: { authorization: `Bearer ${a}.${T}` } });
    expect(load.statusCode).toBe(200);
    expect(load.body).not.toContain(phone("b"));
    const post = await app.inject({
      method: "POST",
      url: `/v1/teams/${team}/messages`,
      payload: { memberId: a, token: T, blob: "emer", alert: true },
    });
    expect(post.statusCode).toBe(200);
    expect(sent).toHaveBeenCalledTimes(1);
    expect((await put({ token: T, push: null, at: 2 })).statusCode).toBe(200);
    await app.close();
  });
});

describe("sending to Apple", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  let apple: Http2Server;
  let got: { headers: Record<string, unknown>; body: string }[] = [];
  let answer: (token: string) => { status: number; reason?: string };
  let sender: ApnsSender;
  const failed = vi.fn();

  beforeEach(async () => {
    got = [];
    failed.mockClear();
    answer = () => ({ status: 200 });
    apple = createServer();
    apple.on("stream", (stream, headers) => {
      let body = "";
      stream.on("data", (d) => (body += d));
      stream.on("end", () => {
        got.push({ headers, body });
        const a = answer(String(headers[":path"]).split("/").at(-1)!);
        stream.respond({ ":status": a.status });
        stream.end(a.reason ? JSON.stringify({ reason: a.reason }) : "");
      });
    });
    await new Promise<void>((r) => apple.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(apple.address() as AddressInfo).port}`;
    sender = new ApnsSender({ key: Buffer.from(pem).toString("base64"), keyId: "KEY", teamId: "TEAM", topic: "app", url }, failed);
  });
  afterEach(async () => {
    sender.close();
    await new Promise((r) => apple.close(r));
  });

  it("sends the same words to every phone, signed with the key", async () => {
    expect(await sender.alert([phone("a"), phone("b")], 5_000_000)).toEqual([]);
    expect(got.map((g) => g.headers[":path"]).sort()).toEqual([`/3/device/${phone("a")}`, `/3/device/${phone("b")}`]);
    const { headers, body } = got[0]!;
    expect(headers).toMatchObject({ "apns-topic": "app", "apns-push-type": "alert", "apns-priority": "10", "apns-collapse-id": "emer", "apns-expiration": "5000" });
    expect(JSON.parse(body)).toEqual({
      aps: {
        alert: { title: "BlueRoute", body: "Team alert: open BlueRoute" },
        sound: "emer-beeps.wav",
        "interruption-level": "time-sensitive",
      },
    });
    const [h, p, s] = String(headers.authorization).replace("bearer ", "").split(".");
    expect(JSON.parse(Buffer.from(h!, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY" });
    expect(JSON.parse(Buffer.from(p!, "base64url").toString())).toMatchObject({ iss: "TEAM" });
    expect(
      verify("sha256", Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s!, "base64url")),
    ).toBe(true);
  });

  it("says which phones are gone, and reports a failure without the phone's token", async () => {
    answer = (t) => (t === phone("a") ? { status: 410, reason: "Unregistered" } : { status: 200 });
    expect(await sender.alert([phone("a"), phone("b")], 1)).toEqual([phone("a")]);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(failed.mock.calls[0]![0]).not.toContain(phone("a"));
  });

  it("tries once more when Apple is busy", async () => {
    let n = 0;
    answer = () => (n++ ? { status: 200 } : { status: 503, reason: "ServiceUnavailable" });
    expect(await sender.alert([phone("a")], 1)).toEqual([]);
    expect(got).toHaveLength(2);
    expect(failed).not.toHaveBeenCalled();
  });

  it("Apple can't be reached: says so, and doesn't throw", async () => {
    await new Promise((r) => apple.close(r));
    expect(await sender.alert([phone("a")], 1)).toEqual([]);
    expect(failed).toHaveBeenCalledTimes(1);
    apple = createServer();
    await new Promise<void>((r) => apple.listen(0, "127.0.0.1", r));
  });

  it("a key that isn't Apple's kind is refused at once, not at the first EMER", () => {
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    for (const key of [rsa, "not a key"]) expect(() => new ApnsSender({ key, keyId: "K", teamId: "T", topic: "app" })).toThrow();
  });
});
