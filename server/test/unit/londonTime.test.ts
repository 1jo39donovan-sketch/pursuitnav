import { afterEach, describe, expect, it, vi } from "vitest";
import { londonTime, ValhallaClient } from "../../src/valhalla.js";

describe("the time restriction checks use", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is London's clock, in winter and in summer", () => {
    expect(londonTime(new Date("2027-01-01T14:05:30Z"))).toBe("2027-01-01T14:05");
    expect(londonTime(new Date("2026-07-01T23:30:00Z"))).toBe("2026-07-02T00:30");
  });

  it("is this moment for a check, leaving now for a route, and none for any hour", async () => {
    const sent: { date_time?: { type: number; value?: string } }[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ error: "No path", error_code: 442 }), { status: 400 });
    });
    const valhalla = new ValhallaClient("http://valhalla.test");
    const ask = { costing: { costing: "auto", options: {} } as never, from: { point: [-0.1, 51.5] as [number, number] }, to: { point: [-0.11, 51.5] as [number, number] } };
    for (const extra of [{ distanceOnly: true }, {}, { distanceOnly: true, anyTime: true }]) {
      await expect(valhalla.route({ ...ask, ...extra })).rejects.toThrow();
    }
    expect(sent[0]!.date_time).toMatchObject({ type: 3, value: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/) });
    expect(sent[1]!.date_time).toEqual({ type: 0 });
    expect(sent[2]!.date_time).toBeUndefined();
  });
});
