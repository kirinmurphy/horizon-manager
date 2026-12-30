import type { Task } from "./api.ts";
import { Icon, ICONS } from "./icons.tsx";
import { LINK_ICON, linksIn } from "./links.ts";
import { useNavigation } from "./navigation.ts";

/** On a row: how many links the note has, or a sign that there is a note. */
export function NoteMark({ task }: { task: Task }) {
  const { open } = useNavigation();
  if (!task.note) return null;
  const links = linksIn(task.note).length;
  const show = () => open({ kind: "task", taskId: task.id });
  if (links === 0) {
    return (
      <button type="button" className="note-mark" aria-label={`Note on ${task.text}`} title="Note" onClick={show}>
        <Icon path={ICONS.note} />
      </button>
    );
  }
  const label = links === 1 ? "1 link" : `${links} links`;
  return (
    <button type="button" className="count" aria-label={`${label} in the note on ${task.text}`} title={`${label} in the note`} onClick={show}>
      <span className="badge">
        {links}
        <Icon path={LINK_ICON} />
      </span>
    </button>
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
