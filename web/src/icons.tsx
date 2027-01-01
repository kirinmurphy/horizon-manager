import { css, type Sky } from "./sky.ts";

/** Line drawings on a 24 by 24 grid. */
export const ICONS = {
  up: "M12 19V5.5 M6.5 11 12 5.5 17.5 11",
  down: "M12 5v13.5 M6.5 13 12 18.5 17.5 13",
  close: "M6 6l12 12 M18 6 6 18",
  edit: "M4.5 19.5l1-4L16 5l3 3L8.5 18.5l-4 1Z M13.5 7.5l3 3",
  bin: "M4.5 6.5h15 M9.5 6.5v-2h5v2 M6.5 6.5l1 13h9l1-13 M10.5 10v6 M13.5 10v6",
  note: "M6 3.5h12v17H6v-17Z M9 8.5h6 M9 12h6 M9 15.5h3.5",
  info: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Z M12 11v5.5 M12 7.5v.5",
  cabinet: "M5.5 3.5h13v17h-13v-17Z M5.5 12h13 M10 7.75h4 M10 16.25h4",
  settings:
    "M10.3 3.5h3.4l.5 2.4 1.6.9 2.3-.8 1.7 3-1.8 1.6v1.8l1.8 1.6-1.7 3-2.3-.8-1.6.9-.5 2.4h-3.4l-.5-2.4-1.6-.9-2.3.8-1.7-3L6 12.4v-1.8L4.2 9l1.7-3 2.3.8 1.6-.9.5-2.4Z M12 8.8a2.7 2.7 0 1 0 0 5.4 2.7 2.7 0 0 0 0-5.4Z",
};

export function Icon({ path }: { path: string }) {
  return (
    <svg className="mark" viewBox="0 0 24 24" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

/** The sun or the moon on the line below the header, its horizon. What is not up yet
 * is below the drawing, which cuts it off. */
export function Logo({ sky }: { sky: Sky }) {
  return (
    <svg className="logo" viewBox="0 0 144 72" role="img" aria-label="Horizon">
      {sky.sunUp > 0 && <circle className="sun" cx="72" cy={72 + 72 * (1 - sky.sunUp)} r="72" fill={css(sky.sun)} />}
      {sky.moonUp > 0 && (
        <g className="moon" transform={`translate(72 ${72 + 60 * (1 - sky.moonUp)})`}>
          <circle r="60" />
          <circle className="crater" cx="-24" cy="-26" r="12" />
          <circle className="crater" cx="14" cy="-40" r="7" />
          <circle className="crater" cx="22" cy="-14" r="10" />
        </g>
      )}
    </svg>
  );
}
