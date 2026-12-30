// Who needs the phone to keep going with the screen off: navigation and a
// started pursuit ("drive": precise GPS every second), and a signed-on team
// member ("duty": a lighter fix, so the team is still checked, EMERs still
// sound and Locate is still answered with the screen locked). The first to
// ask starts it, the last to let go stops it, and it switches between the two
// as holders come and go, one change at a time so a quick stop-then-start
// can't cross over.

export type DrivingMode = "drive" | "duty";

/** The holder name for being on duty in a team. Every other holder is driving. */
export const DUTY = "duty";

export interface DrivingService {
  start(mode: DrivingMode): Promise<void>;
  stop(): Promise<void>;
  /**
   * `start` while running changes the mode (iPhone, where stopping first
   * with the screen locked would mean it couldn't be started again).
   */
  changesInPlace?: boolean;
  /** A start or stop didn't work: `check` it again later. */
  failed?(): void;
}

/** What the service should be doing for these holders: driving beats duty. */
export function modeFor(holders: ReadonlySet<string>): DrivingMode | null {
  if (!holders.size) return null;
  return [...holders].some((h) => h !== DUTY) ? "drive" : "duty";
}

export function drivingHolds(service: DrivingService) {
  const holders = new Set<string>();
  let mode: DrivingMode | null = null;
  let queue: Promise<void> = Promise.resolve();

  const settle = () => {
    queue = queue.then(async () => {
      const want = modeFor(holders);
      if (want === mode) return;
      try {
        if (mode && !(want && service.changesInPlace)) {
          await service.stop();
          mode = null;
        }
        if (want) {
          await service.start(want);
          mode = want;
        }
      } catch {
        // Not allowed just now (Android won't start one from the background,
        // or location is off): the screen-on lock still holds while open.
        service.failed?.();
      }
    });
    return queue;
  };

  return {
    /**
     * Stops a service left running from before (the app was closed, or the
     * phone restarted, mid-directions), unless someone already wants it. In
     * the same queue, so it can't stop one that's just been started.
     */
    clearLeftover() {
      queue = queue.then(async () => {
        if (holders.size || mode) return;
        try {
          await service.stop();
        } catch {
          // Nothing to stop.
        }
      });
      return queue;
    },
    hold(who: string) {
      holders.add(who);
      return settle();
    },
    /** Tries again if the service isn't doing what the holders want. */
    check() {
      return settle();
    },
    release(who: string) {
      holders.delete(who);
      return settle();
    },
    get running() {
      return mode !== null;
    },
    get mode() {
      return mode;
    },
  };
}
