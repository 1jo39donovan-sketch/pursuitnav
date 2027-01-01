// Press-and-hold, for anything that must really go when it's held (EMER).
//
// React Native's own long press gives up without a word when the finger moves
// more than 10 points, while our bar went on filling: the hold looked done and
// nothing was sent (Josh, 1 Jan 2027). Here only letting go, or sliding well
// off the button, ends a hold, and a hold let go too soon is said.
// Pure, so it can be tested.

/** How long a hold takes. Called "2 seconds" on screen: a touch under, so a person's 2 seconds always counts. */
export const HOLD_TO_SEND_MS = 1800;
/** Let go within this: a tap. Longer: someone trying to hold. */
export const TAP_MS = 600;
/** A screen reader or the browser's click: how soon after a touch a press still belongs to it. */
const SAME_TOUCH_MS = 700;

export class HoldPress {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private down: { at: number; stamp?: number } | null = null;
  private done = false;
  private last: { at: number; held: number } | null = null;

  constructor(
    private readonly on: {
      /** Held long enough. Once per press. */
      held: () => void;
      /** Let go too soon to send, too late to be a tap. */
      early?: () => void;
    },
    private readonly now: () => number = Date.now,
  ) {}

  /** `stamp`: the touch's own time in ms, right even when the app was too busy to take it at once. */
  press(stamp?: number): void {
    clearTimeout(this.timer);
    this.done = false;
    this.down = { at: this.now(), stamp };
    this.timer = setTimeout(() => this.finish(), HOLD_TO_SEND_MS);
  }

  release(stamp?: number): void {
    const held = this.heldFor(stamp);
    clearTimeout(this.timer);
    if (held == null) return;
    // The app was busy and the timer is late: the finger was there long enough, so it counts.
    if (held >= HOLD_TO_SEND_MS) this.finish();
    const finished = this.done;
    this.down = null;
    this.last = { at: this.now(), held: finished ? HOLD_TO_SEND_MS : held };
    if (!finished && held >= TAP_MS) this.on.early?.();
  }

  /** Whether the press now reported is a tap, and not the end of a hold. */
  isTap(stamp?: number): boolean {
    // Some phones report the press before the release, browsers after it.
    const held = this.heldFor(stamp);
    if (held != null) return !this.done && held < TAP_MS;
    if (this.last && this.now() - this.last.at < SAME_TOUCH_MS) return this.last.held < TAP_MS;
    return true; // A screen reader: no touch at all.
  }

  /** The button has gone. */
  cancel(): void {
    clearTimeout(this.timer);
    this.down = null;
  }

  private heldFor(stamp?: number): number | null {
    if (!this.down) return null;
    const byTouch = stamp != null && this.down.stamp != null ? stamp - this.down.stamp : NaN;
    return byTouch >= 0 ? byTouch : this.now() - this.down.at;
  }

  private finish(): void {
    if (this.done || !this.down) return;
    this.done = true;
    this.on.held();
  }
}
