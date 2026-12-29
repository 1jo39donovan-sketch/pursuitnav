import { describe, expect, it } from "vitest";

import { mapInSlices, readLinesInSlices } from "../chunked";
import {
  parsePostcodes,
  parsePostcodesInSlices,
  parseRoads,
  parseRoadsInSlices,
  parseServerRoads,
  parseServerRoadsInSlices,
} from "../data";
import { SearchIndex } from "../engine";
import { parsePlacesFile, parsePlacesFileInSlices } from "../places";

describe("loading in slices gives exactly the same data", () => {
  it("reads lines, skipping blanks and what the reader drops", async () => {
    expect(await readLinesInSlices("a\n\nb\nskip\nc", (l) => (l === "skip" ? null : l))).toEqual(["a", "b", "c"]);
    expect(await readLinesInSlices("#header\nx\ny", (l) => l, 8)).toEqual(["x", "y"]);
    expect(await mapInSlices([1, 2, 3], (n, i) => n * 10 + i)).toEqual([10, 21, 32]);
  });

  it("roads, postcodes and places match the one-go parsers", async () => {
    const roads = "Holloway Road|0|N7 N19|5155000|-11500\nClapham Road|1|SW9|5147000|-12000\n";
    const postcodes = "N7 8LA|0|5154600|-11700\nSW9 9AA|1|5147100|-12100\n";
    const places =
      "#blueroute-places v1 2026-11-29\nHighbury & Islington||Station|transport|0|5154600|-10500|\nBad line\nCafe|Caff;Café|Coffee shop|food|0|5155000|-11000|1 Holloway Road\n";
    expect(await parseRoadsInSlices(roads)).toEqual(parseRoads(roads));
    expect(await parsePostcodesInSlices(postcodes)).toEqual(parsePostcodes(postcodes));
    expect(await parsePlacesFileInSlices(places)).toEqual(parsePlacesFile(places));
    await expect(parsePlacesFileInSlices("not a places file")).rejects.toThrow();
    const server = "#blueroute-roads v1 2026-11-29\nMutton Place|0|5154500|-14800\nUnknown|999|5154500|-14800\n";
    expect(await parseServerRoadsInSlices(server)).toEqual(parseServerRoads(server));
    const one = new SearchIndex(parseRoads(roads), parsePostcodes(postcodes));
    const two = new SearchIndex(parseRoads(roads), parsePostcodes(postcodes));
    expect(await two.addRoadsInSlices(parseServerRoads(server))).toBe(one.addRoads(parseServerRoads(server)));
    expect(two.findRoad("Mutton Place", parseServerRoads(server)[0]!.borough)).toEqual(
      one.findRoad("Mutton Place", parseServerRoads(server)[0]!.borough),
    );
    // The index built in slices answers like the one built at once.
    const a = new SearchIndex(parseRoads(roads), parsePostcodes(postcodes));
    const b = await SearchIndex.build(parseRoads(roads), parsePostcodes(postcodes));
    expect(b.postcode("N78LA")).toEqual(a.postcode("N78LA"));
    const holloway = parseRoads(roads)[0]!;
    expect(b.findRoad("Holloway Road", holloway.borough)).toEqual(a.findRoad("Holloway Road", holloway.borough));
    expect(b.findRoad("Holloway Road", holloway.borough)).toBeDefined();
  });
});
