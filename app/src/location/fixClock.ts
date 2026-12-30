// Timers that still run with the screen locked. On Android, React Native's
// setTimeout and setInterval stop while the app is in the background, but
// the screen-off service's positions still arrive (every 5 s on duty, every
// second while driving), and with no GPS Android's own tick does (heartbeat.ts).
// So each wait here ends at its time, or at the first of those after it,
// whichever comes first. Used by the team's checks and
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
/** How often Android ticks with the screen locked. */
export const BEAT_MS = 2_000;

/** For `everyWithFixes` and `pauseWithFixes`: `fn` runs at each position from the service, and each tick. */
export const onTick: Subscribe = (fn) => {
  const one = () => fn();
  waiting.add(one);
  return () => void waiting.delete(one);
};

// While something short is awaited, or an EMER isn't confirmed, a locked phone
// is kept from dozing: a dozing processor holds up the tick as well.
let holdAwake: (ms: number) => void = () => {};
const awake = new Set<{ until: number }>();
/** Set by drivingService.ts (Android): keeps the processor awake for up to `ms`, or lets it doze (0). */
export function setHoldAwake(fn: (ms: number) => void) {
  holdAwake = fn;
}
function awakeAgain() {
  const now = Date.now();
  let left = 0;
  for (const a of awake)
    if (a.until <= now) awake.delete(a);
    else left = Math.max(left, a.until - now);
  holdAwake(stopped ? left : 0);
}
/** Whether something short is awaited, or an EMER isn't confirmed. */
export function awaiting(): boolean {
  const now = Date.now();
  return [...awake].some((a) => a.until > now);
}
/** Keeps a locked phone awake for up to `ms`. Returns a function that ends it. */
export function stayAwake(ms: number): () => void {
  const a = { until: Date.now() + ms };
  awake.add(a);
  if (stopped) awakeAgain();
  return () => {
    if (awake.delete(a) && stopped) awakeAgain();
  };
}
/** Waits up to this long keep the phone awake: a request (8 s) does, the open team link (30 s) doesn't. */
const AWAKE_MAX_MS = 10_000;

/** Runs `fn` once after `ms`: on its timer, or at the first position or tick after that. Returns a cancel function. */
export function later(fn: () => void, ms: number): () => void {
  const until = Date.now() + ms;
  // The margin is for the tick that ends it.
  const doze = ms <= AWAKE_MAX_MS ? stayAwake(ms + 2 * BEAT_MS) : undefined;
  const cancel = () => {
    doze?.();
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

/** A position came from the screen-off service, or a tick: ends every wait that's due. */
export function positionArrived() {
  let failure: unknown;
  let failed = false;
  for (const fn of [...waiting]) {
    if (!waiting.has(fn)) continue;
    try {
      fn();
    } catch (err) {
      // One failing mustn't leave the rest waiting for the next position.
      failure = err;
      failed = true;
    }
  }
  if (failed) throw failure;
}

/** Set by drivingService.ts (Android): the app is in the background, so timers have stopped. */
export function setTimersStopped(on: boolean) {
  stopped = on;
  awakeAgain();
}
/** Whether timers have stopped, so short waits (a fade, a pause) should be skipped, not waited for. */
export function timersStopped(): boolean {
  return stopped;
}
