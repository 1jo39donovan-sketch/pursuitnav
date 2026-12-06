# Getting BlueRoute onto the App Store and Google Play

Plan written 10 October 2026. Listing, reviewer notes, screenshots and launch checklist updated 16 November 2026 for London, Kent and Essex, team messages, paste the job, Android screen-locked directions and the 16 November terms.

## What's realistic in 14 days

| | By day 14 | Public listing |
|---|---|---|
| **iPhone** | On the **App Store**, if Apple's review passes first or second time. **TestFlight** (a public invite link, up to 10,000 people) is the fallback and usually works within days 4–6. | Same thing. |
| **Android** | On **Google Play as a closed test**: officers tap an invite link, join, and install from the Play Store like any app. Updates come through Play. | Not before about **day 20–25**. Google makes new personal developer accounts (not organisation accounts) run a closed test with **at least 12 testers for 14 days in a row** before the app can go public, then reviews the request (up to about 7 days). |

Officers get the app through the stores in time on both platforms. Only the public Play listing comes later, and the closed test the officers join is what unlocks it. Start it early, and get 12 or more officers to join on day one.

Check the current rules when you sign up. Google's tester rule has changed before: it was 20 testers, then 12.

## Costs

- **Apple Developer Program:** US$99 a year (£79 in the UK).
- **Google Play Console:** US$25, paid once.
- **Expo (EAS):** free. The free plan includes a monthly allowance of cloud builds, which is plenty for this.
- **Server:** already covered (DEPLOY.md), about €6–7 a month.

Charging officers nothing is fine on both stores: list it as a free app.

## Before you start

- **Publish as OPSVALE.** BlueRoute is an OPSVALE product, so the seller on both stores should read OPSVALE, not a person's name. That needs an **organisation** developer account on each store: OPSVALE has to be a legal entity (for example a registered company) with a D-U-N-S number, which is free from Dun & Bradstreet but can take a couple of weeks. A Google organisation account also skips the 12-testers-for-14-days rule above. A personal account is quicker but shows the account holder's own name as seller.
- **Don't use Met or police branding.** Don't use the Met name, crest or logos, and don't say "official". The listing below says it's independent and lists the police route as needing the user's declaration. Apple and Google both reject apps that look as if they're from an organisation they aren't.
- **The name.** "BlueRoute" may already be taken on one of the stores. If it is, use "BlueRoute Patrol" (only the name on the store changes).
- **The server is up** at `api.bluerouteapp.com`, and the privacy, support and terms pages the stores ask for are at `https://bluerouteapp.com/privacy`, `/support` and `/terms`.
- **The company.** OPSVALE LTD, registered in England and Wales, company number 17605107, registered office 128 City Road, London EC1V 2NX (https://opsvale.co.uk/). Use exactly this name in both developer accounts and for the D-U-N-S number. The website and the privacy, support and terms pages show these details, as UK law asks.
- **Contact address.** Google emails the listing's contact address. `support@bluerouteapp.com` is BlueRoute's only email address (since 24 November): the listing's contact, the site's, and the app's "Report a problem" address. To show it on the privacy and support pages, add the GitHub variable `CONTACT_EMAIL` and run **Deploy server** with **recreate** ticked. Without it, the pages point to GitHub issues.

## One-off setup

### Expo (builds both apps)

1. Sign up at [expo.dev](https://expo.dev).
2. Go to **Account settings → Access tokens → Create token**.
3. In GitHub, add the secret `EXPO_TOKEN` with the token as its value.

### Apple

1. Enrol at [developer.apple.com/programs](https://developer.apple.com/programs/enroll/) as an **organisation** (OPSVALE, with its D-U-N-S number), so OPSVALE shows as the seller. Enrolling as an individual shows a person's name instead. Your Apple ID needs two-factor authentication turned on. Approval usually takes 1–2 days.
2. **First iOS build, once.** No Mac is needed.
   1. On the repository page on GitHub, click **Code → Codespaces → Create codespace** (free).
   2. In the terminal that opens, run:
      ```
      bash app/scripts/setup-ios.sh api.bluerouteapp.com
      ```
      (the server's address).
   3. Sign in to Expo, then to Apple, and say yes when it offers to create the certificate, provisioning profile and app.
   4. The build takes about 20–30 minutes, then goes to TestFlight.
3. In [App Store Connect](https://appstoreconnect.apple.com), open the new app. The number in the address after `/apps/` is its **App ID**.
4. Create an API key:
   1. Go to **Users and Access → Integrations → App Store Connect API → Team Keys → +**.
   2. Name it "BlueRoute builds" and give it the **App Manager** role.
   3. Download the `.p8` file. You can only download it once.
5. In GitHub, add these:
   - Variable `ASC_APP_ID`: the App ID from step 3.
   - Variable `ASC_KEY_ID`: the key's ID.
   - Variable `ASC_ISSUER_ID`: the Issuer ID shown above the keys.
   - Variable `APPLE_TEAM_ID`: from developer.apple.com → Account → Membership.
   - Secret `ASC_API_KEY_P8`: open the `.p8` file in a text editor and paste all of it, including the BEGIN and END lines.

After this, every iOS build runs from GitHub with no questions. Once a year, when Apple's certificate expires, run the Codespaces step again.

### Google

1. Sign up at [play.google.com/console](https://play.google.com/console) with a **personal** account and pay the US$25. Identity verification can take a few days, so start on day 1.
2. **Create app**: name BlueRoute, English (UK), App, Free.
3. Work through **Dashboard → Set up your app**, using the answers in "Store listing" and "Privacy answers" below.
4. **Service account** (lets GitHub upload builds):
   1. In [Google Cloud console](https://console.cloud.google.com), create a project, enable the **Google Play Android Developer API**, and create a **service account**.
   2. On the service account, create a **JSON key** and download it.
   3. In Play Console, go to **Users and permissions → Invite new users**, add the service account's email address, and give it **Release to testing tracks** and **Manage testing tracks** for BlueRoute.
   4. In GitHub, add the secret `PLAY_SERVICE_ACCOUNT_JSON` and paste the whole JSON file into it.
5. **First upload by hand** (Google requires this once):
   1. In GitHub, run **Actions → Store builds** with platform **android** and **send to stores** unticked.
   2. Download the `.aab` file from the build on expo.dev.
   3. In Play Console, go to **Test and release → Testing → Closed testing**, create a track (the default "Closed testing - Alpha"), add testers (a Google Group or a list of email addresses), upload the `.aab`, and **send it for review**.
6. Copy the **join link** from the closed test's Testers tab. That link is what you send officers.

After this, **Store builds** uploads every new Android version to the closed test by itself. Leave **release status** on *draft* and press **Send for review** in Play Console, until Google has approved the first release. After that, choose *completed* and the release goes out with no further steps.

**Officers who installed the test APK** from the GitHub release page need to uninstall it before installing from Play, because the two versions are signed differently. Uninstalling deletes their log.

## Releasing an update (after setup)

1. Run **Actions → Store builds → Run workflow** (platform *all*, send to stores ticked).
2. **iPhone:** about 30–40 minutes later it's in TestFlight. To update the App Store version, go to App Store Connect → the app → **+ Version**, pick the build, and **Submit for Review**.
3. **Android:** it's in the closed test as a draft (press **Send for review**) or, once approved, live for testers.

Version numbers count up automatically.

Most changes don't need this: with `EXPO_TOKEN` set, changes to the app's code reach store installs over the air too (DEPLOY.md, "App updates"), within the stores' rules for updates that fix and improve the app without changing what it is. A new store build is needed only when the App update summary says the change is native, or to change the listing.

## Store listing (ready to paste)

Updated 17 November 2026 for the Kent and Essex pilots and the features since (team messages, paste the job, screen-locked directions on Android, day and night by the sun, and the map: Tube lines, police, custody and A&E, satellite). Based on the Launch Manager's redraft of 3 November (patrol and route-planning framing, no "emergency", "999", force names or test wording), with one change OPSVALE made: **blue light stays on by default**, and one switch on Session turns it off. The privacy policy, support page and terms are live at `https://bluerouteapp.com/privacy`, `/support` and `/terms` (the same pages are on `https://api.bluerouteapp.com`).

**Before pasting, check these are in the build you submit** (all in the 4 November store-ready changes): the field-test wording gone from the terms, the Testing tools hidden (store builds show only Demo drive), police stations by their own name only, and the usage-data switch-off.

| Field | Apple (App Store Connect) | Google (Play Console) |
|---|---|---|
| **Name** (30 max) | BlueRoute – Patrol Sat Nav | BlueRoute – Patrol Sat Nav |
| **Subtitle** (Apple, 30 max) | For police patrol, London & SE (30) | |
| **Short description** (Google, 80 max) | | Independent patrol sat nav for police in London, Kent & Essex: search, pursuit. (79) |
| **Category** | Navigation (secondary: Utilities) | Maps & Navigation |
| **Price** | Free, no in-app purchases | Free, no in-app purchases, no ads |
| **Privacy policy URL** | `https://bluerouteapp.com/privacy` | `https://bluerouteapp.com/privacy` |
| **Support URL** | `https://bluerouteapp.com/support` | Website: `https://bluerouteapp.com` |
| **Marketing URL** (optional) | leave blank | |
| **Contact email** | | `support@bluerouteapp.com` (shown publicly, and Google emails it) |
| **Seller / copyright** | © 2026 OPSVALE LTD (the registered name exactly, to match the developer accounts) | |
| **Bundle ID / package** | `com.blueroute.patrol` | `com.blueroute.patrol` |

The name under the icon on the phone stays **BlueRoute**. "Response" is left out of the store name until OPSVALE decides: the Launch Manager flags it as the one word Apple could read as emergency response (guideline 5.1.5). With it, the name is "BlueRoute – Response Sat Nav" (28).

**Keywords** (Apple, 100 max, commas, no spaces; none repeat the name or subtitle; 99 characters):

```
pursuit,bus lane,bus gate,borough,postcode,address,officer,callsign,satnav,route planner,kent,essex
```

**What's new** (first release): `First release, for officers in London, Kent and Essex.`

**Promotional text** (Apple, 170 max, can change any time without review):

> Patrol navigation for police in London, Kent and Essex: search addresses the way control gives them, routes sized to your vehicle, turn-by-turn and a pursuit screen.

(165 characters.)

**Description** (both stores, 4,000 max; 3,978):

> BlueRoute is patrol and route-planning navigation for police officers in London, Kent and Essex, built around the way jobs come in rather than as a general-purpose sat nav. It's made for the operator in the passenger seat: big text, few taps, spoken directions.
>
> SEARCH THE WAY CONTROL GIVES IT
> Type what the control room says: a road, a house number and road, a flat, a postcode, an outward code like N7, or an estate or block by name. Or paste the whole job: BlueRoute picks out the address and offers it in one tap. House numbers are London only for now, and not every door is there yet. Misspellings are forgiven. Pick the areas you're working at the start of a shift and their results come first, so you get the right Church Street first time. Road and postcode search work with no signal; routes need a connection.
>
> PLACES
> Shops, cafés, pubs, schools, parks, stations, blocks of flats and more, by name (with the road: "Tesco Holloway Road") or by kind ("coffee shops", "schools") in your areas.
>
> THE MAP
> Tube, Overground, DLR and tram lines in their colours with their stations, bus stations, and police stations (custody suites marked), fire, ambulance, A&E and courts: tap one for who runs it.
>
> ROUTES SIZED TO YOUR VEHICLE
> Choose car, SUV, van or carrier, and routes avoid bridges, narrow roads and weight limits it can't take, private roads, locked gates, and closures listed by TfL and National Highways (every 5 minutes). Journey times count from where you are now.
>
> A ROUTE FOR AUTHORISED VEHICLES
> For drivers authorised to use them, a second route that can use bus lanes and gates where permitted is offered beside the standard route when it's quicker. It's on unless you switch it off on Session, and the standard route is always there to pick. The route card shows the restrictions it found. Road signs and your force's driving policy always come first, and the app never switches your route on its own.
>
> TURN-BY-TURN
> Large, glanceable directions, spoken earlier at higher speeds, with automatic re-routing, in portrait or landscape. Day and night maps switch at sunrise and sunset. On Android, directions carry on with the screen locked. Or hand over to Google Maps or Waze.
>
> PURSUIT SCREEN
> Built for the operator: speed, the road's speed limit (or "—" when it isn't known, never a guess), road name, heading, area, next junction and where you're heading towards, with a heading-up map. Updates every second and keeps the screen awake.
>
> TEAM SESSIONS (OPTIONAL)
> Share a code with your team and see each other on the map while the app is open. Send one callsign or the whole team a place to go, a caution or a short note, from a phone or from the office on the browser version. Positions and messages are end-to-end encrypted: the server can't read them, and deletes the team, with everything in it, 12 hours after it starts. It doesn't replace your radio or any force system.
>
> LOG
> Every search and route you pick is kept on your phone until you clear it.
>
> PRIVATE BY DESIGN
> No accounts, adverts, tracking or third-party analytics. Your callsign, settings and log stay on your phone. The server keeps no routes or searches, and counts usage only as daily totals, with a random install ID you can reset or switch off.
>
> GOOD TO KNOW
> - Covers Greater London, Kent and Essex.
> - Journey times are estimates, and speed limits and road data come from OpenStreetMap, which can be wrong or out of date. Road signs and your training always come first.
> - BlueRoute is an aid. Set it up before you move off, or let the passenger operate it; don't handle the phone while driving.
> - BlueRoute is an OPSVALE product. It is independent: not made, approved or endorsed by any police force or other public service, and not affiliated with one.
>
> Map and place data © OpenStreetMap contributors. Contains OS data © Crown copyright and database right. Powered by TfL Open Data. Powered by National Highways' Transport Data Feeds. Satellite imagery: Esri, Maxar, Earthstar Geographics.

### Notes for the reviewers (Apple "App Review Information"; Google "App access")

Apple: no sign-in needed, so leave the demo account blank. Paste this in **Notes**. Google: choose **All functionality is available without any access restrictions**, then paste the same text into **Instructions** anyway so the reviewer knows about Demo drive.

> BlueRoute is patrol and route-planning navigation for police officers in London, Kent and Essex, made by OPSVALE. No account or login is needed.
>
> FIRST LAUNCH
> Accept the terms, then answer a few set-up questions (service, area, vehicle, callsign, blue-light routes), or tap "Just looking? Try the demo drive" on any of them to skip straight in.
>
> TRYING IT OUTSIDE LONDON
> The demo drive simulates a patrol in north London, so search, routes, turn-by-turn and the Pursuit tab all work. It can also be turned on or off in Account, opened from the Session tab. For example, search "Caledonian Road" or "N7", pick a result and tap Go.
>
> TEAM SESSIONS AND MESSAGES (OPTIONAL)
> On the Session tab, open Team and tap "Start a team". With one device you can try "Send a note" (a callsign is needed to send); it appears in the list there. With a second device, join with the team code: positions show on the map, and a note or a place sent to that device's callsign pops up as a card. Messages are end-to-end encrypted with the team code, and the server deletes them within 12 hours.
>
> LOCATE, EMER AND AREA SEARCHES (IN DEVELOPMENT, OPTIONAL)
> In a team, Locate asks a colleague's device for its position (they're told, and can turn it off in Account). EMER, on the Session tab, sends an emergency location to the team: tap it for the choices, then hold the red button for 2 seconds. Every team device with BlueRoute open shows a full-screen alert with three beeps and the callsign spoken, and anyone can stand it down. It is marked in the app and the terms as in development, and not an emergency service or a replacement for a radio. An area search draws the roads driven by units who joined. All three work while BlueRoute is open, and on Android while signed on in a team with the screen locked (a "BlueRoute: on duty" notification shows); there is no "all the time" location and no push notifications.
>
> THE TWO ROUTES
> Every search shows the standard route, which follows normal road rules and is sized to the chosen vehicle (bridge height, width and weight), avoiding roads TfL or National Highways list as closed. For authorised drivers, a second route labelled "Blue light", which can use bus lanes and gates where permitted, is shown beside it when it's quicker, with the restrictions it uses listed. It is on by default because the app is for police drivers; the first launch asks the user to accept terms saying it is only for drivers authorised to use it, and one switch on the Session tab ("Blue-light routes") turns it off, after which only standard routes are offered. The standard route can always be chosen, and the app never swaps routes on its own while driving.
>
> LOCATION
> Location is used only while the app is in use (When In Use permission). Turn-by-turn guidance and the pursuit screen need the current position; on Android they keep going with the screen locked, with a notification showing, until you finish. Nothing is tracked when the app is closed.
>
> DATA
> No accounts, ads or third-party analytics. Route requests are processed and not kept. Search text is held in memory on the server for up to 24 hours to speed up repeat searches, with no ID, IP address or position. Map tiles come from OpenFreeMap, which sees which part of the map is shown. Each request carries a random install ID and the app version, used only to count daily totals; the install ID can be reset, or switched off in Account > Privacy and data ("Count my usage"). Team sessions (positions and team messages) are optional, need a shared team code, and are end-to-end encrypted; the server deletes each team, with everything in it, 12 hours after it starts.
>
> INDEPENDENCE
> BlueRoute is independent. It is not made, approved or endorsed by any police force or other public service, and is not affiliated with one. Police stations are shown by their own name only.
>
> CONTACT
> support@bluerouteapp.com · Privacy: https://bluerouteapp.com/privacy · Support: https://bluerouteapp.com/support

### Other questions in the forms

**Apple**

- **Age rating** (questionnaire): answer **None / No** to every question except messaging. Team messages (16 Nov 2026) let people who share a team code send each other short notes and places, so answer **Yes** to "messaging and chat" (and user-generated content if the form asks it separately). Unrestricted web access: **No**. Check the result Apple shows; it may move above 4+, which is fine for an 18+ audience.
- **Encryption** (export compliance): already answered in the app (`ITSAppUsesNonExemptEncryption: false`), so App Store Connect won't ask. The app uses HTTPS and, for team sessions, standard published ciphers to protect users' own data; nothing proprietary. If Apple does ask, say it uses only standard encryption and no proprietary algorithms.
- **Content rights**: "Does your app contain, show, or access third-party content?" **Yes**, and confirm you have the rights: OpenStreetMap (ODbL), Ordnance Survey OpenData (Open Government Licence) TfL open data and National Highways' Transport Data Feeds (their terms, based on OGL v2.0; credited in the app).
- **Advertising identifier (IDFA)**: **No**.

**Google**

- **Ads**: No. **Target audience**: 18 and over only. **News app**: No. **Government app**: No (it's independent). **Financial features**: None. **Health**: None. **COVID-19**: not a contact tracing or status app.
- **Content rating** (IARC questionnaire): category **All Other App Types**. Answer **No** to every question except one: "Does the app share the user's current physical location with other users?" is **Yes**, because team sessions do when the user opts in, and "Can users interact or exchange content?" is **Yes**, because of team messages. That adds "Shares location" and "Users interact" notes. Check the age it gives.
- **Permissions**: no background location ("all the time") permission, so no location declaration form. The app does use a **foreground service of type location** (`FOREGROUND_SERVICE_LOCATION`), so Play Console's **App content → Foreground service permissions** form needs filling in: type **Location**, use **Navigation**, "Keeps turn-by-turn directions, spoken directions and the pursuit screen's live speed going while the screen is locked or another app is open. It starts only when the user starts navigating or opens Pursuit, shows a notification throughout, and stops when they finish." Play asks for a short video of it: start a route, lock the screen, show the notification and the directions still being spoken. Exact alarms: not used.

### Screenshots

Taken from the live web app at the store sizes by the **Store screenshots** workflow (Actions tab, `.github/workflows/store-screenshots.yml`), which commits them to `store/screenshots/` when run on `main` (on other branches it only checks them). They show a made-up callsign and areas, no force name or livery, no notifications, and no alpha channel, which both stores reject. Retake them after any visible change: run the workflow again.

| Store | Slot | Size (pixels) | How many |
|---|---|---|---|
| Apple | iPhone 6.9" | **1320 × 2868** | 3 to 10; Apple scales them down for smaller iPhones |
| Apple | iPad | not needed: the app is iPhone only | |
| Google | Phone | **1080 × 2160** (2:1) | 2 to 8 |
| Google | Feature graphic | 1024 × 500 (`store/feature-graphic.png`) | 1 |
| Google | App icon | 512 × 512 (`store/play-icon.png`) | 1 |

Order and captions, both stores (the first six from the Launch Manager's list of 3 November, the last two new):

1. Search results for "stroud green rd": *Search the way control gives it*
2. Session, start of shift with areas and vehicle: *Your areas first: the right Church Street*
3. Route choice, Shoreditch to Bank, standard and blue light side by side: *Two routes, every restriction listed*
4. Turn-by-turn: *Big, spoken turn-by-turn*
5. Pursuit: *For the operator: road, limit, heading*
6. The log, demo searches only: *Your log stays on your phone*
7. A team message card: *Places and cautions from the office*
8. "From the job" after pasting a made-up job: *Paste the job, tap the address*

## Privacy answers (ready to paste)

What leaves the phone, checked against the code on 26 November 2026:

| Data | Where to | Kept? | Counts as |
|---|---|---|---|
| Position and destination for routes, pursuit, Where am I, entrances | BlueRoute server | No: answered in memory, not logged | Not collected (real-time processing) |
| Search text (what was typed) | BlueRoute server, then OS Names | **Up to 24 hours in memory**, as a speed-up cache, with no ID, IP or position | **Collected** (Search history), not linked |
| Random install ID, app version, counts of routes, sessions, timeouts | BlueRoute server | Daily totals; salted hashes deleted when the day or week ends | **Collected** (Device ID, Product interaction, Diagnostics), not linked |
| Expo's update check: runtime version, platform, random update ID | Expo (works for us) | Expo's own terms | **Collected** (Device ID), not linked |
| Team sessions: callsign, position, track | Other team members, through the server | Sealed, in memory, up to 12 hours | Not collected: end-to-end encrypted, the server can't read it |
| Team messages: a place, a caution, a note | Other team members, through the server | Sealed, in memory, 12 hours at most | Not collected: end-to-end encrypted, the server can't read it |
| Learning: per-road timings | BlueRoute server | Totals per road | **Not yet**: switched off on the server (`LEARNING` not set). See below |
| Map tiles: which part of the map is shown (so roughly where), and the phone's IP address | OpenFreeMap, a free public map service (not under contract to us) | OpenFreeMap's own policy | **Shared** (Approximate location), to be safe: see Google below. Not if the map is served from the BlueRoute server instead |
| Report a problem | The user's own mail app | | Not collected by the app: the user sends the email |
| Log, callsign, boroughs, notes, favourites, field-test trips, saved spots (Where am I, last five) | Phone only | | Not collected |

### Apple: App Privacy

**Data collection**: "Yes, we collect data from this app". Then tick these five, and for each answer **Linked to the user's identity: No** and **Used for tracking: No**:

| Data type | Purposes |
|---|---|
| **Identifiers → Device ID** | Analytics, App Functionality |
| **Usage Data → Product Interaction** | Analytics |
| **Diagnostics → Other Diagnostic Data** | Analytics |
| **Search History** | App Functionality |
| **Location → Coarse Location** | App Functionality |

Tick **Location → Coarse Location** too (App Functionality; not linked; not tracking), to be safe: the map tiles come straight from OpenFreeMap, which sees which part of the map is shown (see the table). Don't tick Precise Location: positions are only processed in real time to answer each request and aren't kept, which Apple doesn't count as collection, and team-session positions are end-to-end encrypted so neither you nor the server can read them.

The label will then say **"Data Not Linked to You"** with those five, and nothing under "Data Used to Track You".

### Google: Data safety

**Data collection and security**

- Does your app collect or share any of the required user data types? **Yes**
- Is all of the user data collected by your app encrypted in transit? **Yes**
- Which of the following methods of account creation does your app support? **My app does not allow users to create an account**
- Do you provide a way for users to request that their data is deleted? **No** (there are no accounts; the server deletes the hashes when the day or week ends, and the search cache within 24 hours, by itself)

**Data types**: tick these and nothing else:

| Data type | Collected / shared | Processed ephemerally? | Required or optional? | Purposes |
|---|---|---|---|---|
| **Location → Precise location** | Collected, not shared | **Yes** | Required | App functionality |
| **Location → Approximate location** | Collected **and shared** | **Yes** | Required | App functionality |
| **App activity → In-app search history** | Collected, not shared | **No** (24-hour cache) | Required | App functionality |
| **App activity → Other actions** | Collected, not shared | No | Required | Analytics |
| **App info and performance → Diagnostics** | Collected, not shared | No | Required | Analytics |
| **Device or other IDs** | Collected, not shared | No | Required | Analytics |

"Not shared" is right for the rest: Ordnance Survey and Expo act for us as service providers, which Google doesn't count as sharing. Approximate location is marked shared because the map tiles come straight from OpenFreeMap, a free public service with no agreement with us: it sees which part of the map is shown and the phone's IP address (the privacy page says so). Team-session data is end-to-end encrypted, which Google doesn't count as collected.

### If the answers need to change

- **Turning learning on** (`LEARNING=1` on the server): Apple's **Location → Coarse Location** is already ticked for the map tiles (App Functionality, not linked), so nothing to add there; and Google **Location → Approximate location** with processed ephemerally **No** and **Optional**. Update both before turning it on.
- **Dropping the search cache** would take Search history off both labels, at the cost of repeat searches taking a few hundred milliseconds longer. Your call; the answers above assume the cache stays.
- **Adding a subscription**: see "Later: a subscription" below.

## Before you submit: checklist

Everything here must be done before **Submit for Review** on either store. Status as of 16 November 2026.

| # | Item | Who | Status |
|---|---|---|---|
| 1 | **G1:** see a blue-light route work on your own phone, on the native Android build | Josh | Not done |
| 2 | Real drive on the Android build: spoken directions keep going with the screen locked; the log is still there after closing and reopening the app | Josh | Not done |
| 3 | Record the short Play foreground-service video on that drive: start a route, lock the screen, show the "directions on" notification and the voice carrying on | Josh | Not done |
| 4 | iPhone (browser version for now): spoken directions with the silent switch on; download a Premium voice | Josh | Not done |
| 5 | Open **organisation** accounts in the name of OPSVALE LTD (company 17605107, formed November 2026): ask Dun & Bradstreet for its free D-U-N-S number first (Apple needs it; it can take one to two weeks). Both store accounts are OPSVALE's, so BlueRoute and every later app publish as OPSVALE LTD | Josh | Ready: start with the D-U-N-S number |
| 6 | Decide the store name: "BlueRoute – Patrol Sat Nav" or with "Response" | Josh | Open |
| 7 | Set the GitHub variable `CONTACT_EMAIL` to `support@bluerouteapp.com` and redeploy so the privacy and support pages show it | Josh | Open |
| 8 | Confirm the Kent and Essex area groupings and council codes | Josh | Open |
| 9 | Run the **Store screenshots** workflow on the commit you'll submit, and check the eight shots | Claude runs, Josh checks | Retaken 29 November on build eb9e402 (all 16 in `store/screenshots/`, committed in b0c6598; dark look, store-build Session). The route shot shows both routes with the restriction list open. PM check 30 Nov: 15 of 16 pass; `android-2-session` retaken on its own on 30 November so no card is clipped under the header. Retake if the app changes before submitting (Run workflow; **only** takes named shots) |
| 10 | Paste the listing, reviewer notes, age rating, data safety and privacy answers above | Josh | Ready |
| 11 | Play Console: the foreground-service declaration (wording above) with the video from 3 | Josh | Ready once 3 is done |
| 12 | Optional: a solicitor's read of the terms and privacy policy, especially section 6 (team messages) | Josh | Your call |
| 13 | Satellite map: open a free ArcGIS Location Platform account, make an API key with basemap access, and add it as the GitHub secret `IMAGERY_KEY` (and to the live server). Until then the Satellite style uses Esri's public service, which Esri's terms expect an account for in an app | Josh | Open |

## Launch plan

The first plan (10 to 23 October) waited on the accounts, which aren't set up yet. Counting from the day you pay for them:

| Day | You | Claude / GitHub |
|---|---|---|
| **1** | Pay for Apple (£79) and Google ($25) and start identity checks. Create the Expo account and add `EXPO_TOKEN`. | |
| **2–3** | Once Apple has approved you, do the Codespaces iOS step and add the Apple variables and secret. | First iOS build goes to TestFlight. |
| **3–4** | Once Google has verified you, create the app in Play Console, paste the listing, content rating and data safety above, set up the service account, and do the first manual `.aab` upload to closed testing. | |
| **4–5** | TestFlight: add an external group, turn on the public link, submit for Beta App Review (about a day). | |
| **5–7** | Send officers the TestFlight and Play join links. **Get 12+ Android officers to join and keep it installed: Google's 14-day clock starts here.** | Fix anything they find. |
| **6** | Paste the App Store listing and screenshots and **Submit for Review**. | |
| **7–10** | Answer Apple's questions. If it's rejected, send Claude what Apple said. | Fix and resubmit the same day. |
| **~10** | App Store live. | |
| **~20–28** | After 14 days with 12+ testers, apply for production access in Play Console. | Run **Store builds** with track *production* once approved. |

## Later: a subscription (£3–5 a month)

Launch free, so the 14-day plan isn't held up and officers join the test. Add the subscription as an update once you've decided what it unlocks. Nothing in the free launch has to change to allow it.

### How it works

- **You must use the stores' payment systems.** Anything unlocked inside the app has to be sold through Apple's and Google's in-app purchase. In the UK you can't send people to your own website to pay instead. The UK competition regulator (CMA) is still consulting on whether to allow that.
- **What you'd keep.** Apple and Google each take 15%:
  - Apple takes 15% if you join its free Small Business Program (for earnings under US$1m a year).
  - Google takes 15% on subscriptions from the first payment.

  UK prices include 20% VAT, which comes off first:

  | Price | After VAT | You keep (about) |
  |---|---|---|
  | £2.99 | £2.49 | £2.12 |
  | £3.99 | £3.33 | £2.83 |
  | £4.99 | £4.16 | £3.53 |

- **Free trials and yearly plans** are both supported.
- **No accounts needed.** The subscription is tied to the officer's Apple ID or Google account. RevenueCat checks who has paid; it's free until about US$2,500 a month in revenue, then takes 1%.
- **Store rules:**
  - The subscription must give ongoing value.
  - The app must show the price and renewal terms before purchase.
  - It needs a "Restore purchases" button and a link to terms of use.
  - The privacy policy and privacy answers must cover purchases.
- **Your details become public.**
  - Google has required sellers to show a physical address on the store listing. A PO box or virtual office may do; check the current Play Console rules.
  - Apple shows your address and phone number if you sell in the EU. Selling in the UK only avoids that.
- **Tax.** Earnings are OPSVALE LTD's (the developer accounts are the company's), so they go in the company's accounts and Corporation Tax return; VAT registration only once its taxable turnover passes the threshold. Ask OPSVALE's accountant.
- **If you're a serving officer, check with your force first.** Police Regulations require business interests to be declared, and selling an app to colleagues for use on duty is likely to count.

### Ideas for what it could unlock

Collect feedback during the test before deciding. Good candidates are things that cost money to run or that heavy users value most:

- door-level address search for flats and named buildings (OS Places is paid per search)
- extra areas beyond London, when UK-wide coverage comes
- longer or exportable logs
- live traffic-aware journey times

Keep safety features free: the one-way protection, the "—" for unknown speed limits, and listing every restriction a police route uses.

### Steps

1. **Decide what the subscription unlocks**, using officers' feedback from the test.
2. **Check with your force** about declaring a business interest.
3. **Set up to get paid:**
   1. Apple: in App Store Connect, go to **Business**, sign the **Paid Apps agreement**, and add bank and tax details.
   2. Apple: join the **Small Business Program** for the 15% rate.
   3. Google: in Play Console, go to **Settings → Payments profile** and set it up.

   Verification can take several days.
4. **Create the subscription in both stores.** For example "BlueRoute Plus", £3.99 a month, one-month free trial, sold in the UK only.
5. **Create a RevenueCat account** (free) and connect it to App Store Connect and Play Console. Its setup screens walk you through this.
6. **Ask Claude to build it.** Claude adds RevenueCat, the subscribe and restore screens, a terms of use page, and the privacy policy changes, then locks the chosen features. If any of them run on the server, the server checks the subscription too.
7. **Update the privacy answers:**
   - Apple: "Purchases", used for app functionality and not linked to identity.
   - Google: "Purchase history".
8. **Release it** through **Store builds** as a normal update. Apple and Google review the first subscription together with that version.

## If something goes wrong

- **Apple rejects it under guideline 1.4 (physical harm) or 5 (legal) because of the police route.** Reply in Resolution Center the same day explaining that the blue-light route is for drivers authorised to use it, is always offered beside a standard route with the restrictions it uses listed, never replaces the route on its own, and can be turned off on the Session tab, and point to the reviewer notes. If Apple still says no, ask Claude to leave police routes out of the iOS store build only (a small change). Officers still get search, standard routes, navigation, pursuit mode and the log, and TestFlight can carry the full version.
- **The Play closed test is stuck in review.** New accounts are often slower. It usually clears within 7 days. In the meantime, Android officers can use the APK from the GitHub release page.
- **Fewer than 12 Android testers join.** The production clock doesn't start until 12 are opted in. Testers have to join through the link, not just be on the list.
