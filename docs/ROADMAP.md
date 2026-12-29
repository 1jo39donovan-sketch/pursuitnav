# BlueRoute roadmap: learning from drives, and beyond London

The key aim: get the officer or crew from A to B quickly and safely. Both pieces below serve that aim. Learning makes journey times and route choices match real blue-light driving. Expansion takes BlueRoute to wherever crews drive.

## Where things stand (October 2026)

- **Routes favour main roads.** The map build gives every road a realistic travel speed by road type (`server/places/practical_speeds.py`). Main roads are timed near their limit. Side streets are timed slower because of parked cars, humps and tight junctions. A bus lane counts in a road's favour.
- **These are starting estimates, not measurements.** Learning replaces them road by road.
- **Routes are sized to the vehicle,** from car to fire appliance, and never use a bridge or weight limit it can't take.
- **The region is a setting.** The server builds whatever OpenStreetMap extract `PBF_URL` names, and `REGION_BOUNDS` sets the covered area. The app keeps its area settings in one place (`app/src/config.ts`).

## 1. Learning from drives (opt-in, anonymised)

### What it learns

- How fast each road is actually driven on blue lights, at different times of day.
- Which junctions and roads crews avoid, and which shortcuts they take.
- Over time, which route crews really choose between two points, compared with what BlueRoute suggested.

### Privacy rules (non-negotiable)

1. **Off by default.** A crew member turns it on in Session, after a plain-English explanation. They can turn it off at any time, and that also deletes anything not yet sent.
2. **No raw GPS ever leaves the phone.** The phone matches each drive to the road network itself and keeps only "road X took Y seconds". Positions, times of day to the second, and the drive as a line are never sent.
3. **The ends are cut off.** The first and last 500 m of every drive are dropped, so stations, homes and incident addresses can't be inferred.
4. **No identity.** No account, device ID or callsign is sent with the data. Uploads are batched, delayed until hours after the shift, and shuffled, so a batch can't be tied to a person or an incident.
5. **The server keeps only totals per road.** For each road and time band it keeps a count and a median speed. Each batch is discarded once it has been added in. A road's learned speed is only used once at least 5 separate drives have covered it.
6. **Never addresses.** Search terms, destinations and the log stay on the phone, as now.

### How it feeds back

Each week the server turns its per-road totals into `data/learned/practical_speeds.csv` (`way_id,mph`). The map build already reads that file, so learned speeds replace the starting estimates on those roads and routes adjust by themselves.

### Before switching it on

- **A data protection impact assessment and an updated privacy policy**, plus updated privacy answers for Apple and Google. This data reveals how emergency vehicles move, even when it's anonymous and totalled per road.
- **Ideally, agreement from the forces and services whose crews use it.**
- **About £0 extra running cost:** the totals are small and fit on the current server.

### Built (October 2026)

1. **Phone:** during navigation it times each road of the route while on it. The server sends each route's OpenStreetMap way IDs with it, so the phone never has to send GPS to match the drive (`app/src/learning/timing.ts`). Demo drives are never timed.
2. **Phone:** the opt-in switch on Session with its explanation. Times wait on the phone at least 6 hours, until 30 or more can go together, shuffled (`app/src/learning/queue.ts`). Turning it off deletes the queue.
3. **Server:** `POST /v1/learn` adds each batch to per-road histograms (by time band) and discards it; no request logging (`server/src/learning.ts`). Uploads carry no identity, so "5 separate drives" is counted as 5 timings of the road.
4. **Server:** every 10 minutes the API writes `data/learned/practical_speeds.csv` (median per road, roads with 5+ timings), which the weekly map build reads.

### Switching it on

It stays off on the server, and the app hides the switch, until `LEARNING=1` is in `/opt/blue-route/server/.env` (then run `docker compose up -d` in `/opt/blue-route/server`). Do the steps under "Before switching it on" first, and update the App Store and Play privacy answers to say the app collects anonymised "product interaction" data (not linked to the user) only when the user opts in.

## 2. Beyond London: UK-wide, then Ireland

### What changes

| Part | London now | UK / Ireland |
|---|---|---|
| Routing map | Greater London extract, about 100 MB | Great Britain about 1.9 GB; Ireland and Northern Ireland about 300 MB. Both go in one Valhalla map. |
| Server | CX23 (4 GB RAM), about €6/month | Building GB tiles needs about 16 GB RAM for an hour a week. GitHub's free build machines can do the weekly build and ship the result. Serving needs about 8 GB RAM: roughly €15–20/month. |
| Address search | OS Places (door level), OS Open Names (offline roads) | OS covers Great Britain only. Northern Ireland needs OSNI/Pointer data; Ireland needs Eircode/GeoDirectory, which are paid. Elsewhere, roads and places from OpenStreetMap still work. |
| Areas | 32 boroughs plus the City of London, as chips | Local authorities (about 360 in GB, 11 in NI, 31 in Ireland), chosen by search or "near me" instead of chips. |
| Offline data | London roads bundled in the app | Downloaded per area on first use and kept, so the app stays small. |
| Places | London extract | The same code on the bigger extract, split per area for download. |

### Kent pilot (November 2026)

Kent's 12 districts and Medway are added on the current server, as a first step outside London:

- **Routing and places:** the weekly build downloads Geofabrik's Kent extract (about 54 MB) beside London's (about 130 MB), and merges the two, so routes cross the border.
- **Areas:** Kent's districts are picked on Session like boroughs, under their own "Kent" heading with North, East and West Kent as big areas. The boundaries are the ONS December 2024 district boundaries (Open Government Licence).
- **Search:** roads, postcodes and named places from OS Names and OpenStreetMap. House numbers stay London only: the house-number database is the heavy part (3.6 GB for London), and Kent's would not fit beside it on a 4 GB server.
- **Custody suites:** Kent's six (Medway, North Kent (Northfleet), Canterbury, Tonbridge, Folkestone, Margate) and Essex's four open ones (Chelmsford, Colchester, Harlow, Southend), added November 2026. Basildon and Clacton have closed; Grays is left out until it's confirmed open (checked by the PM's team, 19 November 2026).
- **Not yet in Kent:** TfL closures (TfL covers London only), and the offline road list bundled in the app (Kent's roads come from the server's road list instead, kept on the phone once downloaded).

### Essex pilot (November 2026)

Added the same way as Kent, on the same server: Essex's 12 districts, Southend-on-Sea and Thurrock, under an "Essex" heading with North, Mid and West, and South Essex as big areas. Geofabrik's Essex extract is about 50 MB. House numbers stay London only.

### Order of work

1. **Regions as data.** The server publishes its regions (name, bounds, areas and data files) and the app downloads them instead of bundling London. This is the main code change; everything else is data.
2. **England, then GB.** Bigger extract, weekly build on GitHub, server upgrade, local-authority areas, per-area offline data.
3. **Northern Ireland and Ireland.** Add the extract and areas. Check the address data licences (OSNI, Eircode). Until those are in place, road and place search come from OpenStreetMap.

### Kept the same

- The privacy rules.
- Vehicle sizing.
- One-way protection.
- Listing every restriction a blue-light route uses.
- Showing "—" for unknown speed limits.

None of these depend on the region.

## 3. Team safety and a lighter Session (December 2026)

Built and live 3–4 December 2026 (PRs #170–#173, #175), from testers' feedback that Session was too busy, and Josh's list. Details: `docs/TEAM_SHARING.md`.

- **Session:** Sign on/off and EMER, then Start of shift, Team, Favourites and places (the BCU's stations, custody and A&E), Search log, Account.
- **Account:** settings set once: Profile (service, vehicle, operating area with folding regions and BCUs, roads), Location sharing, Map and voice, Offline map, Saved blocks, Testing, Privacy and data.
- **Sign on / Sign off:** stops all sharing at once.
- **Locate:** ask a colleague's phone for its position now. They're told, and can turn it off.
- **EMER (in development):** an emergency location for the team. It sends a full-screen alert, three beeps, then "(callsign) needs urgent assistance", and flashes on every map. It is not an emergency service: the terms (section 7) say so.
- **Area search:** roads driven inside the circle coloured by age.
- **Pursuit:** closest point of interest (school, park, square, estate, station…).
- **Maps:** places only from street level.
- **Teams:** each team lasts 12 hours, then it and everything in it is deleted everywhere.
- **Speed (4 Dec):** the maps re-sent every layer on every GPS fix. Now each layer is sent only when it changes. In a production build on the Search screen with the demo drive, the main thread went from about 4.6 s busy in every 20 s to none.

**4–5 December 2026** (PRs #174–#183), from the PM's voice briefs and stress test and Josh's iPhone testing. Details: `docs/VOICE.md`.
- **Recorded voices (#174):** Emma (the default) and George. Callsigns are read in the NATO alphabet, with BCU shift words ("Charlie November two one Earlies"). An EMER is three beeps, then the callsign and "needs urgent assistance".
- **Stress-test fixes (#176):**
  - each EMER, note or search is stored once, however often it's retried;
  - a stand-down can't hit the wrong EMER;
  - one Locate row per person;
  - "Seen by" on EMERs;
  - a team survives a server restart with its original end time.
- **Emma as the default (#177, #178):** on the web app too, iPhone Safari included, through Web Audio woken by the first tap. The fallback phone voice matches her: female.
- **Signed off at start (#178, UX29):** a new install starts signed off until the officer signs on. Blue-light routes are on by default, and off only by the user's own switch.
- **Instant EMER (#179):** each phone keeps one request open to the server (`/v1/teams/:id/wait`), so an EMER or message reaches the team in about a second, not up to 15. Positions are still shared every 15 seconds.
  - The beeps are loaded ahead, and the callsign follows them sooner, as one sentence.
  - The EMER map pin says "EMER", not the sender's callsign.
- **Every direction in the recorded voice (#180, #182):** stitched from short phrases by turn type and distance ("In 200 yards" + "turn right"), without road names, which stay on screen. All 50 phrases are recorded per voice.
- **Approved v4 clips and seamless joins (#182):** Josh heard crackles and breaks between words.
  - The v4 clips, approved by ear, replace the rest, and the unused single letters and digits are removed: 101 per voice, 2.87 MB.
  - Each clip is cut to its exact length (`clipLengths.ts`), and the next word starts 5 ms before the last ends, with no gap. Exact to the sample on the web; close on phones, where it needs a new library (Josh's yes).
  - Stops fade over 5 ms.
- **Team messages in the recorded voice (#183):** "Team message from" + callsign + "Go to the location on your screen" (or the caution or note line), and "Caution near here". Addresses and notes stay on screen. Five phrases per voice are placeholders until recorded.
- **Josh's decisions (5 Dec):**
  - **B16:** one live EMER per phone.
  - **B17:** no faster refresh on the answering phone.
  - **W36:** keep "Account".
  - **UX29:** as above.

**Done since (5 Dec, live):**
- **Repeated words on phones (#184):** a word said twice ("one one" in CN11E) no longer cuts off the first.
- **All 12 Met BCUs (#185):** every code reads its shift word; SE, NE and CE are still read as letters.
- **Teams survive server updates (#186):** a saved copy of each team's sealed data, restored after a restart, deleted when the team ends. The privacy page, site and Force IT pack say so.
- **Team messages in the recorded voice (#187):** all five phrases recorded in both voices. Clips are now 106 per voice, 3.11 MB, about 38 KB under the 3 MiB limit.

**Next:**
- **Seamless phone joins:** held until Josh has listened on Android. The new audio library goes in only if he still hears crackle.
- **Store accounts:** the D-U-N-S number was issued on 2 Dec. Next are the Apple developer enrolment and the Google Play organisation account, both starting now (Josh).
- **Android Auto:** prototype on branch `auto/prototype`, aiming for use in January (`docs/ANDROID_AUTO.md`).
  - The first car screen is written and builds.
  - An Android emulator and Google's car simulator are set up on Josh's Mac.
  - Next: an Opsvale test Google account signs in to install Android Auto, then the first screen in the simulator.
  - After that: the Play account and Google's review for navigation apps.
- **CarPlay:** after the Apple enrolment and Apple's CarPlay permission.
- Josh's real-phone EMER test;
- the PM's further findings;
- an iPhone app build, once the Apple enrolment is done;
- then possibly push notifications for EMER and Locate (they only reach phones with BlueRoute open);
- a "nearest unsearched road" button and drawing a search area.
