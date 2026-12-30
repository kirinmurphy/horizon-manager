import type { Task } from "./api.ts";
import { Icon, ICONS } from "./icons.tsx";
import { linksIn } from "./links.ts";
import { useNavigation } from "./navigation.ts";

const SHOWN_ON_ROW = 3;

/** On a row: the first links of the note, or a sign that there is a note. */
export function NoteMarks({ task }: { task: Task }) {
  const { open } = useNavigation();
  if (!task.note) return null;
  const links = linksIn(task.note).slice(0, SHOWN_ON_ROW);
  if (links.length === 0) {
    return (
      <button type="button" className="note-mark" aria-label={`Note on ${task.text}`} title="Note" onClick={() => open({ kind: "task", taskId: task.id })}>
        <Icon path={ICONS.note} />
      </button>
    );
  }
  return (
    <span className="note-marks">
      {links.map(({ kind, href, label }) => (
        <a
          key={href}
          className="note-mark"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={`${kind.name}: ${label}`}
          aria-label={`${kind.name} for ${task.text}`}
        >
          <Icon path={kind.icon} />
        </a>
      ))}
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
