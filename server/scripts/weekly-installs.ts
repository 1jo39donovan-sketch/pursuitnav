// Reads /stats and writes the weekly install email to a file, for the Weekly
// installs workflow to send. Prints nothing about the counts, the token or
// the email: GitHub Actions logs on this public repository are public.
//
//   SERVER_DOMAIN=... STATS_TOKEN=... REPORT_FROM=... REPORT_TO=... \
//     npx tsx scripts/weekly-installs.ts <out-file>
import { writeFileSync } from "node:fs";
import type { Stats } from "../src/usage.js";
import { emailMessage, weeklySummary } from "../src/weeklyInstalls.js";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const out = process.argv[2] ?? fail("Usage: weekly-installs.ts <out-file>");
const env = (name: string) => process.env[name] || fail(`The ${name} setting is missing.`);
const domain = env("SERVER_DOMAIN");
const token = env("STATS_TOKEN");
const from = env("REPORT_FROM");
const to = env("REPORT_TO");

let res: Response;
try {
  res = await fetch(`https://${domain}/stats`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30_000),
  });
} catch {
  fail("Couldn't reach the server's /stats.");
}
if (res.status === 404) fail("/stats answered 404: STATS_TOKEN isn't set on the server.");
if (res.status === 401 || res.status === 403) fail(`/stats answered ${res.status}: the STATS_TOKEN secret doesn't match the server's.`);
if (!res.ok) fail(`/stats answered ${res.status}.`);

let stats: Stats & { problems?: number };
try {
  stats = (await res.json()) as typeof stats;
  if (!Array.isArray(stats.days) || !Array.isArray(stats.weeks)) throw new Error();
} catch {
  fail("/stats didn't answer with the expected counts.");
}

const now = Date.now();
writeFileSync(out, emailMessage({ from, to, summary: weeklySummary(stats, now), now }), { mode: 0o600 });
console.log("Email written.");
