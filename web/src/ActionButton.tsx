import type { ButtonHTMLAttributes } from "react";
import { usePlanner } from "./usePlanner.ts";

/** A button that does nothing while a change is being saved. It stays focusable
 * then: disabling it would drop keyboard focus on every save. */
export function ActionButton({ onClick, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const { busy } = usePlanner();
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
