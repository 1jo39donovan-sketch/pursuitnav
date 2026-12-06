// What the "Something went wrong" screen shows to help find the fault: a
// short code that's the same every time the same fault happens (so "BR-3F9A
// again" means something), the build, the screen, and the error itself for
// support. No location or anything personal. Pure, so it can be tested.

export interface ErrorReport {
  /** "BR-3F9A": from the error's type, message and where it was thrown. */
  code: string;
  /** "TypeError: useDutyService is not a function". */
  summary: string;
  /** The first lines of where it was thrown, for support. */
  where: string;
  build: string;
  platform: string;
  screen: string;
}

/** A short, stable code: the same fault gives the same code, a different one almost always a different code. */
export function errorCode(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `BR-${(h >>> 16).toString(16).toUpperCase().padStart(4, "0")}`;
}

/** The first few stack lines, with the long bundle URLs cut down to the file name. */
function stackLines(stack: string | undefined, max = 4): string {
  if (!stack) return "";
  return stack
    .split("\n")
    .slice(1, 1 + max)
    .map((l) => l.trim().replace(/\(?(https?:\/\/[^)\s]*\/)?([^/)\s]+):(\d+):(\d+)\)?/, "($2:$3)"))
    .join("\n");
}

export function errorReport(error: Error, build: string, platform: string, screen: string): ErrorReport {
  const summary = `${error.name}: ${error.message}`.slice(0, 300);
  const where = stackLines(error.stack);
  // The code ignores line numbers, which change with every build.
  const firstFrame = (where.split("\n")[0] ?? "").replace(/:\d+\)$/, ")");
  return { code: errorCode(`${summary}|${firstFrame}`), summary, where, build, platform, screen };
}

/** The email to support, filled in. Nothing is sent unless the crew sends it. */
export function errorEmail(r: ErrorReport, to: string): string {
  const subject = `BlueRoute error ${r.code}`;
  const body = [
    "What were you doing when this happened? (Please don't include addresses or anything about a job.)",
    "",
    "",
    "— For support —",
    `Error reference: ${r.code}`,
    `Build: ${r.build} (${r.platform})`,
    `Screen: ${r.screen}`,
    `Error: ${r.summary}`,
    ...(r.where ? [`Where:\n${r.where}`] : []),
  ].join("\n");
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
