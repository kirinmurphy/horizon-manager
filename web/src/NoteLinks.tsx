import { Icon, ICONS } from "./icons.tsx";
import { LINK_ICON, linksIn } from "./links.ts";

/** Beside a task's name: a sign that its note has links, or that there is a note. */
export function NoteMark({ note }: { note: string }) {
  const [label, icon] = linksIn(note).length > 0 ? ["has links", LINK_ICON] : ["has a note", ICONS.note];
  return (
    <span className="note-mark" title={`This task ${label}`}>
      <Icon path={icon} />
      <span className="hidden"> ({label})</span>
    </span>
  );
}

/** Every link in a note, by its address. */
export function NoteLinks({ note }: { note: string }) {
  const links = linksIn(note);
  if (links.length === 0) return null;
  return (
    <ul className="note-links" aria-label="Links in the note">
      {links.map(({ kind, href, label }) => (
        <li key={href}>
          <a href={href} target="_blank" rel="noopener noreferrer">
            <Icon path={kind.icon} />
            <span className="hidden">{kind.name}: </span>
            <span>{label}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
