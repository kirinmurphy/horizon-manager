import type { ButtonHTMLAttributes } from "react";
import { usePlanner } from "./usePlanner.ts";

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** The task or person it changes. Changes to others can then be made meanwhile. */
  subject?: string;
}

/** A button that does nothing while a change is being saved. It stays focusable
 * then: disabling it would drop keyboard focus on every save. */
export function ActionButton({ onClick, subject, ...rest }: Props) {
  const planner = usePlanner();
  const busy = subject === undefined ? planner.busy : planner.busyWith(subject);
  return (
    <button
      {...rest}
      aria-disabled={busy || undefined}
      onClick={(event) => {
        // Preventing the click also stops a submit button from submitting.
        if (busy) event.preventDefault();
        else onClick?.(event);
      }}
    />
  );
}
