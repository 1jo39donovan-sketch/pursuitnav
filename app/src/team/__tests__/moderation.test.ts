import { describe, expect, it } from "vitest";

import type { TeamMessage } from "../messages";
import { reportBody, reportContent, reportUrl, withoutBlocked } from "../moderation";

const AT = Date.UTC(2026, 11, 6, 10, 30);

function msg(over: Partial<TeamMessage> = {}): TeamMessage {
  return {
    v: 1,
    kind: "note",
    cs: "TEST-1",
    to: null,
    text: "Meet at the front",
    id: "m1",
    from: "member-a",
    at: AT,
    expiresAt: AT + 3600_000,
    mine: false,
    ...over,
  };
}

describe("reporting a team message", () => {
  it("leaves the text, place and sender out unless asked, and says so", () => {
    const m = msg({
      kind: "caution",
      text: "Meet at the front",
      place: { lat: 51.48, lng: -0.11, label: "Clapham Road" },
    });
    const all = decodeURIComponent(reportUrl(m, "support@bluerouteapp.com", "1", "ios"));
    expect(all).toContain("Type: Caution");
    expect(all).toContain("Sent: 2026-12-06T10:30:00.000Z");
    expect(all).toContain("Not included: the message, place and sender’s callsign");
    expect(all).not.toContain("TEST-1");
    expect(all).not.toContain("Clapham Road");
    expect(all).not.toContain("Meet at the front");
  });

  it("names only what the message holds", () => {
    const place = { lat: 51.48, lng: -0.11, label: "Clapham Road" };
    expect(reportContent(msg())).toBe("message and sender’s callsign");
    expect(reportContent(msg({ text: "", place }))).toBe("place and sender’s callsign");
    expect(reportContent(msg({ place }))).toBe("message, place and sender’s callsign");
    expect(reportContent(msg({ text: "" }))).toBe("sender’s callsign");
  });

  it("fills in what was received, who from and when, once included", () => {
    const body = reportBody(msg(), "1.2.3", "android", true);
    expect(body).toContain("Type: Note");
    expect(body).toContain("From: TEST-1");
    expect(body).toContain("Sent: 2026-12-06T10:30:00.000Z");
    expect(body).toContain("Text: Meet at the front");
    expect(body).toContain("App: 1.2.3 (android)");
    expect(body).not.toContain("member-a");
  });

  it("includes the place of a go-to or caution when asked", () => {
    const body = reportBody(
      msg({
        kind: "caution",
        text: "",
        place: { lat: 51.48, lng: -0.11, label: "Clapham Road" },
      }),
      "1",
      "ios",
      true,
    );
    expect(body).toContain("Type: Caution");
    expect(body).toContain("Place: Clapham Road");
    expect(body).not.toContain("Text:");
  });

  it("goes to support as an email the crew sends themselves", () => {
    const url = reportUrl(msg(), "support@bluerouteapp.com", "1", "android", true);
    expect(url.startsWith("mailto:support@bluerouteapp.com?subject=")).toBe(true);
    expect(decodeURIComponent(url)).toContain("reporting a team message from TEST-1");
    expect(decodeURIComponent(url)).toContain("Type: Note");
  });
});

describe("blocking a sender", () => {
  it("hides only the blocked sender's messages", () => {
    const list = [msg({ id: "1", from: "a" }), msg({ id: "2", from: "b" }), msg({ id: "3", from: "a" })];
    expect(withoutBlocked(list, new Set(["a"])).map((m) => m.id)).toEqual(["2"]);
  });

  it("never hides this phone's own messages", () => {
    const list = [msg({ id: "1", from: "me", mine: true })];
    expect(withoutBlocked(list, new Set(["me"]))).toHaveLength(1);
  });

  it("hides nothing with no one blocked", () => {
    const list = [msg({ id: "1" }), msg({ id: "2" })];
    expect(withoutBlocked(list, new Set())).toHaveLength(2);
  });
});
