import { expect, test } from "vitest";
import { contrast, mix, skyAt, skyFor, sunHeight } from "./sky.ts";
import { FORMER_NAMES, ZONE_PLACES } from "./zonePlaces.ts";

const NEW_YORK = "America/New_York";
const MINUTE = 60_000;
const HEIGHTS = Array.from({ length: 1801 }, (_, i) => i / 10 - 90);

// From sunrise-sunset.org.
test.each([
  { rise: "2027-06-21T09:24:59Z", down: "2027-06-22T00:30:39Z" },
  { rise: "2027-12-21T12:16:20Z", down: "2027-12-21T21:31:45Z" },
])("the sun of New York rises at $rise and is down at $down", ({ rise, down }) => {
  const height = (at: string, minutes: number) => sunHeight(Date.parse(at) + minutes * MINUTE, 40.7, -74);
  expect(height(rise, -2)).toBeLessThan(-0.833);
  expect(height(rise, 2)).toBeGreaterThan(-0.833);
  expect(height(down, -2)).toBeGreaterThan(-0.833);
  expect(height(down, 2)).toBeLessThan(-0.833);
});

test("the sun is up by day and the moon by night, where the time zone is", () => {
  const noon = Date.parse("2027-03-03T17:00:00Z");
  const midnight = Date.parse("2027-03-03T05:00:00Z");
  expect(skyAt(noon, NEW_YORK)).toMatchObject({ sunUp: 1, moonUp: 0 });
  expect(skyAt(midnight, NEW_YORK)).toMatchObject({ sunUp: 0, moonUp: 1 });
  expect(skyAt(midnight, "Asia/Tokyo")).toMatchObject({ sunUp: 1, moonUp: 0 });
});

test.each([
  { zone: "UTC", noon: 12 },
  { zone: "US/Eastern", noon: 17 },
  { zone: "Etc/GMT-9", noon: 3 },
])("$zone, which names no place, follows its clock", ({ zone, noon }) => {
  const at = Date.UTC(2027, 2, 3, noon);
  expect(skyAt(at, zone).sunUp).toBe(1);
  expect(skyAt(at + 720 * MINUTE, zone).moonUp).toBe(1);
});

test("every zone that Settings offers has a place", () => {
  const unplaced = Intl.supportedValuesOf("timeZone").filter((zone) => !ZONE_PLACES[FORMER_NAMES[zone] ?? zone]);
  expect(unplaced.filter((zone) => zone !== "UTC")).toEqual([]);
});

test("a former name has the sky of its city", () => {
  // Before sunrise in its winter, when the sun is already high at 40 degrees north.
  const at = Date.parse("2027-06-21T10:00:00Z");
  expect(skyAt(at, "America/Buenos_Aires")).toEqual(skyAt(at, "America/Argentina/Buenos_Aires"));
  expect(skyAt(at, "America/Buenos_Aires").sunUp).toBe(0);
});

test("a zone that the browser does not know still has a sky", () => {
  expect(skyAt(Date.UTC(2027, 2, 3, 12), "Factory").sunUp).toBe(1);
});

test.each([NEW_YORK, "Asia/Singapore"])("the sky of %s never jumps", (zone) => {
  const midnight = Date.UTC(2027, 2, 3);
  let last = skyAt(midnight, zone);
  // The page looks at the clock every 30 seconds.
  for (let step = 1; step <= 2880; step++) {
    const next = skyAt(midnight + (step * MINUTE) / 2, zone);
    for (const part of ["top", "bottom", "sun"] as const) {
      const change = last[part].map((value, i) => Math.abs(value - next[part][i]!));
      expect(Math.max(...change)).toBeLessThanOrEqual(5);
    }
    expect(Math.abs(next.sunUp - last.sunUp)).toBeLessThan(0.03);
    expect(Math.abs(next.moonUp - last.moonUp)).toBeLessThan(0.03);
    last = next;
  }
});

test("the sun and the moon are never up together", () => {
  for (const height of HEIGHTS) {
    const { sunUp, moonUp } = skyFor(height);
    expect(Math.min(sunUp, moonUp), `${height}`).toBe(0);
  }
});

test("the buttons stand out at any time of day", () => {
  for (const height of HEIGHTS) {
    const { top, bottom, ink } = skyFor(height);
    // The drawings on the buttons are in the middle half of the header.
    for (const place of [0.25, 0.5, 0.75]) {
      expect(contrast(ink, mix(top, bottom, place)), `${height}`).toBeGreaterThan(3);
    }
  }
});
