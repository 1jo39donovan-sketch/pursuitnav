# Team sharing: when, where and battery

How a phone in a team session decides whether to share its position. Written 28 October 2026 for the PM's advanced UX brief. Code: `app/src/team/sharePolicy.ts` (the rules, tested) and `app/src/team/TeamProvider.tsx` (sending).

## The crew's choice (Account → Location sharing → Share my position)

| Choice | Shares when | Default |
|---|---|---|
| **Always** | BlueRoute is open | ✅ |
| **Navigating** | navigating to a job (or following a colleague in) | |
| **On scene** | within 150 m of the place last navigated to, during or after navigating | |
| **Never (desk)** | never: for someone in the office, on the browser version or a phone. They still see the team and send and receive messages | |

**Battery saver** (a switch): shares only while navigating, whatever the choice, and once a minute when standing still.

**Sign off** (top of Session, added 3 December 2026): overrides everything above. Nothing is shared, the drive kept for follow-in is forgotten, and the phone drops off colleagues' maps straight away rather than at the next 15-second share. It's kept until the crew taps Sign on, so a phone left signed off stays off after a restart. The crew stays in the team and still gets messages.

Whatever the choice, a box at the top of Location sharing (and a line in the Team section) says plainly what's happening: "Sharing while BlueRoute is open", "Not sharing: you're at a police station", and so on. When a phone isn't sharing, Session's Team summary also says "you're hidden".

## Locked phone: On duty (Android and iPhone), otherwise fails closed

**On duty (Android, Josh 6 Dec 2026; iPhone, Josh 29 Dec 2026).** Signed on in a running team, an Android phone runs a foreground service with a "BlueRoute: on duty" notification for as long as it lasts, and an iPhone keeps using location in the background, which iOS shows (`team/duty.ts`, `location/drivingService.ts`). With the screen locked:
- the team is still checked every 15 s, and the instant link still waits for news;
- an EMER still sounds (three beeps and the callsign);
- Locate is still answered;
- the position is still shared, exactly as the sharing choice says.

React Native's timers stop in the background on Android, so the service's positions (every 5 s on duty) stand in for them (`location/fixClock.ts`). With no GPS (a tunnel, say) none arrive, so Android also ticks every 2 s by itself while the service runs (`modules/heartbeat`), and the phone is kept from dozing while a request is awaited or an EMER isn't confirmed (4 minutes at most).

It stops when the officer signs off, leaves, the team ends, or the app is closed (swiped away, or the phone restarts) until it's opened again. Directions and a started pursuit switch the service to precise GPS every second, and back to duty after.

This needs no "all the time" location: the officer starts the service with the app open, which Android counts as foreground location. Play needs the **foreground service (location)** declaration, not the background-location one.

**iPhone.** iOS suspends an app within seconds of locking unless it's using a background mode, so the build declares two: `location` (keeps BlueRoute running while signed on, navigating or in a pursuit) and `audio` (lets it sound while locked). "While using the app" permission is enough, as it's started with the app open. Location is never paused when parked up. The mode is changed in place between on duty and directions, because it couldn't be started again with the screen locked. An iPhone's timers carry on while it runs. Not tried on a real iPhone yet.

**Push alert (iPhone).** The second way in, for a phone where BlueRoute was swiped closed or stopped by iOS. While signed on, the phone gives the server Apple's push token (`app/src/team/pushAlerts.ts`, `usePushAlerts.ts`). An EMER is posted with `alert: true`, and the server sends each token bar the sender's one fixed notification through Apple (`server/src/push.ts`): "Team alert: open BlueRoute" with the beeps. No callsign, place or team is in it. The server learns that an alert was sent, not what it says. The token goes when the phone signs off, leaves or the team ends. One member sets phones off at most every 10 s. The silent switch silences it, Apple doesn't promise delivery, and it needs the server's Apple key (DEPLOY.md, section 6). Notes, Locates and stand-downs don't send one.

**Notifications made on the phone (iPhone).** While signed on and running, with another app open or the phone locked, BlueRoute also shows its own notification for a new EMER, team message or area search (`app/src/team/teamNotices.ts`). They say what kind of thing it is, never who, where or what, and nothing goes through Apple or the server. Account → Notifications turns off the ones for messages and searches (with messages off they aren't read aloud then either, though they still are with BlueRoute on screen; the spoken warning on coming near a caution stays); an EMER's can't be turned off in the app. The EMER's shares its ID with the push alert, so the two replace each other. Android and the web don't have these yet.

**Opening it again** (`team/opening.ts`): whatever was under way is dropped and the team is loaded at once, so an EMER sent meanwhile shows straight away.

**Everywhere else** (the web, signed off, or the app closed), a locked phone shares nothing and doesn't hear the team: it fails closed. Colleagues see the last share age out ("Updated 6 min ago", in amber after 5 minutes).

## Police Location (hidden by default)

- **Source:** OpenStreetMap `amenity=police` (public; ODbL), from the weekly places list the app already downloads. No private or non-public sites are used.
- **Shape:** a 75 m radius around each station's mapped point, rather than building outlines: points are what the places list carries, and 75 m covers a station and its yard.
- **Hysteresis:**
  - hidden from 75 m;
  - shown again only beyond 120 m, on a fix better than ±50 m;
  - with no fix (no signal inside), it stays hidden.
- **While hidden:**
  - the phone sends a share with **no position**, so it drops off colleagues' maps and team lists (older app versions too);
  - the drive there is deleted, so following it in can't lead to the station.
- **Override:** "Share at police stations" in Account → Location sharing, off by default.

## Battery

- **Standing still** (moved less than 25 m): a share at most once a minute, instead of every 15 s.
- **Not sharing:** one "hidden" share when it stops, then one a minute to stay in the team.
- **Reading colleagues' positions** stays at every 15 s. It's a small request and doesn't use GPS.
- GPS runs while BlueRoute is open, and in the phone apps on duty: a fix every 5 s on Android ("high" accuracy, not navigation grade), the main battery cost of On duty. Not measured on a device yet.

Rough expected impact, not measured on a device yet:

| Use | Impact |
|---|---|
| Screen-on navigation | The big cost is the screen and GPS, not team sharing. |
| "Always", standing still | One small request a minute, on top of the open app. |
| "Navigating only" or battery saver | Nothing extra outside navigation. |

## Elevation (deferred)

Not shipped.
- **GPS height is too rough for flats.** It's ±10–30 m, which is 3 to 10 floors, so it can't say which floor someone is on, and showing it would mislead.
- **No barometer in the browser.** Safari (the web app) gives no barometric altitude. The phone app would need a new native module, so a new build and store review, for a figure that still couldn't give a floor.
- **What helps instead:** the block notes (floor, entrance, flats), routing to the mapped entrance, and the colleague card's GPS accuracy.

## Retest on a drive (two phones)

1. Both phones on "Always": each sees the other, and the "Sharing…" box is green.
2. One phone on "Navigating": it drops off the other's map until it starts navigating.
3. Walk into a police station car park: the phone drops off within about 15 s, and the box says "Not sharing: you're at a police station". Walk 150 m away: it comes back.
4. Lock one phone for 6 minutes: the other shows it as last updated 6 min ago, in amber.

## Team messages (16 November 2026)

Asked for by an officer: someone in the office, in the team on the browser version, sends information to a callsign out on the ground.

**What can be sent** (from Search, Send to team on a place, or Session → Team → Send a note):

| Kind | Arrives as | Then |
|---|---|---|
| **Go here** | a card with the place and any note, spoken | Route here: plans the route (ends the current one if navigating) |
| **Caution here** | an amber card and an amber pin on the maps, spoken | said again within 150 m of it, once a launch |
| **Note** | a card, spoken | |

To **one callsign or everyone**. The "To" list includes members not sharing their position (a desk).

**Safeguards:**

- **Encryption:** sealed on the sender's device with the team key (XChaCha20-Poly1305, as positions): the server can't read it.
- **Who can send:** only a member, checked by their member token.
- **Who can withdraw:** only the sender.
- **How long it's kept:** in server memory only, at most **12 hours**, which the server enforces whatever the phone asks. It's deleted sooner if withdrawn or when the team ends. Phones don't save messages; they show them until they run out.
- **Who can read it:** everyone in the team can read every message. "To" only decides whose screen it pops up on. This is said plainly on the send sheet and in the terms.
- **No personal details in cautions:** the send sheet says "Don’t type names or personal details" above the box when a caution is being written. It's a reminder only: nothing is checked or blocked.
- **Not a radio:**
  - the send sheet says messages aren't for anything urgent, and can be late or not arrive;
  - the terms (section 6) put responsibility for content on the sender and tell them to follow force policy;
  - messages only arrive while BlueRoute is open, or on duty in the phone apps; an iPhone on duty also shows a notification for them, but only an EMER sends a push alert, and only to iPhones;
  - they are not an emergency or officer-safety system.
- **Lock screen:** no message content appears on it.
- **Callsigns aren't checked.** They're typed in by each person, so anyone with the code can send under any callsign. The terms say to confirm anything that matters by radio or with control. Verified identities would need accounts, which v1 deliberately doesn't have.

Code:
- `server/src/teams.ts` (`postMessage`, `deleteMessage`);
- `app/src/team/messages.ts` (rules, tested);
- `app/src/team/TeamProvider.tsx`;
- `app/src/components/SendToTeam.tsx` and `TeamMessageCard.tsx`.

## Locate, EMER and area searches (3–4 December 2026)

Code: `app/src/team/signals.ts` (the rules, tested), `app/src/team/TeamProvider.tsx` (sending and answering), `app/src/components/TeamSafety.tsx` (screens).

They travel as sealed team messages with a `sig` field instead of `kind`, so an older app ignores them. Kept on the server for: Locate 2 min, its answer 15 min, EMER, stand-down and responding 1 h, search and join/leave/end 4 h.

- **Locate**: Team → Locate on a callsign. Their phone answers once with its position (and the nearest address from `/v1/where`) whatever their sharing choice, and shows "X located you". It doesn't answer while signed off or with **Allow Locate** off (Account → Location sharing, on by default). At a police station, unless they share there, the answer is "At a police station" with no position. No answer within 45 s says "BlueRoute may not be open on their phone".
- **EMER**: Session → EMER (tap for choices, hold 2 s to send on yourself), or Search → Send to team → EMER here. On me / on a callsign (their last shared position) / on a place, with an optional note, sent with a 2-second hold. The hold (`app/src/components/holdPress.ts`) survives a moving thumb, and one let go too soon says it wasn't sent. A banner over every screen then says SENDING, SENT (flashing green: the server has answered that it has it, not that a colleague's phone has shown it), NOT CONFIRMED or NOT SENT (`app/src/team/emerSend.ts`), and the sender's red pill says whether anyone has replied. Every team phone with BlueRoute open: full-screen flashing alert, spoken (voice on or off), vibrating on phones; Respond routes there and lists the crew as responding; Seen puts it away (remembered on the phone); anyone can stand it down after confirming. While live: a red pill top right opens it again, and the place flashes red and white on every map. Ends by itself after an hour. It's sent at once with the position and the area ("near Islington"); the street address, when it wasn't chosen from Search, follows as its own sealed update (`sig: "address"`), so a slow or missing address never holds an EMER up. An area search does the same. Outside a team, or with no callsign, it can't be sent, and the button says so before it's pressed. With no position yet, an EMER on yourself is sent without one ("Position not known yet"), and the first position follows as a second sealed EMER naming the first; phones show the two as one, and an older app, which can't show the first, alerts on the second. Older apps ignore the update and keep the area. The address that follows an EMER or search is deleted no later than the EMER or search itself.
- **Area search**: Team → Start an area search here (your position), or Search → Send to team → Area search here; 300 m, 600 m or 1 km. The team gets an invitation. Joining shares your position while in the search, whatever your sharing choice (not at a police station or signed off). The roads driven inside the circle since it started are drawn green (under 10 min), amber (10–30) and brown (over 30), from each unit's shared track with times (`tt`). Only the starter can end it; others leave.

Limits: all of it needs BlueRoute open, or on duty in the phone apps; an EMER also sends a push alert to iPhones. A phone checks for new signals every 15 seconds, so an EMER can take up to about 15 seconds to arrive. A track holds the last 400 points (about 10 km), so a long search loses its oldest driving.

## Teams last 12 hours (4 December 2026)

A team ends 12 hours after it is started (it was a week). The server then deletes it with everything in it: positions, drives, messages, Locates, EMERs and area searches. It keeps only the team's hashed ID for a day, so the same code can't start it again (not even the starter's phone, which otherwise remakes a team after a server restart). Every phone in the team wipes its own copy at the same moment, even with no signal: the end time is kept on the phone and never moved later, so a server restart (which remakes the team with a fresh 12 hours) doesn't extend it. The crew's callsign, profile and settings are untouched. Session then says the team ended and its data was deleted.

The team's code, the codes it had before and this phone's token are kept in the phone's secure storage (iPhone Keychain, Android Keystore), not in the app's database, and never move to another phone. A team joined before that update moves across the first time the app opens. The browser version keeps them with its other settings. Code: `app/src/storage/secretStore.ts` (the rules, tested).

## Changing the code, and removing someone (29 December 2026)

Session → Team → Manage team, on the phone that started the team. Code: `app/src/team/codeChange.ts` (the rules, tested), `move` in `server/src/teams.ts`.

- **Change team code**: the team gets a new code, and the old one stops working at once.
- **Remove** (on a callsign): the same, without that phone. Its app then says it couldn't rejoin and to ask for the new code.
- **Everyone else moves by themselves**, usually within a second or two. The starter's phone seals the new code with the old one, and the server hands it only to the phones that are staying. The server can't read either code.
- **What carries on**: live EMERs, cautions, notes and searches from those staying, and the 12-hour end time. An EMER sent just as the code changes still arrives. Positions come back with each phone's next share.
- **Who needs the new code by hand**: a phone on an app version from before this, or one that had already dropped off the list (over 10 minutes away) before the starter's phone last opened BlueRoute.
- **Limits**: a team's code can change 20 times in its 12 hours, and one connection can make 10 changes a minute.
- **If the starter has left the team**, nobody can change its code: start a new team.

A team is loaded with the member's own token, which newer apps send. While a phone on an older version is in the team, the team still loads without one, so that phone keeps working.

### Retest (three phones, A starts the team)

1. A removes C: B stays in the team without touching anything, and C says it couldn't rejoin.
2. B raises an EMER, then A changes the code: the EMER stays live on both.
3. Lock B for 15 minutes, change the code on A, unlock B: B moves by itself.

## Permanent teams (30 December 2026, for review)

Josh's idea: a team like a WhatsApp group, joined once, with admins, going online and offline without a new code. Teams joined by a code stay for one-off jobs, and still end after 12 hours. A phone is in one permanent team at a time.

- **Joining:** any member taps **Invite**. The invite works once, within 24 hours, and an admin has to let the person in. The joiner's callsign and public key are sealed with the invite's secret, which the server never sees, so the server can't put its own key in their place.
- **Online and offline:** sign on and sign off. Offline shows no "last seen". Locate only reaches people signed on.
- **Automatic sign-off:** 12 hours after signing on, with a warning 15 minutes before. Not while an EMER this phone sent or is going to is live. Checked before each share, so a phone opened the next day shares nothing first.
- **Admins:** let people in or turn them away, remove them, make others admins, end the team. The last admin can't leave without making another. If every admin lapses, the longest-standing member becomes one.
- **Removing someone:** the admin's phone makes a new team key and seals it to each phone that stays. They move by themselves, even after weeks off. The server refuses the removed phone at once, and open invites stop working.
- **What lasts on the server:** random member IDs with hashed tokens, admin or not, the day last used, and sealed names, callsigns, phone keys and team keys (`STANDING_FILE`). Everything shared is still kept 12 hours at most, by the same code as 12-hour teams.
- **Lapsing:** a phone that hasn't used the team for 90 days drops out of it.
- **A job with another team:** a member can go into a 12-hour team and is back in the permanent one when they leave it or it ends. The app says that EMERs in the permanent team won't reach them meanwhile.
- **Limits:** 50 members, 20 open invites.
- **Names and callsigns:** each member has a name of their own, usually a badge number, given when they start or join the team. A callsign is a vehicle: a member starts one and others join it (Session → Team), so a car or a minibus carries several people. The map shows one point for it; someone over 100 m away from the rest gets their own. Anyone in the team can find one person by name and see their callsign and, if they share it, where they are. Someone on no callsign shows under their own name. Messages and EMERs carry both. A place, caution or note can go to a whole callsign: everyone on it when it's sent, and one "Received" from any of them confirms it. Names are sealed like callsigns, and are never sent to a 12-hour team. Code: `app/src/team/names.ts`.
