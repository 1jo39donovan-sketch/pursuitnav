# Recorded voice clips

BlueRoute's recorded voices: **Emma** (the default; the files in this folder)
and **George** (the files in `george/`, same names). The crew choose between
them in Account → Map and voice. If a clip is missing or won't play, the
phone's own voice says the prompt at once.

## What's here (106 per voice): approved by Josh on 5 Dec 2026

Only these approved files may be used. Don't re-time, re-encode, re-normalise or edit them. Each is AAC 96 kbps, mono, 24 kHz, with 5 ms fades at both ends and true peak at or below 0.85.

- **Direction phrases (50 per voice):** every direction is stitched from these, by turn type and distance, without road names: "In 200 yards" + "turn right" + "then" + "turn left". The list and the exact words are in `src/navigation/directionClips.ts`.
- **Team-message phrases (5 per voice):** `team-message-from`, `go-to-the-location-on-your-screen`, `caution-details-on-your-screen`, `new-note-on-your-screen` and `caution-near-here`. Approved by ear on 5 Dec 2026 (pack `blueroute-team-messages-v1`), with their lengths in `clip-lengths.json` (groups `team-emma` and `team-george`).
- **Silence after short clips (29 Dec 2026):** clips under 0.8 s have silence added to the end of the file (`npm run clips:pad`), as Android never started the shortest ones the first time. The recordings themselves aren't re-encoded: their AAC frames are copied as they are, and decode to the same samples. Playback still ends each word at its exact length.
- **`clip-lengths.json`:** each file's exact decoded length in samples, from the voice pack. `npm run clips` writes it into `src/navigation/clipLengths.ts`. Playback cuts each clip to this length, dropping the AAC encoder's padding, and starts each word 120 samples (5 ms) before the last one ends, as a plain sum. That makes the joins seamless.
- **`emma.dat`, `george.dat`:** the same recordings as plain sound (mu-law, 24 kHz), cut to their exact lengths, which the phone apps join into one file per prompt. Written by `node scripts/pack-clips.mjs` (docs/VOICE.md).

- **Fixed prompts:** `needs-urgent-assistance`, `rerouting`, `new-route`, `you-have-arrived`, `its-on-the-left`, `its-on-the-right`, `voice-on`, `turn-left-now`, `turn-right-now`, `keep-left-now`, `keep-right-now` and `make-a-u-turn-now`.
- **Callsign words:**
  - `phonetic-alpha` to `phonetic-zulu`, with X-ray as `phonetic-xray`;
  - `phonetic-zero` to `phonetic-nine` (plain "nine");
  - `shift-earlies`, `shift-lates` and `shift-nights`.
- **Single letters and digits:** removed on 5 Dec 2026. Nothing played them: callsigns use the word clips above.

Format: `.m4a` (AAC), mono, 24 kHz. Both voices together must stay under 3 MiB (3,145,728 bytes); with the team messages they come to 3,111,630 bytes, which leaves about 34 KB.

## Replacing or adding recordings

1. Put the files here (Emma) or in `george/` (George), with exactly these names.
2. Run `npm run clips:pad` (needs ffmpeg), then `npm run clips` and `node scripts/pack-clips.mjs`, in `app/`. It lists the real recordings per voice in `src/navigation/clipsRecorded.ts` and checks the 3 MB limit. Only listed clips are played.
3. A new phone build carries them; the web app gets them on its next deploy.
