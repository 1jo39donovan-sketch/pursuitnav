"""The councils' estate and block names (extra_places.py). pytest server/places"""

from extract_places import BOUNDARIES, BOROUGHS, BoroughFinder
from extra_places import (
    BARNET,
    HACKNEY,
    Address,
    SameSpot,
    Stats,
    barnet_places,
    block_name,
    hackney_places,
    place_block,
    read_rows,
    sector_of,
    split_block,
    with_extras,
)

FINDER = BoroughFinder(BOUNDARIES)
# In Barnet (Hendon), and in Hackney (Stoke Newington).
BARNET_AT = (51.5836, -0.2266)
HACKNEY_AT = (51.5641, -0.0703)


def row(name, postcode="N11 6QR"):
    return {"name": name, "address_or_postcode": postcode}


def street(name, numbers, lat=BARNET_AT[0], lng=BARNET_AT[1], step=0.0001, postcode="N11 6QR"):
    return [Address(str(n), name, postcode, lat + i * step, lng) for i, n in enumerate(numbers)]


def test_fixtures_are_in_the_right_boroughs():
    assert BOROUGHS[FINDER.index_of(BARNET_AT[1], BARNET_AT[0])] == "Barnet"
    assert BOROUGHS[FINDER.index_of(HACKNEY_AT[1], HACKNEY_AT[0])] == "Hackney"


def test_block_names_split_into_name_and_door_numbers():
    assert split_block("Addison Way 1-11") == ("Addison Way", set(range(1, 12)))
    assert split_block("Booth Road 94-100A") == ("Booth Road", set(range(94, 101)))
    assert split_block("Nant Court 5-15 and 20-41") == ("Nant Court", set(range(5, 16)) | set(range(20, 42)))
    assert split_block("Parkview Road 22") == ("Parkview Road", {22})
    assert split_block("Foster Court") == ("Foster Court", set())


def test_names_read_the_way_crews_say_them():
    assert block_name(row("Addison Way 1-11")) == ("1-11 Addison Way", "Addison Way 1-11")
    assert block_name(row("Melville House 10-18")) == ("Melville House", "Melville House 10-18")
    assert block_name(row("Foster Court")) == ("Foster Court", "")


def test_postcode_sectors():
    assert sector_of("N11 6QR") == "N11 6"
    assert sector_of("postcode sector NW9 6") == "NW9 6"
    assert sector_of("") == ""


def test_a_block_is_placed_from_its_door_numbers_on_the_street():
    by_street = {"addison way": street("Addison Way", range(1, 12))}
    lat, lng = place_block(row("Addison Way 1-11"), by_street, {})
    assert abs(lat - (BARNET_AT[0] + 0.0005)) < 1e-6 and lng == BARNET_AT[1]
    # Only its own numbers count: 13-19 is the next block along.
    by_street["addison way"] += street("Addison Way", range(13, 20), lat=BARNET_AT[0] + 0.01)
    assert abs(place_block(row("Addison Way 1-11"), by_street, {})[0] - (BARNET_AT[0] + 0.0005)) < 1e-6


def test_matches_spread_over_more_than_100_m_are_left_out():
    # 1-11 spread over ~1.2 km: the middle is more than 100 m from the ends.
    by_street = {"addison way": street("Addison Way", range(1, 12), step=0.001)}
    assert place_block(row("Addison Way 1-11"), by_street, {}) is None


def test_a_named_block_is_placed_from_osm_in_its_postcode_sector():
    named = {"foster court": [(BARNET_AT[0], BARNET_AT[1], "NW4 2"), (51.40, -0.30, "KT1 1")]}
    assert place_block(row("Foster Court", "NW4 2AB"), {}, named) == BARNET_AT
    # Two Foster Courts and no postcode to tell them apart: not placed.
    assert place_block(row("Foster Court", ""), {}, named) is None
    # Nothing in OSM: not placed.
    assert place_block(row("Rushgrove Court", "postcode sector NW9 6"), {}, named) is None


def test_hackney_estates_go_in_at_the_councils_point_without_duplicates():
    osm = [("Bemerton Estate", "", "Housing estate", "housing", 18, 5154079, -11886, "")]
    spot = SameSpot(osm)
    rows = [
        {"name": "Test Estate", "lat": str(HACKNEY_AT[0]), "lon": str(HACKNEY_AT[1])},
        {"name": "Test", "lat": str(HACKNEY_AT[0] + 0.001), "lon": str(HACKNEY_AT[1])},  # same estate, ~110 m: a duplicate
        {"name": "Albion Road Properties", "lat": str(HACKNEY_AT[0] + 0.01), "lon": str(HACKNEY_AT[1])},
        {"name": "Broadway Estate", "lat": "", "lon": ""},  # no point: left out
    ]
    stats = Stats()
    out = hackney_places(rows, FINDER.index_of, spot, stats)
    assert [(p[0], p[2], BOROUGHS[p[4]]) for p in out] == [
        ("Test Estate", "Housing estate", "Hackney"),
        ("Albion Road Properties", "Council housing", "Hackney"),
    ]
    assert (stats.added, stats.duplicates, stats.unplaced) == (2, 1, 1)


def test_a_block_osm_already_has_at_the_same_spot_is_not_added_again():
    osm = [("1-11 Addison Way", "", "Block of flats", "housing", 1, round(BARNET_AT[0] * 1e5) + 50, round(BARNET_AT[1] * 1e5), "")]
    stats = Stats()
    out = barnet_places([row("Addison Way 1-11")], street("Addison Way", range(1, 12)), osm, FINDER.index_of, SameSpot(osm), stats)
    assert out == [] and stats.duplicates == 1


def test_the_supplied_files_go_in_with_no_duplicates():
    hackney, barnet = read_rows(HACKNEY), read_rows(BARNET)
    assert len(hackney) == 299 and len(barnet) == 324
    places, stats = with_extras([], street("Addison Way", range(1, 12)), FINDER.index_of)
    assert stats["hackney"].added == 298 and stats["hackney"].unplaced == 1
    assert stats["barnet"].added == 1 and stats["barnet"].unplaced == 323
    assert "1-11 Addison Way" in [p[0] for p in places]
    # Every added name at its own spot: none twice within 100 m.
    seen = SameSpot([])
    for p in places:
        assert not seen.has(p[0], p[5] / 1e5, p[6] / 1e5, 100), p[0]
        seen.add(p[0], p[5] / 1e5, p[6] / 1e5)
    # In the places file's format: every Hackney row in Hackney.
    assert {BOROUGHS[p[4]] for p in places if p[2] != "Block of flats"} == {"Hackney"}
