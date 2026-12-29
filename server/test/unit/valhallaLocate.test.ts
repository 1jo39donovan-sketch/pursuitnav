// Pursuit's "road the car is on" never comes from a road far away: outside
// the map data (near Tring, 27 Dec 2026) it showed one miles off, with its limit.
import { afterEach, describe, expect, it, vi } from "vitest";

import { LOCATE_CUTOFF_M, ValhallaClient } from "../../src/valhalla.js";

afterEach(() => vi.unstubAllGlobals());

function fakeValhalla(status: number, body: unknown) {
  const sent: Array<Record<string, unknown>> = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(body), { status });
  });
  return sent;
}

describe("ValhallaClient.locate", () => {
  it("asks only for roads near the car", async () => {
    const sent = fakeValhalla(200, [{ edges: null }]);
    await new ValhallaClient("http://valhalla").locate([-0.66, 51.79], 270);
    const where = (sent[0]!.locations as Array<Record<string, unknown>>)[0]!;
    expect(where.search_cutoff).toBe(LOCATE_CUTOFF_M);
    expect(LOCATE_CUTOFF_M).toBeLessThanOrEqual(100);
  });

  it("gives no road when none is within reach", async () => {
    fakeValhalla(200, [{ edges: null }]);
    expect(await new ValhallaClient("http://valhalla").locate([-0.66, 51.79], 270)).toEqual([]);
    fakeValhalla(400, { error_code: 171, error: "No suitable edges near location" });
    expect(await new ValhallaClient("http://valhalla").locate([-0.66, 51.79])).toEqual([]);
  });

  it("still fails loudly when Valhalla itself is down", async () => {
    fakeValhalla(503, { error: "busy" });
    await expect(new ValhallaClient("http://valhalla").locate([-0.1, 51.5])).rejects.toThrow();
  });
});
