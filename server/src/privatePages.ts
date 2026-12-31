// The pages only whoever runs the server sees: /usage and /problems, behind STATS_TOKEN.
import { AREA_MIN_PHONES, escape, EVIDENCE_MIN_PHONES, KEEP_DAYS, page } from "./pages.js";
import { PROBLEM_KINDS, type Problem } from "./problems.js";
import {
  FEATURES,
  PLATFORMS,
  SETTINGS,
  type EvidenceWeek,
  type Metric,
  type Stats,
  type Used,
  type UsedWeek,
} from "./usage.js";

/** The private usage page (/usage): totals only, and it reloads itself, with no scripts. */
export function usagePage(stats: Stats, activeNow: number, evidence: EvidenceWeek[] = [], problems?: number, used: UsedWeek[] = []): string {
  const today = stats.days[0];
  const week = stats.weeks[0];
  const n = (v: number | undefined) => (v ?? 0).toLocaleString("en-GB");
  const day = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const time = new Date(stats.generatedAt).toLocaleTimeString("en-GB", { timeZone: "Europe/London" });
  const tile = (label: string, value: number | undefined, what: string) =>
    `<div><strong>${n(value)}</strong><p><b>${label}</b><br>${what}</p></div>`;
  // Days here start at midnight UTC: 1am in the UK in summer.
  const starts = new Date(`${today?.day ?? stats.generatedAt.slice(0, 10)}T00:00:00Z`).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  });
  const since = starts === "00:00" ? "midnight" : "1am";
  const rows = stats.days
    .map(
      (d) =>
        `<tr><th scope="row">${day(d.day)}</th><td>${n(d.installs)}</td><td>${n(d.counts.routes_planned)}</td>` +
        `<td>${n(d.counts.navigation_sessions)}</td><td>${n(d.counts.pursuit_sessions)}</td></tr>`,
    )
    .join("\n");
  const sum = (m: Metric) => stats.days.reduce((a, d) => a + (d.counts[m] ?? 0), 0);
  const line = (label: string, value: string) => `<tr><th scope="row">${label}</th><td>${value}</td></tr>`;
  const compared = sum("routes_compared");
  const offered = sum("blue_light_offered");
  const mins = (s: number) => `${(s / 60).toFixed(1)} min`;
  const emers = (count: (m: Metric) => number) => {
    const bands = (["emer_in_10s", "emer_in_30s", "emer_in_60s", "emer_later"] as const).map(count);
    return bands.some((b) => b > 0) ? bands.map(n).join(" / ") : "none";
  };
  const evidenceRows = evidence
    .map((w) => {
      const c = w.counts;
      if (!c) return `<tr><th scope="row">${day(w.week)}</th><td>${n(w.phones)}</td><td colspan="4">too few phones to show</td></tr>`;
      return (
        `<tr><th scope="row">${day(w.week)}</th><td>${n(w.phones)}</td><td>${n(c.navigation_sessions)}</td>` +
        `<td>${n(c.emers_sent)}</td><td>${emers((m) => c[m] ?? 0)}</td><td>${n(c.screen_errors)} in ${n(c.app_opens)}</td></tr>`
      );
    })
    .join("\n");
  const [now, before] = used;
  type Named = "feature" | "setting" | "platform" | "route" | "filter";
  const phones = (w: UsedWeek | undefined, kind: Named, name: string): Used => w?.[kind][name] ?? { phones: 0, times: 0 };
  const cell = (u: Used, times: boolean) => (u.phones ? (times ? `${n(u.phones)} (${n(u.times)}×)` : n(u.phones)) : "–");
  /** This week and last side by side, most used first. */
  const usedTable = (head: string, kind: Named, names: [string, string][], times: boolean) => {
    const both = names.map(([key, label]) => ({ label, a: phones(now, kind, key), b: phones(before, kind, key) }));
    both.sort((x, y) => y.a.phones + y.b.phones - x.a.phones - x.b.phones || y.a.times + y.b.times - x.a.times - x.b.times);
    const body = both.map((r) => `<tr><th scope="row">${escape(r.label)}</th><td>${cell(r.a, times)}</td><td>${cell(r.b, times)}</td></tr>`);
    return (
      `<table>\n<thead><tr><th scope="col">${head}</th><th scope="col">This week</th><th scope="col">Last week</th></tr></thead>\n` +
      `<tbody>\n${body.join("\n") || '<tr><th scope="row">None yet</th><td>–</td><td>–</td></tr>'}\n</tbody>\n</table>`
    );
  };
  const areas = (kind: "route" | "filter"): [string, string][] =>
    [...new Set([now, before].flatMap((w) => Object.keys(w?.[kind] ?? {})))].map((b) => [b, b]);
  return page(
    "Usage",
    `<p class="muted">Updates every 30 seconds. Last updated ${time}.</p>
<div class="tiles">
${tile("Now", activeNow, "Phones and browsers with BlueRoute open in the last 5 minutes.")}
${tile("Today", today?.installs, `Different phones and browsers that have used it since ${since}.`)}
${tile("This week", week?.installs, `Different phones and browsers that have used it since ${week ? day(week.week) : "Monday"}, today included.`)}
</div>
<p class="muted">Each phone or browser counts once a day and once a week, however often it’s used. One used on three days is in three
days’ figures but only once in the week’s, so the days can add up to more than the week.</p>
<h2>Last 14 days</h2>
<table>
<thead><tr><th scope="col">Day</th><th scope="col">Phones</th><th scope="col">Routes</th><th scope="col">Drives</th><th scope="col">Pursuits</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
<p class="muted">“Phones” includes browsers. Someone using both the app and the website counts as two. Anyone
who switched off “Count my usage” is left out, except for routes. Days start at ${since} UK time.</p>
${problems === undefined ? "" : `<p><a href="/problems">Problem reports: ${n(problems)}</a></p>`}
<h2>To improve BlueRoute</h2>
<p class="muted">The last 14 days. For us only: these phones weren’t asked if their counts could be shown to anyone else.</p>
<table><tbody>
${line("App opened", n(sum("app_opens")))}
${line("Error screens", n(sum("screen_errors")))}
${line("Requests with no answer", n(sum("timeouts")))}
${line("Team messages", n(sum("messages_sent")))}
${line("Locates", n(sum("locates_sent")))}
${line("Area searches", n(sum("area_searches")))}
${line("EMERs sent / not sent", `${n(sum("emers_sent"))} / ${n(sum("emers_unsent"))}`)}
${line("EMERs reaching a phone: in 10 s / 30 s / 60 s / later", emers(sum))}
</tbody></table>
<h2>What’s used, week by week</h2>
<p class="muted">Phones, then how many times in brackets. Weeks run Monday to Sunday. For us only, like the table above. Older
versions of the app don’t report most of this, so a dash can mean not updated yet.</p>
${usedTable("Phones by type", "platform", Object.entries(PLATFORMS), false)}
${usedTable("Feature", "feature", Object.entries(FEATURES), true)}
${usedTable("Setting switched on", "setting", Object.entries(SETTINGS), false)}
${usedTable("Routes to", "route", areas("route"), true)}
<p class="muted">Routes to boroughs with fewer than ${AREA_MIN_PHONES} phones, together: ${n(now?.otherRoutes)} this week, ${n(before?.otherRoutes)} last week.</p>
${usedTable("Search area picked", "filter", areas("filter"), false)}
<p class="muted">A borough shows only with ${AREA_MIN_PHONES} phones or more, so it can’t point to one crew.</p>
<h2>Can be shown to others</h2>
<p class="muted">Counted by the server itself, the last 14 days.</p>
<table><tbody>
${line("Routes compared", n(compared))}
${line("With a quicker blue-light route", compared ? `${n(offered)} (${Math.round((offered / compared) * 100)}%)` : "none")}
${line("Standard route, average estimate", offered ? mins(sum("standard_s") / offered) : "none")}
${line("Blue-light route, average estimate", offered ? mins(sum("blue_light_s") / offered) : "none")}
${line("Failed routes", n(sum("route_failures")))}
${line("Server errors", n(sum("server_errors")))}
${line("EMER alerts Apple accepted / refused", `${n(sum("push_accepted"))} / ${n(sum("push_failed"))}`)}
</tbody></table>
<p class="muted">The two times are BlueRoute’s own estimates, and a blue-light route is offered only when it’s quicker, so they
aren’t time saved. Don’t call them that until drives have been timed.</p>
<p class="muted">From phones that chose “Share my counts as evidence”, by week. A week shows only with ${EVIDENCE_MIN_PHONES} phones or more.</p>
<table>
<thead><tr><th scope="col">Week of</th><th scope="col">Phones</th><th scope="col">Drives</th><th scope="col">EMERs</th><th scope="col">Reached in 10 / 30 / 60 s / later</th><th scope="col">Errors in opens</th></tr></thead>
<tbody>
${evidenceRows}
</tbody>
</table>
<p class="muted">EMER times compare the server’s clock with the phone’s, so a phone with a wrong clock can be off. An EMER counts once
for each phone it reached.</p>`,
    `
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="30">
<style>
  .tiles { display: grid; gap: 10px; margin: 16px 0; }
  .tiles div { display: flex; gap: 16px; align-items: center; background: #151d30; border-radius: 12px; padding: 12px 16px; color: #8a96ad; font-size: 0.9rem; }
  .tiles strong { flex: none; min-width: 2.2ch; color: #e6ebf5; font-size: 2rem; line-height: 1.2; }
  .tiles p { margin: 0; }
  .tiles b { color: #e6ebf5; font-size: 1rem; }
  .tiles div:first-child strong { color: #f5b301; }
  table { width: 100%; border-collapse: collapse; font-size: 0.9rem; font-variant-numeric: tabular-nums; }
  th, td { padding: 6px 4px; text-align: right; border-bottom: 1px solid #232d45; }
  th:first-child { text-align: left; font-weight: 400; }
  thead th { color: #8a96ad; font-weight: 400; }
</style>`,
  );
}

/** The private page of problem reports (/problems), newest first. Crews' own words: always escaped. */
export function problemsPage(problems: (Problem & { deleteKey: string })[]): string {
  const day = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const platform = { ios: "iPhone", android: "Android", web: "Web" } as Record<string, string>;
  const cards = problems.map(
    (p) => `<article>
<h2>${escape(PROBLEM_KINDS[p.kind] ?? p.kind)}</h2>
<p class="muted">${day(p.day)} · ${escape(platform[p.platform] ?? p.platform)} · ${escape(p.version)}${p.error ? ` · last error ${escape(p.error)}` : ""}</p>
<p class="said">${escape(p.text)}</p>
<form method="post" action="/problems/${p.id}/delete"><input type="hidden" name="key" value="${p.deleteKey}"><button>Delete</button></form>
</article>`,
  );
  return page(
    "Problem reports",
    `<p class="muted">Each is deleted by itself after ${KEEP_DAYS} days. Delete one now if it names a person, an address or a job.</p>
${cards.join("\n") || "<p>None.</p>"}
<p><a href="/usage">Usage</a></p>`,
    `
<meta name="robots" content="noindex">
<style>
  article { background: #151d30; border-radius: 12px; padding: 4px 16px 16px; margin: 16px 0; }
  .said { white-space: pre-wrap; overflow-wrap: anywhere; }
  button { min-height: 44px; padding: 0 16px; border-radius: 10px; border: 1px solid #ff6b5e; background: none; color: #ff6b5e; font: inherit; }
</style>`,
  );
}
