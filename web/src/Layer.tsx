import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { isComposing } from "./enter.ts";
import { restoreFocus, topDialog } from "./focus.ts";

interface OpenLayer {
  element: HTMLElement;
  opener: Element | null;
  close: () => void;
}

interface LayerProps {
  onClose: () => void;
  className?: string;
  opener?: RefObject<HTMLElement | null>;
  children: ReactNode;
}

/** What is open inside the page or a dialog, latest last. */
let layers: OpenLayer[] = [];

/** The one that Escape closes: the innermost around the focus or opened from what has it,
 * else the latest in the dialog on top. On the page itself, only when the focus is
 * nowhere: what else is being typed there has nothing to do with it. */
function innermost(): OpenLayer | undefined {
  const top = topDialog() ?? null;
  const focused = document.activeElement;
  const shown = layers.filter(({ element }) => element.closest("dialog") === top && element.checkVisibility()).reverse();
  if (focused === document.body) return shown[0];
  return shown.find(({ element, opener }) => element.contains(focused) || opener === focused) ?? (top ? shown[0] : undefined);
}

function onKeyDown(event: KeyboardEvent) {
  // During a drag, Escape ends only that.
  if (event.key !== "Escape" || isComposing(event) || event.defaultPrevented) return;
  const layer = innermost();
  if (!layer) return;
  // Keeps the browser from closing the dialog around it too.
  event.preventDefault();
  layer.close();
}

/** Something opened in place, such as a form or a list, that Escape closes by itself.
 * Focus then returns to what opened it, or to `opener` when it was open from the start. */
export function Layer({ onClose, className, opener, children }: LayerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(onClose);
  // Read before what is inside can take the focus.
  const [focused] = useState(() => document.activeElement);
  useEffect(() => {
    latest.current = onClose;
  });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const layer = { element, opener: opener?.current ?? focused, close: () => latest.current() };
    layers = [...layers, layer];
    window.addEventListener("keydown", onKeyDown);
    return () => {
      layers = layers.filter((other) => other !== layer);
      if (layers.length === 0) window.removeEventListener("keydown", onKeyDown);
      const back = opener?.current ?? focused;
      if (element.contains(document.activeElement) && back instanceof HTMLElement && back !== document.body) restoreFocus(() => [back]);
    };
  }, [opener, focused]);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
