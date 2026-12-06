// Timers that still run with the screen locked. On Android, React Native's
// setTimeout and setInterval stop while the app is in the background, but
// the screen-off service's positions still arrive (every 5 s on duty, every
// second while driving). So each wait here ends at its time, or at the first
// position after it, whichever comes first. Used by the team's checks and
// instant link, so an EMER or Locate still gets through to a locked phone.

export type Subscribe = (fn: () => void) => () => void;

export interface Clock {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (t: unknown) => void;
}

const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
};

/** Waits `ms`, or until the first position after `ms` has passed. */
export function pauseWithFixes(ms: number, onFix: Subscribe, clock: Clock = realClock): Promise<void> {
  return new Promise((done) => {
    const until = clock.now() + ms;
    let off = () => {};
    const finish = () => {
      clock.clearTimeout(timer);
      off();
      done();
    };
    const timer = clock.setTimeout(finish, ms);
    off = onFix(() => {
      if (clock.now() >= until) finish();
    });
  });
}

/** Runs `fn` every `ms`, timer or positions, whichever comes first. Returns a stop function. */
export function everyWithFixes(ms: number, fn: () => void, onFix: Subscribe, clock: Clock = realClock): () => void {
  let last = clock.now();
  let timer: unknown;
  let stopped = false;
  const run = () => {
    if (stopped) return;
    last = clock.now();
    clock.clearTimeout(timer);
    timer = clock.setTimeout(run, ms);
    fn();
  };
  timer = clock.setTimeout(run, ms);
  const off = onFix(() => {
    if (clock.now() - last >= ms) run();
  });
  return () => {
    stopped = true;
    clock.clearTimeout(timer);
    off();
  };
}
