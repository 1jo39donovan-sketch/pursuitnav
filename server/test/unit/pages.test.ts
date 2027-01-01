import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/app.js";
import type { ServerConfig } from "../../src/config.js";
import type { Router } from "../../src/valhalla.js";

const app = (contactEmail?: string) =>
  buildApp({ bounds: [-0.8, 51.2, 0.6, 51.8], contactEmail } as ServerConfig, {} as Router);

describe("privacy and support pages", () => {
  it("can be written into the website the way web.yml does", async () => {
    // Plain Node, no build: an import in pages.ts broke the website's update on 31 Dec 2026, after the merge.
    const out = mkdtempSync(join(tmpdir(), "site-"));
    const script = fileURLToPath(new URL("../../../site/pages.mjs", import.meta.url));
    execFileSync(process.execPath, ["--experimental-strip-types", script, out, "support@example.com"], { stdio: "pipe" });
    const res = await app("support@example.com").inject({ url: "/privacy" });
    expect(readFileSync(join(out, "privacy.html"), "utf8")).toBe(res.body);
  });

  it("serves both as HTML", async () => {
    for (const url of ["/privacy", "/support", "/terms"]) {
      const res = await app().inject({ method: "GET", url });
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.body).toContain("BlueRoute");
      expect(res.body).toContain("an OPSVALE LTD product");
      // The details UK law asks a company's website to show.
      expect(res.body).toContain("company number 17605107");
      expect(res.body).toContain("128 City Road, London EC1V 2NX");
    }
  });

  it("shows the contact email when set, escaped", async () => {
    const res = await app("help@example.org").inject({ method: "GET", url: "/privacy" });
    expect(res.body).toContain('href="mailto:help@example.org"');
    const odd = await app('a"<b>@example.org').inject({ method: "GET", url: "/support" });
    expect(odd.body).not.toContain('a"<b>');
  });

  it("says where address searches go, and that they're only kept in memory", async () => {
    const res = await app().inject({ method: "GET", url: "/privacy" });
    expect(res.body).toContain("OS Names API");
    expect(res.body).toContain("only if the server is set up with it");
    expect(res.body).toContain("in memory for up to 24 hours");
    expect(res.body).toContain("never written to disk or logged");
    expect(res.body).toContain("House-number search runs");
  });

  it("says waitlist emails are only for telling people when the app is in the stores", async () => {
    const res = await app().inject({ method: "GET", url: "/privacy" });
    expect(res.body).toContain("only to\ntell you when BlueRoute is in the App Store and Google Play");
    expect(res.body).not.toContain("no tracking");
  });

  it("says emails are stored in the United States, beside the address and in the policy", async () => {
    const privacy = (await app("help@example.org").inject({ method: "GET", url: "/privacy" })).body;
    expect(privacy).toContain('id="emails"');
    expect(privacy).toContain("isn’t covered by the UK-US data bridge");
    expect(privacy).toContain("don’t have a UK-approved transfer agreement");
    for (const url of ["/privacy", "/support"]) {
      const { body } = await app("help@example.org").inject({ method: "GET", url });
      expect(body).toContain("Emails to us are stored in the United States");
      expect(body).toContain('href="/privacy#emails"');
      // Without an address there's nothing to email.
      const none = await app().inject({ method: "GET", url });
      expect(none.body).not.toContain("Emails to us are stored");
    }
  });

  it("gives the legal reasons, suppliers, rights and how to complain", async () => {
    const { body } = await app("help@example.org").inject({ method: "GET", url: "/privacy" });
    for (const heading of [
      "Our legal reasons for using your information",
      "Companies that handle information for us",
      "Information sent outside the UK",
      "How long we keep emails",
      "Your rights",
    ])
      expect(body).toContain(`<h2>${heading}</h2>`);
    expect(body).toContain("https://ico.org.uk/make-a-complaint");
    // Phones do keep a sealed copy of team messages.
    expect(body).not.toContain("don’t save\nthem");
  });

  it("puts the responsibility for driving and for blue-light routes on the user", async () => {
    const res = await app().inject({ method: "GET", url: "/terms" });
    expect(res.body).toContain("solely responsible for how the vehicle is driven");
    expect(res.body).toContain("is your\n    decision alone");
    expect(res.body).toContain("“as is”");
    // What UK law doesn't let anyone exclude stays.
    expect(res.body).toContain("death or personal injury caused by negligence");
  });

  it("points at GitHub issues without one", async () => {
    const res = await app().inject({ method: "GET", url: "/support" });
    expect(res.body).toContain("github.com/1jo39donovan-sketch/pursuitnav/issues");
  });

  it("sends the root to the support page", async () => {
    const res = await app().inject({ method: "GET", url: "/" });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("/support");
  });
});
