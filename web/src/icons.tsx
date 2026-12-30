/** Line drawings on a 24 by 24 grid. */
export const ICONS = {
  close: "M6 6l12 12 M18 6 6 18",
  edit: "M4.5 19.5l1-4L16 5l3 3L8.5 18.5l-4 1Z M13.5 7.5l3 3",
  bin: "M4.5 6.5h15 M9.5 6.5v-2h5v2 M6.5 6.5l1 13h9l1-13 M10.5 10v6 M13.5 10v6",
  note: "M6 3.5h12v17H6v-17Z M9 8.5h6 M9 12h6 M9 15.5h3.5",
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

/** Marks what waits. It is as tall as a capital letter beside it. */
export function Hourglass() {
  return (
    <svg className="mark hourglass" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 3.5h10 M7 20.5h10 M8.5 3.5v3.3c0 2.2 3.5 3.4 3.5 5.2s-3.5 3-3.5 5.2v3.3 M15.5 3.5v3.3c0 2.2-3.5 3.4-3.5 5.2s3.5 3 3.5 5.2v3.3" />
    </svg>
  );
}

/** A sun that stands on the line below the header, its horizon. */
export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 144 72" role="img" aria-label="Horizon">
      <path d="M0 72a72 72 0 0 1 144 0z" />
    </svg>
  );
}
