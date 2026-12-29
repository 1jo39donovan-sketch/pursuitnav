// Which map buttons fit the room the map has. On a small phone with the
// route cards up, the map can be under 200 px tall: the column ran off its
// bottom and Recentre sat over Where (PM's store-screenshot review, 28 Nov:
// android-3). The least needed go first; Where am I and the compass stay.

export type MapButton = "view" | "compass" | "day" | "where" | "zoom";

/** Height of each button in the column, px, and the gap between them. */
export const BUTTON_PX: Record<MapButton, number> = { view: 52, compass: 44, day: 52, where: 52, zoom: 52 * 2 + 10 };
export const GAP_PX = 10;

/** Dropped in this order when there isn't room. */
const DROP_FIRST: MapButton[] = ["zoom", "view", "day"];

/** The buttons to show, from those wanted, within `room` px (no limit when unknown). */
export function fitButtons(wanted: readonly MapButton[], room: number | null): Set<MapButton> {
  const shown = new Set(wanted);
  if (room == null) return shown;
  const height = () => {
    const list = [...shown];
    return list.reduce((sum, b) => sum + BUTTON_PX[b], 0) + Math.max(0, list.length - 1) * GAP_PX;
  };
  for (const b of DROP_FIRST) {
    if (height() <= room) break;
    shown.delete(b);
  }
  return shown;
}
