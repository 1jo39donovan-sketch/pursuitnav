"""Extracts every named place in London from an OpenStreetMap extract.

Shops, cafés, schools, parks, stations, named blocks and estates, areas and
so on (see categories.py), each with its borough, a point to route to and an
address where OSM has one. The app downloads the result for offline search.

Usage: python extract_places.py <london.osm.pbf> <out.txt.gz>

Output, gzipped UTF-8, one place per line after a header line:
    name|other names|type|group|borough index|lat*1e5|lng*1e5|address
"other names" are ;-separated (alt_name, old_name, brand). The borough index
follows BOROUGHS below, which matches app/src/search/boroughs.ts. A place with
no addr:street gets the name of the road it fronts (the nearest named road
within 50 m), so "Costa Holloway Road" finds the Costa on Holloway Road.
"""

import datetime
import gzip
import json
import re
import sys
from pathlib import Path

import osmium
from shapely import STRtree
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, shape
from shapely.prepared import prep

from categories import NOT_A_BUILDING_PLACE, classify
from extra_places import Address, with_extras

BOROUGHS = [
    "Barking and Dagenham", "Barnet", "Bexley", "Brent", "Bromley", "Camden", "City of London",
    "Croydon", "Ealing", "Enfield", "Greenwich", "Hackney", "Hammersmith and Fulham", "Haringey",
    "Harrow", "Havering", "Hillingdon", "Hounslow", "Islington", "Kensington and Chelsea",
    "Kingston upon Thames", "Lambeth", "Lewisham", "Merton", "Newham", "Redbridge",
    "Richmond upon Thames", "Southwark", "Sutton", "Tower Hamlets", "Waltham Forest",
    "Wandsworth", "Westminster",
    # The Kent pilot: Kent's 12 districts, then Medway. New areas go on the end.
    "Ashford", "Canterbury", "Dartford", "Dover", "Folkestone and Hythe", "Gravesham",
    "Maidstone", "Sevenoaks", "Swale", "Thanet", "Tonbridge and Malling", "Tunbridge Wells",
    "Medway",
    # Essex's 12 districts, then Southend-on-Sea and Thurrock.
    "Basildon", "Braintree", "Brentwood", "Castle Point", "Chelmsford", "Colchester",
    "Epping Forest", "Harlow", "Maldon", "Rochford", "Tendring", "Uttlesford",
    "Southend-on-Sea", "Thurrock",
]

BOUNDARIES = [
    Path(__file__).with_name("london-boroughs.geojson"),
    Path(__file__).with_name("kent-districts.geojson"),
    Path(__file__).with_name("essex-districts.geojson"),
]


class BoroughFinder:
    """Which area (London borough, Kent or Essex district) a point is in (None outside them all)."""

    def __init__(self, geojson_paths: list[Path] | Path):
        if isinstance(geojson_paths, Path):
            geojson_paths = [geojson_paths]
        features = [f for p in geojson_paths for f in json.loads(p.read_text())["features"]]
        self.names = []
        geoms = []
        for f in features:
            name = f["properties"]["name"]
            if name not in BOROUGHS:
                raise ValueError(f"Unexpected borough in boundaries: {name}")
            self.names.append(name)
            geoms.append(shape(f["geometry"]))
        self.geoms = geoms
        self.prepared = [prep(g) for g in geoms]
        self.tree = STRtree(geoms)

    def bounds(self, name: str) -> tuple[float, float, float, float]:
        """(west, south, east, north) of one borough."""
        return self.geoms[self.names.index(name)].bounds

    def index_of(self, lng: float, lat: float) -> int | None:
        p = Point(lng, lat)
        for i in self.tree.query(p):
            if self.prepared[i].contains(p):
                return BOROUGHS.index(self.names[i])
        return None


def clean(s: str | None) -> str:
    return " ".join((s or "").replace("|", "/").split())


def address_of(tags) -> str:
    street = clean(tags.get("addr:street"))
    number = clean(tags.get("addr:housenumber"))
    postcode = clean(tags.get("addr:postcode"))
    first = " ".join(p for p in (number, street) if p)
    return ", ".join(p for p in (first, postcode) if p)


def other_names(tags, name: str) -> str:
    seen = {name.lower()}
    out = []
    for key in ("alt_name", "old_name", "short_name", "brand", "official_name", "addr:housename"):
        for v in clean(tags.get(key)).split(";"):
            v = v.strip()
            if v and v.lower() not in seen:
                seen.add(v.lower())
                out.append(v)
    return ";".join(out)


# addr:flats as a plain list of numbers and ranges ("101-148", "1-9;12", "4A-4C").
# Anything else is left out: crews rely on these numbers, so none is guessed.
FLAT_RANGE = r"(\d{1,4})[A-Za-z]?(?:\s*[-–]\s*(\d{1,4})[A-Za-z]?)?"
FLATS = re.compile(rf"{FLAT_RANGE}(?:\s*[;,]\s*{FLAT_RANGE})*")
FLATS_MAX_CHARS = 24  # longer won't fit on the map


def flats_of(tags) -> str:
    """The flat numbers in a building ("101-148"), or "" if OSM has none we can read."""
    value = clean(tags.get("addr:flats"))
    if tags.get("building") in NOT_A_BUILDING_PLACE | {None, "no"}:
        return ""
    if len(value) > FLATS_MAX_CHARS or not FLATS.fullmatch(value):
        return ""
    if any(hi and int(hi) < int(lo) for lo, hi in re.findall(FLAT_RANGE, value)):
        return ""
    return re.sub(r"\s*[;,]\s*", ", ", re.sub(r"\s*[-–]\s*", "-", value))


def flats_name(flats: str) -> str:
    """What a block with no name of its own is called: "Flats 101-148", "Flat 7"."""
    return f"{'Flat' if flats.isalnum() else 'Flats'} {flats}"


# Roads a shop or other place fronts onto (not footpaths or service roads).
FRONTING_ROADS = {
    "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
    "living_street", "pedestrian", "road",
}
FRONTS_WITHIN_M = 50
# Metres per degree in London (51.5° N): good to a few metres over a few km.
M_PER_DEG_LAT = 111_320
M_PER_DEG_LNG = 69_300


def metres(lng: float, lat: float) -> tuple[float, float]:
    return lng * M_PER_DEG_LNG, lat * M_PER_DEG_LAT


class PlaceCollector(osmium.SimpleHandler):
    def __init__(self, boroughs: BoroughFinder, address_box: tuple[float, float, float, float] | None = None):
        super().__init__()
        self.boroughs = boroughs
        self.places = []
        # OSM address points inside this box (Barnet), to place the council's block names (extra_places.py).
        self.address_box = address_box
        self.addresses: list[Address] = []
        # Flat numbers of the buildings that have them, by (name, lat, lng) as in self.places.
        self.flats: dict[tuple, str] = {}
        # Named roads as lines in metres, for the street a place is on.
        self.road_lines: list[LineString] = []
        self.road_names: list[str] = []

    def way(self, w):
        if w.tags.get("highway") not in FRONTING_ROADS:
            return
        name = clean(w.tags.get("name"))
        if not name:
            return
        try:
            pts = [metres(n.lon, n.lat) for n in w.nodes if n.location.valid()]
        except osmium.InvalidLocationError:
            return
        if len(pts) >= 2:
            self.road_lines.append(LineString(pts))
            self.road_names.append(name)

    def add(self, tags, lng: float, lat: float):
        flats = flats_of(tags)
        named = clean(tags.get("name")) or clean(tags.get("addr:housename"))
        # A block with no name, told apart from its neighbours only by its flat
        # numbers: Samuel Lewis Buildings is six blocks, all 280 Liverpool Road.
        kind = ("Block of flats", "housing") if flats and not named else classify(tags)
        if not kind:
            return
        # A&E entrances are rarely named in OSM, but crews need them most.
        name = (
            clean(tags.get("name"))
            # Blocks are often named only in their address ("Smith House").
            or (clean(tags.get("addr:housename")) if "building" in tags else "")
            or (kind[0] if kind[0] == "A&E entrance" else "")
            or (flats_name(flats) if flats else "")
        )
        if not name:
            return
        borough = self.boroughs.index_of(lng, lat)
        if borough is None:
            return
        at = (round(lat * 1e5), round(lng * 1e5))
        self.places.append((name, other_names(tags, name), kind[0], kind[1], borough, *at, address_of(tags)))
        if flats and kind[1] == "housing":
            self.flats[(name, *at)] = flats

    def wants_address(self, tags, lng: float, lat: float) -> bool:
        if not self.address_box or "addr:housenumber" not in tags or "addr:street" not in tags:
            return False
        west, south, east, north = self.address_box
        return west <= lng <= east and south <= lat <= north

    def add_address(self, tags, lng: float, lat: float):
        self.addresses.append(
            Address(clean(tags.get("addr:housenumber")), clean(tags.get("addr:street")), clean(tags.get("addr:postcode")), lat, lng)
        )

    def node(self, n):
        if self.wants_address(n.tags, n.location.lon, n.location.lat):
            self.add_address(n.tags, n.location.lon, n.location.lat)
        if "name" in n.tags or ("building" in n.tags and "addr:housename" in n.tags) or n.tags.get("emergency") == "emergency_ward_entrance":
            self.add(n.tags, n.location.lon, n.location.lat)

    def area(self, a):
        named = "name" in a.tags or ("building" in a.tags and ("addr:housename" in a.tags or "addr:flats" in a.tags))
        addressed = False
        if self.address_box and "building" in a.tags and "addr:housenumber" in a.tags and "addr:street" in a.tags:
            try:
                first = next(iter(next(iter(a.outer_rings()))))
                addressed = self.wants_address(a.tags, first.lon, first.lat)
            except (StopIteration, osmium.InvalidLocationError):
                addressed = False
        if not named and not addressed:
            return
        try:
            polys = []
            for outer in a.outer_rings():
                shell = [(nd.lon, nd.lat) for nd in outer]
                holes = [[(nd.lon, nd.lat) for nd in inner] for inner in a.inner_rings(outer)]
                if len(shell) >= 4:
                    polys.append(Polygon(shell, holes))
            if not polys:
                return
            geom = polys[0] if len(polys) == 1 else MultiPolygon(polys)
            # A point guaranteed to be inside, unlike a centroid (think L-shaped blocks).
            p = geom.representative_point()
        except Exception:
            return  # broken geometry in OSM; skip rather than guess
        if addressed:
            self.add_address(a.tags, p.x, p.y)
        if named:
            self.add(a.tags, p.x, p.y)


POSTCODE = re.compile(r"^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$", re.I)


def with_streets(places, road_lines: list[LineString], road_names: list[str]):
    """Each place without a street in its address gets the road it fronts:
    the nearest named road within 50 m. Kept as it is when there's none."""
    if not road_lines:
        return places
    tree = STRtree(road_lines)
    out = []
    for p in places:
        address = p[7]
        first = address.split(",")[0].strip()
        if first and not POSTCODE.match(first):
            out.append(p)
            continue
        here = Point(metres(p[6] / 1e5, p[5] / 1e5))
        i = tree.nearest(here)
        if i is None or road_lines[i].distance(here) > FRONTS_WITHIN_M:
            out.append(p)
            continue
        street = road_names[i]
        out.append(p[:7] + (", ".join(x for x in (street, address) if x),))
    return out


DUPLICATE_WITHIN_M = 300


def with_flats(places, flats: dict[tuple, str]):
    """Neighbouring blocks that share a name get their flat numbers added
    ("Cluse Court, flats 137-156"), so each is labelled instead of all but one
    being dropped as duplicates. A block that's the only one of its name nearby
    keeps its plain name."""
    by_name: dict[tuple, list] = {}
    for p in places:
        if (p[0], p[5], p[6]) in flats:
            by_name.setdefault((p[0].lower(), p[2], p[4]), []).append(p)
    out = []
    for p in places:
        mine = flats.get((p[0], p[5], p[6]))
        shared = mine and p[0] != flats_name(mine) and any(
            flats[(q[0], q[5], q[6])] != mine and near(p, q) for q in by_name[(p[0].lower(), p[2], p[4])]
        )
        if shared:
            p = (f"{p[0]}, flats {mine}", ";".join(x for x in (p[0], p[1]) if x), *p[2:])
        out.append(p)
    return out


def near(p, q) -> bool:
    # 1e-5 degrees is ~1.1 m north-south and ~0.7 m east-west in London.
    return ((p[5] - q[5]) * 1.11) ** 2 + ((p[6] - q[6]) * 0.69) ** 2 < DUPLICATE_WITHIN_M**2


def dedupe(places, flats: dict[tuple, str] | None = None):
    """Same name and type within 300 m (a station's node and its area): keep one.
    Far enough apart and it's another branch, which stays. So do blocks called
    only by their flat numbers: two "Flats 1-9" in one street are two buildings."""
    kept: dict[tuple, list] = {}
    out = []
    for p in places:
        mine = (flats or {}).get((p[0], p[5], p[6]))
        if mine and p[0] == flats_name(mine):
            out.append(p)
            continue
        key = (p[0].lower(), p[2], p[4])
        if any(near(p, q) for q in kept.get(key, [])):
            continue
        kept.setdefault(key, []).append(p)
        out.append(p)
    return out


def main(pbf: str, out: str):
    boroughs = BoroughFinder(BOUNDARIES)
    collector = PlaceCollector(boroughs, address_box=boroughs.bounds("Barnet"))
    collector.apply_file(pbf, locations=True, idx="flex_mem")
    places = with_flats(sorted(collector.places), collector.flats)
    places = with_streets(dedupe(places, collector.flats), collector.road_lines, collector.road_names)
    # Councils' estate and block names (Open Government Licence v3.0): extra/README.md.
    places, extra = with_extras(places, collector.addresses, boroughs.index_of)
    for source, st in extra.items():
        print(f"{source}: {st.added} added, {st.duplicates} already in OSM, {st.unplaced} not placed")
    tmp = Path(out + ".tmp")
    with gzip.open(tmp, "wt", encoding="utf-8") as f:
        f.write(f"#blueroute-places v1 {datetime.date.today().isoformat()} {len(places)}\n")
        for p in places:
            f.write("|".join(str(x) for x in p) + "\n")
    tmp.replace(out)  # never leave a half-written file where the API serves it
    print(f"{len(places)} places written to {out}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
