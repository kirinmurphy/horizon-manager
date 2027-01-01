import { useEffect, useRef, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type { Home } from "./api.ts";
import { homeKey } from "./labels.ts";
import { usePlanner } from "./usePlanner.ts";

/** What is typed but not added, by where it would go. */
export interface Typed {
  all: Record<string, string>;
  set: Dispatch<SetStateAction<Record<string, string>>>;
}

/** The box that adds a task to a list or topic, with what else can be added there. */
export function Capture({
  home,
  label,
  typed: { all, set },
  ready = false,
  children,
}: {
  home: Home;
  label: string;
  typed: Typed;
  /** Takes the focus as it appears. */
  ready?: boolean;
  children?: ReactNode;
}) {
  const { act } = usePlanner();
  const key = homeKey(home);
  const box = useRef<HTMLInputElement>(null);
  // A dialog around it has given the focus to its first control by now.
  useEffect(() => {
    if (ready) box.current?.focus();
  }, [ready]);
  const text = all[key] ?? "";
  const setText = (next: string) => set((now) => ({ ...now, [key]: next }));
  return (
    <form
      className="capture"
      onSubmit={(event) => {
        event.preventDefault();
        const typed = text.trim();
        if (!typed) return;
        setText("");
        void act({ type: "create", text: typed, home }, `Add “${typed}” to ${label}`).then((outcome) => {
          // A refused capture goes back in the box unless something new is there.
          if (outcome.state === "dropped") set((now) => ({ ...now, [key]: now[key] || typed }));
        });
      }}
    >
      <input
        ref={box}
        aria-label={`Add a task to ${label}`}
        placeholder={`Add to ${label}`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        enterKeyHint="done"
        maxLength={2000}
      />
      <button type="submit" disabled={!text.trim()}>
        Add
      </button>
      {children}
    </form>
  );
}
