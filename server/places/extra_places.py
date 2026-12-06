"""Extra estate and block names from council open data (Open Government
Licence v3.0), added to the places list after OpenStreetMap's. See
extra/README.md for the sources, how each is placed and the attribution.

Pure apart from reading the CSV files, so it can be tested without OSM data.
"""

import csv
import math
import re
from dataclasses import dataclass, field
from pathlib import Path

EXTRA = Path(__file__).with_name("extra")
HACKNEY = EXTRA / "hackney-ogl.csv"
BARNET = EXTRA / "barnet-blocks-ogl.csv"

# A Barnet block is placed only if all its OSM matches are within this of their middle.
PLACE_WITHIN_M = 100
# OSM already has it if a place of the same name is within this.
SAME_ESTATE_M = 300
SAME_BLOCK_M = 100

ROAD_WORDS = {
    "road", "street", "lane", "avenue", "way", "grove", "place", "hill", "terrace", "gardens",
    "crescent", "close", "square", "parade", "row", "walk", "mews", "drive", "green", "rise",
    "broadway", "park", "vale", "approach", "gate", "end", "hall", "ring", "fosters",
}

M_PER_DEG_LAT = 111_320
M_PER_DEG_LNG = 69_300


def norm(s: str) -> str:
    """Lower case, punctuation out: "St. John's Court" → "st johns court"."""
    s = re.sub(r"[’'.]", "", s.lower())
    return " ".join(re.sub(r"[^a-z0-9 ]+", " ", s).split())


def names_of(name: str) -> set[str]:
    """A name as matched against OSM: with and without "Estate" on the end."""
    n = norm(name)
    return {n, n.removesuffix(" estate")} - {""}


def metres_between(a: tuple[float, float], b: tuple[float, float]) -> float:
    """(lat, lng) to (lat, lng), in metres: close enough over a few km in London."""
    return math.hypot((a[0] - b[0]) * M_PER_DEG_LAT, (a[1] - b[1]) * M_PER_DEG_LNG)


@dataclass
class Address:
    """An OSM address point: addr:housenumber and addr:street, on a node or a building."""

    number: str
    street: str
    postcode: str
    lat: float
    lng: float


@dataclass
class Stats:
    added: int = 0
    duplicates: int = 0
    unplaced: int = 0
    names: list[str] = field(default_factory=list)


def read_rows(path: Path) -> list[dict]:
    with path.open(newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


# ---- Barnet: block names to points, from OSM data only ----

NUMBERS = re.compile(r"(\d+)\s*[A-Za-z]?\s*(?:-\s*(\d+)\s*[A-Za-z]?)?")


def split_block(name: str) -> tuple[str, set[int]]:
    """"Addison Way 1-11" → ("Addison Way", {1..11}); "Nant Court 5-15 and 20-41" → both ranges;
    "Foster Court" → ("Foster Court", set())."""
    m = re.match(r"^(.*?[A-Za-z])\s+(\d.*)$", name.strip())
    if not m:
        return name.strip(), set()
    base, tail = m.group(1), m.group(2)
    numbers: set[int] = set()
    for a, b in NUMBERS.findall(tail):
        lo, hi = int(a), int(b or a)
        if hi < lo or hi - lo > 200:
            hi = lo
        numbers.update(range(lo, hi + 1))
    return base, numbers


def road_like(base: str) -> bool:
    return norm(base).split(" ")[-1] in ROAD_WORDS


def sector_of(text: str) -> str:
    """"NW4 2AB" or "postcode sector NW4 2" → "NW4 2"; "" if there's none."""
    m = re.search(r"\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d)(?:[A-Z]{2})?\b", text.upper())
    return f"{m.group(1)} {m.group(2)}" if m else ""


def house_number(s: str) -> int | None:
    m = re.match(r"\s*(\d+)", s)
    return int(m.group(1)) if m else None


def place_block(
    row: dict,
    addresses_by_street: dict[str, list[Address]],
    named: dict[str, list[tuple[float, float, str]]],
) -> tuple[float, float] | None:
    """Where a Barnet block is, from OSM only: its door numbers on the street,
    or an OSM block (or a street) with its name, in its postcode sector. None
    when nothing matches or the matches are more than 100 m from their middle."""
    base, numbers = split_block(row["name"])
    sector = sector_of(row.get("address_or_postcode", ""))
    key = norm(base)
    points: list[tuple[float, float, str]] = []
    for a in addresses_by_street.get(key, []):
        n = house_number(a.number)
        if numbers and n not in numbers:
            continue
        points.append((a.lat, a.lng, a.postcode))
    if not road_like(base):
        points += named.get(key, [])
    if sector:
        points = [p for p in points if not p[2] or sector_of(p[2]) == sector]
    if not points:
        return None
    lat = sum(p[0] for p in points) / len(points)
    lng = sum(p[1] for p in points) / len(points)
    if any(metres_between((lat, lng), (p[0], p[1])) > PLACE_WITHIN_M for p in points):
        return None
    return lat, lng


def block_name(row: dict) -> tuple[str, str]:
    """The name shown, and the council's own as another name: "Addison Way 1-11" →
    ("1-11 Addison Way", "Addison Way 1-11"); "Foster Court 1-6" → ("Foster Court", "Foster Court 1-6")."""
    name = row["name"].strip()
    base, numbers = split_block(name)
    if not numbers:
        return name, ""
    tail = name[len(base):].strip()
    return (f"{tail} {base}", name) if road_like(base) else (base, name)


# ---- Both: into the places list ----

class SameSpot:
    """Names already in the list, and where, to leave out a council name OSM already has."""

    def __init__(self, places):
        self.at: dict[str, list[tuple[float, float]]] = {}
        for p in places:
            for alias in [p[0], *filter(None, p[1].split(";"))]:
                self.add(alias, p[5] / 1e5, p[6] / 1e5)

    def add(self, name: str, lat: float, lng: float):
        for n in names_of(name):
            self.at.setdefault(n, []).append((lat, lng))

    def has(self, name: str, lat: float, lng: float, within_m: float) -> bool:
        return any(
            metres_between((lat, lng), q) <= within_m for n in names_of(name) for q in self.at.get(n, [])
        )


def hackney_places(rows, borough_of, spot: SameSpot, stats: Stats) -> list[tuple]:
    out = []
    for row in rows:
        name = row["name"].strip()
        if not name or not row.get("lat") or not row.get("lon"):
            stats.unplaced += 1
            continue
        lat, lng = float(row["lat"]), float(row["lon"])
        borough = borough_of(lng, lat)
        if borough is None:
            stats.unplaced += 1
            continue
        if spot.has(name, lat, lng, SAME_ESTATE_M):
            stats.duplicates += 1
            continue
        # The council's estates; "Properties" and street names are its smaller groups of homes.
        kind = "Housing estate" if re.search(r"\bestate\b", name, re.I) else "Council housing"
        spot.add(name, lat, lng)
        stats.added += 1
        stats.names.append(name)
        out.append((name, "", kind, "housing", borough, round(lat * 1e5), round(lng * 1e5), ""))
    return out


def barnet_places(rows, addresses: list[Address], named_places, borough_of, spot: SameSpot, stats: Stats) -> list[tuple]:
    by_street: dict[str, list[Address]] = {}
    for a in addresses:
        by_street.setdefault(norm(a.street), []).append(a)
    named: dict[str, list[tuple[float, float, str]]] = {}
    for p in named_places:
        if p[3] != "housing":
            continue
        postcode = sector_of(p[7].split(",")[-1]) if p[7] else ""
        for alias in [p[0], *filter(None, p[1].split(";"))]:
            named.setdefault(norm(alias), []).append((p[5] / 1e5, p[6] / 1e5, postcode))
    out = []
    for row in rows:
        where = place_block(row, by_street, named)
        if where is None:
            stats.unplaced += 1
            continue
        lat, lng = where
        borough = borough_of(lng, lat)
        if borough is None:
            stats.unplaced += 1
            continue
        name, other = block_name(row)
        if spot.has(name, lat, lng, SAME_BLOCK_M) or (other and spot.has(other, lat, lng, SAME_BLOCK_M)):
            stats.duplicates += 1
            continue
        base, numbers = split_block(row["name"])
        postcode = row.get("address_or_postcode", "")
        postcode = postcode if not postcode.lower().startswith("postcode sector") else ""
        address = ", ".join(x for x in (base if road_like(base) else "", postcode) if x)
        spot.add(name, lat, lng)
        stats.added += 1
        stats.names.append(name)
        out.append((name, other, "Block of flats", "housing", borough, round(lat * 1e5), round(lng * 1e5), address))
    return out


def with_extras(places, addresses: list[Address], borough_of, hackney=HACKNEY, barnet=BARNET):
    """The places list with the councils' names added. Returns (places, {source: Stats})."""
    spot = SameSpot(places)
    h, b = Stats(), Stats()
    extra = hackney_places(read_rows(hackney), borough_of, spot, h)
    extra += barnet_places(read_rows(barnet), addresses, places, borough_of, spot, b)
    return sorted([*places, *extra]), {"hackney": h, "barnet": b}
