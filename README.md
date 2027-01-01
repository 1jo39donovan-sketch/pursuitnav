# BlueRoute

A navigation tool for people who work in or respond to emergency situations. An OPSVALE product, built by Opsvale engineering.

**Proprietary.** Copyright © 2026 OPSVALE. All rights reserved: see `LICENSE`. No part may be copied or reused without written permission.

- `app/`: the phone app (Expo / React Native, TypeScript). See `app/README.md`.
- `server/`: Valhalla routing for London, the API, the places extractor, and Docker setup for one VPS. See `server/README.md`.
- `DEPLOY.md`: one-off setup; then GitHub rents and sets up the server and builds the Android app.
- `FIELD-TEST.md`: the checklist for testing in a car.
- `tools/map-check.mjs` (GitHub Actions → **Map check**): photographs the live web app's map at known places, navigation and Pursuit sideways, and the map at night, and reports which data the server is on and whether named places are in it (type them in when you run it).

## Usage data

BlueRoute counts how much it's used, with no third-party analytics and nothing personal:

- **What the app sends.** Every request to the server carries a random install ID, made on the phone on first launch, and the app version. The ID can be reset in Account → Privacy and data. The app also sends a few numbers now and then: navigation sessions started, pursuit sessions started, and requests that got no answer within 8 seconds. It also sends how often each feature was used, the search areas picked and the map settings that are on, the borough each route went to (not on a demo drive), and whether it's an iPhone, Android or the website. The lists are `FEATURES` and `SETTINGS` in `server/src/usage.ts`; a new feature needs adding there and in `app/src/usage/used.ts`.
  While it's open on screen, the app also checks in every 2 minutes with the install ID, the version and any counts not yet sent, so someone only reading the map counts as using it now.
- **What the server keeps, per day.**
  - Unique installs per day and per week, and per app version.
  - Routes asked for by the app or website. A search counts once; the quick standard-only request doesn't count again. Our own server checks (`check-server.sh`) and automatic test runs (a browser driven by a test, an Android emulator) are left out, and so are phones with "Count my usage" off: `fromCrew` in `server/src/usage.ts`.
  - Navigation sessions and pursuit sessions.
  - App opens, error screens, team messages, Locates, area searches, EMERs sent and not sent, and how quickly a colleague's EMER reached the phone (within 10, 30 or 60 seconds, or later).
  - Counted by the server itself: how often a blue-light route was quicker and both routes' estimated times, EMER push alerts Apple accepted or refused, and problem reports. The two times are our own estimates, so the difference isn't time saved.
  - Timeouts, failed route plans and server errors. A "not set up here" answer (for example address search with no OS Places key) isn't counted as an error.
- **What the server keeps, per week.** For each feature, setting, borough and phone type: how many phones, and how many times.
  - Each has its own salt for the week, so nothing links what one phone did, or the areas it went to.
  - A borough is named only with 3 phones or more. When the week ends, those with fewer are added together and their names dropped.
  - Regular users: the phone notes when it was first used this week and this month, and says once that it was used and once that it came back at least 16 hours later (`app/src/usage/regular.ts`). The server adds these up by week and month, app and website apart, and keeps a salted hash until the week ends so a repeat isn't counted. It's an estimate of people: a reinstall or cleared browser counts again.
  - EMERs are only ever a total: never by borough, or by how many phones sent them.
- **How it keeps the IDs.** Unique installs are counted from salted hashes of the ID, never the ID itself.
  - Each UTC day has its own random salt, and each week (Monday to Sunday) has another.
  - The day hash records no week, and the week hash records no day, so nothing links one install from one day to the next.
  - Within an hour of a day ending, that day's unique total and per-version counts are saved, and its hashes and salt are deleted. The same happens for a week when it ends.
  - At most a week's hashes are ever held. After that, only totals remain.
- **Using it now.** The server holds, in memory only, a separately salted hash of each install heard from in the last 5 minutes and when. A minute's timer drops the rest, and a restart clears it. Only the number is ever shown.
- **Evidence for others is separate.** UK law lets an app count its use without asking only to improve the service (PECR, Schedule A1, paragraph 5). So the app's counts above are for us only. "Share my counts as evidence" (asked once on Session, then in Account → Privacy and data; off without a yes) adds a phone's counts, from then on, to separate weekly totals, shown only for weeks with 10 phones or more. What the server counts by itself reads nothing from the phone, so it can be shown too.
- **What's never kept.** No positions, addresses, search text, callsigns or IP addresses.

The counts are at `GET /stats` on the server, with the header `Authorization: Bearer <STATS_TOKEN>`. `GET /usage` shows them as a page that reloads every 30 seconds: open it in a browser, leave the name as anything and give the `STATS_TOKEN` as the password. `GET /usage/graph` ("Make a graph") draws any one measure by day, week, platform, feature or borough, and downloads it as a picture or a spreadsheet that says who may see it. `GET /usage/export` ("Download all the data") gives every count since the start as one small text file that explains itself, for people or AI agents who can't see the page; each section says whether it can be shown to others. Both follow the same limits as `/usage`. All are off unless the `STATS_TOKEN` secret is set. Code: `server/src/usage.ts`, `server/src/privatePages.ts`, `server/src/usageGraph.ts`, `server/src/usageExport.ts` and `app/src/usage/`.

**Problem reports.** "Report a problem" in Account sends what the crew typed (500 characters at most), its kind, the app version, the phone type and the last error screen's code to our own server. Never the log, a position, a callsign or the install ID. `GET /problems` lists them, with the same password as `/usage`, and each has a Delete button; they're deleted after 90 days. Without `STATS_TOKEN` the server refuses reports, as nobody could read them. Code: `server/src/problems.ts`, `server/src/problemRoutes.ts` and `app/src/problems/`.

All six build steps are in: tabs and live map; standard and police routes; address and place search with borough filter and saved places; turn-by-turn navigation with re-routing; pursuit mode; and the search log. It has been tested on a synthetic street network and in a browser, not yet on real London streets.
