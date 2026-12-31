import { FORMER_NAMES, ZONE_PLACES } from "./zonePlaces.ts";

export type Color = readonly [red: number, green: number, blue: number];

/** How the header looks at one moment. */
export interface Sky {
  /** The sky overhead, and where it meets the horizon. */
  top: Color;
  bottom: Color;
  /** For what is drawn on the sky. */
  ink: Color;
  sun: Color;
  /** How far each has come up, from 0, below the horizon, to 1. */
  sunUp: number;
  moonUp: number;
}

/** The sky by the height of the sun, in degrees above the horizon. Between two of
 * these it is a mix of both, so it changes as slowly as the real one. */
const SKIES: readonly { height: number; top: Color; bottom: Color; sun: Color }[] = [
  { height: -12, top: [10, 17, 40], bottom: [28, 42, 82], sun: [232, 93, 48] },
  { height: -6, top: [27, 38, 84], bottom: [98, 70, 128], sun: [232, 93, 48] },
  { height: -2, top: [62, 80, 145], bottom: [226, 128, 100], sun: [232, 93, 48] },
  { height: 1, top: [112, 154, 208], bottom: [252, 188, 130], sun: [240, 112, 44] },
  { height: 7, top: [96, 178, 240], bottom: [214, 236, 250], sun: [250, 176, 36] },
  { height: 15, top: [84, 180, 248], bottom: [200, 232, 253], sun: [255, 196, 32] },
];

/** At sunrise and sunset the center of the sun is this far below the horizon: only
 * its top edge shows, and the air bends that into view. */
const SUN_EDGE = -0.833;
const SUN_CLEAR = 6;
/** The moon only takes the place of the sun: it does not follow the real one. */
const MOON_RISE = -2;
const MOON_CLEAR = -8;

const DARK_INK: Color = [16, 28, 42];
const LIGHT_INK: Color = [255, 255, 255];

export function skyAt(now: number, zone: string): Sky {
  return skyFor(sunHeight(now, ...placeOf(zone, now)));
}

export function skyFor(height: number): Sky {
  const above = SKIES.findIndex((sky) => sky.height > height);
  const next = SKIES.at(above)!;
  const last = above > 0 ? SKIES[above - 1]! : next;
  const share = progress(height, last.height, next.height);
  const top = mix(last.top, next.top, share);
  const bottom = mix(last.bottom, next.bottom, share);
  // What is drawn in ink stands halfway up the header.
  const behind = mix(top, bottom, 0.5);
  return {
    top,
    bottom,
    ink: contrast(DARK_INK, behind) > contrast(LIGHT_INK, behind) ? DARK_INK : LIGHT_INK,
    sun: mix(last.sun, next.sun, share),
    sunUp: progress(height, SUN_EDGE, SUN_CLEAR),
    moonUp: progress(height, MOON_RISE, MOON_CLEAR),
  };
}

const DAY_MS = 86_400_000;
/** Noon on January 1, 2000 UTC, which the almanac's formulas count from. */
const J2000 = Date.UTC(2000, 0, 1, 12);

/** The height of the sun's center in degrees, without the bending of the air, by the
 * low precision formulas of the Astronomical Almanac. */
export function sunHeight(now: number, latitude: number, longitude: number): number {
  const days = (now - J2000) / DAY_MS;
  const anomaly = 357.529 + 0.98560028 * days;
  const along = 280.459 + 0.98564736 * days + 1.915 * sin(anomaly) + 0.02 * sin(2 * anomaly);
  const tilt = 23.439 - 0.00000036 * days;
  const ascension = degrees(Math.atan2(cos(tilt) * sin(along), cos(along)));
  const declination = degrees(Math.asin(sin(tilt) * sin(along)));
  const sinceNoon = 280.4606 + 360.98564737 * days + longitude - ascension;
  return degrees(Math.asin(sin(latitude) * sin(declination) + cos(latitude) * cos(declination) * cos(sinceNoon)));
}

export function css(color: Color): string {
  return `rgb(${color.join(" ")})`;
}

/** The contrast ratio of WCAG. */
export function contrast(a: Color, b: Color): number {
  const [one, other] = [luminance(a) + 0.05, luminance(b) + 0.05];
  return Math.max(one, other) / Math.min(one, other);
}

export function mix(from: Color, to: Color, share: number): Color {
  const part = (i: 0 | 1 | 2) => Math.round(from[i] + (to[i] - from[i]) * share);
  return [part(0), part(1), part(2)];
}

/** A zone without a known place, such as UTC, gets the middle latitudes and the
 * longitude that its standard time is made for. */
function placeOf(zone: string, now: number): readonly [latitude: number, longitude: number] {
  const place = ZONE_PLACES[FORMER_NAMES[zone] ?? zone];
  if (place) return place;
  const year = new Date(now).getUTCFullYear();
  try {
    const standard = Math.min(...[0, 6].map((month) => hoursAhead(zone, Date.UTC(year, month, 1))));
    return [40, standard * 15];
  } catch (error) {
    // The service accepts some zones that browsers do not know, such as Factory.
    if (error instanceof RangeError) return [40, 0];
    throw error;
  }
}

function hoursAhead(zone: string, at: number): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" }).formatToParts(at);
  const offset = parts.find(({ type }) => type === "timeZoneName")?.value ?? "";
  // It is "GMT" alone when there is no difference.
  const [, sign, hours, minutes] = /([+-])(\d+):(\d+)/.exec(offset) ?? [];
  return (sign === "-" ? -1 : 1) * (Number(hours ?? 0) + Number(minutes ?? 0) / 60);
}

/** How far a value is on its way from one to another, from 0 to 1. */
function progress(value: number, from: number, to: number): number {
  return from === to ? 0 : Math.min(1, Math.max(0, (value - from) / (to - from)));
}

function luminance([red, green, blue]: Color): number {
  const linear = (part: number) => (part <= 10 ? part / 3294 : ((part / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

function sin(angle: number): number {
  return Math.sin((angle * Math.PI) / 180);
}

function cos(angle: number): number {
  return Math.cos((angle * Math.PI) / 180);
}

function degrees(radians: number): number {
  return (radians * 180) / Math.PI;
}
