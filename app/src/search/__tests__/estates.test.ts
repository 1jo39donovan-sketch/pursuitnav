// Estate and block names, shown and found (PM, 6 Dec 2026), with real rows
// from the places build of 29 Nov 2026 (server/places/extract_places.py).
// Borough indexes: 5 Camden, 11 Hackney, 18 Islington, 19 Kensington and
// Chelsea, 25 Redbridge, 27 Southwark, 29 Tower Hamlets, 31 Wandsworth.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { LONDON_BOROUGHS, type Borough } from "../boroughs";
import { parsePostcodes, parseRoads } from "../data";
import { boroughSuffix, isEstateLabel, SearchIndex } from "../engine";
import { STARTER_ESTATES, starterEstatePlaces } from "../estates";
import { parseQuery } from "../parse";
import { parsePlacesFile } from "../places";
import { fuzzyScore } from "../text";

const SAMPLE = `#blueroute-places v1 2026-11-29 20
1-48 George Downing Estate||Block of flats|housing|11|5156434|-7088|Cazenove Road
58-66 George Downing Estate||Block of flats|housing|11|5156412|-7031|
Block 67, George Downing Estate|67 George Downing Estate|Block of flats|housing|11|5156380|-7042|Cazenove Road, N16 6BQ
Andover Estate||Housing estate|housing|18|5156338|-11439|Briset Way
Aylesbury Estate||Neighbourhood|area|27|5148533|-8608|Beaconsfield Road
Bemerton Children's Centre||Nursery|education|18|5154066|-11776|Carnoustie Drive
Bemerton Estate||Housing estate|housing|18|5154079|-11886|
Coatbridge House||Block of flats|housing|18|5154066|-11788|1-90 Carnoustie Drive, N1 0DX
Broadfield|1 to 32 Broadfield|Block of flats|housing|5|5154693|-18359|Broadhurst Gardens, NW6 3BP
Broadhill Estate||Estate agent|services|25|5157696|4548|2 Roding Lane South
Orchard Estate|Broadmead Estate|Housing estate|housing|25|5160109|3847|Bramley Close
Denton Estate||Housing estate|housing|5|5154528|-15079|Belmont Street
Kingsmead Estate||Housing estate|housing|11|5155212|-3353|
Oremi Centre|Trellick Tower|Social centre|other|19|5152375|-20551|Golborne Road
The Treverton Estate||Housing estate|housing|19|5152315|-21497|Treverton Street
Trellick Tower||Block of flats|housing|19|5152362|-20541|Golborne Road, W10 5PD
Winfield House||Block of flats|housing|31|5147322|-17476|Vicarage Crescent
Wingfield House||Block of flats|housing|29|5152728|-7451|Virginia Road, E2 7LZ
Aylesbury Estate||Housing estate|housing|27|5148540|-8610|
Hackney Police Station||Police station|emergency|11|5154600|-5500|
`;

const dataDir = join(__dirname, "..", "..", "..", "assets", "data");
let index: SearchIndex;
const LONDON = new Set<Borough>(LONDON_BOROUGHS);
const top = (q: string) => index.search(q, LONDON).inArea[0];

beforeAll(async () => {
  index = new SearchIndex(
    parseRoads(readFileSync(join(dataDir, "roads.dat"), "utf8")),
    parsePostcodes(readFileSync(join(dataDir, "postcodes.dat"), "utf8")),
  );
  await index.setPointsOfInterest(parsePlacesFile(SAMPLE).places);
  index.setPlaces(starterEstatePlaces(index));
});

describe("the PM's test searches: the right place first", () => {
  it.each([
    ["Bemerton Estate", "Bemerton Estate", "Islington"],
    ["Coatbridge House Bemerton", "Coatbridge House", "Islington"],
    ["Bedminton Estate", "Bemerton Estate", "Islington"],
    ["58-66 George Downing Estate", "58-66 George Downing Estate", "Hackney"],
    ["Trellick Tower", "Trellick Tower", "Kensington and Chelsea"],
    ["Broadfield Estate", "Broadfield", "Camden"],
    ["Wingfield House", "Wingfield House", "Tower Hamlets"],
  ])("%s", (q, label, borough) => {
    expect(top(q)).toMatchObject({ label, borough });
  });
});

describe("names that start with a number (fix 2)", () => {
  it("keeps the number with a name that isn't a road", () => {
    expect(parseQuery("58-66 George Downing Estate")).toMatchObject({
      number: "58-66",
      numberedName: "58-66 George Downing Estate",
    });
  });
  it("still reads a number on a road as a house number", () => {
    const q = parseQuery("54 Caledonian Road");
    expect(q.number).toBe("54");
    expect(q.numberedName).toBeUndefined();
  });
});

describe("X Estate with no estate called X (fix 3)", () => {
  it("falls back to a block named exactly X", () => {
    expect(top("Broadfield Estate")).toMatchObject({ label: "Broadfield", placeType: "Block of flats" });
  });
  it("puts an exact estate before partial ones", () => {
    const r = index.search("Denton Estate", LONDON).inArea;
    expect(r[0]).toMatchObject({ label: "Denton Estate" });
  });
  it("prefers a real estate over a block of the same name", () => {
    expect(top("Bemerton Estate")?.placeType).toBe("Housing estate");
  });
});

describe("no commas (fix 4)", () => {
  it("block then estate", () => {
    expect(top("Coatbridge House Bemerton")).toMatchObject({ label: "Coatbridge House" });
    expect(top("Coatbridge House, Bemerton Estate")).toMatchObject({ label: "Coatbridge House" });
  });
  it("estate then borough", () => {
    expect(top("Bemerton Estate Islington")).toMatchObject({ label: "Bemerton Estate", borough: "Islington" });
    expect(boroughSuffix("Bemerton Estate Islington")).toEqual({ borough: "Islington", rest: "Bemerton Estate" });
    expect(boroughSuffix("Kensington and Chelsea")).toBeNull();
  });
  it("leaves a road ending in a borough's name alone when it matches", () => {
    expect(top("Upper Street")).toMatchObject({ label: "Upper Street", kind: "road" });
    expect(top("Upper Street Islington")).toMatchObject({ label: "Upper Street", kind: "road" });
  });
});

describe("misspelt early in the name (fix 5)", () => {
  it("finds the estate with the first letters wrong", () => {
    expect(top("Vemerton Estate")).toMatchObject({ label: "Bemerton Estate" });
    expect(top("Emerton Estate")).toMatchObject({ label: "Bemerton Estate" });
  });
  it("scores below any ordinary match", () => {
    expect(fuzzyScore("bemerton estate", "vemerton")).toBeGreaterThan(0);
    expect(fuzzyScore("bemerton estate", "vemerton")).toBeLessThan(50);
    expect(fuzzyScore("bemerton estate", "zzz")).toBe(0);
  });
});

describe("starter estates (fix 6)", () => {
  it("each is at OpenStreetMap's point", () => {
    expect(STARTER_ESTATES).toHaveLength(19);
    for (const e of STARTER_ESTATES) {
      expect(e.lat).toBeGreaterThan(51.4);
      expect(e.lat).toBeLessThan(51.6);
    }
  });
  it("is left out once the places file has the estate, so none is listed twice", () => {
    const names = starterEstatePlaces(index).map((p) => p.name);
    for (const n of ["Bemerton Estate", "Andover Estate", "Aylesbury Estate", "Kingsmead Estate"]) expect(names).not.toContain(n);
    expect(names).toContain("Ocean Estate");
    expect(index.search("Bemerton Estate", LONDON).inArea.filter((r) => r.label === "Bemerton Estate")).toHaveLength(1);
  });
});

describe("map labels (fix 1)", () => {
  it("labels an estate mapped only as a neighbourhood, once", () => {
    const labels = index.allHousing().filter((p) => p.name === "Aylesbury Estate");
    expect(labels).toHaveLength(1);
    expect(isEstateLabel(labels[0]!)).toBe(true);
  });
  it("marks estates for the estate layer, not blocks", () => {
    const all = index.allHousing();
    const estate = (n: string) => isEstateLabel(all.find((p) => p.name === n)!);
    expect(estate("Bemerton Estate")).toBe(true);
    expect(estate("Coatbridge House")).toBe(false);
    expect(all.some((p) => p.name === "Hackney Police Station")).toBe(false);
  });
});
