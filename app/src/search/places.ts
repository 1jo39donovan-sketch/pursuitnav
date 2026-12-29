// Named places from OpenStreetMap (shops, cafés, schools, parks, blocks…),
// built weekly on the server by server/places/extract_places.py.
import { BOROUGHS, type Borough } from "./boroughs";
import { readLinesInSlices } from "./chunked";
import { normalise } from "./text";

export type PlaceGroup =
  | "food"
  | "shop"
  | "education"
  | "health"
  | "emergency"
  | "transport"
  | "leisure"
  | "worship"
  | "stay"
  | "culture"
  | "services"
  | "housing"
  | "area"
  | "other";

export interface PointOfInterest {
  name: string;
  /** alt_name, old_name, brand… */
  otherNames: string[];
  /** "Coffee shop", "Corner shop", "School"… */
  type: string;
  group: PlaceGroup;
  borough: Borough;
  lat: number;
  lng: number;
  /** "12 Holloway Road, N7 8LA" when OSM has it, else "". */
  address: string;
}

export interface PlacesFile {
  /** Date the server built it, e.g. "2026-10-09". */
  builtOn: string;
  places: PointOfInterest[];
}

const GROUPS = new Set<string>([
  "food", "shop", "education", "health", "emergency", "transport", "leisure",
  "worship", "stay", "culture", "services", "housing", "area", "other",
]);

function placeLine(line: string): PointOfInterest | null {
  const [name, other, type, group, b, lat, lng, address] = line.split("|");
  const borough = BOROUGHS[Number(b)];
  if (!name || !type || !borough) return null;
  return {
    name,
    otherNames: other ? other.split(";") : [],
    type,
    group: (GROUPS.has(group!) ? group : "other") as PlaceGroup,
    borough,
    lat: Number(lat) / 1e5,
    lng: Number(lng) / 1e5,
    address: address ?? "",
  };
}

function placesHeader(text: string): { builtOn: string; bodyFrom: number } {
  const firstEnd = text.indexOf("\n");
  const header = text.slice(0, firstEnd < 0 ? text.length : firstEnd).match(/^#blueroute-places v1 (\S+)/);
  if (!header) throw new Error("Not a BlueRoute places file");
  return { builtOn: header[1]!, bodyFrom: firstEnd < 0 ? text.length : firstEnd + 1 };
}

export function parsePlacesFile(text: string): PlacesFile {
  const { builtOn, bodyFrom } = placesHeader(text);
  const places = text
    .slice(bodyFrom)
    .split("\n")
    .filter(Boolean)
    .map(placeLine)
    .filter((p): p is PointOfInterest => p !== null);
  return { builtOn, places };
}

/** The same, read in slices so the screen keeps moving (about 200,000 places, at start-up). */
export async function parsePlacesFileInSlices(text: string): Promise<PlacesFile> {
  const { builtOn, bodyFrom } = placesHeader(text);
  return { builtOn, places: await readLinesInSlices(text, placeLine, bodyFrom) };
}

/** Words officers might type to list a kind of place, beyond the type names themselves. */
const SYNONYMS: Record<string, string[]> = {
  cafe: ["Coffee shop"],
  coffee: ["Coffee shop"],
  "coffee shop": ["Coffee shop"],
  "corner shop": ["Corner shop"],
  convenience: ["Corner shop"],
  "off licence": ["Off-licence", "Corner shop"],
  offie: ["Off-licence", "Corner shop"],
  "chicken shop": ["Takeaway"],
  "fast food": ["Takeaway"],
  shop: ["Corner shop", "Supermarket"],
  gp: ["GP surgery"],
  doctor: ["GP surgery"],
  surgery: ["GP surgery"],
  "a&e": ["Hospital with A&E", "A&E entrance"],
  "a and e": ["Hospital with A&E", "A&E entrance"],
  "accident and emergency": ["Hospital with A&E", "A&E entrance"],
  "emergency department": ["Hospital with A&E", "A&E entrance"],
  hospital: ["Hospital", "Hospital with A&E"],
  "police": ["Police station"],
  nick: ["Police station"],
  church: ["Place of worship"],
  mosque: ["Place of worship"],
  synagogue: ["Place of worship"],
  temple: ["Place of worship"],
  gurdwara: ["Place of worship"],
  tube: ["Station"],
  "tube station": ["Station"],
  underground: ["Station"],
  "underground station": ["Station"],
  overground: ["Station"],
  "overground station": ["Station"],
  "train station": ["Station"],
  "rail station": ["Station"],
  "railway station": ["Station"],
  dlr: ["Station"],
  "dlr station": ["Station"],
  bookies: ["Bookmaker"],
  "betting shop": ["Bookmaker"],
  estate: ["Housing estate"],
  block: ["Block of flats", "Building"],
  flats: ["Block of flats", "Building"],
  nursery: ["Nursery"],
  gym: ["Gym"],
  garage: ["Garage", "Petrol station"],
  "petrol station": ["Petrol station"],
};

/** Singular forms to try: "coffee shops" → "coffee shop", "churches" → "church". */
function singulars(q: string): string[] {
  const out = [q];
  if (q.endsWith("ies")) out.push(q.slice(0, -3) + "y");
  if (q.endsWith("es")) out.push(q.slice(0, -2));
  if (q.endsWith("s")) out.push(q.slice(0, -1));
  return out;
}

// Keyed the way queries are normalised ("A&E" becomes "a e").
const SYNONYMS_BY_FORM = new Map(Object.entries(SYNONYMS).map(([k, v]) => [normalise(k), v]));

/**
 * A name followed by the kind of place it is, as people say it: "Angel tube
 * station", "Whittington hospital", "Red Lion pub". OpenStreetMap names the
 * station "Angel", so the kind is split off and used to pick the right one.
 * Null when the query doesn't end in a kind, or is only a kind ("schools").
 */
export function splitKind(query: string, knownTypes: ReadonlySet<string>): { name: string; types: string[] } | null {
  const words = query.trim().split(/\s+/);
  for (let k = Math.min(3, words.length - 1); k >= 1; k--) {
    const types = typesForQuery(words.slice(-k).join(" "), knownTypes);
    const name = words.slice(0, -k).join(" ");
    if (types.length && normalise(name).length >= 2) return { name, types };
  }
  return null;
}

/**
 * If the query names a kind of place ("coffee shops", "schools", "corner
 * shop"), the type labels it means. Empty if it doesn't.
 */
export function typesForQuery(query: string, knownTypes: ReadonlySet<string>): string[] {
  const q = normalise(query);
  if (q.length < 2) return [];
  const byNorm = new Map<string, string>();
  for (const t of knownTypes) byNorm.set(normalise(t), t);
  for (const form of singulars(q)) {
    const exact = byNorm.get(form);
    if (exact) return [exact];
    const syn = SYNONYMS_BY_FORM.get(form);
    if (syn) return syn.filter((t) => knownTypes.has(t));
  }
  return [];
}

/** A force's name at the start of a station's ("Metropolitan Police Coldharbour Ward Office"). */
const FORCE_PREFIX = /^(metropolitan police( service)?|city of london police|british transport police|met police)\b[\s:–-]*/i;

/**
 * A police station by its own name only, never a force's: BlueRoute is
 * independent, and the stores treat a force's name as a claim of endorsement.
 * "Metropolitan Police Coldharbour Ward Office" → "Coldharbour Ward Office".
 */
export function stationName(name: string, type: string): string {
  if (type !== "Police station") return name;
  const own = name.replace(FORCE_PREFIX, "").trim();
  return own.length >= 3 ? own.replace(/^./, (c) => c.toUpperCase()) : name;
}
