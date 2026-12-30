import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NoAnswerError, NoSignalError, SERVER_TIMEOUT_MS, serverJson, serverRequest, setClientHooks } from "../http";

/** A fetch that never answers, like a phone in a dead spot. */
const hangs = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
const answers = (body: unknown, status = 200) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("serverRequest", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("times out at 8 seconds as no answer (not no signal) instead of hanging", async () => {
    expect(SERVER_TIMEOUT_MS).toBe(8000);
    const result = serverJson("https://x/v1/routes", {}, { fetchFn: hangs });
    const caught = result.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(7999);
    let settled = false;
    void result.then(
      () => (settled = true),
      () => (settled = true),
    );
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await caught).toBeInstanceOf(NoAnswerError);
  });

  it("times out even when the answer starts but the body never finishes", async () => {
    const stalls = (async () => ({
      ok: true,
      status: 200,
      json: () => new Promise(() => {}),
    })) as unknown as typeof fetch;
    const caught = serverJson("https://x", {}, { fetchFn: stalls }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(SERVER_TIMEOUT_MS);
    expect(await caught).toBeInstanceOf(NoAnswerError);
  });

  it("can give a slow call longer", async () => {
    const caught = serverJson("https://x", {}, { fetchFn: hangs, timeoutMs: 30_000 }).catch((e: unknown) => e);
    let settled = false;
    void caught.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(SERVER_TIMEOUT_MS);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000 - SERVER_TIMEOUT_MS);
    expect(await caught).toBeInstanceOf(NoAnswerError);
  });

  it("calls it no signal when the network fails, whatever kind of error fetch gives", async () => {
    // A browser's TypeError, and the plain Error the phone app's fetch gives.
    for (const failure of [
      new TypeError("Network request failed"),
      new Error("fetch failed: java.net.UnknownHostException: Unable to resolve host"),
    ]) {
      const offline = (async () => {
        throw failure;
      }) as unknown as typeof fetch;
      await expect(serverJson("https://x", {}, { fetchFn: offline })).rejects.toBeInstanceOf(NoSignalError);
    }
  });

  it("passes on an error from reading the answer that isn't the network", async () => {
    const wrong = new Error("not what was asked for");
    await expect(
      serverRequest("https://x", {}, () => Promise.reject(wrong), { fetchFn: answers({}) }),
    ).rejects.toBe(wrong);
  });

  it("says aborted, not no signal, when the caller cancels", async () => {
    const controller = new AbortController();
    const caught = serverJson("https://x", { signal: controller.signal }, { fetchFn: hangs }).catch((e: unknown) => e);
    controller.abort();
    const err = (await caught) as Error;
    expect(err.name).toBe("AbortError");
    expect(err).not.toBeInstanceOf(NoSignalError);
    expect(err).not.toBeInstanceOf(NoAnswerError);
  });

  it("returns the answer, with errors from the server as a status", async () => {
    vi.useRealTimers();
    await expect(serverJson("https://x", {}, { fetchFn: answers({ a: 1 }) })).resolves.toEqual({
      ok: true,
      status: 200,
      body: { a: 1 },
      serverTiming: null,
    });
    await expect(serverJson("https://x", {}, { fetchFn: answers({ error: "no-route" }, 422) })).resolves.toMatchObject({
      ok: false,
      status: 422,
    });
  });

  it("lets a download start within the timeout and finish after it", async () => {
    const res = await serverRequest("https://x", {}, async (r) => r, { fetchFn: answers("big file") });
    await vi.advanceTimersByTimeAsync(SERVER_TIMEOUT_MS * 2);
    expect(await res.text()).toBe('"big file"');
  });
});

describe("usage hooks", () => {
  afterEach(() => {
    setClientHooks({});
    vi.useRealTimers();
  });

  it("puts the install ID and app version on every request", async () => {
    let sent: Record<string, string> = {};
    const capture = (async (_url: string, init: RequestInit) => {
      sent = init.headers as Record<string, string>;
      return new Response("{}");
    }) as unknown as typeof fetch;
    setClientHooks({ headers: () => ({ "x-install-id": "a".repeat(32), "x-app-version": "1.0.0" }) });
    await serverJson("https://x", { headers: { "content-type": "application/json" } }, { fetchFn: capture });
    expect(sent).toEqual({ "x-install-id": "a".repeat(32), "x-app-version": "1.0.0", "content-type": "application/json" });
  });

  it("reports a timeout, but not for the usage report itself", async () => {
    vi.useFakeTimers();
    let timeouts = 0;
    setClientHooks({ onTimeout: () => timeouts++ });
    const a = serverJson("https://x", {}, { fetchFn: hangs }).catch(() => {});
    const b = serverJson("https://x", {}, { fetchFn: hangs, uncounted: true }).catch(() => {});
    await vi.advanceTimersByTimeAsync(SERVER_TIMEOUT_MS);
    await Promise.all([a, b]);
    expect(timeouts).toBe(1);
  });
});
