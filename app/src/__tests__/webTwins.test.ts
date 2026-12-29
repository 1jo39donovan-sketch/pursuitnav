// Every browser version of a file (x.web.ts) must export the names the
// phone version (x.ts) does: the web build picks the .web.ts file, and a
// missing export only shows up there, as a crash on load ("useDutyService
// is not a function", the web app after #190, 6 Dec 2026).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "__tests__" ? [] : files(join(dir, e.name))) : [join(dir, e.name)],
  );
}

/** Names a module exports at runtime (types are left out: they vanish in the build). */
function runtimeExports(path: string): string[] {
  const text = readFileSync(path, "utf8");
  const names = new Set<string>();
  for (const m of text.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z0-9_$]+)/gm)) names.add(m[1]!);
  for (const m of text.matchAll(/^export\s+default\b/gm)) names.add(m[0] && "default");
  for (const m of text.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1]!.split(",")) {
      const p = part.trim();
      if (!p || p.startsWith("type ")) continue;
      names.add(p.split(/\s+as\s+/).pop()!.trim());
    }
  }
  return [...names].sort();
}

const twins = files(SRC)
  .filter((f) => /\.web\.tsx?$/.test(f))
  .map((web) => ({ web, phone: web.replace(/\.web(\.tsx?)$/, "$1") }))
  .filter(({ phone }) => {
    try {
      readFileSync(phone);
      return true;
    } catch {
      return false;
    }
  });

const all = files(SRC).filter((f) => /\.tsx?$/.test(f));
/** Files the web build loads: everything except a phone version that has a .web twin. */
const webLoaded = all.filter((f) => !all.includes(f.replace(/(\.tsx?)$/, ".web$1")) || /\.web\.tsx?$/.test(f));

/** Names that code loaded in the browser imports from this module. */
function importedOnWeb(phone: string): Set<string> {
  const stem = phone.replace(/\.tsx?$/, "");
  const out = new Set<string>();
  for (const f of webLoaded) {
    if (f.replace(/(\.web)?\.tsx?$/, "") === stem) continue;
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
      if (!m[2]!.startsWith(".")) continue;
      if (join(f, "..", m[2]!) !== stem || /^import\s*type/.test(m[0])) continue;
      for (const part of m[1]!.split(",")) {
        const name = part.trim();
        if (name && !name.startsWith("type ")) out.add(name.split(/\s+as\s+/)[0]!.trim());
      }
    }
  }
  return out;
}

describe("browser versions export what the phone versions do", () => {
  it("finds the pairs", () => {
    expect(twins.length).toBeGreaterThan(3);
  });
  it.each(twins.map((t) => [t.web.slice(SRC.length + 1), t] as const))("%s", (_name, { web, phone }) => {
    // Only names something in the browser imports: a phone-only helper (toFix,
    // SERVICE_MODES) used only by phone-only code is fine to leave out.
    const needed = importedOnWeb(phone);
    const missing = runtimeExports(phone).filter((n) => needed.has(n) && !runtimeExports(web).includes(n));
    expect(missing).toEqual([]);
  });
});
