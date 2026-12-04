// Parses the bundled data files (see assets/data/README.md).
import { BOROUGHS, type Borough } from "./boroughs";
import { readLinesInSlices } from "./chunked";
import type { PostcodePoint, Road } from "./engine";

const borough = (index: string): Borough => {
  const b = BOROUGHS[Number(index)];
  if (!b) throw new Error(`Unknown borough index ${index}`);
  return b;
};

function roadLine(line: string): Road {
  const [name, b, outcodes, lat, lng] = line.split("|");
  return {
    name: name!,
    borough: borough(b!),
    outcodes: outcodes ? outcodes.split(" ") : [],
    lat: Number(lat) / 1e5,
    lng: Number(lng) / 1e5,
  };
}

export function parseRoads(text: string): Road[] {
  return text.split("\n").filter(Boolean).map(roadLine);
}

/** The same, read in slices so the screen keeps moving (start-up). */
export function parseRoadsInSlices(text: string): Promise<Road[]> {
  return readLinesInSlices(text, roadLine);
}

/**
 * The server's named-roads file (server/places/extract_roads.py), from
 * OpenStreetMap: `name|borough|lat×1e5|lng×1e5` after a header line.
 * Outcodes aren't in it; SearchIndex.addRoads works them out.
 */
/** parseServerRoads, read in slices so the screen keeps moving (start-up). */
export async function parseServerRoadsInSlices(text: string): Promise<Road[]> {
  const firstEnd = text.indexOf("\n");
  if (!text.startsWith("#blueroute-roads v1")) throw new Error("Not a BlueRoute roads file");
  return readLinesInSlices(
    text,
    (line) => {
      const [name, b, lat, lng] = line.split("|");
      const area = BOROUGHS[Number(b)];
      return name && area ? { name, borough: area, outcodes: [], lat: Number(lat) / 1e5, lng: Number(lng) / 1e5 } : null;
    },
    firstEnd < 0 ? text.length : firstEnd + 1,
  );
}

export function parseServerRoads(text: string): Road[] {
  const [header, ...lines] = text.split("\n");
  if (!header?.startsWith("#blueroute-roads v1")) throw new Error("Not a BlueRoute roads file");
  const out: Road[] = [];
  for (const line of lines) {
    if (!line) continue;
    const [name, b, lat, lng] = line.split("|");
    // An area this version doesn't know yet (one added to the server later): skip it.
    const area = BOROUGHS[Number(b)];
    if (!name || !area) continue;
    out.push({ name, borough: area, outcodes: [], lat: Number(lat) / 1e5, lng: Number(lng) / 1e5 });
  }
  return out;
}

function postcodeLine(line: string): PostcodePoint {
  const [postcode, b, lat, lng] = line.split("|");
  return { postcode: postcode!, borough: borough(b!), lat: Number(lat) / 1e5, lng: Number(lng) / 1e5 };
}

export function parsePostcodes(text: string): PostcodePoint[] {
  return text.split("\n").filter(Boolean).map(postcodeLine);
}

/** The same, read in slices so the screen keeps moving (start-up). */
export function parsePostcodesInSlices(text: string): Promise<PostcodePoint[]> {
  return readLinesInSlices(text, postcodeLine);
}
