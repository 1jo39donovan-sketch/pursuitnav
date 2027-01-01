# Field test: BlueRoute on a real phone in a car

Everything here has been tested on a synthetic street network and in a browser. This is the checklist for the first runs on real London streets. Do it as a passenger: the operator uses the app, the driver drives.

## 1–2. Server and app

Follow `DEPLOY.md`: GitHub sets up the server and builds the Android app; you install it from the release page.

## 3. Checklist

Turn on **Field-test recording** on Session first: each trip's routes, timings, re-routes and your one-tap Marks are kept on the phone, for export from Log → Field trips (trips.csv, events.csv, GPX).

Tick each one; note anything odd with time and place, and send the notes back.

### Must pass (from the brief)

- [ ] Search `Stroud Green Road` with Islington selected: it's listed under Islington.
- [ ] Search `Bedminton Estate`: Bemerton Estate is found.
- [ ] Search `54 Caledonian Road` with the OS key set: the route ends at that door, not mid-road. (Without the key the app warns it's routing to the road.)
- [ ] Drive near a known one-way street and ask for a destination where going the wrong way would be quickest: neither route goes against it.
- [ ] Find a bus gate or banned turn that's on the quick way somewhere: the police route uses it, is faster, and names it.
- [ ] Journey times count from where the car is, and update as you drive.
- [ ] Pursuit mode on a road with no posted limit in OSM shows "—", not a number.
- [ ] Search, pick a route, close the app fully, reopen: the Log still has it.

### Search
- [ ] Postcode alone (`N7 8LA`) and at the end of an address.
- [ ] `N7` lists roads in N7.
- [ ] A shop by name (`Costa`), and a kind of place (`coffee shops`, `schools`).
- [ ] With signal off: roads, postcodes and places still found.

### Routes and navigation
- [ ] Police route only offered when it's meaningfully faster; each restriction listed makes sense on the ground.
- [ ] Go on a route: next turn, distance and road names are right and readable at a glance.
- [ ] Miss a turn on purpose: it re-routes within a few seconds, not with a U-turn first.
- [ ] Chose police, then go somewhere with no faster police route: it says it's following the standard route.
- [ ] Screen stays on while navigating; landscape works.

### Screen locked (Android)

Sign on in a team with a second phone, start directions, then lock the screen. "BlueRoute: directions on" should be showing.

- [ ] Directions in two or more parts ("In 200 yards" + "turn right" + "then" + "turn left") are said in full, and keep coming for at least 10 minutes.
- [ ] Lock the phone while a direction is being said: it finishes. Unlock: nothing old is said.
- [ ] Miss a turn with the screen locked: "Re-routing", then directions for the new route.
- [ ] Send an EMER from the second phone: three beeps, the whole callsign, "needs urgent assistance", within a few seconds. Directions carry on afterwards.
- [ ] Hold EMER for 2 seconds ten times, rolling and sliding your thumb a little as you do: a buzz, then "EMER – SENT" every time. Let go after 1 second: "Not sent: let go too soon".
- [ ] End directions but stay signed on ("BlueRoute: on duty" showing), lock, and send another EMER: the same.
- [ ] Repeat one direction and one EMER with the phone on vibrate, and with music playing.
- [ ] Lose signal for a minute with the screen locked: directions carry on, and team messages come through once it's back.

### Pursuit mode
- [ ] Speed matches the car's speedometer (GPS reads a little lower is normal).
- [ ] Speed limit roundel matches the signs; speed turns red over it.
- [ ] Road, next junction and distance are right; "generally towards" is sensible.
- [ ] Borough changes at the right places.
- [ ] Portrait and landscape both readable; screen stays on.

### Places on the map
- [ ] Places button: markers appear for the chosen kinds; tapping one routes there.

### General
- [ ] Battery use over an hour of navigation and an hour of pursuit mode.
- [ ] Mobile data use over a shift (pursuit mode asks the server once a second).
- [ ] Anything hard to read in daylight or at night.
