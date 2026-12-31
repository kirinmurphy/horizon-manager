import { Icon, ICONS } from "./icons.tsx";
import type { Place } from "./order.ts";
import { usePlanner } from "./usePlanner.ts";

/** Moves a row one place, where a drag would take more care. A place it cannot go to is
 * undefined. The buttons stay focusable then, so that the last step keeps the focus. */
export function StepButtons({ up, down, onStep }: { up: Place | undefined; down: Place | undefined; onStep: (place: Place) => void }) {
  // An order is only known once every earlier change is saved.
  const { busy } = usePlanner();
  const button = (name: string, icon: string, place: Place | undefined) => (
    <button type="button" className="icon" aria-label={name} title={name} aria-disabled={busy || !place || undefined} onClick={() => !busy && place && onStep(place)}>
      <Icon path={icon} />
    </button>
  );
  return (
    <div className="steps">
      {button("Move up", ICONS.up, up)}
      {button("Move down", ICONS.down, down)}
    </div>
  );
}
