// Says "still here" while the app is on screen, so the server can count how
// many are using BlueRoute now: someone just reading the map asks the server
// for nothing else. It carries only what every request does (the install ID
// and app version), and nothing goes with usage counting switched off.

/** How often. The server counts an install as active for 5 minutes, so one lost check-in doesn't drop it. */
export const CHECK_IN_MS = 2 * 60_000;

export interface CheckInDeps {
  onScreen: () => boolean;
  /** Calls back whenever the app comes to, or leaves, the screen. */
  onChange: (changed: () => void) => void;
  allowed: () => boolean;
  send: () => void;
}

export function startCheckIns({ onScreen, onChange, allowed, send }: CheckInDeps) {
  let last = -Infinity;
  const check = () => {
    if (!onScreen() || !allowed()) return;
    // Flicking between apps doesn't send one each time.
    if (Date.now() - last < CHECK_IN_MS - 1000) return;
    last = Date.now();
    send();
  };
  onChange(check);
  setInterval(check, CHECK_IN_MS);
  check();
}
