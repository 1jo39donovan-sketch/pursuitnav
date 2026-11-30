// When the "Where am I" panel closes by itself, and how tall it may be
// (PM desk check, 30 Nov: after a route ended, or with the panel already
// open, it stayed over the Search results and its Close was hard to hit).

export interface WhereContext {
  /** The Search tab is the screen showing (not Session, Pursuit or a route being driven). */
  focused: boolean;
  /** Search results are showing. */
  results: boolean;
}

/** Whether the panel stays open as the screen changes from `was` to `now`. */
export function whereStaysOpen(open: boolean, was: WhereContext, now: WhereContext): boolean {
  if (!open) return false;
  // Left Search (another tab, or a route started): it's not wanted on return.
  if (!now.focused) return false;
  // Started typing a search: the results come first. Opened over results already showing, it stays.
  if (now.results && !was.results) return false;
  return true;
}

/** Room under the floating search box, so the panel's header and Close are always on screen. */
export function wherePanelMaxHeight(windowHeight: number, topInset: number): number {
  return Math.max(MIN_PANEL_PX, Math.round(windowHeight - topInset - 8));
}

const MIN_PANEL_PX = 240;
