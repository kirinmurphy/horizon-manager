import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { useNavigation } from "./navigation.ts";

/** A modal dialog. The browser supplies the focus trap, Escape and return of focus. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const { addLayer } = useNavigation();

  // A layout effect closes the dialog while it is still in the page. The browser
  // returns focus only then.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  useLayoutEffect(() => (messages.current ? addLayer(messages.current) : undefined), [addLayer]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        // The owner of the dialog decides when it goes away.
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <header>
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="quiet" onClick={onClose}>
          Close
        </button>
      </header>
      <div ref={messages} />
      {children}
    </dialog>
  );
}
