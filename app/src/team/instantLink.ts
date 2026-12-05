// The team's instant link (Josh, 5 Dec 2026: an EMER took over 15 s to reach
// other phones). Each phone keeps one "tell me when something's posted"
// request open to the server; the moment an EMER, a stand-down or a note is
// posted, it answers and the phone loads the team at once. The 15-second
// check carries on underneath, so nothing depends on this working.

/** After no answer, or a server that can't wait: try again after this. */
export const LINK_RETRY_MS = 15_000;
/** An answer this quick with nothing new means the server is busy: wait before asking again. */
const TOO_QUICK_MS = 1_000;

export interface LinkDeps {
  /** The server's wait: the team's version once it moves past `since` (or after ~25 s); null if it can't. Throws once the team has ended. */
  wait: (since: number) => Promise<number | null>;
  /** Something was posted or withdrawn: load the team now. */
  changed: () => void;
  stopped: () => boolean;
  pause: (ms: number) => Promise<void>;
  now: () => number;
}

/** Runs until `stopped()`, or the team has ended (the 15-second check then says so). */
export async function keepLinked(d: LinkDeps): Promise<void> {
  let since = -1;
  while (!d.stopped()) {
    const asked = d.now();
    let version: number | null;
    try {
      version = await d.wait(since);
    } catch {
      return;
    }
    if (d.stopped()) return;
    if (version == null) {
      await d.pause(LINK_RETRY_MS);
      continue;
    }
    if (version !== since) {
      // The first answer only says where the team is now; any later change
      // (a post, or a server restart starting it again from 0) is news.
      if (since !== -1) d.changed();
      since = version;
    } else if (d.now() - asked < TOO_QUICK_MS) {
      await d.pause(LINK_RETRY_MS);
    }
  }
}
