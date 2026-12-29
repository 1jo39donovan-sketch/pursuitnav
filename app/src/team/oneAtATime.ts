// One team check at a time (finding 13): the 15-second timer, the instant
// link, a send waiting for its answer and a rejoin could each start a check
// while another was still running, so two shares and loads overlapped and an
// older answer could land after a newer one. Pure, so it can be tested.

/**
 * Wraps `run` so only one runs at once. Asked for while one is running, one
 * more runs straight after it (never more than one waiting), and everyone
 * who asked meanwhile gets that one: it starts after they asked, so its
 * answer is at least as new as what they wanted.
 */
export function oneAtATime(run: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let queued: Promise<void> | null = null;
  const check = (): Promise<void> => {
    if (!running) {
      running = run().finally(() => {
        running = null;
      });
      return running;
    }
    queued ??= running.then(
      () => {
        queued = null;
        return check();
      },
      () => {
        queued = null;
        return check();
      },
    );
    return queued;
  };
  return check;
}
