import { useEffect, useRef } from "react";
import { usePlanner, type Outcome } from "./usePlanner.ts";

/** Saves a form and closes it once that is done. A form that the owner left, or
 * typed more into meanwhile, stays as it is. */
export function useSubmit(draft: unknown, close: () => void) {
  const { notify } = usePlanner();
  const current = JSON.stringify(draft);
  const shown = useRef<string | null>(null);
  useEffect(() => {
    shown.current = current;
    return () => {
      shown.current = null;
    };
  }, [current]);
  return async (save: () => Promise<Outcome>): Promise<Outcome> => {
    const sent = shown.current;
    const outcome = await save();
    if (outcome.state === "dropped" || shown.current === null) return outcome;
    if (shown.current === sent) close();
    else if (outcome.state === "saved") notify({ text: "Saved. What you typed since then is not saved yet." });
    return outcome;
  };
}
