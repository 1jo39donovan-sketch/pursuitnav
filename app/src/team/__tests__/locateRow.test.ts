import { describe, expect, it } from "vitest";

import { locateRow, NO_ANSWER_SHOWN_MS } from "../locateRow";
import type { LocateStatus } from "../signals";

const NOW = 1_800_000_000_000;
const asked = (agoMs: number, answer: object | null = null, noAnswer = false) =>
  ({ request: { at: NOW - agoMs }, answer, noAnswer }) as unknown as LocateStatus;
const describe_ = () => "Holloway Road · just now";

describe("Locate rows (B11, B12, B14, UX27)", () => {
  it("is off while asking, and says how long after 20 s", () => {
    expect(locateRow(asked(5_000), {}, NOW, describe_)).toMatchObject({ text: "Asking…", canLocate: false });
    expect(locateRow(asked(25_000), {}, NOW, describe_)).toMatchObject({ text: "Still asking… 25 s", canLocate: false });
  });

  it("leaves 'Asking…' when the answer comes, and can ask again", () => {
    expect(locateRow(asked(8_000, { at: NOW }), {}, NOW, describe_)).toMatchObject({
      text: "Holloway Road · just now",
      canLocate: true,
      button: "Locate again",
    });
  });

  it("leaves 'Asking…' on timeout, with the button usable, and drops an old 'No answer'", () => {
    expect(locateRow(asked(50_000, null, true), {}, NOW, describe_)).toMatchObject({ tone: "warn", canLocate: true });
    expect(locateRow(asked(NO_ANSWER_SHOWN_MS + 1, null, true), {}, NOW, describe_).text).toBeNull();
  });

  it("offers no Locate for a signed-off colleague", () => {
    expect(locateRow(asked(50_000, null, true), { signedOff: true }, NOW, describe_)).toEqual({
      text: "Signed off",
      tone: "normal",
      canLocate: false,
      button: "Locate",
    });
  });
});
