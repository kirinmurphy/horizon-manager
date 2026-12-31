/** Finds the web addresses in a note and tells what kind of page each one is. */

export interface LinkKind {
  name: string;
  /** Whether an address is of this kind. The first match wins. */
  matches: (url: URL) => boolean;
  /** Outlines on a 24 by 24 grid. */
  icon: string;
}

export interface NoteLink {
  kind: LinkKind;
  href: string;
  /** The address without its scheme, starting with the site that opens. */
  label: string;
}

const KINDS: LinkKind[] = [
  {
    name: "Google Maps",
    matches: (url) =>
      isGoogle(url.hostname, "maps.google.") ||
      (isGoogle(url.hostname, "google.") && isUnder(url, "/maps")) ||
      url.hostname === "maps.app.goo.gl" ||
      (url.hostname === "goo.gl" && isUnder(url, "/maps")),
    icon: "M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z M12 7a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z",
  },
  {
    name: "Apple Maps",
    matches: (url) => isSite(url, "maps.apple.com") || isSite(url, "maps.apple"),
    icon: "M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5L9 4Z M9 4v13.5 M15 6.5V20",
  },
  {
    name: "YouTube",
    matches: (url) => isSite(url, "youtube.com") || isSite(url, "youtu.be"),
    icon: "M6 5.5h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3Z M10 9v6l5-3-5-3Z",
  },
  {
    name: "Instagram",
    matches: (url) => isSite(url, "instagram.com"),
    icon: "M8 3.5h8A4.5 4.5 0 0 1 20.5 8v8a4.5 4.5 0 0 1-4.5 4.5H8A4.5 4.5 0 0 1 3.5 16V8A4.5 4.5 0 0 1 8 3.5Z M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z M16.8 7.2h.01",
  },
];

/** Two links of a chain. */
export const LINK_ICON = "M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1.2 1.2 M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1.2-1.2";

const OTHER: LinkKind = {
  name: "Web page",
  matches: () => true,
  icon: LINK_ICON,
};

const ADDRESS = /(?<![\p{L}\p{N}/.]|(?:javascript|vbscript|data|blob|file|view-source):)https?:\/\/[^\s<>"“”«»]+/giu;

/** Where underscores start emphasis, or where they or the line end it. */
const EMPHASIS = /(?<start>(?<![\p{L}\p{N}_])_+(?![\s_]))|(?<!_)_+(?=https?:\/\/|[^\p{L}\p{N}_]|$)|\n/giu;

/** The links in a note, in the order they appear, each address once. */
export function linksIn(note: string): NoteLink[] {
  const links = new Map<string, NoteLink>();
  const marks = [...note.matchAll(EMPHASIS)];
  let isEmphasized = false;
  let passed = 0;
  for (const { 0: found, index } of note.matchAll(ADDRESS)) {
    for (let mark = marks[passed]; mark && mark.index < index; mark = marks[++passed]) isEmphasized = mark.groups?.start !== undefined;
    const address = withoutPunctuation(found, isEmphasized);
    if (!URL.canParse(address)) continue;
    const url = new URL(address);
    if (links.has(url.href)) continue;
    const kind = KINDS.find((each) => each.matches(url)) ?? OTHER;
    const rest = `${url.pathname}${url.search}${url.hash}`;
    links.set(url.href, { kind, href: url.href, label: `${url.host}${rest === "/" ? "" : rest}` });
  }
  return [...links.values()];
}

/** Leaves out what ends the sentence, bracket or emphasis around an address. */
function withoutPunctuation(address: string, isEmphasized: boolean): string {
  let end = address.length;
  for (; end > 0; end--) {
    const last = address[end - 1] ?? "";
    if (".,;:!?'’…*".includes(last) || (last === "_" && isEmphasized)) continue;
    const open = { ")": "(", "]": "[", "}": "{" }[last];
    if (!open || count(address.slice(0, end), last) <= count(address.slice(0, end), open)) break;
  }
  return address.slice(0, end);
}

function count(text: string, character: string): number {
  return text.split(character).length - 1;
}

/** Whether an address is on a site or one of its subdomains. */
function isSite(url: URL, site: string): boolean {
  return url.hostname === site || url.hostname.endsWith(`.${site}`);
}

/** Whether a host is a Google one in any country, such as google.com or google.co.uk. */
function isGoogle(hostname: string, start: string): boolean {
  const host = hostname.replace(/^www\./, "");
  return host.startsWith(start) && /^(com|[a-z]{2}|com?\.[a-z]{2})$/.test(host.slice(start.length));
}

function isUnder(url: URL, path: string): boolean {
  return url.pathname === path || url.pathname.startsWith(`${path}/`);
}
