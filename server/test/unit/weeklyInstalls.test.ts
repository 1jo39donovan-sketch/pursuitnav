import { describe, expect, it } from "vitest";
import type { DayStats, Stats } from "../../src/usage.js";
import { change, emailMessage, weeklySummary } from "../../src/weeklyInstalls.js";

// Made-up numbers only.
const day = (d: string, installs: number, versions: Record<string, number> = { "1.0.0": installs }): DayStats => ({
  day: d,
  installs,
  versions,
  counts: {
    routes_planned: 0,
    navigation_sessions: 0,
    pursuit_sessions: 0,
    timeouts: 0,
    route_failures: 0,
    server_errors: 0,
  },
});

const stats: Stats = {
  generatedAt: "2026-12-28T07:00:00.000Z",
  days: [
    day("2026-12-28", 9),
    day("2026-12-27", 41, { "1.0.0": 30, "0.9.2": 8, unknown: 3 }),
    day("2026-12-26", 38),
    day("2026-12-25", 22),
    day("2026-12-24", 47),
    day("2026-12-23", 52),
    day("2026-12-22", 55),
    day("2026-12-21", 50),
    day("2026-12-20", 30),
  ],
  weeks: [
    { week: "2026-12-28", installs: 9 },
    { week: "2026-12-21", installs: 148 },
    { week: "2026-12-14", installs: 131 },
  ],
};

const monday7am = Date.parse("2026-12-28T07:00:00Z");

describe("weekly install summary", () => {
  it("reports last week, the week before and the change", () => {
    const { subject, text } = weeklySummary(stats, monday7am);
    expect(subject).toBe("BlueRoute installs: 148 last week, +17 (+13%)");
    expect(text).toContain("BlueRoute installs, week of 21 December 2026");
    expect(text).toMatch(/Last week \(21 Dec to 27 Dec\): +148/);
    expect(text).toMatch(/The week before: +131/);
    expect(text).toMatch(/Change: +\+17 \(\+13%\)/);
  });

  it("lists the seven days Monday to Sunday, not today or the week before", () => {
    const { text } = weeklySummary(stats, monday7am);
    const days = text.split("\r\n").filter((l) => /^ {2}(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d/.test(l));
    expect(days.map((l) => l.trim().replace(/ +/g, " "))).toEqual([
      "Mon 21 Dec 50",
      "Tue 22 Dec 55",
      "Wed 23 Dec 52",
      "Thu 24 Dec 47",
      "Fri 25 Dec 22",
      "Sat 26 Dec 38",
      "Sun 27 Dec 41",
    ]);
  });

  it("splits Sunday by app version, biggest first, with no version as 'not reported'", () => {
    const { text } = weeklySummary(stats, monday7am);
    const at = text.indexOf("By app version, on Sun 27 Dec");
    expect(at).toBeGreaterThan(0);
    const block = text.slice(at).split("\r\n").slice(1, 4).map((l) => l.trim().replace(/ +/g, " "));
    expect(block).toEqual(["1.0.0 30", "0.9.2 8", "not reported 3"]);
  });

  it("says installs with usage counting off aren't counted", () => {
    expect(weeklySummary(stats, monday7am).text).toContain('"Count my usage" switched off in the app are not counted');
  });

  it("still reports the last complete week when the run is a day late", () => {
    const tuesday = Date.parse("2026-12-29T15:00:00Z");
    expect(weeklySummary(stats, tuesday).subject).toBe("BlueRoute installs: 148 last week, +17 (+13%)");
  });

  it("shows zeros, not errors, for days and weeks with no counts", () => {
    const empty: Stats = { generatedAt: "", days: [], weeks: [] };
    const { subject, text } = weeklySummary(empty, monday7am);
    expect(subject).toBe("BlueRoute installs: 0 last week, no change");
    expect(text).toMatch(/Sun 27 Dec +0/);
    expect(text).toContain("  none");
  });

  it("words the change up, down, level and from nothing", () => {
    expect(change(148, 131)).toBe("+17 (+13%)");
    expect(change(120, 131)).toBe("-11 (-8%)");
    expect(change(50, 50)).toBe("no change");
    expect(change(12, 0)).toBe("+12 (none the week before)");
  });
});

describe("weekly install email", () => {
  const summary = weeklySummary(stats, monday7am);

  it("has plain-text headers and CRLF line ends", () => {
    const mail = emailMessage({ from: "reports@example.com", to: "team@example.com", summary, now: monday7am });
    expect(mail).toContain("From: BlueRoute reports <reports@example.com>\r\n");
    expect(mail).toContain("To: team@example.com\r\n");
    expect(mail).toContain("Date: Mon, 28 Dec 2026 07:00:00 +0000\r\n");
    expect(mail).toContain("Content-Type: text/plain; charset=utf-8\r\n");
    expect(mail).not.toMatch(/[^\r]\n/);
  });

  it("refuses a header with a line break in it", () => {
    expect(() =>
      emailMessage({ from: "a@example.com\r\nBcc: x@example.com", to: "b@example.com", summary, now: monday7am }),
    ).toThrow();
  });
});
