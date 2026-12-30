// Opening BlueRoute again after the phone was locked, or another app was used.
// iOS suspends the app then, and its connections to the server die without it
// being told. The check that was under way waited out its 8-second limit, then
// again to load the team, and the next came at the 15-second mark: an EMER took
// about 30 seconds to appear (Josh, 29 Dec 2026). So on opening, whatever was
// under way is dropped and the team is loaded at once, before anything is sent.

/** With no answer in this long, ask again too: the first may have gone on a dead connection. */
export const ASK_AGAIN_MS = 2_000;
export const ASK_TIMES = 4;

/**
 * Asks, and asks again every ASK_AGAIN_MS (or half a second after a failure)
 * until one answers: the first answer is taken and the others are cancelled.
 * `final` failures (no such team) end it at once. Fails once every try has.
 */
export function firstAnswer<T>(
  ask: (signal: AbortSignal) => Promise<T>,
  final: (err: unknown) => boolean,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const all = new AbortController();
    let asked = 0;
    let failed = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let done = false;
    const finish = (settle: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      settle();
      all.abort();
    };
    const onAbort = () => finish(() => reject(new Error("Aborted")));
    const next = () => {
      clearTimeout(timer);
      if (done || asked >= ASK_TIMES) return;
      asked++;
      timer = setTimeout(next, ASK_AGAIN_MS);
      ask(all.signal).then(
        (answer) => finish(() => resolve(answer)),
        (err: unknown) => {
          if (done) return;
          if (final(err) || ++failed >= ASK_TIMES) return finish(() => reject(err));
          clearTimeout(timer);
          timer = setTimeout(next, 500);
        },
      );
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort);
    next();
  });
}

/** Tells `opened` when the app comes back from the background (not after a glance at Control Centre). */
export function onOpened(opened: () => void): (state: string) => void {
  let away = false;
  return (state) => {
    if (state === "background") away = true;
    else if (state === "active" && away) {
      away = false;
      opened();
    }
  };
}

/** The instant link's waits, which opening the app cuts short so it asks again at once (instantLink.ts). */
export function linkWaits(pause: (ms: number) => Promise<void>) {
  let request = new AbortController();
  let endPause: (() => void) | null = null;
  let skipPause = false;
  return {
    /** For the next held request to the server. */
    signal: () => request.signal,
    pause(ms: number): Promise<void> {
      if (skipPause) {
        skipPause = false;
        return Promise.resolve();
      }
      return new Promise<void>((done) => {
        const end = () => {
          if (endPause === end) endPause = null;
          done();
        };
        endPause = end;
        void pause(ms).then(end);
      });
    },
    opened() {
      if (endPause) return endPause();
      // The held request ends with no answer, which would be followed by a pause.
      skipPause = true;
      request.abort();
      request = new AbortController();
    },
    stop() {
      request.abort();
      endPause?.();
    },
  };
}
