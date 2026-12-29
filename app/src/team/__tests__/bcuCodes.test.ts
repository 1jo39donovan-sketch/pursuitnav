import { describe, expect, it } from "vitest";

import { spokenCallsign } from "../../navigation/callsign";
import { BCUS } from "../../search/boroughGroups";
import { BCU_CODES } from "../bcuCodes";

const NATO: Record<string, string> = {
  A: "Alpha", C: "Charlie", E: "Echo", N: "November", S: "Sierra", W: "Whiskey",
};
const SHIFT: Record<string, string> = { E: "Earlies", L: "Lates", N: "Nights" };

describe("all 12 Met BCUs (5 Dec 2026)", () => {
  it("has exactly the Met's 12 codes, with no City of London", () => {
    expect([...BCU_CODES].sort()).toEqual(["AS", "AW", "CE", "CN", "EA", "NA", "NE", "NW", "SE", "SN", "SW", "WA"]);
  });

  it("groups each BCU's boroughs as the Met does", () => {
    const by = Object.fromEntries(BCUS.map((b) => [b.code, [...b.boroughs].sort()]));
    expect(by).toEqual({
      AS: ["Lambeth", "Southwark"],
      AW: ["Hammersmith and Fulham", "Kensington and Chelsea", "Westminster"],
      CE: ["Hackney", "Tower Hamlets"],
      CN: ["Camden", "Islington"],
      EA: ["Barking and Dagenham", "Havering", "Redbridge"],
      NA: ["Enfield", "Haringey"],
      NE: ["Newham", "Waltham Forest"],
      NW: ["Barnet", "Brent", "Harrow"],
      SE: ["Bexley", "Greenwich", "Lewisham"],
      SN: ["Bromley", "Croydon", "Sutton"],
      SW: ["Kingston upon Thames", "Merton", "Richmond upon Thames", "Wandsworth"],
      WA: ["Ealing", "Hillingdon", "Hounslow"],
    });
  });

  it("reads every code's E, L and N callsigns with the shift word", () => {
    for (const code of BCU_CODES)
      for (const s of ["E", "L", "N"]) {
        const letters = code.split("").map((c) => NATO[c] ?? c);
        expect(spokenCallsign(`${code}21${s}`), `${code}21${s}`).toBe(`${letters.join(" ")} two one ${SHIFT[s]}`);
      }
  });

  it("codes that end in E themselves are read as letters, not as a shift", () => {
    expect(spokenCallsign("SE21L")).toBe("Sierra Echo two one Lates");
    expect(spokenCallsign("CE5")).toBe("Charlie Echo five");
    expect(spokenCallsign("NE5")).toBe("November Echo five");
    expect(spokenCallsign("SE21E")).toBe("Sierra Echo two one Earlies");
  });

  it("other prefixes stay letters only", () => {
    expect(spokenCallsign("XY21E")).toBe("X-ray Yankee two one Echo");
    expect(spokenCallsign("F25N")).toBe("Foxtrot two five November");
    expect(spokenCallsign("TEST-1")).toBe("Tango Echo Sierra Tango one");
    // Not exactly two letters, digits, one suffix.
    expect(spokenCallsign("SEN21L")).toBe("Sierra Echo November two one Lima");
    expect(spokenCallsign("SE21")).toBe("Sierra Echo two one");
    expect(spokenCallsign("SE21LL")).toBe("Sierra Echo two one Lima Lima");
  });
});
