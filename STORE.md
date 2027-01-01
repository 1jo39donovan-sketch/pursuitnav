# Getting BlueRoute onto the App Store and Google Play

Plan written 10 October 2026. Listing, reviewer notes, forms and launch checklist updated 6 December 2026 to the generic listing Josh approved (people who work in or respond to emergency situations). Checked again on 1 January 2027 against the app, the stores' current rules and the accounts: start at "Before you submit: checklist".

## How long it takes

| | First | Public listing |
|---|---|---|
| **iPhone** | On **TestFlight** since 24 December 2026. | **App Store**: Apple reviews the version you submit. Allow for a rejection and a second try. |
| **Android** | **Google Play internal test** (up to 100 testers), once OPSVALE's Play account is verified. | **Google Play production.** Google's rule of 12 testers for 14 days is stated only for *personal* accounts created after 13 November 2023 (https://support.google.com/googleplay/android-developer/answer/14151465). OPSVALE's will be an organisation account, and the page doesn't mention those, so look in Play Console for whether Production is open before planning round it. |

## Costs

- **Apple Developer Program:** US$99 a year (£79 in the UK).
- **Google Play Console:** US$25, paid once.
- **Expo (EAS):** free. The free plan includes a monthly allowance of cloud builds, which is plenty for this.
- **Server:** already covered (DEPLOY.md), about €6–7 a month.

Charging nothing is fine on both stores: list it as a free app.

## Before you start

- **Publish as OPSVALE.** BlueRoute is an OPSVALE product, so the seller on both stores should read OPSVALE, not a person's name. That needs an **organisation** developer account on each store: OPSVALE has to be a legal entity (for example a registered company) with a D-U-N-S number, which is free from Dun & Bradstreet but can take a couple of weeks. Google's Help states the 12-testers-for-14-days rule only for personal accounts; whether an organisation account skips it is unconfirmed until Play Console shows whether Production is open. A personal account is quicker but shows the account holder's own name as seller.
- **Don't use Met or police branding.** Don't use the Met name, crest or logos, and don't say "official". The listing below says it's independent and lists the police route as needing the user's declaration. Apple and Google both reject apps that look as if they're from an organisation they aren't.
- **The name.** The store name is plain **BlueRoute** (approved 6 Dec 2026). If it's taken on a store, ask Josh before adding anything to it.
- **The server is up** at `api.bluerouteapp.com`, and the privacy, support and terms pages the stores ask for are at `https://bluerouteapp.com/privacy`, `/support` and `/terms`.
- **The company.** OPSVALE LTD, registered in England and Wales, company number 17605107, registered office 128 City Road, London EC1V 2NX (https://opsvale.co.uk/). Use exactly this name in both developer accounts and for the D-U-N-S number. The website and the privacy, support and terms pages show these details, as UK law asks.
- **Contact address.** Google emails the listing's contact address. `support@bluerouteapp.com` is BlueRoute's only email address (since 24 November): the listing's contact, the site's, and where the app's flagged-route and error-screen emails go. To show it on the privacy and support pages, add the GitHub variable `CONTACT_EMAIL` and run **Deploy server** with **recreate** ticked. Without it, the pages point to GitHub issues.

## One-off setup

### Expo (builds both apps)

1. Sign up at [expo.dev](https://expo.dev).
2. Go to **Account settings → Access tokens → Create token**.
3. In GitHub, add the secret `EXPO_TOKEN` with the token as its value.

### Apple

Order matters: move the Expo project to OPSVALE's Expo organisation first, so the iPhone app and the Android app stay one project.

1. **Membership.** OPSVALE LTD is enrolled in the Apple Developer Program as an organisation (paid 14 Dec 2026, auto-renew off; the renewal is on OPSVALE's deadlines sheet). The Apple ID needs two-factor authentication.
2. **Move the Expo project to `opsvale-ltd`.** At expo.dev, open the project **blue-route** in the old account, go to **Project settings → Advanced → Transfer project → Start transfer**, and choose `opsvale-ltd`. Whoever does it must be an Owner of the old account and an Owner or Admin of `opsvale-ltd`. Expo allows up to four transfers per project. Before confirming, check the project ID shown in Project settings; after the transfer it should be unchanged. If Expo says it will change, stop: installed Android builds would stop getting app updates.
3. **Swap the GitHub token.** In `opsvale-ltd` → **Settings → Access tokens**, create a robot token and paste it over the `EXPO_TOKEN` secret in GitHub. Then run **Actions → App update** (or wait for the next merge) and check its log says "Project successfully linked" with the same project ID as before.
4. **First iOS build, once, with an Apple sign-in.** Expo creates the distribution certificate and provisioning profile only when it can sign in to Apple interactively. An App Store Connect API key in CI is for later builds and repairs, and `eas submit` with a key can't create the App Store Connect app. So the first build is run once by hand. No Mac is needed.
   1. On the repository page on GitHub, click **Code → Codespaces → Create codespace** (free).
   2. In the terminal that opens, run:
      ```
      bash app/scripts/setup-ios.sh api.bluerouteapp.com opsvale-ltd
      ```
      (the server's address, then the Expo organisation that owns the project).
   3. Sign in to Expo with an account that is a member of `opsvale-ltd`. Then sign in to Apple with OPSVALE's developer account, pick the OPSVALE LTD team, and say yes when it offers to create the certificate, the provisioning profile and the App Store Connect app (bundle ID `com.blueroute.patrol`).
   4. The build runs on Expo's servers (free builds queue; allow up to an hour), then uploads to TestFlight. Apple takes 5–15 minutes more to process it.
5. **App Store Connect API key** (so GitHub does every later build with no sign-in):
   1. In [App Store Connect](https://appstoreconnect.apple.com), open the new app. The number in the address after `/apps/` is its **App ID**.
   2. Go to **Users and Access → Integrations → App Store Connect API → Team Keys → +**. It must be a **team** key (an individual key can't manage certificates). Name it "BlueRoute builds" and give it the **Admin** role, so it can renew certificates and profiles when they expire. Only the Account Holder or an Admin can create one.
   3. Download the `.p8` file. It can only be downloaded once. Keep it out of email and chat.
   4. In GitHub, add:
      - Variable `ASC_APP_ID`: the App ID.
      - Variable `ASC_KEY_ID`: the key's ID.
      - Variable `ASC_ISSUER_ID`: the Issuer ID shown above the keys.
      - Variable `APPLE_TEAM_ID`: from developer.apple.com → Account → Membership.
      - Secret `ASC_API_KEY_P8`: the whole `.p8` file, including the BEGIN and END lines.

After this, **Actions → Store builds** (platform `ios`, send to stores ticked) builds with `eas build -p ios --profile production --auto-submit` and sends it to TestFlight. If a certificate or profile has expired, the key lets Expo repair it in CI; if that fails, run step 4 again. With **outside testers** ticked (it is unless you untick it), the build also goes to the TestFlight group "BlueRoute External": Apple's beta review, if it wants one, then the testers are told. Write what they should try in `store/what-to-test.txt` first.

**Build numbers** are kept by Expo (`appVersionSource: remote`, `autoIncrement`), not by `ios.buildNumber` in app.json. Version stays 1.0.0 until it's changed in app.json.

**Export compliance.** The app declares `ITSAppUsesNonExemptEncryption`. Team sessions seal positions and messages with XChaCha20-Poly1305 (a standard, published algorithm) as well as HTTPS, and that code is the app's own library, not iOS's. Apple's table (https://developer.apple.com/help/app-store-connect/reference/app-information/export-compliance-documentation-for-encryption/, read 1 January 2027) asks for one document in that case, a French encryption declaration, and only if the app is sold in France. So: **make the app available in the United Kingdom only**, and no document is needed. Still to settle before App Store review: whether `ITSAppUsesNonExemptEncryption` should be `true`, so that App Store Connect asks its encryption questions and they can be answered as above. Changing it needs a new iPhone build, so do it with the next one.

**Motion text.** The app never asks for motion and fitness data, but the location library (expo-location) contains code that can, so Apple refuses any build without an `NSMotionUsageDescription` (error 90683, which stopped build 1.0.0 (6) on 24 Dec 2026). The text, set in app.json, says BlueRoute doesn't use it. iPhone users never see it, because the app never asks. Nothing changes in the privacy answers.

### Google

1. Sign up at [play.google.com/console](https://play.google.com/console) as an **organisation** and pay the US$25. Use a Google account that belongs to the company. Google's list of what it needs: https://support.google.com/googleplay/android-developer/answer/13628312. Have ready:
   - OPSVALE LTD's D-U-N-S number. The name and address in the Google payments profile must match Dun & Bradstreet's record exactly.
   - The website (https://opsvale.co.uk), and contact and developer email addresses that can receive a code.
   - A phone number for the company. **The developer phone number, legal name, address and D-U-N-S number are shown publicly on Google Play**, so don't use a personal number.

   Verification can take several days.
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

   The first Android store build also makes the upload key, which Expo keeps. Google makes and keeps the key that phones see. Google then runs the app on real phones of its own and lists any crashes under **Pre-launch report**: read it before going further.
6. Copy the **join link** from the closed test's Testers tab. That link is what you send testers.

After this, **Store builds** uploads every new Android version to the closed test by itself. Leave **release status** on *draft* and press **Send for review** in Play Console, until Google has approved the first release. After that, choose *completed* and the release goes out with no further steps.

**Testers who installed the test APK** from the GitHub release page need to uninstall it before installing from Play, because the two versions are signed differently. Uninstalling deletes their log.

## Releasing an update (after setup)

1. Run **Actions → Store builds → Run workflow** (platform *all*, send to stores ticked).
2. **iPhone:** about 30–40 minutes later it's in TestFlight. To update the App Store version, go to App Store Connect → the app → **+ Version**, pick the build, and **Submit for Review**.
3. **Android:** it's in the closed test as a draft (press **Send for review**) or, once approved, live for testers.

Version numbers count up automatically.

Most changes don't need this: with `EXPO_TOKEN` set, changes to the app's code reach store installs over the air too (DEPLOY.md, "App updates"), within the stores' rules for updates that fix and improve the app without changing what it is. A new store build is needed only when the App update summary says the change is native, or to change the listing.

## Store listing (ready to paste)

Updated 6 December 2026 to the Play listing Josh approved that day: generic wording for people who work in or respond to emergency situations, naming no service, force, area or county, and never suggesting any service endorses BlueRoute. The privacy policy, support page and terms are live at `https://bluerouteapp.com/privacy`, `/support` and `/terms` (the same pages are on `https://api.bluerouteapp.com`).

**Before pasting, check these are in the build you submit:**
- the Testing tools hidden (store builds show only Demo drive);
- police stations by their own name only;
- the usage-data switch-off;
- #192's location-service fix.

| Field | Apple (App Store Connect) | Google (Play Console) |
|---|---|---|
| **Name** (30 max) | BlueRoute (9) | BlueRoute (9) |
| **Subtitle** (Apple, 30 max) | Every second counts (19) | |
| **Tagline** (feature graphic text) | | Every second counts |
| **Short description** (Google, 80 max) | | Independent navigation for people who work in or respond to emergency situations (80) |
| **Category** | Navigation (secondary: Utilities) | Maps & Navigation |
| **Price** | Free, no in-app purchases | Free, no in-app purchases, no ads |
| **Privacy policy URL** | `https://bluerouteapp.com/privacy` | `https://bluerouteapp.com/privacy` |
| **Support URL** | `https://bluerouteapp.com/support` | Website: `https://bluerouteapp.com` |
| **Marketing URL** (optional) | leave blank | |
| **Contact email** | | `support@bluerouteapp.com` (shown publicly, and Google emails it) |
| **Developer / seller** | OPSVALE LTD; © 2026 OPSVALE LTD (the registered name exactly, to match the developer accounts) | OPSVALE LTD |
| **Bundle ID / package** | `com.blueroute.patrol` (stays as it is) | `com.blueroute.patrol` (stays as it is) |

The store name and the name under the icon are both plain **BlueRoute**.

**Keywords** (Apple, 100 max, commas, no spaces; none repeat the name or subtitle):

```
navigation,satnav,route planner,bus lane,bus gate,postcode,address,callsign,pursuit,emergency
```

**What's new** (first release): `First release.`

**Promotional text** (Apple, 170 max, can change any time without review):

> Navigation for people who work in or respond to emergency situations: search the way jobs are given, routes sized to your vehicle, turn-by-turn and a pursuit screen.

(165 characters.)

**Full description** (both stores, 4,000 max; 3724 characters). Approved by Josh on 6 December 2026; paste word for word:

> BlueRoute is navigation for people who work in or respond to emergency situations. It's built around the way jobs come in, for the operator in the passenger seat: big text, few taps, spoken directions.
>
> SEARCH THE WAY THE JOB IS GIVEN
> Type what you're given: a road, a house number and road, a flat, a postcode, the first part of a postcode, or an estate or block by name. Or paste the whole job and BlueRoute picks out the address. Misspellings are forgiven. Choose the areas you're working at the start of a shift and their results come first, so you get the right Church Street first time. Not every door is there yet. Road and postcode search work with no signal; routes need a connection.
>
> PLACES
> Shops, cafés, pubs, schools, parks, stations, blocks of flats and more, by name or by kind ("coffee shops", "schools") in your areas.
>
> THE MAP
> Public transport lines and stations, hospitals with A&E, courts and other sites. Tap one to see who runs it.
>
> ROUTES SIZED TO YOUR VEHICLE
> Choose car, SUV, van or carrier. Routes avoid bridges, narrow roads and weight limits your vehicle can't take, private roads, locked gates, and listed road closures (checked every 5 minutes). Journey times count from where you are now.
>
> A ROUTE FOR AUTHORISED VEHICLES
> For drivers who are legally allowed to use the emergency exemptions, a second route that can use bus lanes and gates where permitted is offered beside the standard route when it's quicker. The standard route is always there to pick, and one switch on the Session tab turns the second route off. The route card lists the restrictions it found. Road signs and your organisation's driving policy always come first. The app never changes your route on its own.
>
> TURN-BY-TURN
> Large, glanceable directions, spoken earlier at higher speeds, with automatic re-routing, in portrait or landscape. Day and night maps switch at sunrise and sunset. On Android, directions carry on with the screen locked. Or hand over to Google Maps or Waze.
>
> PURSUIT SCREEN
> Speed, the road's speed limit (or "—" when it isn't known, never a guess), road name, heading, area, next junction and where you're heading, with a heading-up map. It updates every second and keeps the screen awake.
>
> TEAM SESSIONS (OPTIONAL)
> Join your team once, or share a code for one job, and see each other on the map while the app is open. Send a colleague or the whole team a place to go, a caution or a short note. Positions and messages are end-to-end encrypted, so the server can't read them, and they're deleted within 12 hours. It doesn't replace your radio or any official system.
>
> LOG
> Every search and route you pick stays on your phone until you clear it.
>
> PRIVATE BY DESIGN
> No accounts, adverts or third-party analytics. Your callsign, settings and log stay on your phone. The server keeps no routes, and counts usage only as totals, using a random install ID you can reset or switch off.
>
> GOOD TO KNOW
> - Journey times are estimates. Speed limits and road data come from OpenStreetMap, which can be wrong or out of date. Road signs and your training always come first.
> - BlueRoute is an aid. Set it up before you move off, or let the passenger operate it. Don't handle the phone while driving.
> - Still being field-tested. Don't rely on it for real jobs until testing is complete.
> - BlueRoute is independent. It is not made, approved or endorsed by any emergency service or other public body, and is not affiliated with one.
>
> Built by Opsvale engineering.
>
> Map and place data © OpenStreetMap contributors. Contains OS data © Crown copyright and database right. Powered by TfL Open Data. Powered by National Highways' Transport Data Feeds. Satellite imagery: Esri, Maxar, Earthstar Geographics.

### Proposed changes to the description (not approved yet)

Checked on 1 January 2027. Two lines no longer fit. Josh approved the text above word for word, so these wait for his yes.

| Now | Proposed | Why |
|---|---|---|
| "Still being field-tested. Don't rely on it for real jobs until testing is complete." | Take it out, once testing is complete | Apple's guideline 2.2: betas "don't belong on the App Store". If the line is still true, the app isn't ready to submit |
| "see each other on the map while the app is open" | "see each other on the map while you're signed on" | Since December, sharing carries on with the screen locked while signed on |

The terms (section 7), the first-launch terms screen and the reviewer notes also call EMER, Locate and area searches "in development", which has the same problem with guideline 2.2. Changing the terms asks every user to agree again, so do it once, in the version that's submitted.

### Notes for the reviewers (Apple "App Review Information"; Google "App access")

Apple: no sign-in needed, so leave the demo account blank. Paste this in **Notes**. Google: choose **All functionality is available without any access restrictions**, then paste the same text into **Instructions** anyway so the reviewer knows about Demo drive.

> BlueRoute is a navigation tool for people who work in or respond to emergency situations, made by OPSVALE LTD. No account or login is needed.
>
> FIRST LAUNCH
> Accept the terms, then answer a few set-up questions (service, area, vehicle, callsign, blue-light routes), or tap "Just looking? Try the demo drive" on any of them to skip straight in.
>
> TRYING IT AWAY FROM THE COVERED AREAS
> The demo drive simulates a drive in north London, so search, routes, turn-by-turn and the Pursuit tab all work. It can also be turned on or off in Account, opened from the Session tab. For example, search "Caledonian Road" or "N7", pick a result and tap Go.
>
> TEAM SESSIONS AND MESSAGES (OPTIONAL)
> On the Session tab, open Team and tap "Start a team". Name it and tap "Start permanent team", or "Start 12-hour team" for one joined with a code. With one device you can try "Send a note" (a callsign is needed to send); it appears in the list there. With a second device, join a 12-hour team with its code (or a permanent one with an invite, then tap "Let in" on the first device): positions show on the map, and a note or a place sent to that device's callsign pops up as a card. Messages are end-to-end encrypted, and the server deletes them within 12 hours.
>
> LOCATE, EMER AND AREA SEARCHES (IN DEVELOPMENT, OPTIONAL)
> In a team, Locate asks a colleague's device for its position (they're told, and can turn it off in Account). EMER, on the Session tab, sends an emergency location to the team (it can't be sent until the user has put in a callsign and started or joined a team, and the button says so): tap it for the choices, then hold the red button for 2 seconds. Every team device with BlueRoute open shows a full-screen alert with three beeps and the callsign spoken, and anyone can stand it down. It is marked in the app and the terms as in development, and not an emergency service or a replacement for a radio. An area search draws the roads driven by units who joined. All three work while BlueRoute is open, and while signed on in a team with the screen locked (on Android a "BlueRoute: on duty" notification shows; on iPhone iOS shows that location is in use). There is no "all the time" location. On iPhone an EMER also sends a push notification, if the user allows them: it always says "Team alert: open BlueRoute", and the app works without it.
>
> THE TWO ROUTES
> Every search shows the standard route, which follows normal road rules and is sized to the chosen vehicle (bridge height, width and weight), avoiding roads TfL or National Highways list as closed. For authorised drivers, a second route labelled "Blue light", which can use bus lanes and gates where permitted, is shown beside it when it's quicker, with the restrictions it uses listed. It is on by default; the first launch asks the user to accept terms saying it is only for drivers legally allowed to use the emergency exemptions, and one switch on the Session tab ("Blue-light routes") turns it off, after which only standard routes are offered. The standard route can always be chosen, and the app never swaps routes on its own while driving.
>
> LOCATION
> Location is used only while the app is in use (When In Use permission). Turn-by-turn guidance and a started pursuit need the current position; they keep going with the screen locked until you finish (Android shows a notification, iPhone its location indicator). Signed on in a team, the app also keeps team alerts and position sharing going with the screen locked, until the user signs off or leaves the team. That is what the "location" background mode is for; the "audio" background mode plays spoken directions and team alerts while the screen is locked. Nothing is tracked when the app is closed.
>
> DATA
> No accounts, ads or third-party analytics. Route requests are processed and not kept. Search text is held in memory on the server for up to 24 hours to speed up repeat searches, with no ID, IP address or position. Map tiles come from OpenFreeMap, which sees which part of the map is shown. Each request carries a random install ID and the app version, and the app reports which features are used and the borough (nothing finer) routes go to, used only to count daily and weekly totals and how many are in use now (totals are shown to others only if the user turns on "Share my counts as evidence"); the install ID can be reset, or switched off in Account > Privacy and data ("Count my usage"). Team sessions (positions and team messages) are optional, are joined by a code or an invite, and are end-to-end encrypted; the server deletes positions and messages within 12 hours. For a permanent team it keeps the membership (random member IDs, with sealed callsigns) until the user leaves or 90 days unused.
>
> INDEPENDENCE
> BlueRoute is independent. It is not made, approved or endorsed by any emergency service or other public body, and is not affiliated with one. Police stations are shown by their own name only.
>
> CONTACT
> support@bluerouteapp.com · Privacy: https://bluerouteapp.com/privacy · Support: https://bluerouteapp.com/support

### Other questions in the forms

**Apple**

- **Age rating** (questionnaire): answer **None / No** to every question except messaging. Team messages (16 Nov 2026) let people in the same team send each other short notes and places, so answer **Yes** to "messaging and chat" (and user-generated content if the form asks it separately). Unrestricted web access: **No**. Check the result Apple shows; it may move above 4+, which is fine for an 18+ audience.
- **Encryption** (export compliance): see "Export compliance" above. If App Store Connect asks: the app uses standard published algorithms, as well as those in iOS, nothing proprietary, and isn't available in France.
- **Availability**: **United Kingdom only**. The map covers parts of England.
- **Trader status** (EU Digital Services Act): Apple asks for this even if the app isn't available in the EU. Its help page says an app distributed only outside the EU isn't acting as a trader on the App Store (https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements/). Josh answers it, as it's a declaration for the company.
- **Content rights**: "Does your app contain, show, or access third-party content?" **Yes**, and confirm you have the rights: OpenStreetMap (ODbL), Ordnance Survey OpenData (Open Government Licence) TfL open data and National Highways' Transport Data Feeds (their terms, based on OGL v2.0; credited in the app).
- **Advertising identifier (IDFA)**: **No**.

**Google**

- **Ads**: No. **Target audience**: 18 and over only. **News app**: No. **Government app**: No (it's independent). **Financial features**: None. **Health**: None. **COVID-19**: not a contact tracing or status app.
- **Content rating** (IARC questionnaire): category **Utility, Productivity, Communication, or Other** (Google's Help: https://support.google.com/googleplay/android-developer/answer/6159978). Answer **No** to every question except one: "Does the app share the user's current physical location with other users?" is **Yes**, because team sessions do when the user opts in, and "Can users interact or exchange content?" is **Yes**, because of team messages. That adds "Shares location" and "Users interact" notes. Check the age it gives.
- **Permissions**: no background-location ("all the time") permission, so no background-location declaration. The app does use a **foreground service of type location** (`FOREGROUND_SERVICE_LOCATION`), so Play Console's **App content → Foreground service permissions** form needs filling in: type **Location**, use **Navigation**. Once #190 (On duty) is in, it runs in three cases, always with a notification:
  - **Directions** and **a started pursuit** (Start pursuit to End pursuit) show "BlueRoute: directions on". They keep turn-by-turn, spoken directions and the pursuit screen's live speed going while the screen is locked or another app is open.
  - **Signed on in a team** shows "BlueRoute: on duty". It keeps team alerts (EMER), Locate and position sharing going with the screen locked.
  - It stops when the user finishes directions, ends the pursuit, signs off or leaves the team. Opening Pursuit alone doesn't start it.
  - **Video:** recorded 6 December 2026 (Islington, Holloway Road) and kept on the company Google Drive. The link goes only in the Play Console declaration, never in this repository or anywhere public.
  - **Other permissions:** the app also declares `RECEIVE_BOOT_COMPLETED`, a normal permission users aren't asked for. It's there because the location library schedules each position as a job kept across restarts, and Android refuses that (the app crashed) without it. `POST_NOTIFICATIONS` is asked for, with a one-line reason, the first time the screen-off service starts on Android 13 or later. `WAKE_LOCK`, also never asked for, keeps the processor from dozing while a request is awaited or an EMER isn't confirmed with the screen locked. Exact alarms: not used.

### Screenshots

Taken from the live web app at the store sizes by the **Store screenshots** workflow (Actions tab, `.github/workflows/store-screenshots.yml`), which commits them to `store/screenshots/` when run on `main` (on other branches it only checks them). They show a made-up callsign and areas, no force name or livery, no notifications, and no alpha channel, which both stores reject. Retake them after any visible change: run the workflow again.

| Store | Slot | Size (pixels) | How many |
|---|---|---|---|
| Apple | iPhone 6.9" | **1320 × 2868** | 3 to 10; Apple scales them down for smaller iPhones |
| Apple | iPad | not needed: the app is iPhone only | |
| Google | Phone | **1080 × 2160** (2:1) | 2 to 8 |
| Google | Feature graphic | 1024 × 500 (`store/feature-graphic.png`: "BlueRoute" and "Every second counts", approved by Josh 6 Dec 2026; use as is, don't redraw) | 1 |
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
| Random install ID, app version, counts of routes, sessions, team actions, features and settings used, errors, timeouts, the borough routes go to and those picked as search areas, phone type | BlueRoute server | Daily totals; salted hashes deleted when the day or week ends; one in memory for about 5 minutes, to count installs in use now | **Collected** (Device ID, Product interaction, Diagnostics), not linked |
| Expo's update check: runtime version, platform, random update ID | Expo (works for us) | Expo's own terms | **Collected** (Device ID), not linked |
| Team sessions: callsign, position, track | Other team members, through the server | Sealed, in memory, up to 12 hours | Not collected: end-to-end encrypted, the server can't read it |
| Permanent teams: a random member ID, which team it's in, admin or not, the day last used | BlueRoute server | Until the user leaves, or 90 days unused | **Collected** (User ID), not linked: update Apple's and Google's forms before the release that has it |
| Permanent teams: the team's name and callsigns | Other team members, through the server | Sealed, as above | Not collected: end-to-end encrypted, the server can't read it |
| Team messages: a place, a caution, a note | Other team members, through the server | Sealed, in memory, 12 hours at most | Not collected: end-to-end encrypted, the server can't read it |
| Apple's push token (iPhone, signed on in a team, for EMER alerts) | BlueRoute server, then Apple | With the phone's place in the team, until sign-off, leaving or the team's end | **Collected** (Device ID), not linked |
| Door numbers added in a permanent team | Other team members, through the server | Sealed, until someone takes the number off or the team ends. The building's position is checked against the map and not kept | Not collected: end-to-end encrypted, the server can't read it |
| Learning: per-road timings | BlueRoute server | Totals per road | **Not yet**: switched off on the server (`LEARNING` not set). See below |
| Map tiles: which part of the map is shown (so roughly where), and the phone's IP address | OpenFreeMap, a free public map service (not under contract to us) | OpenFreeMap's own policy | **Shared** (Approximate location), to be safe: see Google below. Not if the map is served from the BlueRoute server instead |
| Report a problem (Account): text typed, its kind, app version, phone type, last error code | BlueRoute server | Up to 90 days | **Collected** (Customer Support / Other user-generated content), not linked: update Apple's and Google's forms before the release that has it |
| Report a flagged route, or Email support on an error screen | The user's own mail app | | Not collected by the app: the user sends the email |
| Log, callsign, boroughs, notes, favourites, field-test trips, saved spots (Where am I, last five) | Phone only | | Not collected |

### Apple: App Privacy

**Data collection**: "Yes, we collect data from this app". Then tick these seven, and for each answer **Linked to the user's identity: No** and **Used for tracking: No**:

| Data type | Purposes |
|---|---|
| **Identifiers → Device ID** | Analytics, App Functionality |
| **Identifiers → User ID** (the random member ID of a permanent team) | App Functionality |
| **Usage Data → Product Interaction** | Analytics |
| **Diagnostics → Other Diagnostic Data** | Analytics |
| **Search History** | App Functionality |
| **User Content → Customer Support** | App Functionality |
| **Location → Coarse Location** | App Functionality |

Tick **Location → Coarse Location** too (App Functionality; not linked; not tracking), to be safe: the map tiles come straight from OpenFreeMap, which sees which part of the map is shown (see the table). Don't tick Precise Location: positions are only processed in real time to answer each request and aren't kept, which Apple doesn't count as collection, and team-session positions are end-to-end encrypted so neither you nor the server can read them.

The label will then say **"Data Not Linked to You"** with those seven, and nothing under "Data Used to Track You".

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
| **App activity → Other user-generated content** (problem reports) | Collected, not shared | No | Optional | App functionality |
| **Device or other IDs** | Collected, not shared | No | Required | Analytics |
| **Personal info → User IDs** (the random member ID of a permanent team) | Collected, not shared | No | Optional | App functionality |

"Not shared" is right for the rest: Ordnance Survey and Expo act for us as service providers, which Google doesn't count as sharing. Approximate location is marked shared because the map tiles come straight from OpenFreeMap, a free public service with no agreement with us: it sees which part of the map is shown and the phone's IP address (the privacy page says so). Team-session data is end-to-end encrypted, which Google doesn't count as collected.

### If the answers need to change

- **Turning learning on** (`LEARNING=1` on the server): Apple's **Location → Coarse Location** is already ticked for the map tiles (App Functionality, not linked), so nothing to add there; and Google **Location → Approximate location** with processed ephemerally **No** and **Optional**. Update both before turning it on.
- **Dropping the search cache** would take Search history off both labels, at the cost of repeat searches taking a few hundred milliseconds longer. Your call; the answers above assume the cache stays.
- **Adding a subscription**: see "Later: a subscription" below.

## Before you submit: checklist

Status on 1 January 2027. Everything in the first two tables must be done before **Submit for Review**.

### Both stores

| # | Item | Who | Status |
|---|---|---|---|
| 1 | The two-iPhone test list passes: teams, callsigns, EMER (unlocked, locked, app closed), notifications, door numbers, removing someone, ten EMER holds | Josh | 18 of 21 passed on 1 January 2027, including an EMER reaching an iPhone with the app closed. Open: reading team messages aloud, moving the Search map with a finger, and the door number steps that need the map to move |
| 2 | A real drive **in the map area** on the phone app, passenger operating: a blue-light route, spoken directions with the screen locked, a missed turn, Pursuit, and the log still there after a restart (FIELD-TEST.md) | Josh or a trusted tester | Open on the phone app. Earlier drives used the web app |
| 3 | Custody suite and A&E lists checked by someone who uses them | Josh to arrange | Open |
| 4 | The library security updates (#234) merged, then new builds | Engineering | Waiting for the voice check in item 1 |
| 5 | The two description lines above, and "in development" in the terms, settled | Josh | Open |
| 6 | Screenshots retaken on the version to be submitted | Engineering runs, Josh checks | The ones in `store/screenshots/` are from November, before permanent teams. The script that takes them is updated for the new team screens |

### iPhone only

| # | Item | Who | Status |
|---|---|---|---|
| 7 | Plan for Apple guideline 5.1.5: location "shouldn't be used to provide emergency services". EMER and the blue-light route could both be questioned | Engineering | The reviewer notes explain both. The fallback build without them doesn't exist yet |
| 8 | App Store Connect: listing, age rating, privacy answers, UK only, encryption answers, trader status | Engineering fills in, Josh signs in and makes the declarations | Open |
| 9 | From April 2027 Apple takes only builds made with the iOS 27 SDK (Xcode 27) | Engineering | Build 9 used iOS 26.5. Submit before then, or move first |

### Android only

| # | Item | Who | Status |
|---|---|---|---|
| 10 | Google Play organisation account opened, US$25 paid, verified | Josh signs in, accepts and pays | Not recorded as open |
| 11 | The "Screen locked (Android)" list in FIELD-TEST.md on a **real** Android phone, Android 13 or later | Anyone with one | Open. Only the emulator so far |
| 12 | First Android store build, uploaded to an internal test, and Google's pre-launch report read | Engineering | After 10 |
| 13 | Listing, content rating, data safety, and the foreground-service declaration with the video link | Engineering fills in, Josh makes the declarations | After 10. The video is done (6 December 2026) |

### Done

- Company, D-U-N-S number, Apple membership, TestFlight builds.
- Store name, feature graphic and icon.
- Privacy, support and terms pages live, with the contact address.
- The satellite map's own key.
- **Android package checked** on 1 January 2027 (build abfcce7): targets Android 16 (API 36), as Google has required since 31 August 2026; all 64-bit libraries fit 16 KB memory pages; no background-location permission; one foreground service, type location. Repeat on the store build.

## Order of work

1. **Now:** items 1, 2, 3 and 10, which need people and can run side by side.
2. **Next:** items 4, 5 and 7, then one new build for each store.
3. **Then:** retake the screenshots, test that build, fill in the forms.
4. **Submit:** iPhone first, as it's further on. Android as soon as 11 to 13 are done.

## Later: a subscription (£3–5 a month)

Launch free, so the launch isn't held up and testers join the test. Add the subscription as an update once you've decided what it unlocks. Nothing in the free launch has to change to allow it.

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
- **No accounts needed.** The subscription is tied to the user's Apple ID or Google account. RevenueCat checks who has paid; it's free until about US$2,500 a month in revenue, then takes 1%.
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

1. **Decide what the subscription unlocks**, using testers' feedback from the test.
2. **Check with your force** about declaring a business interest.
3. **Set up to get paid:**
   1. Apple: in App Store Connect, go to **Business**, sign the **Paid Apps agreement**, and add bank and tax details.
   2. Apple: join the **Small Business Program** for the 15% rate.
   3. Google: in Play Console, go to **Settings → Payments profile** and set it up.

   Verification can take several days.
4. **Create the subscription in both stores.** For example "BlueRoute Plus", £3.99 a month, one-month free trial, sold in the UK only.
5. **Create a RevenueCat account** (free) and connect it to App Store Connect and Play Console. Its setup screens walk you through this.
6. **Ask engineering to build it.** Engineering adds RevenueCat, the subscribe and restore screens, a terms of use page, and the privacy policy changes, then locks the chosen features. If any of them run on the server, the server checks the subscription too.
7. **Update the privacy answers:**
   - Apple: "Purchases", used for app functionality and not linked to identity.
   - Google: "Purchase history".
8. **Release it** through **Store builds** as a normal update. Apple and Google review the first subscription together with that version.

## If something goes wrong

- **Apple rejects it under guideline 1.4 (physical harm) or 5 (legal) because of the blue-light route.** Reply in Resolution Center the same day explaining that the blue-light route is for drivers authorised to use it, is always offered beside a standard route with the restrictions it uses listed, never replaces the route on its own, and can be turned off on the Session tab, that EMER only tells the user's own team and contacts no emergency service, and point to the reviewer notes. If Apple still says no, ask engineering to leave police routes out of the iOS store build only (a small change). Officers still get search, standard routes, navigation, pursuit mode and the log, and TestFlight can carry the full version.
- **The Play closed test is stuck in review.** New accounts are often slower. It usually clears within 7 days. In the meantime, Android testers can use the APK from the GitHub release page.
- **Play Console does ask for 12 testers, and fewer join.** The production clock doesn't start until 12 are opted in. Testers have to join through the link, not just be on the list.
