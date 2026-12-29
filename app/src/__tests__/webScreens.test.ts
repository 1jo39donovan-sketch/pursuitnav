import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The web build writes a page for each screen, so a reload or a link straight
// to it (…/app/account) loads with HTTP 200, not 404 (B21).
describe("web app: every screen has its own page", () => {
  it("lists every route in src/app", () => {
    const script = readFileSync(join(__dirname, "../../scripts/web-app-shell.mjs"), "utf8");
    const listed = JSON.parse(script.match(/export const SCREENS = (\[[^\]]*\])/)![1]!) as string[];
    const tabs = readdirSync(join(__dirname, "../app/(tabs)")).filter((f) => f.endsWith(".tsx") && !f.startsWith("_") && f !== "index.tsx");
    const stack = readdirSync(join(__dirname, "../app")).filter((f) => f.endsWith(".tsx") && !f.startsWith("_"));
    for (const f of [...tabs, ...stack]) expect(listed, f).toContain(f.replace(/\.tsx$/, ""));
  });
});
