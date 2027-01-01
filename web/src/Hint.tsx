import { useEffect, useRef, useState } from "react";
import { isComposing } from "./enter.ts";
import { Icon, ICONS } from "./icons.tsx";

/** An icon that explains the fields beside it when it is pointed at, focused or tapped.
 * Escape hides it, and leaves what is around it open. `id` lets those fields refer to
 * the explanation. */
export function Hint({ id, about, children }: { id: string; about: string; children: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [hidden, setHidden] = useState(false);
  const isAsked = () => ref.current?.matches(":hover, :focus-within") ?? false;
  useEffect(() => {
    if (hidden) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || isComposing(event) || !isAsked()) return;
      // Keeps the form or dialog around it from closing too.
      event.preventDefault();
      setHidden(true);
    };
    // Before anything else that Escape would close. The focus can be in another field.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [hidden]);
  const onLeave = () => {
    if (!isAsked()) setHidden(false);
  };
  return (
    <span ref={ref} className="hint" data-hidden={hidden || undefined} onMouseLeave={onLeave} onBlur={onLeave}>
      <button type="button" className="icon quiet" aria-label={about} aria-describedby={id} onClick={() => setHidden(false)}>
        <Icon path={ICONS.info} />
      </button>
      <span role="tooltip" id={id}>
        {children}
      </span>
    </span>
  );
}
