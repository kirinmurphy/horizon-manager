import { useState } from "react";
import { isComposing } from "./enter.ts";
import { Icon, ICONS } from "./icons.tsx";

/** An icon that explains the fields beside it when it is pointed at, focused or tapped.
 * Escape hides it, and leaves what is around it open. `id` lets those fields refer to
 * the explanation. */
export function Hint({ id, about, children }: { id: string; about: string; children: string }) {
  const [hidden, setHidden] = useState(false);
  const show = () => setHidden(false);
  return (
    <span className="hint" data-hidden={hidden || undefined} onMouseLeave={show}>
      <button
        type="button"
        className="icon quiet"
        aria-label={about}
        aria-describedby={id}
        onBlur={show}
        onClick={show}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || hidden || isComposing(event.nativeEvent)) return;
          // Keeps the form or dialog around it from closing too.
          event.preventDefault();
          setHidden(true);
        }}
      >
        <Icon path={ICONS.info} />
      </button>
      <span role="tooltip" id={id}>
        {children}
      </span>
    </span>
  );
}
