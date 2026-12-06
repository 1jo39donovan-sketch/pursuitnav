"""Runs the extractor on a tiny synthetic OSM file. pytest server/places"""

import gzip

import osmium
import pytest

import extract_places

# Around Highbury Corner, Islington.
LAT, LNG = 51.5466, -0.1035
D = 0.0004  # ~40 m
# Hendon, in Barnet.
BARNET_LAT, BARNET_LNG = 51.5836, -0.2266


def write_fixture(path):
    w = osmium.SimpleWriter(str(path), overwrite=True)
    nid = iter(range(1, 1000))

    def node(lat, lng, **tags):
        i = next(nid)
        w.add_node(osmium.osm.mutable.Node(id=i, location=(lng, lat), version=1, tags=tags))
        return i

    def closed_way(wid, lat, lng, **tags):
        ids = [node(lat, lng), node(lat + D, lng), node(lat + D, lng + D), node(lat, lng + D)]
        w.add_way(osmium.osm.mutable.Way(id=wid, nodes=ids + ids[:1], version=1, tags=tags))
        return wid

    node(LAT, LNG, amenity="cafe", name="Coffee Corner", **{"addr:housenumber": "12", "addr:street": "Holloway Road", "addr:postcode": "N7 8LA"})
    node(LAT, LNG + D, shop="convenience", name="Nag's Head Food & Wine", brand="Costcutter")
    node(LAT, LNG + 2 * D, shop="convenience")  # no name: left out
    node(LAT, LNG + 3 * D, amenity="bench", name="Memorial bench")  # clutter: left out
    node(52.2, -0.5, amenity="cafe", name="Somewhere Else Cafe")  # outside London
    node(LAT, LNG + 4 * D, shop="tattoo", name="Ink|Well")
    node(LAT + D, LNG + 5 * D, emergency="emergency_ward_entrance")  # unnamed, but kept: crews need it
    # Two branches of a chain ~1 km apart: both stay.
    node(LAT - 10 * D, LNG, amenity="cafe", name="Costa")
    node(LAT - 32 * D, LNG, amenity="cafe", name="Costa")  # unlisted shop type, pipe in name
    closed_way(1, LAT + 2 * D, LNG, leisure="park", name="Highbury Fields")
    closed_way(2, LAT + 4 * D, LNG, building="apartments", name="Smith House")
    closed_way(3, LAT + 6 * D, LNG, building="yes", name="Birchmore House")  # building=yes: a named block
    # A station drawn twice: node and area. Keep one.
    node(LAT - 2 * D, LNG, railway="station", name="Highbury & Islington")
    closed_way(4, LAT - 2 * D, LNG, public_transport="station", name="Highbury & Islington")
    # School as a multipolygon relation.
    ids = [node(LAT + 8 * D, LNG), node(LAT + 9 * D, LNG), node(LAT + 9 * D, LNG + D), node(LAT + 8 * D, LNG + D)]
    w.add_way(osmium.osm.mutable.Way(id=5, nodes=ids + ids[:1], version=1, tags={}))
    w.add_relation(osmium.osm.mutable.Relation(
        id=1, members=[("w", 5, "outer")], version=1,
        tags={"type": "multipolygon", "amenity": "school", "name": "Highbury Grove School"},
    ))
    # Holloway Road running east-west 20 m south of a Costa that has no address,
    # and a footpath nearer still that isn't a road a shop fronts.
    road = [node(LAT - 60 * D - 0.00018, LNG - 5 * D), node(LAT - 60 * D - 0.00018, LNG + 5 * D)]
    w.add_way(osmium.osm.mutable.Way(id=6, nodes=road, version=1, tags={"highway": "primary", "name": "Holloway Road"}))
    path = [node(LAT - 60 * D + 0.00005, LNG - D), node(LAT - 60 * D + 0.00005, LNG + D)]
    w.add_way(osmium.osm.mutable.Way(id=7, nodes=path, version=1, tags={"highway": "footway", "name": "Back Path"}))
    node(LAT - 60 * D, LNG, amenity="cafe", name="Costa Holloway", **{"addr:postcode": "N7 6PA"})
    node(LAT - 90 * D, LNG, amenity="cafe", name="Far Cafe")  # 1 km from any road here: no street
    # Named only in its address, as many council blocks are.
    closed_way(8, LAT + 12 * D, LNG, building="residential", **{"addr:housename": "Quadrant House", "addr:street": "Highbury Quadrant"})
    closed_way(9, LAT + 14 * D, LNG, building="roof", name="Esso canopy")  # a roof: left out
    # Barnet: unnamed houses with OSM addresses, 1-11 Addison Way, which place
    # the council's "Addison Way 1-11" (extra_places.py). One is a node.
    for i, n in enumerate(range(1, 11)):
        closed_way(100 + i, BARNET_LAT + i * 0.00005, BARNET_LNG, building="house",
                   **{"addr:housenumber": str(n), "addr:street": "Addison Way", "addr:postcode": "N11 6QR"})
    node(BARNET_LAT + 0.0005, BARNET_LNG, **{"addr:housenumber": "11", "addr:street": "Addison Way"})
    w.close()


@pytest.fixture(scope="module")
def rows(tmp_path_factory):
    d = tmp_path_factory.mktemp("osm")
    write_fixture(d / "fixture.osm.pbf")
    out = d / "places.txt.gz"
    extract_places.main(str(d / "fixture.osm.pbf"), str(out))
    with gzip.open(out, "rt", encoding="utf-8") as f:
        lines = f.read().splitlines()
    assert lines[0].startswith("#blueroute-places v1 ")
    return [l.split("|") for l in lines[1:]]


@pytest.fixture(scope="module")
def places(rows):
    return {r[0]: r for r in rows}


def test_named_places_with_types_and_groups(places):
    assert places["Coffee Corner"][2:4] == ["Coffee shop", "food"]
    assert places["Nag's Head Food & Wine"][2:4] == ["Corner shop", "shop"]
    assert places["Highbury Fields"][2:4] == ["Park", "leisure"]
    assert places["Smith House"][2:4] == ["Block of flats", "housing"]
    assert places["Highbury Grove School"][2:4] == ["School", "education"]


def test_named_blocks_from_building_yes_and_house_names(places):
    assert places["Birchmore House"][2:4] == ["Building", "housing"]
    assert places["Quadrant House"][2:4] == ["Block of flats", "housing"]
    assert places["Quadrant House"][7].startswith("Highbury Quadrant")


def test_borough_and_point(places):
    row = places["Coffee Corner"]
    assert extract_places.BOROUGHS[int(row[4])] == "Islington"
    assert int(row[5]) == round(LAT * 1e5) and int(row[6]) == round(LNG * 1e5)


def test_area_point_is_inside_the_area(places):
    lat, lng = int(places["Highbury Fields"][5]) / 1e5, int(places["Highbury Fields"][6]) / 1e5
    assert LAT + 2 * D <= lat <= LAT + 3 * D and LNG <= lng <= LNG + D


def test_a_place_without_a_street_gets_the_road_it_fronts(places):
    assert places["Costa Holloway"][7] == "Holloway Road, N7 6PA"
    assert places["Far Cafe"][7] == ""
    # A street from OSM itself is kept.
    assert places["Coffee Corner"][7] == "12 Holloway Road, N7 8LA"


def test_address_and_other_names(places):
    assert places["Coffee Corner"][7] == "12 Holloway Road, N7 8LA"
    assert places["Nag's Head Food & Wine"][1] == "Costcutter"


def test_unlisted_types_are_named_from_the_tag(places):
    assert places["Ink/Well"][2:4] == ["Tattoo", "shop"]


def test_leaves_out_clutter_unnamed_and_outside_london(places):
    for name in ("Memorial bench", "Somewhere Else Cafe", "Esso canopy"):
        assert name not in places
    assert "" not in places


def test_station_drawn_twice_appears_once(rows):
    assert sum(1 for r in rows if r[0] == "Highbury & Islington") == 1


def test_separate_branches_both_stay(rows):
    assert sum(1 for r in rows if r[0] == "Costa") == 2


def test_hospitals_that_take_emergencies_are_marked():
    from categories import classify

    assert classify({"amenity": "hospital", "emergency": "yes"}) == ("Hospital with A&E", "health")
    assert classify({"amenity": "hospital", "emergency": "no"}) == ("Hospital", "health")
    assert classify({"emergency": "emergency_ward_entrance"}) == ("A&E entrance", "health")


def test_a_mental_health_unit_is_not_an_ae():
    from categories import classify

    assert classify({"amenity": "hospital", "emergency": "yes", "name": "Highgate Mental Health Centre"}) != ("Hospital with A&E", "health")
    assert classify({"amenity": "hospital", "emergency": "yes", "healthcare:speciality": "psychiatry", "name": "X"}) != ("Hospital with A&E", "health")
    assert classify({"amenity": "hospital", "emergency": "yes", "name": "Whittington Hospital"}) == ("Hospital with A&E", "health")


def test_an_unnamed_ae_entrance_is_kept(places):
    assert places["A&E entrance"][2] == "A&E entrance"


def test_area_list_matches_the_app():
    # The app reads area numbers from these files, so both lists must agree, in order.
    import re
    from pathlib import Path

    app = (Path(__file__).parents[2] / "app/src/search/boroughs.ts").read_text()
    names = []
    for block in ("LONDON_BOROUGHS", "KENT_DISTRICTS", "ESSEX_DISTRICTS"):
        body = app.split(f"export const {block} = [", 1)[1].split("]", 1)[0]
        names += re.findall(r'"([^"]+)"', body)
    assert names == extract_places.BOROUGHS


def test_kent_districts_and_medway_are_found():
    finder = extract_places.BoroughFinder(extract_places.BOUNDARIES)
    at = lambda lng, lat: extract_places.BOROUGHS[finder.index_of(lng, lat)]
    assert at(1.0828, 51.2798) == "Canterbury"
    assert at(0.5054, 51.3887) == "Medway"
    assert at(-0.1035, 51.5466) == "Islington"
    assert at(0.9025, 51.8892) == "Colchester"
    assert at(0.7105, 51.5376) == "Southend-on-Sea"
    assert finder.index_of(0.27, 51.0) is None  # East Sussex


def test_towns_and_villages_are_areas():
    from categories import classify
    assert classify({"place": "town", "name": "Gravesend"}) == ("Town", "area")
    assert classify({"place": "village", "name": "Lenham"}) == ("Village", "area")
    assert classify({"place": "city", "name": "Chelmsford"}) == ("City", "area")
    assert classify({"place": "hamlet", "name": "Somewhere"}) is None


def test_only_home_like_named_buildings_are_blocks():
    from categories import classify
    assert classify({"building": "yes", "name": "Squires Court"}) == ("Building", "housing")
    assert classify({"building": "yes", "name": "Block A"}) == ("Building", "housing")
    assert classify({"building": "house", "name": "Rose Cottage"}) == ("Building", "housing")
    # Offices, sheds and stations aren't blocks (17 Nov map check: "Google", station buildings).
    assert classify({"building": "yes", "name": "Google"}) is None
    assert classify({"building": "yes", "name": "The Granary"}) is None
    assert classify({"building": "yes", "name": "London King's Cross Railway Station"}) is None
    assert classify({"building": "office", "name": "Legacy Tower"}) is None


def test_council_blocks_are_placed_from_osm_addresses(places):
    row = places["1-11 Addison Way"]
    assert row[1] == "Addison Way 1-11"
    assert row[2:4] == ["Block of flats", "housing"]
    assert extract_places.BOROUGHS[int(row[4])] == "Barnet"
    assert abs(int(row[5]) / 1e5 - (BARNET_LAT + 0.00025)) < 0.0002
    assert row[7] == "Addison Way, N11 6QR"


def test_council_estates_are_added(places):
    row = places["Abersham Road Estate"]
    assert row[2:4] == ["Housing estate", "housing"]
    assert extract_places.BOROUGHS[int(row[4])] == "Hackney"
