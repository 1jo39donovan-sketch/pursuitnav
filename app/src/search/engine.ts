// Offline address search over bundled OS Open Names roads, ONS postcodes,
// a starter list of estates, the officer's own saved places, and named
// places from OpenStreetMap (shops, cafés, schools, parks, blocks…).

import type { Borough } from "./boroughs";
import { mapInSlices, Slicer } from "./chunked";
import { expandNicknames } from "./nicknames";
import { BOROUGHS } from "./boroughs";
import { formatPostcode, parseQuery, ROAD_ENDING } from "./parse";
import { splitKind, stationName, typesForQuery, type PlaceGroup, type PointOfInterest } from "./places";
import { fuzzyScore, matchScore, normalise } from "./text";

export interface Road {
  name: string;
  borough: Borough;
  /** Postcode districts the road runs through, e.g. ["N1", "N7"]. */
  outcodes: string[];
  lat: number;
  lng: number;
}

export interface PostcodePoint {
  postcode: string;
  borough: Borough;
  lat: number;
  lng: number;
}

/** A named block or estate, located by the road it's on. */
export interface Place {
  id?: number;
  name: string;
  road: string;
  borough: Borough;
  lat: number;
  lng: number;
  kind: "estate" | "saved";
}

export type ResultKind = "road" | "postcode" | "estate" | "saved" | "address" | "poi";

export interface SearchResult {
  key: string;
  /** What the officer sees and what gets logged, e.g. "Flat 3, 54 Caledonian Road". */
  label: string;
  /** Second line, e.g. "Islington · N1 N7". */
  detail: string;
  borough: Borough;
  lat: number;
  lng: number;
  kind: ResultKind;
  /**
   * How exact the point is. A road from Open Names is one point somewhere
   * along it, so a house number on a long road may be some way off.
   */
  precision: "door" | "postcode" | "road" | "place";
  score: number;
  /** For named places: their type, e.g. "Coffee shop", shown as the tag. */
  placeType?: string;
  placeGroup?: PlaceGroup;
  /** For road results: the road's name, for listing the blocks on it. */
  road?: string;
}

/**
 * The officer's area: their boroughs, plus (optionally) anywhere near them,
 * so a road just over a boundary still counts. A plain Set of boroughs works.
 */
export interface AreaFilter {
  has(borough: Borough): boolean;
  near?(lat: number, lng: number): boolean;
}

const within = (area: AreaFilter, x: { borough: Borough; lat: number; lng: number }) =>
  area.has(x.borough) || (area.near?.(x.lat, x.lng) ?? false);

export interface SearchResults {
  inArea: SearchResult[];
  outside: SearchResult[];
  /** How many matches are outside the area, when that's more than `outside` holds. */
  outsideCount?: number;
}

interface Indexed<T> {
  item: T;
  norm: string;
}

const MAX_RESULTS = 30;
// "N7" means "show me the roads in N7", and "coffee shops" every coffee
// shop in the area, so list them all.
const MAX_LIST_RESULTS = 1000;
// A named place near the road given with it ("Costa, Upper Street") ranks higher.
const NEAR_ROAD_KM = 0.6;
const ON_ROAD_BONUS = 15;
const NEAR_ROAD_BONUS = 5;
// A block within this of an estate named with it is on that estate.
const ON_ESTATE_KM = 0.4;
const OFFICE_PENALTY = 12;
// Areas "Generally towards" can name; towns and villages are looked for further ahead.
const TOWN_TYPES = new Set(["City", "Town", "Village"]);
const AREA_TYPES = new Set(["Area", "Neighbourhood", ...TOWN_TYPES]);
/**
 * Between equally good matches: a road before a business (officers search
 * roads far more often), and the officer's own boroughs before those just
 * over the boundary. Smaller than a step in match quality (90 → 80), so a
 * much better match still wins ("Salt" the shop over "Salterton Road").
 */
const BUSINESS_PENALTY = 5;
const BUSINESS_GROUPS = new Set<PlaceGroup | undefined>(["food", "shop", "services", "stay", "other"]);
const OWN_BOROUGH_BONUS = 4;

/** The parts of the query that aren't the road or place itself. */
interface Prefix {
  flat?: string;
  number?: string;
  extra?: string[];
}

/** "Flat 3", ["Smith House"], "54", "Holloway Road" → "Flat 3, Smith House, 54 Holloway Road". */
function labelFor({ flat, number, extra = [] }: Prefix, name: string): string {
  return [flat, ...extra, number ? `${number} ${name}` : name].filter(Boolean).join(", ");
}

const distanceKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};

/** Neighbourhood and locality types an estate is sometimes mapped as. */
const ESTATE_AREA_TYPES = new Set(["Neighbourhood", "Locality"]);

/** An estate mapped only as a neighbourhood or locality: "Aylesbury Estate". */
export function isEstateArea(p: Pick<PointOfInterest, "group" | "type" | "name">): boolean {
  return p.group === "area" && ESTATE_AREA_TYPES.has(p.type) && /\bestate\b/i.test(p.name);
}

/** Drawn as an estate on the maps (larger, from zoom 14, over block names). */
export function isEstateLabel(p: Pick<PointOfInterest, "group" | "type" | "name">): boolean {
  return p.type === "Housing estate" || isEstateArea(p);
}

/** Boroughs and districts by their normalised names, longest first, for "Bemerton Estate Islington". */
const BOROUGH_NAMES = [...BOROUGHS].map((b) => ({ borough: b, norm: normalise(b) })).sort((a, b) => b.norm.length - a.norm.length);

/** "Bemerton Estate Islington" → the borough on the end, and the rest. Null if none, or nothing before it. */
export function boroughSuffix(raw: string): { borough: Borough; rest: string } | null {
  const words = raw.trim().replace(/,\s*$/, "").split(/\s+/);
  const norm = normalise(raw);
  for (const { borough, norm: b } of BOROUGH_NAMES) {
    if (!norm.endsWith(` ${b}`)) continue;
    const n = b.split(" ").length;
    const rest = words.slice(0, -n).join(" ").replace(/,\s*$/, "");
    if (normalise(rest).length >= 2) return { borough, rest };
  }
  return null;
}

/** Three-letter pieces from the middle of a word, for the misspelt-start index. */
function middles(word: string): string[] {
  if (word.length < 5) return [];
  return [word.slice(1, 4), word.slice(2, 5), word.slice(3, 6)].filter((k) => k.length === 3);
}

/** Named places an estate search can fall back to when no estate has the name: blocks and neighbourhoods. */
const ESTATE_FALLBACK_TYPES = new Set(["Block of flats", "Building", "Neighbourhood", "Locality", "Housing estate"]);

export class SearchIndex {
  private roads: Indexed<Road>[];
  private places: Indexed<Place>[] = [];
  private postcodes: Map<string, PostcodePoint>;
  private pois: { item: PointOfInterest; norms: string[]; address: string }[] = [];
  private poiTypes = new Set<string>();
  /** Places by the first two letters of each word in their names, so a search checks a few thousand, not all. */
  private poiByWordStart = new Map<string, number[]>();
  /** Outside-area name matches counted but not built during the current search. */
  private lastPoiOutsideRest = 0;
  /** Housing estates (and estates mapped as neighbourhoods): what "Coatbridge House Bemerton" is near. */
  private estateAnchors: { norm: string; lat: number; lng: number }[] = [];
  /**
   * Blocks, estates and neighbourhoods by three letters from the middle of
   * each word (letters 2–4, 3–5 and 4–6), for a name misspelt in its first
   * two letters: "Vemerton" and "Emerton" still share "mer" or "ert" with
   * "Bemerton" (indexes into pois).
   */
  private housingByMiddle = new Map<string, number[]>();

  constructor(roads: Road[], postcodes: PostcodePoint[], places: Place[] = []) {
    this.roads = roads.map((item) => ({ item, norm: normalise(item.name) }));
    this.postcodes = new Map(postcodes.map((p) => [p.postcode.replace(/\s/g, ""), p]));
    this.setPlaces(places);
  }

  /** The same index, built in slices so the screen keeps moving (start-up). */
  static async build(roads: Road[], postcodes: PostcodePoint[]): Promise<SearchIndex> {
    const index = new SearchIndex([], []);
    index.roads = await mapInSlices(roads, (item) => ({ item, norm: normalise(item.name) }));
    const byCode = await mapInSlices(postcodes, (p) => [p.postcode.replace(/\s/g, ""), p] as const);
    index.postcodes = new Map(byCode);
    return index;
  }

  /** Replace the estates and saved places (call after the officer adds one). */
  setPlaces(places: Place[]) {
    this.places = places.map((item) => ({ item, norm: normalise(item.name) }));
  }

  /**
   * Replace the named places (when a newer places file arrives). Works in
   * batches, yielding between them, so the screen stays responsive while
   * a couple of hundred thousand names are indexed.
   */
  async setPointsOfInterest(pois: PointOfInterest[], batch = 1500): Promise<void> {
    const indexed: typeof this.pois = [];
    const byWordStart = new Map<string, number[]>();
    for (let start = 0; start < pois.length; start += batch) {
      for (let i = start; i < Math.min(start + batch, pois.length); i++) {
        const item = pois[i]!;
        const norms = [item.name, ...item.otherNames].map(normalise);
        indexed.push({ item, norms, address: normalise(item.address) });
        const starts = new Set<string>();
        for (const n of norms) for (const w of n.split(" ")) if (w.length >= 2) starts.add(w.slice(0, 2));
        for (const st of starts) {
          const list = byWordStart.get(st);
          if (list) list.push(i);
          else byWordStart.set(st, [i]);
        }
      }
      if (start + batch < pois.length) await new Promise((r) => setTimeout(r, 0));
    }
    const anchors: typeof this.estateAnchors = [];
    const byMiddle = new Map<string, number[]>();
    indexed.forEach(({ item, norms }, i) => {
      if (isEstateLabel(item)) for (const norm of norms) anchors.push({ norm, lat: item.lat, lng: item.lng });
      if (item.group !== "housing" && item.group !== "area") return;
      const keys = new Set<string>();
      for (const n of norms) for (const w of n.split(" ")) for (const k of middles(w)) keys.add(k);
      for (const k of keys) {
        const list = byMiddle.get(k);
        if (list) list.push(i);
        else byMiddle.set(k, [i]);
      }
    });
    // Swap in all at once, so a search never sees half an index.
    this.estateAnchors = anchors;
    this.housingByMiddle = byMiddle;
    this.pois = indexed;
    this.poiByWordStart = byWordStart;
    this.poiTypes = new Set(pois.map((p) => p.type));
  }

  /** Named places in the given boroughs and groups, for map markers. */
  /** Places of these types anywhere in the region (police stations, A&E…). */
  pointsOfInterestOfType(types: ReadonlySet<string>): PointOfInterest[] {
    return this.pois.filter((p) => types.has(p.item.type)).map((p) => p.item);
  }

  pointsOfInterestIn(boroughs: ReadonlySet<Borough>, groups: ReadonlySet<PlaceGroup>): PointOfInterest[] {
    if (!boroughs.size || !groups.size) return [];
    return this.pois.filter((p) => boroughs.has(p.item.borough) && groups.has(p.item.group)).map((p) => p.item);
  }

  /**
   * Adds roads the bundled list doesn't have (from the server's OpenStreetMap
   * list: mews, estate roads, walkways). A road already listed in the same
   * borough within a kilometre is skipped. Each new road gets the postcode
   * district of its nearest postcode, so "NW1" lists it. Returns how many
   * were added; calling again with a newer list only adds what's new.
   */
  addRoads(extra: Road[]): number {
    const have = new Map<string, Road[]>();
    for (const { item, norm } of this.roads) {
      const key = `${norm}|${item.borough}`;
      const list = have.get(key);
      if (list) list.push(item);
      else have.set(key, [item]);
    }
    let added = 0;
    for (const road of extra) {
      const norm = normalise(road.name);
      const key = `${norm}|${road.borough}`;
      const same = have.get(key);
      if (same?.some((r) => distanceKm(r, road) < 1)) continue;
      const nearest = this.nearestPostcode(road);
      const item = { ...road, outcodes: nearest ? [nearest.postcode.split(" ")[0]!] : [] };
      this.roads.push({ item, norm });
      if (same) same.push(item);
      else have.set(key, [item]);
      added++;
    }
    return added;
  }

  /** addRoads, in slices so the screen keeps moving (the server's road list arrives at start-up). */
  async addRoadsInSlices(extra: Road[]): Promise<number> {
    const slicer = new Slicer();
    const have = new Map<string, Road[]>();
    for (const { item, norm } of this.roads) {
      const key = `${norm}|${item.borough}`;
      const list = have.get(key);
      if (list) list.push(item);
      else have.set(key, [item]);
      await slicer.tick();
    }
    await this.buildPostcodeGrid(slicer);
    // New roads go in together at the end, so a search never sees half of them.
    const fresh: Indexed<Road>[] = [];
    for (const road of extra) {
      await slicer.tick();
      const norm = normalise(road.name);
      const key = `${norm}|${road.borough}`;
      const same = have.get(key);
      if (same?.some((r) => distanceKm(r, road) < 1)) continue;
      const nearest = this.nearestPostcode(road);
      const item = { ...road, outcodes: nearest ? [nearest.postcode.split(" ")[0]!] : [] };
      fresh.push({ item, norm });
      if (same) same.push(item);
      else have.set(key, [item]);
    }
    this.roads.push(...fresh);
    return fresh.length;
  }

  private async buildPostcodeGrid(slicer: Slicer): Promise<void> {
    if (this.postcodeGrid) return;
    const grid = new Map<string, PostcodePoint[]>();
    for (const pc of this.postcodes.values()) {
      const k = `${Math.floor(pc.lat * 100)}|${Math.floor(pc.lng * 100)}`;
      const list = grid.get(k);
      if (list) list.push(pc);
      else grid.set(k, [pc]);
      await slicer.tick();
    }
    this.postcodeGrid ??= grid;
  }

  private postcodeGrid: Map<string, PostcodePoint[]> | null = null;

  private nearestPostcode(p: { lat: number; lng: number }): PostcodePoint | null {
    const cell = (lat: number, lng: number) => `${Math.floor(lat * 100)}|${Math.floor(lng * 100)}`;
    if (!this.postcodeGrid) {
      this.postcodeGrid = new Map();
      for (const pc of this.postcodes.values()) {
        const k = cell(pc.lat, pc.lng);
        const list = this.postcodeGrid.get(k);
        if (list) list.push(pc);
        else this.postcodeGrid.set(k, [pc]);
      }
    }
    let best: PostcodePoint | null = null;
    let bestKm = Infinity;
    const [la, ln] = [Math.floor(p.lat * 100), Math.floor(p.lng * 100)];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const pc of this.postcodeGrid.get(`${la + dy}|${ln + dx}`) ?? []) {
          const d = distanceKm(p, pc);
          if (d < bestKm) {
            bestKm = d;
            best = pc;
          }
        }
      }
    }
    return best;
  }

  /**
   * Every named block and estate, for labelling the maps at street zoom.
   * Estates OpenStreetMap tags only as a neighbourhood or locality ("Aylesbury
   * Estate") count too. Not a "block" that shares its name with a place drawn
   * otherwise within 150 m (a police station, prison or station building
   * mapped as a building too: "British Transport Police", "HM Prison
   * Pentonville", 18 Nov); an estate mapped twice (estate and neighbourhood)
   * is labelled once, not dropped.
   */
  allHousing(): PointOfInterest[] {
    const others = new Map<string, PointOfInterest[]>();
    for (const { item, norms } of this.pois) {
      if (item.group === "housing" || item.group === "area" || !norms[0]) continue;
      const list = others.get(norms[0]) ?? [];
      list.push(item);
      others.set(norms[0], list);
    }
    const housing = this.pois.filter(
      (p) =>
        p.item.group === "housing" &&
        !(others.get(p.norms[0] ?? "") ?? []).some((o) => distanceKm(o, p.item) <= 0.15) &&
        !/\b(station|police|prison)\b/i.test(p.item.name),
    );
    const byName = new Map<string, PointOfInterest[]>();
    for (const p of housing) {
      const list = byName.get(p.norms[0] ?? "") ?? [];
      list.push(p.item);
      byName.set(p.norms[0] ?? "", list);
    }
    const estateAreas = this.pois.filter(
      (p) => isEstateArea(p.item) && !(byName.get(p.norms[0] ?? "") ?? []).some((h) => distanceKm(h, p.item) <= 0.15),
    );
    return [...housing, ...estateAreas].map((p) => p.item);
  }

  /** Whether the places file has an estate of this name within 300 m (so a starter estate isn't listed twice). */
  hasEstate(name: string, near: { lat: number; lng: number }): boolean {
    const norm = normalise(name);
    return this.estateAnchors.some((a) => a.norm === norm && distanceKm(a, near) < 0.3);
  }

  /** Named blocks and estates within `metres` of a point, nearest first (for map labels). */
  housingNear(lat: number, lng: number, metres: number, limit = 150): PointOfInterest[] {
    const km = metres / 1000;
    return this.pois
      .filter((p) => p.item.group === "housing" && Math.abs(p.item.lat - lat) < km / 111 && distanceKm(p.item, { lat, lng }) <= km)
      .map((p) => p.item)
      .sort((a, b) => distanceKm(a, { lat, lng }) - distanceKm(b, { lat, lng }))
      .slice(0, limit);
  }

  /**
   * Named blocks and estates on a road, by their address ("Smith House,
   * 12 Holloway Road"), near the given point so a same-named road elsewhere
   * doesn't count. For "which block?" when control gives only the road.
   */
  housingOnRoad(road: string, near: { lat: number; lng: number }, limit = 12): PointOfInterest[] {
    const name = normalise(road);
    if (name.length < 3) return [];
    const words = new RegExp(`(^|\\s)${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`);
    return this.pois
      .filter((p) => p.item.group === "housing" && words.test(p.address) && distanceKm(p.item, near) < 2)
      .map((p) => p.item)
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, limit);
  }

  /** Named neighbourhoods and areas (Brixton, Angel…), for "generally towards". */
  /**
   * Areas to say the car is heading towards: suburbs and quarters (Brixton,
   * Stockwell), then neighbourhoods as "minor". Localities and squares are left
   * out: OSM calls a cricket ground's gates and a block's courtyard localities.
   */
  namedAreas(): { name: string; lat: number; lng: number; minor: boolean; town: boolean }[] {
    return this.pois
      .filter((p) => p.item.group === "area" && AREA_TYPES.has(p.item.type))
      .map(({ item }) => ({
        name: item.name,
        lat: item.lat,
        lng: item.lng,
        minor: item.type === "Neighbourhood",
        town: TOWN_TYPES.has(item.type),
      }));
  }

  get pointOfInterestCount(): number {
    return this.pois.length;
  }

  /** The bundled point for a road in a borough, for anchoring estates and saved places. */
  findRoad(name: string, borough: Borough): Road | undefined {
    return this.roads.find((r) => r.item.name === name && r.item.borough === borough)?.item;
  }

  /** Road names in the given boroughs, for picking the road a new place is on. */
  roadsIn(boroughs: ReadonlySet<Borough>): Road[] {
    return this.roads.filter((r) => boroughs.has(r.item.borough)).map((r) => r.item);
  }

  /** The nearest postcode centre to a point, and how far it is (metres): works with no signal. */
  postcodeNear(lat: number, lng: number): { point: PostcodePoint; distanceM: number } | null {
    const point = this.nearestPostcode({ lat, lng });
    return point ? { point, distanceM: Math.round(distanceKm({ lat, lng }, point) * 1000) } : null;
  }

  postcode(compact: string): PostcodePoint | undefined {
    return this.postcodes.get(compact.replace(/\s/g, "").toUpperCase());
  }

  /**
   * Nicknames are spelt out ("Cally Road" is Caledonian Road) and searched
   * first; what was typed is still searched for places actually called that
   * (Cally Pool), but not for roads it's merely spelt like.
   */
  search(raw: string, area: AreaFilter): SearchResults {
    const results = this.searchKinds(raw, area);
    // "Bemerton Estate Islington": a borough on the end, with no comma. Only
    // when the whole didn't match well, so "High Barnet" stays a place.
    const hint = boroughSuffix(raw);
    if (!hint || (results.inArea[0]?.score ?? 0) >= 90) return results;
    const narrowed = this.searchKinds(hint.rest, area);
    if (!narrowed.inArea.length) return results;
    const inBorough = (r: SearchResult) => r.borough === hint.borough;
    return {
      ...narrowed,
      inArea: [...narrowed.inArea.filter(inBorough), ...narrowed.inArea.filter((r) => !inBorough(r))],
    };
  }

  private searchKinds(raw: string, area: AreaFilter): SearchResults {
    const results = this.searchNicknames(raw, area);
    // "Angel tube station": the station called Angel, first.
    // Not with commas: "Coatbridge House, Bemerton Estate" is a block on an estate, matched part by part.
    const kind = raw.includes(",") ? null : splitKind(expandNicknames(raw) ?? raw, this.poiTypes);
    if (!kind) return results;
    const named = this.searchOnce(kind.name, area);
    const seen = new Set<string>();
    const unique = (rs: SearchResult[]) =>
      rs.filter((r) => {
        if (seen.has(r.key)) return false;
        seen.add(r.key);
        return true;
      });
    // "Broadfield Estate": the estate called that; if none, a block or
    // neighbourhood called Broadfield; exact names before partial ones.
    const first = kind.types.includes("Housing estate")
      ? (rs: SearchResult[], more: SearchResult[]) => this.estatesFirst(kind.name, [...rs, ...more])
      : (rs: SearchResult[]) => rs.filter((r) => r.kind === "poi" && kind.types.includes(r.placeType ?? ""));
    const outside = unique([...first(named.outside, results.outside), ...results.outside]);
    return {
      inArea: unique([...first(named.inArea, results.inArea), ...results.inArea]),
      outside,
      outsideCount: Math.max(outside.length, results.outsideCount ?? results.outside.length),
    };
  }

  /**
   * For "X Estate": estates named X (or "X Estate") first, then, only if
   * there's no such estate, a block or neighbourhood named exactly X, then
   * estates whose names only partly match, best first.
   */
  private estatesFirst(name: string, candidates: SearchResult[]): SearchResult[] {
    const base = normalise(name);
    const want = new Set([base, `${base} estate`]);
    const exact = (r: SearchResult) => want.has(normalise(r.label));
    const isEstate = (r: SearchResult) =>
      r.kind === "estate" ||
      (r.kind === "poi" &&
        isEstateLabel({ group: r.placeGroup ?? "other", type: r.placeType ?? "", name: r.label }));
    const estates = candidates.filter(isEstate);
    const exactEstates = estates.filter(exact);
    const fallback = exactEstates.length
      ? []
      : candidates.filter((r) => r.kind === "poi" && ESTATE_FALLBACK_TYPES.has(r.placeType ?? "") && exact(r));
    const partial = estates.filter((r) => !exact(r)).sort((a, b) => b.score - a.score);
    return [...exactEstates, ...fallback, ...partial];
  }

  private searchNicknames(raw: string, area: AreaFilter): SearchResults {
    const expanded = expandNicknames(raw);
    if (!expanded) return this.searchOnce(raw, area);
    const full = this.searchOnce(expanded, area);
    const typed = this.searchOnce(raw, area);
    const named = (rs: SearchResult[]) => rs.filter((r) => r.kind === "poi");
    const seen = new Set<string>();
    const unique = (rs: SearchResult[]) =>
      rs.filter((r) => {
        if (seen.has(r.key)) return false;
        seen.add(r.key);
        return true;
      });
    const outside = unique([...full.outside, ...named(typed.outside)]);
    return {
      inArea: unique([...full.inArea, ...named(typed.inArea)]),
      outside,
      outsideCount: Math.max(outside.length, full.outsideCount ?? full.outside.length),
    };
  }

  private searchOnce(raw: string, area: AreaFilter): SearchResults {
    if (raw.trim().length < 2) return { inArea: [], outside: [] };
    const types = typesForQuery(raw, this.poiTypes);
    const listed = this.listOfType(types, area);
    this.lastPoiOutsideRest = 0;
    const hits = [...this.collect(raw, area), ...listed.inArea];
    const limit = parseQuery(raw).outwardCode || types.length ? MAX_LIST_RESULTS : MAX_RESULTS;

    const rank = (h: SearchResult) =>
      h.score - (h.kind === "poi" && BUSINESS_GROUPS.has(h.placeGroup) ? BUSINESS_PENALTY : 0) + (area.has(h.borough) ? OWN_BOROUGH_BONUS : 0);
    const seen = new Set<string>();
    const unique = hits
      .sort((a, b) => rank(b) - rank(a) || a.label.localeCompare(b.label))
      .filter((h) => {
        const k = h.kind === "poi" ? h.key : `${h.label}|${h.borough}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });

    const outside = unique.filter((h) => !within(area, h));
    for (const h of listed.outsideSample) if (!seen.has(h.key)) outside.push(h);
    return {
      inArea: unique.filter((h) => within(area, h)).slice(0, limit),
      outside,
      outsideCount: outside.length + listed.outsideRest + this.lastPoiOutsideRest,
    };
  }

  private collect(raw: string, area: AreaFilter): SearchResult[] {
    const q = parseQuery(raw);

    if (q.fullPostcode) {
      const p = this.postcodes.get(q.fullPostcode);
      if (!p) return [];
      return [
        {
          key: `pc:${p.postcode}`,
          label: p.postcode,
          detail: p.borough,
          borough: p.borough,
          lat: p.lat,
          lng: p.lng,
          kind: "postcode",
          precision: "postcode",
          score: 100,
        },
      ];
    }

    if (q.outwardCode) {
      const code = q.outwardCode;
      return this.roads
        .filter((r) => r.item.outcodes.includes(code))
        .map((r) => this.roadResult(r.item, {}, 80));
    }

    // Try each comma-separated part as the road or place; the best-matching
    // part is it, and the others become part of the label ("Smith House, ").
    let best: [Road | Place, number][] = [];
    let bestPart = -1;
    let bestTop = 0;
    q.parts.forEach((part, i) => {
      const norm = normalise(part);
      if (norm.length < 2) return;
      const scored: [Road | Place, number][] = [];
      for (const p of this.places) {
        const s = matchScore(p.norm, norm);
        if (s) scored.push([p.item, s + 2]); // a named place beats a road of the same name
      }
      for (const r of this.roads) {
        const s = matchScore(r.norm, norm);
        if (s) scored.push([r.item, s]);
      }
      const top = scored.reduce((m, [, s]) => Math.max(m, s), 0);
      if (top > bestTop) {
        bestTop = top;
        best = scored;
        bestPart = i;
      }
    });

    const prefix: Prefix = { flat: q.flat, number: q.number, extra: q.parts.filter((_, i) => i !== bestPart) };
    const hits = best.map(([item, score]) =>
      "kind" in item ? this.placeResult(item, prefix, score) : this.roadResult(item, prefix, score),
    );
    // Named places can be any part ("Costa, Upper Street"; "Smith House, Holloway Road"),
    // or a name then a road with no comma ("Costa Coffee Holloway Road").
    if (!q.number && !q.flat) {
      const split = q.parts.length === 1 ? [...this.nameThenRoad(q.parts[0]!), ...this.nameThenEstate(q.parts[0]!)] : [];
      hits.push(...this.matchPointsOfInterest(q.parts, area));
      for (const parts of split) hits.push(...this.matchPointsOfInterest(parts, area));
    }
    // "58-66 George Downing Estate": a block whose name starts with numbers.
    if (q.numberedName) hits.push(...this.matchPointsOfInterest([q.numberedName, ...q.parts.slice(1)], area));

    // A postcode on the end pins the right one of several same-named roads,
    // and gives a closer point than the road's own.
    if (q.postcode) {
      const p = this.postcodes.get(q.postcode.replace(/\s/g, ""));
      if (p) {
        for (const h of hits) {
          if (h.borough === p.borough && distanceKm(h, p) < 1.5) {
            h.score += 15;
            h.lat = p.lat;
            h.lng = p.lng;
            h.precision = "postcode";
            h.detail += ` · ${formatPostcode(q.postcode)}`;
          }
        }
      }
    }
    return hits;
  }

  /**
   * "Costa Coffee Holloway Road" as ["Costa Coffee", "Holloway Road"] (and
   * ["Costa", "Holloway Road"], as the map may call it just "Costa"): each way
   * of ending the words with a road's name. Empty when no ending is a road.
   */
  private nameThenRoad(part: string): string[][] {
    const words = part.trim().split(/\s+/);
    const out: string[][] = [];
    // Only when it ends like a road: the check against every road costs ~40 ms.
    if (!ROAD_ENDING.test(words.at(-1) ?? "")) return out;
    for (let k = 1; k < words.length; k++) {
      const road = words.slice(k).join(" ");
      const roadNorm = normalise(road);
      // Not a bare "Street" or "Road": "Upper Street" is the road, not "Upper" on any street.
      if (ROAD_ENDING.test(road)) continue;
      if (roadNorm.length < 4 || !this.roads.some((r) => matchScore(r.norm, roadNorm) >= 90)) continue;
      out.push([words.slice(0, k).join(" "), road]);
      if (k > 1) out.push([words[0]!, road]);
    }
    return out;
  }

  /**
   * "Coatbridge House Bemerton" as ["Coatbridge House", "Bemerton"]: a block,
   * then the estate it's on, with no comma. Each way of ending the words with
   * an estate's name (or the start of one). Empty when no ending is an estate.
   */
  private nameThenEstate(part: string): string[][] {
    const words = part.trim().split(/\s+/);
    const out: string[][] = [];
    for (let k = 1; k < words.length; k++) {
      const rest = normalise(words.slice(k).join(" "));
      if (rest.length < 4 || rest === "estate") continue;
      if (this.estateAnchors.some((a) => matchScore(a.norm, rest) >= 90)) out.push([words.slice(0, k).join(" "), words.slice(k).join(" ")]);
    }
    return out;
  }

  private matchPointsOfInterest(parts: string[], area: AreaFilter): SearchResult[] {
    const norms = parts.map(normalise).filter((n) => n.length >= 2);
    // Score as plain numbers first; only the best become full results.
    const scored: { idx: number; score: number }[] = [];
    norms.forEach((norm, i) => {
      const others = norms.filter((_, j) => j !== i);
      // Points of roads named in the other parts, to rank places near them.
      const nearRoads = others.flatMap((o) => this.roads.filter((r) => matchScore(r.norm, o) >= 90).map((r) => r.item));
      // Estates named in the other parts: a block on the estate named is the one ("Coatbridge House, Bemerton").
      const nearEstates = others.flatMap((o) => (o.length >= 4 ? this.estateAnchors.filter((a) => matchScore(a.norm, o) >= 90) : []));
      const consider = (idx: number, scoreOf: (n: string) => number) => {
        const p = this.pois[idx]!;
        let score = 0;
        for (const n of p.norms) score = Math.max(score, scoreOf(n));
        if (!score) return;
        // On the road named (its address says so: the weekly data fills in
        // the road a place fronts) beats merely near the road's one mapped point,
        // which on a long road can be 1 km away (Costa, Junction Road).
        if (others.some((o) => p.address.includes(o))) score += ON_ROAD_BONUS;
        else if (nearEstates.some((e) => distanceKm(e, p.item) < ON_ESTATE_KM)) score += ON_ROAD_BONUS;
        else if (nearRoads.some((r) => distanceKm(r, p.item) < NEAR_ROAD_KM)) score += NEAR_ROAD_BONUS;
        // A brand's head office is rarely where a crew is going: after its shops.
        if (/office/i.test(p.item.type) && p.item.group === "services") score -= OFFICE_PENALTY;
        scored.push({ idx, score });
      };
      const before = scored.length;
      for (const idx of this.poiByWordStart.get(norm.slice(0, 2)) ?? []) consider(idx, (n) => matchScore(n, norm));
      // Nothing, perhaps because the first letters are wrong ("Vemerton
      // Estate"): blocks, estates and neighbourhoods, allowing for that.
      if (scored.length === before && norm.length >= 5) {
        const candidates = new Set<number>();
        for (const w of norm.split(" ")) {
          if (w.length < 5) continue;
          for (const idx of this.housingByMiddle.get(w.slice(2, 5)) ?? []) candidates.add(idx);
        }
        for (const idx of candidates) consider(idx, (n) => fuzzyScore(n, norm));
      }
    });
    scored.sort((a, b) => b.score - a.score);
    const out: SearchResult[] = [];
    let inArea = 0;
    let outside = 0;
    for (const { idx, score } of scored) {
      const p = this.pois[idx]!.item;
      const mine = within(area, p);
      if (mine ? inArea++ < MAX_RESULTS * 2 : outside++ < MAX_RESULTS) out.push(this.poiResult(p, score));
    }
    this.lastPoiOutsideRest = Math.max(0, outside - MAX_RESULTS);
    return out;
  }

  /**
   * Every place of the given types in the area ("coffee shops" → all of them).
   * Outside the area only a sample is built; the rest are just counted.
   */
  private listOfType(
    types: string[],
    area: AreaFilter,
  ): { inArea: SearchResult[]; outsideSample: SearchResult[]; outsideRest: number } {
    const out = { inArea: [] as SearchResult[], outsideSample: [] as SearchResult[], outsideRest: 0 };
    if (!types.length) return out;
    const wanted = new Set(types);
    for (const { item } of this.pois) {
      if (!wanted.has(item.type)) continue;
      if (within(area, item)) out.inArea.push(this.poiResult(item, 60));
      else if (out.outsideSample.length < MAX_RESULTS) out.outsideSample.push(this.poiResult(item, 60));
      else out.outsideRest++;
    }
    return out;
  }

  private poiResult(p: PointOfInterest, score: number): SearchResult {
    return {
      key: `poi:${p.name}|${p.type}|${p.lat}|${p.lng}`,
      label: stationName(p.name, p.type),
      detail: [p.type, p.borough, p.address].filter(Boolean).join(" · "),
      borough: p.borough,
      lat: p.lat,
      lng: p.lng,
      kind: "poi",
      precision: "place",
      score,
      placeType: p.type,
      placeGroup: p.group,
    };
  }

  private roadResult(r: Road, prefix: Prefix, score: number): SearchResult {
    const label = labelFor(prefix, r.name);
    return {
      key: `road:${r.name}|${r.borough}|${label}`,
      label,
      // A number typed but only the road known: say the pin is the road, not the door.
      detail: `${r.borough} · ${r.outcodes.join(" ")}${prefix.number ? " · estimated: road, not door" : ""}`,
      borough: r.borough,
      lat: r.lat,
      lng: r.lng,
      kind: "road",
      precision: "road",
      score,
      road: r.name,
    };
  }

  private placeResult(p: Place, prefix: Prefix, score: number): SearchResult {
    const label = labelFor(prefix, p.name);
    return {
      key: `${p.kind}:${p.id ?? p.name}|${p.borough}|${label}`,
      label,
      detail: `${p.borough} · off ${p.road}`,
      borough: p.borough,
      lat: p.lat,
      lng: p.lng,
      kind: p.kind,
      precision: "road",
      score,
    };
  }
}
