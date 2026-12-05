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

/** Which play of the beeps is current: a fade finishing late mustn't pause the next EMER's. */
let beepRun = 0;

/**
 * Stops the beeps (mute, navigation ending): hush() and stopAll() call this.
 * Faded over about 5 ms, never a hard cut (a click); on the web app the
 * player fades itself (webClips.ts). The volume is put back once paused.
 */
export function stopEmerBeeps() {
  const p = player;
  if (!p) return;
  if (Platform.OS === "web") {
    try {
      p.pause();
    } catch {
      // Not playing.
    }
    return;
  }
  const run = beepRun;
  const set = (v: number) => {
    try {
      p.volume = v;
    } catch {
      // No volume control.
    }
  };
  set(0.4);
  setTimeout(() => {
    if (run !== beepRun) return;
    set(0);
    setTimeout(() => {
      if (run !== beepRun) return;
      try {
        p.pause();
      } catch {
        // Not playing.
      }
      set(1);
    }, 3);
  }, 2);
}
addStopHook(stopEmerBeeps);

/**
 * Starts the three beeps, then resolves BEEPS_MS (1.05 s) after they start:
 * the beeps last 0.96 s, so the callsign follows a short pause. Doesn't wait
 * for the file's end event. Resolves at once if the phone can't play them.
 */
export async function playEmerBeeps(): Promise<void> {
  try {
    const { createAudioPlayer, setAudioModeAsync } = audio();
    await setAudioModeAsync({ playsInSilentMode: true });
    player ??= createAudioPlayer(BEEPS);
    beepRun++;
    player.volume = 1;
    await player.seekTo(0);
    player.play();
  } catch {
    // No sound (a browser that hasn't been tapped yet, say): the voice still speaks.
    return;
  }
  await new Promise((done) => setTimeout(done, BEEPS_MS));
}
