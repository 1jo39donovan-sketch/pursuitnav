import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import { newTeamCode, seal } from "../../team/crypto";
import { hexToBytes } from "@noble/hashes/utils.js";
import { newMapKey, openDoors, openMapKey, resealMapKey, sealDoor, sealMapKey } from "../teamDoors";

const random = (n: number) => new Uint8Array(randomBytes(n));
const DOOR = { lat: 51.5353, lng: -0.1008, number: "14", road: "Devonia Road" };

describe("a team's sealed door numbers", () => {
  const [code, next] = [newTeamCode(random), newTeamCode(random)];
  const mapKey = newMapKey(random);

  it("open for the team, and say nothing to the server", () => {
    const sealed = sealMapKey(code, mapKey, random);
    const blob = sealDoor(mapKey, { id: "1", ...DOOR }, random);
    expect(blob.length).toBeLessThan(600);
    expect(blob).not.toContain("Devonia");
    expect(openDoors(openMapKey(code, sealed)!, [{ id: "1", blob }])).toEqual([{ id: "1", ...DOOR }]);
    // Copied onto another number's ID, it's left out.
    expect(openDoors(mapKey, [{ id: "2", blob }])).toEqual([]);
    expect(openMapKey(next, sealed)).toBeNull();
    expect(openDoors(newMapKey(random), [{ id: "1", blob }])).toEqual([]);
  });

  it("carry on under a new team key", () => {
    const moved = resealMapKey(code, next, sealMapKey(code, mapKey, random), random);
    expect(openMapKey(next, moved)).toBe(mapKey);
    expect(openMapKey(code, moved)).toBeNull();
    expect(resealMapKey(next, code, sealMapKey(code, mapKey, random), random)).toBe("");
  });

  it("leave out words, whoever sealed them", () => {
    const bad = (d: object) => seal(hexToBytes(mapKey), { v: 1, ...DOOR, ...d }, random);
    expect(openDoors(mapKey, [{ id: "1", blob: bad({ id: "1", number: "Bob lives here" }) }, { id: "2", blob: bad({ id: "2", lat: "x" }) }])).toEqual([]);
  });
});
