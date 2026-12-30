// A prompt's words as one sound file on the phone (joinPcm.ts), made the first
// time it's said and kept while the app is open.
import { Asset } from "expo-asset";
import { Directory, File, Paths } from "expo-file-system";

import { CLIP_SAMPLE_RATE, CLIP_SAMPLES } from "./clipLengths";
import type { RecordedVoice } from "./clips";
import { joinToWav, packOffsets } from "./joinPcm";

export interface JoinedClip {
  uri: string;
  /** How long it lasts. */
  ms: number;
}

/* eslint-disable @typescript-eslint/no-require-imports */
const PACKS: Record<RecordedVoice, number> = {
  emma: require("../../assets/sounds/clips/emma.dat"),
  george: require("../../assets/sounds/clips/george.dat"),
};
/* eslint-enable @typescript-eslint/no-require-imports */
/** Prompts kept as files (about 150 KB each). The oldest goes first. */
const KEEP = 40;

let loaded: { voice: RecordedVoice; bytes: Promise<Uint8Array> } | null = null;
function packFor(voice: RecordedVoice): Promise<Uint8Array> {
  if (loaded?.voice === voice) return loaded.bytes;
  const bytes = (async () => {
    const asset = Asset.fromModule(PACKS[voice]);
    await asset.downloadAsync();
    if (!asset.localUri) throw new Error("The voice has no local file");
    return new File(asset.localUri).bytes();
  })();
  const mine = { voice, bytes };
  loaded = mine;
  // Failed: tried again next time.
  bytes.catch(() => {
    if (loaded === mine) loaded = null;
  });
  return bytes;
}

let folder: Directory | null = null;
/** Emptied each time the app starts, so nothing builds up. */
function promptFolder(): Directory {
  if (!folder) {
    const dir = new Directory(Paths.cache, "prompts");
    if (dir.exists) dir.delete();
    dir.create({ intermediates: true });
    folder = dir;
  }
  return folder;
}

const made = new Map<string, { file: File; ms: number }>();
let count = 0;

/** The words joined, ready to play. Null if it can't be made. With no words, the voice is only loaded. */
export async function joinedClip(voice: RecordedVoice, keys: readonly string[]): Promise<JoinedClip | null> {
  try {
    const pack = await packFor(voice);
    if (!keys.length) return null;
    const id = [voice, ...keys].join("/");
    const had = made.get(id);
    made.delete(id);
    if (had?.file.exists) {
      made.set(id, had);
      return { uri: had.file.uri, ms: had.ms };
    }
    const lengths = CLIP_SAMPLES[voice];
    const joined = joinToWav(pack, lengths, packOffsets(lengths), keys);
    if (!joined) return null;
    // Numbered: a callsign isn't put in a file's name.
    const file = new File(promptFolder(), `${++count}.wav`);
    file.write(joined.wav);
    const ms = (joined.samples / CLIP_SAMPLE_RATE) * 1000;
    made.set(id, { file, ms });
    for (const [oldId, old] of made) {
      if (made.size <= KEEP) break;
      made.delete(oldId);
      if (old.file.exists) old.file.delete();
    }
    return { uri: file.uri, ms };
  } catch {
    // The storage may have been cleared: the folder is made again next time.
    folder = null;
    return null;
  }
}
