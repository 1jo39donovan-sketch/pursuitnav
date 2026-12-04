// Big data files (200,000 places, every road and postcode) are read and
// indexed in short slices, giving the screen a turn in between, so the app
// answers taps while they load instead of freezing for seconds at start-up
// (measured 4 Dec: 2.8 s and 2.1 s in one go on a laptop, far longer on a
// phone).

/** Work this long, then let the screen have a turn. */
export const SLICE_MS = 12;

/** Lets the screen draw and taps through before carrying on. */
export const yieldToScreen = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Call `tick()` often inside a long loop: every SLICE_MS it gives the screen a turn. */
export class Slicer {
  private started = now();
  async tick(): Promise<void> {
    if (now() - this.started <= SLICE_MS) return;
    await yieldToScreen();
    this.started = now();
  }
}

/** Each non-empty line of a text through `read` (null skips it), in slices. Lines from `from` on. */
export async function readLinesInSlices<T>(
  text: string,
  read: (line: string) => T | null,
  from = 0,
): Promise<T[]> {
  const out: T[] = [];
  let at = from;
  let sliceStart = now();
  while (at < text.length) {
    let end = text.indexOf("\n", at);
    if (end < 0) end = text.length;
    if (end > at) {
      const v = read(text.slice(at, end));
      if (v !== null) out.push(v);
    }
    at = end + 1;
    if (now() - sliceStart > SLICE_MS) {
      await yieldToScreen();
      sliceStart = now();
    }
  }
  return out;
}

/** `items` through `fn`, in slices. */
export async function mapInSlices<T, U>(items: readonly T[], fn: (item: T, i: number) => U): Promise<U[]> {
  const out: U[] = new Array(items.length);
  let sliceStart = now();
  for (let i = 0; i < items.length; i++) {
    out[i] = fn(items[i]!, i);
    if (now() - sliceStart > SLICE_MS) {
      await yieldToScreen();
      sliceStart = now();
    }
  }
  return out;
}
