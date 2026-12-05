// The EMER sound: three short notification beeps, then the callsign spoken
// (team/TeamProvider.tsx). Played even when the phone is on silent: an EMER
// is the one thing that should always be heard. Never recorded, no microphone.
import type { AudioPlayer } from "expo-audio";
import { Platform } from "react-native";

import { addStopHook } from "./speaker";

const BEEPS = require("../../assets/sounds/emer-beeps.wav");
/** How long to wait after the beeps start before the callsign: the three beeps (0.96 s) and a short pause (5 Dec: quicker). */
export const BEEPS_MS = 1050;

/** On the web, Web Audio (webClips.ts): iPhone Safari blocks <audio> started without a tap. */
type Audio = Pick<typeof import("expo-audio"), "createAudioPlayer" | "setAudioModeAsync">;
function audio(): Audio {
  /* eslint-disable @typescript-eslint/no-require-imports */
  return Platform.OS === "web"
    ? ((require("./webClips") as typeof import("./webClips")).webAudio as unknown as Audio)
    : (require("expo-audio") as Audio);
  /* eslint-enable @typescript-eslint/no-require-imports */
}

let player: AudioPlayer | null = null;

/**
 * Loads the beeps ahead (in a team), so an EMER sounds the moment it
 * arrives (5 Dec: about 2 s after the screen turned red on an iPhone).
 */
export function readyEmerSound() {
  try {
    player ??= audio().createAudioPlayer(BEEPS);
  } catch {
    // Loaded when an EMER comes instead.
  }
}
// The web app: loaded on the first tap, with the voice's clips.
if (Platform.OS === "web") {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  (require("./webClips") as typeof import("./webClips")).wakeOnTap(() => [BEEPS]);
}

/** Stops the beeps (mute, navigation ending): hush() and stopAll() call this. */
export function stopEmerBeeps() {
  try {
    player?.pause();
  } catch {
    // Not playing.
  }
}
addStopHook(stopEmerBeeps);

/**
 * Starts the three beeps, then resolves BEEPS_MS (1.2 s) after they start:
 * the beeps last 0.96 s, so the callsign follows a short pause. Doesn't wait
 * for the file's end event. Resolves at once if the phone can't play them.
 */
export async function playEmerBeeps(): Promise<void> {
  try {
    const { createAudioPlayer, setAudioModeAsync } = audio();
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
