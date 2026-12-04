# Recorded voice clips

BlueRoute plays these short recordings instead of the phone's voice for fixed
phrases (EMER callsigns and "needs urgent assistance", "Turn left now",
"Re-routing" and so on). Every file here is a **silent placeholder** until it
is replaced with a real recording. Until then, the phone's voice says it.

## Format

- AAC in an .m4a file (Apple's "AAC", or export as .m4a), **mono**, 22.05 or 24 kHz, 48–64 kbps.
- One phrase per file. No silence before it, and at most 0.1 s after.
- Same voice, level and speed for every file.
- Under 3 MB for all of them together (each is about 10–30 KB).

## Files to supply (48), named exactly

| File | Says |
|---|---|
| `needs-urgent-assistance.m4a` | "needs urgent assistance" |
| `rerouting.m4a` | "Re-routing." |
| `new-route.m4a` | "New route." |
| `you-have-arrived.m4a` | "You have arrived." |
| `its-on-the-left.m4a` | "It's on the left." |
| `its-on-the-right.m4a` | "It's on the right." |
| `voice-on.m4a` | "Voice on." |
| `turn-left-now.m4a` | "Turn left now." |
| `turn-right-now.m4a` | "Turn right now." |
| `keep-left-now.m4a` | "Keep left now." |
| `keep-right-now.m4a` | "Keep right now." |
| `make-a-u-turn-now.m4a` | "Make a U-turn now." |
| `letter-a.m4a` … `letter-z.m4a` (26) | the letter's name: "A", "B" … "Z" (said "zed") |
| `digit-0.m4a` … `digit-9.m4a` (10) | "zero", "one" … "nine" |

Letters and digits are read one at a time for a callsign ("N I, one four"), so
record each with a short, even, slightly falling tone. They are joined with
no gap.

## Putting them in

1. Replace the placeholders in `app/assets/sounds/clips/` with the recordings,
   same names. A missing or misnamed file stays silent and the phone's voice
   is used.
2. Opsvale engineering runs `npm run clips` in `app/`. That lists which files
   are real recordings in `src/navigation/clipsRecorded.ts` and checks the
   total is under 3 MB. Only listed clips are played.
3. A new phone build carries them; the web app gets them on the next deploy.
