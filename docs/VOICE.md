# BlueRoute's voice

Opsvale engineering, December 2026.

## Today

- **Recorded voices:** Emma (the default) and George, chosen in Account → Map and voice. 87 clips each are in the app, Emma in `app/assets/sounds/clips/` and George in `app/assets/sounds/clips/george/`. They come to about 1 MB together. `npm run clips` lists the real recordings and checks the size.
- **Fixed prompts:** "Turn left now.", "Re-routing.", "You have arrived." and the like play from the chosen voice's clips (`clips.ts`).
  - On the web app too, iPhone Safari included, through Web Audio (`webClips.ts`). The first tap anywhere wakes it, loads the chosen voice's clips (about 450 KB) and readies Safari's speech. Before any tap the voice says everything. A web clip that hasn't started within 0.8 s counts as blocked, and the web app uses the voice from then on.
- **Directions** (Josh, 5 Dec): stitched from the recorded voice's phrases by turn type and distance (`directionClips.ts`), without road names, which are on the screen: "In 200 yards" + "turn right" + "then" + "turn left". On the web app the phrases are scheduled back to back. If any phrase a prompt needs isn't recorded, or one fails, the phone's voice says the full prompt with its road name.
- **Everything else** (team notes and cautions, which are free text) is said by the phone's voice. Unless the crew chose a phone voice, it's one that matches the recorded voice: female with Emma, male with George. Quality comes first: a Premium or Enhanced voice beats a basic one of the matching sex.
- **EMER:** in this order, with nothing else said in between:
  - every other prompt stops and waits;
  - the three beeps play in full;
  - the callsign plays as NATO words, digits and a shift word, then "needs urgent assistance": "Charlie November two one Earlies, needs urgent assistance."
  - The clips are whole words. Single-letter clips are never used for a callsign. They're loaded while the beeps play; on the web app they're scheduled back to back (40 ms apart) as one sentence.
  - The callsign starts 1.05 s after the beeps begin (the beeps last 0.96 s). The beeps are loaded as soon as the phone is in a team, and on the web app's first tap.
  - Other phones hear about an EMER within about a second: each keeps one request open to the server, which answers when a message is posted (`/v1/teams/:id/wait`). The 15-second check carries on underneath.
  - Each clip may take up to 2.5 s from when it starts playing; the longest (v2), "needs urgent assistance", is 1.593 s.
  - If a clip fails to start or stalls past that, the rest aren't played and the phone's voice says the whole sentence at once, once.
  - Mute (or navigation ending) during an EMER ends it quietly.
  - EMER never waits on the network.
- **Callsigns:** every letter is read as a NATO word and every digit as a plain word (nine, not niner).
  - A trailing E, L or N is read as Earlies, Lates or Nights only for a BCU callsign: two letters from `app/src/team/bcuCodes.ts`, digits, then that letter.
  - The list holds CN and AW only, until Josh supplies the full set of BCU codes.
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
