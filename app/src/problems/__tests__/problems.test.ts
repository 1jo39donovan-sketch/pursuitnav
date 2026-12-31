import { describe, expect, it } from "vitest";

import { recentError, reportBody, sendReport, type Report } from "../problems";

const report: Report = { kind: "route", text: "  Sent me round twice ", version: "1.0.0 abc1234 31 Dec 2026", platform: "ios", error: null };
const answers = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;

describe("problem reports", () => {
  it("hold only what's listed, trimmed", () => {
    expect(reportBody(report)).toEqual({ kind: "route", text: "Sent me round twice", version: "1.0.0 abc1234 31 Dec 2026", platform: "ios" });
    expect(reportBody({ ...report, error: "BR-3F9A" }).error).toBe("BR-3F9A");
  });

  it("name an error only from the last day", () => {
    const kept = JSON.stringify({ code: "BR-3F9A", at: 1_000 });
    expect(recentError(kept, 2_000)).toBe("BR-3F9A");
    expect(recentError(kept, 1_000 + 25 * 3_600_000)).toBeNull();
    for (const bad of [null, "", "{", '{"code":"x","at":1}', "7"]) expect(recentError(bad, 2_000)).toBeNull();
  });

  it("don't send the install ID", async () => {
    let sent: RequestInit | undefined;
    const fetchFn = (async (_url: string, init: RequestInit) => ((sent = init), new Response("{}"))) as unknown as typeof fetch;
    expect(await sendReport("https://x", report, { fetchFn })).toBeNull();
    expect((sent!.headers as Record<string, string>)["x-install-id"]).toBe("");
  });

  it("say why one didn't go", async () => {
    expect(await sendReport("https://x", report, { fetchFn: answers(429, { message: "Too many reports just now." }) })).toBe(
      "Too many reports just now.",
    );
    expect(await sendReport("https://x", report, { fetchFn: answers(500, null) })).toBe("Not sent. Try again later.");
    const down = (async () => {
      throw new Error("fetch failed");
    }) as unknown as typeof fetch;
    expect(await sendReport("https://x", report, { fetchFn: down })).toBe("No signal. Try again.");
  });
});
