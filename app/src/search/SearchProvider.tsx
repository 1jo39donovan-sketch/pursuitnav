import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import postcodesAsset from "../../assets/data/postcodes.dat";
import roadsAsset from "../../assets/data/roads.dat";
import { nearBoroughs } from "../area/area";
import { namedPoints } from "../components/mapShared";
import { withAeCorrections } from "../area/emergencyDepartments";
import { SERVICE_SOURCE_TYPES, servicePoints } from "../components/mapServices";
import { useSession } from "../session/SessionProvider";
import { store } from "../storage/store";
import type { SavedPlace } from "../storage/types";
import type { Borough } from "./boroughs";
import { fetchNewer, loadCached } from "./dataFiles";
import { parsePostcodesInSlices, parseRoadsInSlices, parseServerRoadsInSlices } from "./data";
import { isEstateLabel, SearchIndex, type AreaFilter, type Place, type SearchResults } from "./engine";
import { starterEstatePlaces } from "./estates";
import { loadText } from "./loadText";
import { parsePlacesFileInSlices } from "./places";
import { fetchNewerPlaces, loadCachedPlaces } from "./placesData";

type DataState = { status: "loading" } | { status: "ready"; index: SearchIndex } | { status: "error"; message: string };

/** Named places (shops, cafés, schools…) from the server's weekly file. */
export type PlacesInfo = { status: "none" } | { status: "ready"; count: number; builtOn: string };

interface SearchContextValue {
  data: DataState;
  places: PlacesInfo;
  search: (query: string) => SearchResults;
  /**
   * Every named block and estate as map labels (null until places load).
   * Every map shows them from street zoom, so crews can read which block is
   * which, as on Ordnance Survey maps.
   */
  blockLabels: GeoJSON.FeatureCollection | null;
  /** Police stations (custody marked), fire, ambulance, A&E, courts and prisons, for the maps. */
  services: GeoJSON.FeatureCollection | null;
  /** The officer's boroughs, and anywhere just over their boundaries. */
  area: AreaFilter;
  savedPlaces: SavedPlace[];
  addPlace: (place: Omit<SavedPlace, "id">) => void;
  deletePlace: (id: number) => void;
}

/** How far over a boundary a road or place still counts as in the officer's area. */
const NEAR_AREA_M = 500;

const EMPTY: SearchResults = { inArea: [], outside: [] };
const SearchContext = createContext<SearchContextValue | null>(null);

const toPlace = (p: SavedPlace): Place => ({ ...p, kind: "saved" });

/**
 * Loads the bundled roads and postcodes once, in the background, and keeps
 * the officer's saved places in the search.
 */
export function SearchProvider({ children }: { children: ReactNode }) {
  const { boroughs, policeOnMap, blockNamesOnMap } = useSession();
  const [data, setData] = useState<DataState>({ status: "loading" });
  const [savedPlaces, setSavedPlaces] = useState<SavedPlace[]>(() => store.listPlaces());
  const [places, setPlaces] = useState<PlacesInfo>({ status: "none" });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [roads, postcodes] = await Promise.all([
          loadText(roadsAsset),
          loadText(postcodesAsset),
        ]);
        if (cancelled) return;
        // Read and indexed in slices: the screen keeps moving while it loads.
        const index = await SearchIndex.build(await parseRoadsInSlices(roads), await parsePostcodesInSlices(postcodes));
        if (cancelled) return;
        setData({ status: "ready", index });
      } catch (err) {
        if (!cancelled) setData({ status: "error", message: (err as Error).message });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Roads the bundled list misses (mews, estate roads), from the server's
  // weekly OpenStreetMap list: the copy kept on the phone, then any newer one.
  const [extraRoads, setExtraRoads] = useState(0);
  useEffect(() => {
    if (data.status !== "ready") return;
    let cancelled = false;
    // In slices, so the screen keeps moving while they're added.
    const use = async (text: string | null) => {
      if (!text || cancelled) return;
      try {
        const added = await data.index.addRoadsInSlices(await parseServerRoadsInSlices(text));
        if (added && !cancelled) setExtraRoads((n) => n + added);
      } catch {
        // A bad file is ignored; the bundled roads still work.
      }
    };
    (async () => {
      await use(await loadCached("roads"));
      await use(await fetchNewer("roads"));
    })();
    return () => {
      cancelled = true;
    };
  }, [data]);

  // Named places: the copy kept on the phone first, then any newer one.
  useEffect(() => {
    if (data.status !== "ready") return;
    let cancelled = false;
    const use = async (text: string | null) => {
      if (!text || cancelled) return;
      try {
        const file = await parsePlacesFileInSlices(text);
        if (cancelled) return;
        // OpenStreetMap's A&E marks corrected where the audit found them wrong (area/emergencyDepartments.ts).
        await data.index.setPointsOfInterest(withAeCorrections(file.places));
        if (!cancelled) setPlaces({ status: "ready", count: file.places.length, builtOn: file.builtOn });
      } catch {
        // A bad file is ignored; search carries on with roads and addresses.
      }
    };
    (async () => {
      await use(await loadCachedPlaces());
      await use(await fetchNewerPlaces());
    })();
    return () => {
      cancelled = true;
    };
  }, [data]);

  // Estates and saved places are matched alongside roads. Again once the
  // places file is in: the starter estates it already has are left out.
  useEffect(() => {
    if (data.status === "ready") {
      data.index.setPlaces([...savedPlaces.map(toPlace), ...starterEstatePlaces(data.index)]);
    }
  }, [data, savedPlaces, places]);

  // A road or place just over the line from a chosen borough counts too:
  // officers are often told the wrong borough for roads near a boundary.
  const area = useMemo(() => {
    const set = new Set(boroughs);
    return { has: (b: Borough) => set.has(b), near: nearBoroughs(set, NEAR_AREA_M) };
  }, [boroughs]);
  const search = useCallback(
    (query: string) => (data.status === "ready" ? data.index.search(query, area) : EMPTY),
    // savedPlaces, places, extraRoads: results change when they arrive, though the index object doesn't.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, area, savedPlaces, places, extraRoads],
  );

  const addPlace = useCallback((place: Omit<SavedPlace, "id">) => {
    store.addPlace(place);
    setSavedPlaces(store.listPlaces());
  }, []);
  const deletePlace = useCallback((id: number) => {
    store.deletePlace(id);
    setSavedPlaces(store.listPlaces());
  }, []);

  // Off with the Places switch: no block or estate names on any map (search still finds them).
  const blockLabels = useMemo(
    () =>
      blockNamesOnMap && data.status === "ready" && places.status === "ready"
        ? namedPoints(data.index.allHousing(), (p) => ({ estate: isEstateLabel(p) }))
        : null,
    [data, places, blockNamesOnMap],
  );

  // Police stations, custody, fire, ambulance, A&E, courts, prisons: on every map.
  const services = useMemo(
    () =>
      data.status === "ready" && places.status === "ready"
        ? withoutPolice(servicePoints(data.index.pointsOfInterestOfType(SERVICE_SOURCE_TYPES)), !policeOnMap)
        : null,
    [data, places, policeOnMap],
  );

  const value = useMemo(
    () => ({ data, places, search, blockLabels, services, area, savedPlaces, addPlace, deletePlace }),
    [data, places, search, blockLabels, services, area, savedPlaces, addPlace, deletePlace],
  );
  return <SearchContext.Provider value={value}>{children}</SearchContext.Provider>;
}

export function useSearch(): SearchContextValue {
  const ctx = useContext(SearchContext);
  if (!ctx) throw new Error("useSearch must be used inside SearchProvider");
  return ctx;
}

/** The service badges without police stations and custody, when the Places switch has them off. */
function withoutPolice(fc: GeoJSON.FeatureCollection, drop: boolean): GeoJSON.FeatureCollection {
  if (!drop) return fc;
  return { ...fc, features: fc.features.filter((f) => f.properties?.kind !== "police" && f.properties?.kind !== "custody") };
}
