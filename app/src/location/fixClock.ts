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

// The same for a single wait anywhere in the app (a clip's time limit, a
// request's timeout). The screen-off service reports here (drivingService.ts),
// so this file, and what uses it, needs nothing from the phone and can be
// tested. With no service (iPhone, the web) these are plain timers.
const waiting = new Set<() => void>();
let stopped = false;

/** Runs `fn` once after `ms`: on its timer, or at the first position after that. Returns a cancel function. */
export function later(fn: () => void, ms: number): () => void {
  const until = Date.now() + ms;
  const cancel = () => {
    clearTimeout(timer);
    waiting.delete(onFix);
  };
  const run = () => {
    cancel();
    fn();
  };
  const onFix = () => {
    if (Date.now() >= until) run();
  };
  const timer = setTimeout(run, ms);
  waiting.add(onFix);
  return cancel;
}

/** The answer, or null if it isn't in after `ms`: for a wait that mustn't hold up an EMER, screen locked or not. */
export function orNullAfter<T>(ms: number, answer: Promise<T>): Promise<T | null> {
  return new Promise((done, fail) => {
    const cancel = later(() => done(null), ms);
    answer.then(done, fail).finally(cancel);
  });
}

/** A position came from the screen-off service: ends every wait that's due. */
export function positionArrived() {
  for (const fn of [...waiting]) if (waiting.has(fn)) fn();
}

/** Set by drivingService.ts (Android): the app is in the background, so timers have stopped. */
export function setTimersStopped(on: boolean) {
  stopped = on;
}
/** Whether timers have stopped, so short waits (a fade, a pause) should be skipped, not waited for. */
export function timersStopped(): boolean {
  return stopped;
}
