import type { ReactNode } from "react";
import { Layer } from "./Layer.tsx";

/** Asks before something that cannot be undone. Cancel has the focus at first, so that
 * a second Enter never carries it out. */
export function Confirm({
  action,
  busy,
  onConfirm,
  onCancel,
  children,
}: {
  action: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  return (
    <Layer onClose={onCancel} className="confirm">
      <div role="group" aria-label={action}>
        <p>{children}</p>
        <div className="choices">
          <button type="button" className="danger" disabled={busy} onClick={onConfirm}>
            {action}
          </button>
          <button type="button" autoFocus onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </Layer>
  );
}
