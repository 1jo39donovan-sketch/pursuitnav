// Push alerts on iPhone: an EMER reaches a phone where BlueRoute was swiped
// closed, or iOS has stopped it, with a notification and the EMER's beeps. The
// words are the server's and never change (server/src/push.ts): no callsign or
// place, as they pass through Apple. While BlueRoute runs, it hears the EMER
// itself; this is the second way in. iPhone only: Android's on-duty service
// carries on by itself, and Google's push isn't in that build (package.json).

export const PUSH_REASON =
  "Allow notifications so EMERs, team messages and area searches reach you while you’re in another app. They never show names or places.";

/** Told again this often while signed on, in case the server has lost it. */
export const TELL_EVERY_MS = 10 * 60_000;
/** After a failure, tried again after this. */
export const TELL_RETRY_MS = 15_000;
/** Signing off is told again until the server answers, this many times (5 minutes). */
export const OFF_TRIES = 20;

let lastAt = 0;
/** The order of this phone's push requests (setPush): always later than the one before, whatever the clock does. */
export function nextAt(now = Date.now()): number {
  lastAt = Math.max(lastAt + 1, now);
  return lastAt;
}

/** Signed off: tells the server, trying again with no signal. Returns a function that stops it. */
export function turnPushOff(tell: () => Promise<void>): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = async (left: number) => {
    try {
      await tell();
    } catch {
      if (!stopped && left > 1) timer = setTimeout(() => void run(left - 1), TELL_RETRY_MS);
    }
  };
  void run(OFF_TRIES);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

export interface PushDeps {
  permission: () => Promise<{ granted: boolean; canAsk: boolean }>;
  /** Shows the reason; resolves when it's been read. */
  explain: (reason: string) => Promise<void>;
  /** iOS's own question; true if allowed. */
  request: () => Promise<boolean>;
  /** Apple's token for this phone. */
  token: () => Promise<string>;
}

/** Apple's token, asking for permission first if it's never been asked; null if it's refused. */
export async function pushToken(d: PushDeps): Promise<string | null> {
  const p = await d.permission();
  if (!p.granted) {
    if (!p.canAsk) return null;
    await d.explain(PUSH_REASON);
    if (!(await d.request())) return null;
  }
  return (await d.token()).toLowerCase();
}

/**
 * While signed on in a team: gets the token and gives it to the server, again
 * every TELL_EVERY_MS. Refused permission: nothing is sent. Returns a function
 * that stops it.
 */
export function keepPushOn(getToken: () => Promise<string | null>, tell: (token: string) => Promise<void>): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = async () => {
    let next = TELL_EVERY_MS;
    try {
      const token = await getToken();
      if (stopped) return;
      if (token) await tell(token);
    } catch {
      // No signal, not in the team yet, or Apple didn't answer.
      next = TELL_RETRY_MS;
    }
    if (!stopped) timer = setTimeout(() => void run(), next);
  };
  void run();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
