// The pages only whoever runs the server sees: /usage and /problems, behind STATS_TOKEN.
import { AREA_MIN_PHONES, escape, EVIDENCE_MIN_PHONES, KEEP_DAYS, page } from "./pages.js";
import { PROBLEM_KINDS, type Problem } from "./problems.js";
import {
  FEATURES,
  PLATFORMS,
  SETTINGS,
  type DayStats,
  type EvidenceWeek,
  type Metric,
  type RegularPeriod,
  type Stats,
  type Used,
  type UsedWeek,
} from "./usage.js";

/** Columns, one a day, oldest on the left; today (still filling up) in its own colour. The number shows on hover or focus, and in the table. */
function dayChart(title: string, days: { iso: string; label: string; value: number | null }[], what: string): string {
  const known = days.map((d) => d.value ?? 0);
  const top = Math.max(1, ...known);
  const last = days.length - 1;
  const busiest = known.indexOf(top);
  const columns = days.map((d, i) => {
    const v = d.value;
    const says = v === null ? `${d.label}: not known` : `${d.label}${i === last ? " so far" : ""}: ${v.toLocaleString("en-GB")}`;
    // Only the busiest day and today wear their number: the rest are a tap away.
    const number = v !== null && (i === last || (i === busiest && v > 0)) ? `<b>${v.toLocaleString("en-GB")}</b>` : "";
    const bar = v ? `<i style="height:${Math.max(3, Math.round((v / top) * 72))}px"></i>` : "";
    return (
      `<li tabindex="0"${i === last ? ' class="today"' : ""} aria-label="${escape(says)}"><span class="plot">${number}${bar}</span>` +
      `<small>${v === null ? "–" : Number(d.iso.slice(8))}</small><span class="tip">${escape(says)}</span></li>`
    );
  });
  return `<figure class="card"><figcaption><b>${title}</b><br>${what}</figcaption>\n<ol class="days">${columns.join("")}</ol></figure>`;
}

/** Bars across, longest first, each with its number at the end. */
function barChart(rows: { label: string; value: number; quiet?: boolean }[]): string {
  const top = Math.max(1, ...rows.map((r) => r.value));
  return `<ul class="bars">${rows
    .map(
      (r) =>
        `<li><span>${escape(r.label)}</span><span class="track"><i${r.quiet ? ' class="quiet"' : ""} style="width:${((r.value / top) * 100).toFixed(1)}%"></i>` +
        `<b>${r.value.toLocaleString("en-GB")}</b></span></li>`,
    )
    .join("")}</ul>`;
}

/** One bar split by kind of device, with each kind's number beside its name. */
function splitChart(parts: { label: string; value: number; colour: string }[]): string {
  const said = parts.map((p) => `${p.label} ${p.value}`).join(", ");
  return (
    `<div class="split" role="img" aria-label="${escape(said)}">${parts
      .filter((p) => p.value > 0)
      .map((p) => `<i style="flex:${p.value};background:${p.colour}"></i>`)
      .join("")}</div>` +
    `<ul class="key">${parts.map((p) => `<li><i style="background:${p.colour}"></i>${escape(p.label)} <b>${p.value.toLocaleString("en-GB")}</b></li>`).join("")}</ul>`
  );
}

/** The private usage page (/usage): totals only, and it reloads itself, with no scripts. */
export function usagePage(stats: Stats, activeNow: number, evidence: EvidenceWeek[] = [], problems?: number, used: UsedWeek[] = [], regulars: { week: RegularPeriod[]; month: RegularPeriod[] } = { week: [], month: [] }): string {
  const today = stats.days[0];
  const week = stats.weeks[0];
  const n = (v: number | undefined) => (v ?? 0).toLocaleString("en-GB");
  const day = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const time = new Date(stats.generatedAt).toLocaleTimeString("en-GB", { timeZone: "Europe/London" });
  const tile = (label: string, value: number | undefined, what: string) =>
    `<div><strong>${n(value)}</strong><p><b>${label}</b><br>${what}</p></div>`;
  // Earlier days had our own server checks in them, so they aren't shown.
  const routes = (d: DayStats) => (d.day < stats.routesSince ? null : d.counts.routes_asked);
  const chart = (title: string, what: string, value: (d: DayStats) => number | null) =>
    dayChart(title, [...stats.days].reverse().map((d) => ({ iso: d.day, label: day(d.day), value: value(d) })), what);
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
        `<tr><th scope="row">${day(d.day)}</th><td>${n(d.installs)}</td><td>${d.day < stats.routesSince ? "–" : n(d.counts.routes_asked)}</td>` +
        `<td>${n(d.counts.navigation_sessions)}</td><td>${n(d.counts.pursuit_sessions)}</td></tr>`,
    )
    .join("\n");
  const sum = (m: Metric) => stats.days.reduce((a, d) => a + (d.counts[m] ?? 0), 0);
  const line = (label: string, value: string) => `<tr><th scope="row">${label}</th><td>${value}</td></tr>`;
  const compared = sum("app_compared");
  const offered = sum("app_blue_offered");
  const mins = (s: number) => `${(s / 60).toFixed(1)} min`;
  const emers = (count: (m: Metric) => number) => {
    const bands = (["emer_in_10s", "emer_in_30s", "emer_in_60s", "emer_later"] as const).map(count);
    return bands.some((b) => b > 0) ? bands.map(n).join(" / ") : "none";
  };
  const evidenceRows = evidence
    .map((w) => {
      const c = w.counts;
      if (!c) return `<tr><th scope="row">${day(w.week)}</th><td>${n(w.phones)}</td><td colspan="4">too few devices to show</td></tr>`;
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
  const kinds = Object.entries(PLATFORMS).map(([key, label], i) => ({
    label,
    value: phones(now, "platform", key).phones,
    colour: ["#3987e5", "#d95926", "#199e70"][i]!,
  }));
  const features = Object.entries(FEATURES).map(([key, label]) => ({ label, value: phones(now, "feature", key).times }));
  const mostUsed = features.filter((f) => f.value > 0).sort((a, b) => b.value - a.value);
  const unused = features.filter((f) => f.value === 0).map((f) => f.label);
  const boroughs = Object.entries(now?.route ?? {})
    .map(([label, u]) => ({ label, value: u.times }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 8);
  const picked = Object.entries(now?.filter ?? {})
    .map(([label, u]) => ({ label, value: u.phones }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 8);
  const month = regulars.month[0];
  const monthName = (p: RegularPeriod | undefined) =>
    p ? new Date(`${p.period}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }) : "this month";
  const regularRows = (list: RegularPeriod[], name: (p: RegularPeriod) => string) =>
    list
      .filter((p) => p.known)
      .map(
        (p) =>
          `<tr><th scope="row">${name(p)}</th><td>${n(p.app.back)}</td><td>${n(p.app.used)}</td><td>${n(p.web.back)}</td><td>${n(p.web.used)}</td></tr>`,
      )
      .join("\n");
  const none = (text: string) => `<p class="muted">${text}</p>`;
  return page(
    "Usage",
    `<p class="muted">Updates every 30 seconds. Last updated ${time}.</p>
<p class="buttons"><a class="make" href="/usage/export" download>Download all the data</a> <a class="make quiet" href="/usage/graph">Make a graph</a></p>
<p class="muted">Every count since the start, in one small text file you can give to an AI agent. The newest file replaces older ones.</p>
<p>A <b>device</b> is one phone with the app, or one web browser with the website. It isn’t a person: someone using both counts as two.</p>
<div class="card"><b>Real users: our best estimate</b>
<p class="users"><strong>${n(month?.app.back)}</strong> regular app user${month?.app.back === 1 ? "" : "s"} in ${monthName(month)}</p>
<p class="muted">Phones that used the app, then came back at least 16 hours later. ${n((month?.app.used ?? 0) - (month?.app.back ?? 0))} more used it once so far.${regulars.month[1]?.known ? ` The whole of ${monthName(regulars.month[1])}: ${n(regulars.month[1].app.back)} regular.` : ""}
On the website, ${n(month?.web.back)} browser${month?.web.back === 1 ? "" : "s"} came back. They’re kept apart because they may be the same people.</p></div>
<div class="tiles">
${tile("Now", activeNow, "Devices with BlueRoute open in the last 5 minutes.")}
${tile("Today", today?.installs, `Devices that have used it since ${since}. Yesterday: ${n(stats.days[1]?.installs)}.`)}
${tile("This week", week?.installs, `Devices that have used it since ${week ? day(week.week) : "Monday"}. The whole of last week: ${n(stats.weeks[1]?.installs)}.`)}
</div>
<p class="muted">Jump to: <a href="#users">Real users</a> · <a href="#words">What the words mean</a> · <a href="#days">Day by day</a> · <a href="#detail">Full detail</a> · <a href="#others">Can be shown to others</a></p>
<h2 id="users">Real users</h2>
<table>
<thead><tr><th scope="col"></th><th scope="col">App: regular</th><th scope="col">App: all</th><th scope="col">Website: regular</th><th scope="col">Website: all</th></tr></thead>
<tbody>
${regularRows(regulars.month, monthName)}
${regularRows(regulars.week, (p) => `Week of ${day(p.period)}`)}
</tbody>
</table>
<p class="muted">An estimate, as the counts are anonymous. Someone who reinstalls, or has two phones, counts twice; someone who switched
counting off isn’t here. Phones on an older version aren’t either. To leave your own or a test phone out, turn off Account → Privacy and
data → Count my usage on it, and in each browser you test with.</p>
<h2>Last 14 days</h2>
<p class="muted">Today is in yellow and still filling up. Tap or point at a column for its number.</p>
<div class="charts">
${chart("Devices", "Used BlueRoute that day", (d) => d.installs)}
${chart("Routes", "Worked out for a crew", routes)}
${chart("Drives", "Navigation started", (d) => d.counts.navigation_sessions)}
${chart("Pursuit screen", "Times it was opened", (d) => d.counts.pursuit_sessions)}
</div>
<h2>This week</h2>
<p class="muted">Since ${week ? day(week.week) : "Monday"}. Only devices with the newest version report these.</p>
<div class="card"><b>iPhone, Android or website</b>
${kinds.some((k) => k.value) ? splitChart(kinds) : none("None reported yet.")}</div>
<div class="card"><b>Most used</b><br><span class="muted">How many times</span>
${mostUsed.length ? barChart(mostUsed.slice(0, 10)) : none("None reported yet.")}
${mostUsed.length ? `<p><b>Not used by anyone (${unused.length})</b><br><span class="muted">${escape(unused.join(" · ")) || "Everything has been used."}</span></p>` : ""}</div>
<div class="card"><b>Where routes went</b><br><span class="muted">Routes to each borough</span>
${boroughs.length || now?.otherRoutes ? barChart([...boroughs, ...(now?.otherRoutes ? [{ label: "Boroughs with too few devices", value: now.otherRoutes, quiet: true }] : [])]) : none("None reported yet.")}</div>
<div class="card"><b>Search areas picked</b><br><span class="muted">Devices with each one picked</span>
${picked.length ? barChart(picked) : none(`None with ${AREA_MIN_PHONES} devices or more yet.`)}</div>
<p class="muted">A borough is named only with ${AREA_MIN_PHONES} devices or more, so it can’t point to one crew.</p>
<h2 id="words">What the words mean</h2>
<dl>
<dt>Device</dt><dd>One phone with the app, or one browser with the website. A private window, a cleared browser or a reinstalled app counts as new.
Each counts once a day and once a week, however often it’s used, so the days can add up to more than the week.</dd>
<dt>Regular</dt><dd>Came back at least 16 hours after first using it that week or month, so one long shift isn’t two visits. Someone who opens
it once and never returns isn’t regular.</dd>
<dt>Routes</dt><dd>Times BlueRoute worked out a route for someone, driven or not, including again during a drive. Our own checks of the server
used to be counted here too, most days making up nearly all of it, so days before ${day(stats.routesSince)} show a dash.</dd>
<dt>Drives</dt><dd>Times someone started navigation. A demo drive counts.</dd>
<dt>Pursuits</dt><dd>Times the Pursuit screen was opened. It doesn’t mean there was a pursuit.</dd>
<dt>Who’s left out</dt><dd>Anyone who switched off “Count my usage”. Our automatic tests don’t count, but trying
it yourself on a phone or browser does.</dd>
</dl>
<h2 id="days">Day by day</h2>
<table>
<thead><tr><th scope="col">Day</th><th scope="col">Devices</th><th scope="col">Routes</th><th scope="col">Drives</th><th scope="col">Pursuits</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
<p class="muted">Days start at ${since} UK time.</p>
${problems === undefined ? "" : `<p><a href="/problems">Problem reports: ${n(problems)}</a></p>`}
<h2 id="detail">Full detail: to improve BlueRoute</h2>
<p class="muted">The last 14 days. For us only: these crews weren’t asked if their counts could be shown to anyone else.</p>
<table><tbody>
${line("App opened", n(sum("app_opens")))}
${line("Error screens", n(sum("screen_errors")))}
${line("Requests with no answer", n(sum("timeouts")))}
${line("Team messages", n(sum("messages_sent")))}
${line("Locates", n(sum("locates_sent")))}
${line("Area searches", n(sum("area_searches")))}
${line("EMERs sent / not sent", `${n(sum("emers_sent"))} / ${n(sum("emers_unsent"))}`)}
${line("EMERs reaching a colleague: in 10 s / 30 s / 60 s / later", emers(sum))}
</tbody></table>
<h2>What’s used, week by week</h2>
<p class="muted">Devices, then how many times in brackets. Weeks run Monday to Sunday. For us only, like the table above. Older
versions of the app don’t report most of this, so a dash can mean not updated yet.</p>
${usedTable("Devices by type", "platform", Object.entries(PLATFORMS), false)}
${usedTable("Feature", "feature", Object.entries(FEATURES), true)}
${usedTable("Setting switched on", "setting", Object.entries(SETTINGS), false)}
${usedTable("Routes to", "route", areas("route"), true)}
<p class="muted">Routes to boroughs with fewer than ${AREA_MIN_PHONES} devices, together: ${n(now?.otherRoutes)} this week, ${n(before?.otherRoutes)} last week.</p>
${usedTable("Search area picked", "filter", areas("filter"), false)}
<h2 id="others">Can be shown to others</h2>
<p class="muted">Counted by the server itself, the last 14 days. The first four lines leave out our own checks, and began on ${day(stats.routesSince)}.</p>
<table><tbody>
${line("Routes compared", n(compared))}
${line("With a quicker blue-light route", compared ? `${n(offered)} (${Math.round((offered / compared) * 100)}%)` : "none")}
${line("Standard route, average estimate", offered ? mins(sum("app_standard_s") / offered) : "none")}
${line("Blue-light route, average estimate", offered ? mins(sum("app_blue_s") / offered) : "none")}
${line("Failed routes", n(sum("route_failures")))}
${line("Server errors", n(sum("server_errors")))}
${line("EMER alerts Apple accepted / refused", `${n(sum("push_accepted"))} / ${n(sum("push_failed"))}`)}
</tbody></table>
<p class="muted">The two times are BlueRoute’s own estimates, and a blue-light route is offered only when it’s quicker, so they
aren’t time saved. Don’t call them that until drives have been timed.</p>
<p class="muted">From devices that chose “Share my counts as evidence”, by week. A week shows only with ${EVIDENCE_MIN_PHONES} devices or more.</p>
<table>
<thead><tr><th scope="col">Week of</th><th scope="col">Devices</th><th scope="col">Drives</th><th scope="col">EMERs</th><th scope="col">Reached in 10 / 30 / 60 s / later</th><th scope="col">Errors in opens</th></tr></thead>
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
  .users { margin: 6px 0; font-size: 1.1rem; }
  .users strong { color: #f5b301; font-size: 2.4rem; line-height: 1.1; margin-right: 6px; }
  table { width: 100%; border-collapse: collapse; font-size: 0.9rem; font-variant-numeric: tabular-nums; }
  th, td { padding: 6px 4px; text-align: right; border-bottom: 1px solid #232d45; }
  th:first-child { text-align: left; font-weight: 400; }
  .make { display: inline-flex; align-items: center; min-height: 44px; padding: 0 16px; border-radius: 10px; background: #f5b301; color: #0c1220; font-weight: 600; text-decoration: none; }
  .buttons { display: flex; flex-wrap: wrap; gap: 10px; }
  .make.quiet { background: none; border: 1px solid #f5b301; color: #f5b301; }
  .card { background: #151d30; border-radius: 12px; padding: 14px 16px; margin: 0 0 10px; }
  .charts { display: grid; gap: 10px; margin: 12px 0; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); }
  .charts .card { margin: 0; }
  figcaption { color: #8a96ad; font-size: 0.9rem; }
  figcaption b { color: #e6ebf5; font-size: 1rem; }
  .card ol, .card ul { list-style: none; margin: 10px 0 0; padding: 0; }
  .days { display: flex; gap: 2px; }
  .days li { position: relative; flex: 1; margin: 0; text-align: center; }
  .days li:hover, .days li:focus { outline: none; background: #232d45; border-radius: 4px; }
  .plot { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; height: 94px; border-bottom: 1px solid #232d45; }
  .plot i { width: 70%; max-width: 20px; background: #3987e5; border-radius: 4px 4px 0 0; }
  .today .plot i { background: #f5b301; }
  .plot b { font-size: 0.8rem; line-height: 1.5; font-weight: 600; }
  .days small { color: #8a96ad; font-size: 0.7rem; }
  .tip { display: none; position: absolute; bottom: 100%; left: 50%; transform: translateX(-50%); z-index: 1; white-space: nowrap; background: #0c1220; border: 1px solid #8a96ad; border-radius: 6px; padding: 2px 8px; font-size: 0.8rem; }
  .days li:nth-child(-n+4) .tip { left: 0; transform: none; }
  .days li:nth-last-child(-n+4) .tip { left: auto; right: 0; transform: none; }
  .days li:hover .tip, .days li:focus .tip { display: block; }
  .bars li { margin: 8px 0 0; font-size: 0.9rem; }
  .bars li > span { display: block; }
  .track { display: flex; align-items: center; gap: 8px; }
  .bars li > .track { display: flex; padding-right: 3.5em; }
  .bars i { flex: none; height: 10px; min-width: 3px; background: #3987e5; border-radius: 0 4px 4px 0; }
  .bars i.quiet { background: #8a96ad; }
  .split { display: flex; gap: 2px; height: 28px; margin-top: 10px; }
  .split i { border-radius: 4px; min-width: 4px; }
  .key { display: flex; flex-wrap: wrap; gap: 4px 18px; font-size: 0.9rem; }
  .key i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; }
  dt { font-weight: 600; margin-top: 10px; }
  dd { margin: 0; color: #8a96ad; font-size: 0.9rem; }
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
