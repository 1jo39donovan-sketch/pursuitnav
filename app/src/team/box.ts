// Sealing something to one phone, so that only it can open it: how a
// permanent team's key reaches each member (team/standing.ts). X25519 with a
// throwaway key per message, then the team's own cipher (crypto.ts).
import { x25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

import { open, seal, type RandomBytes } from "./crypto";

/** A phone's own key pair, in hex. The secret never leaves the phone. */
export interface PhoneKeys {
  secret: string;
  pub: string;
}

export function newPhoneKeys(random: RandomBytes): PhoneKeys {
  const secret = random(32);
  return { secret: bytesToHex(secret), pub: bytesToHex(x25519.getPublicKey(secret)) };
}

const KEY_HEX = 64;
const boxKey = (shared: Uint8Array, once: Uint8Array, to: Uint8Array) =>
  sha256(concatBytes(utf8ToBytes("blueroute box:"), shared, once, to));

/** Sealed to the phone with this public key. Throws if it isn't one. */
export function sealTo(pub: string, value: unknown, random: RandomBytes): string {
  const to = hexToBytes(pub);
  const secret = random(32);
  const once = x25519.getPublicKey(secret);
  return bytesToHex(once) + seal(boxKey(x25519.getSharedSecret(secret, to), once, to), value, random);
}

/** Opened with this phone's keys, or null if it wasn't sealed to it or has been tampered with. */
export function openBox(keys: PhoneKeys, box: string): unknown {
  try {
    const once = hexToBytes(box.slice(0, KEY_HEX));
    return open(boxKey(x25519.getSharedSecret(hexToBytes(keys.secret), once), once, hexToBytes(keys.pub)), box.slice(KEY_HEX));
  } catch {
    return null;
  }
}
