# BlueRoute's voice

Opsvale engineering, December 2026.

## Today

**Seamless joins (v4 clips, 5 Dec 2026).** Josh heard crackles and little breaks between stitched words. There were three causes:
- decoded AAC carries the encoder's padding (1,024 samples at the start, a remainder at the end);
- gaps and fades were stacked between words;
- some clips peaked above full scale.

The v4 clips, approved by ear, fix the levels and have 5 ms fades built in. Playback (`clipJoin.ts`):
- **Exact lengths:** each clip is cut to its exact length from `clipLengths.ts`, with the counts scaled if the decoder's rate differs from 24 kHz.
- **Overlap:** each word starts 120 samples (5 ms) before the last ends, as a plain sum. No gaps, and no fades added.
- **Web app:** every word of a prompt is scheduled up front with Web Audio, sample-accurate. Chromium honours the files' trim data and decodes exactly the listed lengths; a browser that keeps the padding has it cut off.
- **Phone:**
  - **Timing:** each word's player is started on a timer, 5 ms before the one before ends by its exact length, never when a player reports finishing.
  - **Exact end:** each word is paused at its exact length, where its own fade has reached silence, so the AAC padding is never heard and never delays the next word.
  - **Priming:** a player that kept the AAC priming (its length is at least 1,024 samples over the exact one) starts after it. Android's and Apple's players normally drop it.
  - **Repeated words:** a word said twice in one prompt ("one one" in CN11E, "then" twice) gets its own player for each repeat, made when the prompt starts and released when it ends. One shared player would be wound back over the first while it was still being said.
  - **Accuracy:** close but not sample-accurate, because phone timers and players can start a few milliseconds late. Making it exact needs one buffer per prompt, which needs an AAC decoder on the phone. expo-audio has none, so that would be a new library (such as react-native-audio-api). That's held until Josh has listened on Android, and goes in only if he still hears crackle.
  - **Short words:** Android may not start a sound until most of a second of it has arrived, so files under 0.8 s end in silence (`npm run clips:pad`). It isn't waited for: with the screen on a timer ends the word at its exact length, and with it locked the player's own reports do, every 50 ms.
  - **Slow to be heard:** a player can say it's playing well before any sound comes out, above all the first time after opening the app. So a word is ended by how far its player has got, not by the clock alone. If one is late when the next is due, the rest each follow the one before finishing: small gaps, but no word lost.
- **Screen locked (Android):** the phone stops the app's timers, bar the odd moment when a position arrives, though not its sound. So a prompt, or an EMER's beeps and words, goes to the phone's own player as one list, and nothing the app is busy with can hold up the next word. A list that stalls is given up and said the usual way. If the phone locks part-way through a prompt, each word left starts when the one before reports finishing. Clips are allowed to play in the background (`shouldPlayInBackground`), so one playing as the phone locks isn't paused and then finished on unlocking. The "directions on" or "on duty" notification keeps the app running, so expo-audio's own media service stays off.
- **Stopping:** mute, hush, a prompt cut off or an interruption fades out over about 5 ms, never a hard cut. On a phone the fade is two volume steps, then a pause, with the volume put back afterwards. Nothing else changes a clip's gain.

- **Recorded voices:** Emma (the default) and George, chosen in Account → Map and voice. 106 clips each are in the app: the approved v4 set (51), the 50 direction phrases and the 5 team-message phrases, Emma in `app/assets/sounds/clips/` and George in `app/assets/sounds/clips/george/`.
  - **Size:** 3,107,022 bytes together (2.96 MiB), under the 3 MiB limit by about 38 KB.
  - **Lengths:** `clip-lengths.json` gives each clip's exact length; `npm run clips` lists the real recordings, writes `clipLengths.ts` and checks the size.
- **Fixed prompts:** "Turn left now.", "Re-routing.", "You have arrived." and the like play from the chosen voice's clips (`clips.ts`).
  - On the web app too, iPhone Safari included, through Web Audio (`webClips.ts`). The first tap anywhere wakes it, loads the chosen voice's clips (about 450 KB) and readies Safari's speech. Before any tap the voice says everything. A web clip that hasn't started within 0.8 s counts as blocked, and the web app uses the voice from then on.
- **Directions** (Josh, 5 Dec): stitched from the recorded voice's phrases by turn type and distance (`directionClips.ts`), without road names, which are on the screen: "In 200 yards" + "turn right" + "then" + "turn left". On the web app the phrases are scheduled back to back. If any phrase a prompt needs isn't recorded, or one fails, the phone's voice says the full prompt with its road name.
- **Team messages** (Josh, 5 Dec): "Team message from" + the callsign in NATO words + "Go to the location on your screen", "Caution, details on your screen" or "New note, on your screen"; and "Caution near here". The address or typed text is on screen, not read out, so it's one voice throughout. The five phrases are recorded in both voices (approved 5 Dec) and joined like everything else.
- **The phone's voice** (only where a recording is missing or fails): unless the crew chose a phone voice, it's one that matches the recorded voice: female with Emma, male with George. Quality comes first: a Premium or Enhanced voice beats a basic one of the matching sex.
- **EMER:** in this order, with nothing else said in between:
  - every other prompt stops and waits;
  - the three beeps play in full;
  - the callsign plays as NATO words, digits and a shift word, then "needs urgent assistance": "Charlie November two one Earlies, needs urgent assistance."
  - The clips are whole words, loaded while the beeps play, and joined seamlessly (below).
  - The callsign starts 1.05 s after the beeps begin (the beeps last 0.96 s). The beeps are loaded as soon as the phone is in a team, and on the web app's first tap.
  - Other phones hear about an EMER within about a second: each keeps one request open to the server, which answers when a message is posted (`/v1/teams/:id/wait`). The 15-second check carries on underneath.
  - Each clip may take up to 2.5 s from when it starts playing; the longest (v2), "needs urgent assistance", is 1.593 s.
  - If a clip fails to start or stalls past that, the rest aren't played and the phone's voice says the whole sentence at once, once.
  - Mute (or navigation ending) during an EMER ends it quietly.
  - EMER never waits on the network.
- **Callsigns:** every letter is read as a NATO word and every digit as a plain word (nine, not niner).
  - A trailing E, L or N is read as Earlies, Lates or Nights only for a BCU callsign: two letters from `app/src/team/bcuCodes.ts`, digits, then that letter.
  - The list holds all 12 Met BCUs (supplied 5 Dec 2026): AS, AW, CE, CN, EA, NA, NE, NW, SE, SN, SW and WA. It's taken from the same list that groups the boroughs (`search/boroughGroups.ts`). SE, NE and CE end in E themselves: SE21L is "Sierra Echo two one Lates", and CE5 is "Charlie Echo five".
- **Everything else** (road names, distances): the phone's own voice, the best British one on the phone.

## Next: road names and distances in Emma's voice

Kept out of the app on purpose. A quantised on-device model is about 88 MB plus about 27 MB of voices, and on mid-range Android it ran slower than real time. "Turn now" and EMER can't wait on that.

The plan:

1. **Server endpoint.** Add an endpoint on the existing BlueRoute routing server, for example `POST /v1/speech`, taking `{ voice, text }` and returning audio.
   - It renders with a voice model on the server and caches by voice and exact text, shared across crews.
   - Most lines repeat across routes ("In 350 yards, turn left onto Clapham Road."), so the cache warms quickly.
   - It uses no third-party voice API, and needs no new paid service while the model runs on the server.
2. **Prefetch.** When a route is planned online, the phone asks for its prompts' audio in the background and keeps the files. Navigation then plays them from the phone, with or without signal.
   - Only the spoken prompt text is sent: road names and distances.
   - Never notes, addresses or house numbers. The arrival line ("…54 Caledonian Road") is either left to the phone's voice or sent without the house number.
3. **Fallback.** If a line isn't already on the phone, the request failed, or the crew is offline and the line was never cached, the phone's voice says it at once. A prompt never waits for the network.
   - The hook is `app/src/navigation/promptAudio.ts`. Today it answers "nothing cached" every time, and `speaker.ts` falls through to the phone's voice.
4. **EMER sentence cache (optional).** When online, the server could render the whole EMER sentence as one continuous utterance and cache it per callsign. That request may send a team callsign and nothing else.
   - Order: the cached sentence if already on the phone, then the clip stitch, then the phone's voice.
   - This needs the same server endpoint as step 1, so it waits for that work.

**Still to do:**
- The endpoint itself: model hosting on the server, cache storage and size limits, and rate limiting.
- Prefetch on route planning.
- A player for the cached files through `promptAudio`.

None of it needs a new paid API. It does need server CPU (or a bigger server) for the model, which Josh would need to approve.
