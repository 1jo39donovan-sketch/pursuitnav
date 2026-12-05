import { describe, expect, it } from "vitest";

import { androidManeuverType, carManeuver, carScreen, type CarInput } from "../carScreen";

const turn = (type: number, instruction = "", streetNames: string[] = []) =>
  ({ type, instruction, streetNames, lengthM: 100, timeS: 10, beginShapeIndex: 0, endShapeIndex: 1 });

const nav = (over: Partial<NonNullable<CarInput["nav"]>> = {}): NonNullable<CarInput["nav"]> => ({
  next: turn(15, "Turn left onto Clapham Road.", ["Clapham Road"]),
  after: null,
  distanceToNextM: 180,
  afterM: null,
  remainingM: 1200,
  remainingS: 240,
  arrived: false,
  nextText: "Turn left onto Clapham Road.",
  afterText: null,
  maneuvers: [{ type: 15 }, { type: 6 }],
  restrictions: null,
  position: null,
  line: [],
  ...over,
});

describe("the car screen (Android Auto now, CarPlay later)", () => {
  it("shows the next turn as the phone does, with its road and UK distance", () => {
    const s = carScreen({ nav: nav(), emers: [], acknowledged: new Set(), now: 0 });
    expect(s.mode).toBe("navigating");
    expect(s.step).toEqual({
      maneuver: { kind: "turn", side: "left", exit: null, android: "TYPE_TURN_NORMAL_LEFT" },
      road: "Clapham Road",
      instruction: "Turn left onto Clapham Road.",
      distanceM: 180,
      distanceText: "200 yards",
    });
    expect(s.arriveAt).toBe(240_000);
    expect(s.badge).toBe("STANDARD");
  });

  it("a blue-light route carries the same badge and restriction markers as the phone", () => {
    const r = [{ lat: 51.48, lng: -0.12 }, { lat: 51.49, lng: -0.11 }];
    const s = carScreen({ nav: nav({ restrictions: r }), emers: [], acknowledged: new Set(), now: 0 });
    expect(s.badge).toBe("BLUE LIGHT · 2");
    expect(s.blueLight).toBe(true);
    expect(s.restrictions).toEqual(r);
  });

  it("an EMER shows until acknowledged here, newest first", () => {
    const emers = [{ emer: { id: "e2", place: { label: "near Clapham Road" } }, who: "TEST-1" }, { emer: { id: "e1" }, who: "CN21E" }];
    const s = carScreen({ nav: null, emers, acknowledged: new Set(), now: 0 });
    expect(s.emer).toEqual({
      id: "e2",
      title: "TEST-1 needs urgent assistance",
      spoken: "Tango Echo Sierra Tango one, needs urgent assistance.",
      place: "near Clapham Road",
      acknowledged: false,
    });
    expect(carScreen({ nav: null, emers, acknowledged: new Set(["e2"]), now: 0 }).emer!.id).toBe("e1");
    expect(carScreen({ nav: null, emers, acknowledged: new Set(["e1", "e2"]), now: 0 }).emer).toBeNull();
  });

  it("arrival says which side", () => {
    const s = carScreen({ nav: nav({ arrived: true }), emers: [], acknowledged: new Set(), now: 5 });
    expect(s.mode).toBe("arrived");
    expect(s.step!.instruction).toBe("Arrived: on the left");
  });

  it("not navigating: idle, with the map only", () => {
    expect(carScreen({ nav: null, emers: [], acknowledged: new Set(), now: 0 }).mode).toBe("idle");
  });
});

describe("manoeuvres as the Car App Library names them", () => {
  it("maps every turn the routing engine gives", () => {
    expect(androidManeuverType(carManeuver(turn(15)))).toBe("TYPE_TURN_NORMAL_LEFT");
    expect(androidManeuverType(carManeuver(turn(9)))).toBe("TYPE_TURN_SLIGHT_RIGHT");
    expect(androidManeuverType(carManeuver(turn(11)))).toBe("TYPE_TURN_SHARP_RIGHT");
    expect(androidManeuverType(carManeuver(turn(13)))).toBe("TYPE_U_TURN_LEFT");
    expect(androidManeuverType(carManeuver(turn(24)))).toBe("TYPE_KEEP_LEFT");
    expect(androidManeuverType(carManeuver(turn(20)))).toBe("TYPE_OFF_RAMP_NORMAL_RIGHT");
    expect(androidManeuverType(carManeuver(turn(6)))).toBe("TYPE_DESTINATION_LEFT");
    expect(androidManeuverType(carManeuver(turn(28)))).toBe("TYPE_UNKNOWN");
  });

  it("UK roundabouts go clockwise, with the exit number", () => {
    const m = carManeuver(turn(26, "Enter the roundabout and take the 2nd exit onto A3."));
    expect(m).toEqual({ kind: "roundabout", side: null, exit: 2 });
    expect(androidManeuverType(m)).toBe("TYPE_ROUNDABOUT_ENTER_AND_EXIT_CW");
    expect(androidManeuverType(carManeuver(turn(26, "Enter the roundabout.")))).toBe("TYPE_ROUNDABOUT_ENTER_CW");
  });
});
