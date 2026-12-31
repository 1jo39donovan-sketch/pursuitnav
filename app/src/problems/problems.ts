// "Report a problem" (Account): what's sent to our own server, and what the
// crew is told. It holds what they typed, its kind, the app version, the type
// of phone and the last error code: never the log, a position, a callsign or
// the install ID. Pure, so it can be tested.
import { isNoSignal, serverJson, type RequestOptions } from "../api/http";

/** The same IDs as server/src/problems.ts. */
export const KINDS = [
  { id: "route", label: "Route or directions" },
  { id: "address", label: "Address or map" },
  { id: "team", label: "Team, messages or EMER" },
  { id: "app", label: "App slow, stuck or crashed" },
  { id: "other", label: "Something else" },
] as const;
export type Kind = (typeof KINDS)[number]["id"];

export const MAX_TEXT = 500;
/** An error older than this probably isn't what's being reported. */
const RECENT_MS = 24 * 60 * 60_000;

export function recentError(kept: string | null, now: number): string | null {
  try {
    const e = JSON.parse(kept ?? "null") as { code?: unknown; at?: unknown } | null;
    if (typeof e?.code !== "string" || !/^BR-[0-9A-F]{4}$/.test(e.code) || typeof e.at !== "number") return null;
    return now - e.at <= RECENT_MS ? e.code : null;
  } catch {
    return null;
  }
}

export interface Report {
  kind: Kind;
  text: string;
  version: string;
  platform: string;
  error: string | null;
}

export function reportBody(r: Report) {
  return {
    kind: r.kind,
    text: r.text.trim().slice(0, MAX_TEXT),
    version: r.version.replace(/[^0-9A-Za-z.+ -]/g, "").slice(0, 60) || "unknown",
    platform: r.platform,
    ...(r.error ? { error: r.error } : {}),
  };
}

/** Null when it was sent; else what to tell the crew. */
export async function sendReport(server: string, r: Report, opts?: RequestOptions): Promise<string | null> {
  try {
    const res = await serverJson<{ message?: string }>(
      `${server}/v1/problems`,
      {
        method: "POST",
        // The install ID every other request carries is left out.
        headers: { "content-type": "application/json", "x-install-id": "" },
        body: JSON.stringify(reportBody(r)),
      },
      { ...opts, uncounted: true },
    );
    if (res.ok) return null;
    return res.status === 429 || res.status === 503 || res.status === 404
      ? (res.body?.message ?? "Not sent. Try again later.")
      : "Not sent. Try again later.";
  } catch (err) {
    return isNoSignal(err) ? "No signal. Try again." : "No answer. Try again.";
  }
}
