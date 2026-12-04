// The EMER sound: three short notification beeps, then the callsign spoken
// (team/TeamProvider.tsx). Played even when the phone is on silent: an EMER
// is the one thing that should always be heard. Never recorded, no microphone.
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";

const BEEPS = require("../../assets/sounds/emer-beeps.wav");
/** How long to wait after the beeps start before the callsign: the three beeps (0.96 s) and a short pause. */
export const BEEPS_MS = 1200;

let player: AudioPlayer | null = null;

/** Plays the three beeps; resolves once they've finished (or at once if the phone can't play them). */
export async function playEmerBeeps(): Promise<void> {
  try {
    await setAudioModeAsync({ playsInSilentMode: true });
    player ??= createAudioPlayer(BEEPS);
    await player.seekTo(0);
    player.play();
  } catch {
    // No sound (a browser that hasn't been tapped yet, say): the voice still speaks.
    return;
  }
  await new Promise((done) => setTimeout(done, BEEPS_MS));
}
