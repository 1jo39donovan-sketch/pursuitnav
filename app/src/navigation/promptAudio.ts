// The hook for road names and distances in Emma's (or George's) voice:
// server-cached audio for whole prompts, fetched while there's signal and
// played from the phone afterwards. Not built yet (plan: docs/VOICE.md), so
// this always answers "nothing cached" and the phone's voice says the line.
// Whatever it becomes, it must answer at once from the phone: a prompt never
// waits on the network.
import type { RecordedVoice } from "./clips";

export interface PromptAudioCache {
  /** A playable file already on the phone for exactly this text in this voice, or null (say it with the phone's voice). */
  cachedAudio(text: string, voice: RecordedVoice): string | null;
  /**
   * Called when a route is planned online with the prompts it will say (road
   * names and distances only: never notes, addresses or house numbers).
   * Fetches what it can in the background; never blocks.
   */
  prefetch(texts: readonly string[], voice: RecordedVoice): void;
}

/** Today: nothing cached, nothing fetched. */
export const promptAudio: PromptAudioCache = {
  cachedAudio: () => null,
  prefetch: () => {},
};
