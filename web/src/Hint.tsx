import { Icon, ICONS } from "./icons.tsx";

/** An icon that explains the fields beside it when it is pointed at, focused or tapped.
 * `id` lets those fields refer to the explanation. */
export function Hint({ id, about, children }: { id: string; about: string; children: string }) {
  return (
    <span className="hint">
      <button type="button" className="icon quiet" aria-label={about} aria-describedby={id}>
        <Icon path={ICONS.info} />
      </button>
      <span role="tooltip" id={id}>
        {children}
      </span>
    </span>
  );
}
