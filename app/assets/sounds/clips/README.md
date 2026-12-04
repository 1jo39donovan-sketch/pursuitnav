# Recorded voice clips

BlueRoute's recorded voices: **Emma** (the default; the files in this folder)
and **George** (the files in `george/`, same names). The crew choose between
them in Account → Map and voice. If a clip is missing or won't play, the
phone's own voice says the prompt at once.

## What's here (87 per voice)

- **Fixed prompts:** `needs-urgent-assistance`, `rerouting`, `new-route`, `you-have-arrived`, `its-on-the-left`, `its-on-the-right`, `voice-on`, `turn-left-now`, `turn-right-now`, `keep-left-now`, `keep-right-now` and `make-a-u-turn-now`.
- **Callsign words:**
  - `phonetic-alpha` to `phonetic-zulu`, with X-ray as `phonetic-xray`;
  - `phonetic-zero` to `phonetic-nine` (plain "nine");
  - `shift-earlies`, `shift-lates` and `shift-nights`.
- **Single letters and digits:** `letter-a` to `letter-z` and `digit-0` to `digit-9`. They're kept but not used: callsigns use the word clips above, because single letters run together.

Format: `.m4a` (AAC), mono, 24 kHz. Both voices together must stay under 3 MB; today they come to about 1 MB.

## Replacing or adding recordings

1. Put the files here (Emma) or in `george/` (George), with exactly these names.
2. Run `npm run clips` in `app/`. It lists the real recordings per voice in `src/navigation/clipsRecorded.ts` and checks the 3 MB limit. Only listed clips are played.
3. A new phone build carries them; the web app gets them on its next deploy.
