import osmium

from practical_speeds import main
from timed_closures import timed_closure, turn_for_cars


def closure(**tags):
    out = timed_closure({"highway": "primary", **{k.replace("__", ":"): v for k, v in tags.items()}})
    return out and out.get("motor_vehicle:conditional")


def test_private_hours_are_hours_cars_are_kept_out():
    # Mare Street, Hackney
    assert closure(motor_vehicle__conditional="private @ (07:00-19:00)", bus="yes") == "no @ (07:00-19:00)"


def test_a_rule_for_all_vehicles_is_one_for_cars():
    # Cornhill
    out = timed_closure({"highway": "tertiary", "bus": "yes", "vehicle:conditional": "no @ (Mo-Fr 07:00-19:00)"})
    assert out == {"highway": "tertiary", "bus": "yes", "motor_vehicle:conditional": "no @ (Mo-Fr 07:00-19:00)"}


def test_exceptions_for_others_are_dropped():
    # Vanbrugh Park, Greenwich: the days go with both spells
    assert closure(motor_vehicle__conditional="no @ (Mo-Fr 07:00-10:00;15:00-19:00); yes @ permit") == "no @ (Mo-Fr 07:00-10:00,15:00-19:00)"
    # Bacon Street, Glenarm Road
    assert closure(motor_vehicle__conditional="private @ (Su 08:00-14:00); delivery @ (Su 08:00-09:00)") == "no @ (Su 08:00-14:00)"
    assert closure(vehicle__conditional="no @ (Su 06:00-20:00); permit @ (Su 06:00-10:00,17:00-20:00)") == "no @ (Su 06:00-20:00; Su 06:00-10:00,17:00-20:00)"


def test_a_missing_colon_is_mended():
    assert closure(motor_vehicle__conditional="permit @ (Mo-Fr 08:15-0915,14:45-15:30)") == "no @ (Mo-Fr 08:15-09:15,14:45-15:30)"


def test_leaves_what_valhalla_reads_already():
    assert closure(motor_vehicle__conditional="no @ (We-Sa 06:00-19:00; Th off)") is None
    assert closure(motor_vehicle__conditional="permit @ (Mo-Fr 08:00-09:00,15:00-15:45)") is None
    assert closure(motor_vehicle="no", motor_vehicle__conditional="yes @ (19:00-10:00)") is None
    assert closure(motor_vehicle__conditional="destination @ (Mo-Su 20:00-04:00)") is None


def test_hours_on_a_shut_road_are_when_it_opens():
    # George Street
    assert closure(motor_vehicle="no", motor_vehicle__conditional="delivery @ (18:00-10:00); permit @ (18:00-10:00)") is None


def test_leaves_what_it_does_not_understand():
    assert closure(motor_vehicle__conditional="no @ (2025 Jan 17 21:00-00:00)") is None  # over, but would come round each year
    assert closure(vehicle__conditional="no @ (2025 Apr 09-2025 Apr 22)") is None
    assert closure(motor_vehicle__conditional="no @ (08:00 - sunset)") is None
    assert closure(motor_vehicle__conditional="no @ (weight>7.5)") is None
    assert timed_closure({"motor_vehicle:conditional": "private @ (07:00-19:00)"}) is None  # not a road


def test_a_plain_rule_for_cars_wins_over_a_timed_one_for_all_vehicles():
    assert closure(motor_vehicle="yes", vehicle__conditional="no @ (Mo-Fr 07:00-19:00)") is None


def test_a_bicycle_copy_of_a_turn_ban_is_dropped():
    tags = {"type": "restriction", "restriction": "no_right_turn", "restriction:bicycle": "no_right_turn"}
    assert turn_for_cars(tags) == {"type": "restriction", "restriction": "no_right_turn"}
    assert turn_for_cars({"type": "restriction", "restriction:bicycle": "no_right_turn"}) is None


def test_written_into_the_map_with_or_without_a_speed_limit(tmp_path):
    src, dst = tmp_path / "in.osm.pbf", tmp_path / "out.osm.pbf"
    w = osmium.SimpleWriter(str(src), overwrite=True)
    for i in (1, 2):
        w.add_node(osmium.osm.mutable.Node(id=i, location=(i / 1000, 51.5), version=1))
    timed = {"highway": "primary", "vehicle:conditional": "no @ (07:00-19:00)"}
    w.add_way(osmium.osm.mutable.Way(id=10, nodes=[1, 2], tags=timed, version=1))
    w.add_way(osmium.osm.mutable.Way(id=11, nodes=[1, 2], tags={**timed, "maxspeed": "20 mph"}, version=1))
    turn = {"type": "restriction", "restriction": "no_left_turn", "restriction:bicycle": "no_left_turn"}
    members = [("w", 10, "from"), ("n", 2, "via"), ("w", 11, "to")]
    w.add_relation(osmium.osm.mutable.Relation(id=20, members=members, tags=turn, version=1))
    w.close()
    main(str(src), str(dst))
    ways, rels = {}, []
    for o in osmium.FileProcessor(str(dst)):
        if o.is_way():
            ways[o.id] = dict((t.k, t.v) for t in o.tags)
        elif o.is_relation():
            rels.append((dict((t.k, t.v) for t in o.tags), len(o.members)))
    assert ways[10] == {"highway": "primary", "motor_vehicle:conditional": "no @ (07:00-19:00)"}
    assert ways[11]["motor_vehicle:conditional"] == "no @ (07:00-19:00)" and ways[11]["maxspeed:practical"] == "18 mph"
    assert rels == [({"type": "restriction", "restriction": "no_left_turn"}, 3)]
