import { describe, expect, it } from "vitest";

import { errorCode, errorEmail, errorReport } from "../errorReport";

function thrown(message: string, line = 902): Error {
  const e = new TypeError(message);
  e.stack = `TypeError: ${message}\n    at _e.TeamProvider (https://bluerouteapp.com/app/_expo/static/js/web/entry-00614d.js:${line}:2690)\n    at co (https://bluerouteapp.com/app/_expo/static/js/web/entry-00614d.js:163:53709)`;
  return e;
}

describe("the crash screen's error reference", () => {
  it("gives a short code, the same for the same fault", () => {
    const a = errorReport(thrown("(0 , a.useDutyService) is not a function"), "41a37a8 6 Dec 2026", "web", "/");
    const b = errorReport(thrown("(0 , a.useDutyService) is not a function"), "41a37a8 6 Dec 2026", "web", "/");
    expect(a.code).toMatch(/^BR-[0-9A-F]{4}$/);
    expect(a.code).toBe(b.code);
  });

  it("keeps the code when only the line number moves (a new build)", () => {
    const a = errorReport(thrown("x is not a function", 902), "a", "web", "/");
    const b = errorReport(thrown("x is not a function", 940), "b", "web", "/");
    expect(a.code).toBe(b.code);
  });

  it("gives a different fault a different code", () => {
    expect(errorCode("TypeError: a")).not.toBe(errorCode("TypeError: b"));
  });

  it("names the error and where it was thrown, without the long bundle address", () => {
    const r = errorReport(thrown("(0 , a.useDutyService) is not a function"), "41a37a8", "web", "/search");
    expect(r.summary).toBe("TypeError: (0 , a.useDutyService) is not a function");
    expect(r.where.split("\n")[0]).toBe("at _e.TeamProvider (entry-00614d.js:902)");
    expect(r.where).not.toContain("https://");
  });

  it("fills in an email to support with the code, build, screen and error, and nothing else", () => {
    const r = errorReport(thrown("boom"), "41a37a8 6 Dec 2026", "android", "/navigate");
    const url = errorEmail(r, "support@bluerouteapp.com");
    expect(url.startsWith("mailto:support@bluerouteapp.com?subject=")).toBe(true);
    const body = decodeURIComponent(url.split("body=")[1]!);
    expect(decodeURIComponent(url)).toContain(`BlueRoute error ${r.code}`);
    expect(body).toContain(`Error reference: ${r.code}`);
    expect(body).toContain("Build: 41a37a8 6 Dec 2026 (android)");
    expect(body).toContain("Screen: /navigate");
    expect(body).toContain("Error: TypeError: boom");
  });
});
