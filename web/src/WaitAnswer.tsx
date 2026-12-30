import { useRef, useState } from "react";
import type { Task } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { addDays } from "./labels.ts";
import { usePlanner } from "./usePlanner.ts";
import { useTaskActions } from "./useTaskActions.ts";

const MORE_DAYS = 7;

/** Says that what a finished task led to has come, or when to ask about it again. */
export function WaitAnswer({ task, linkId, prereqText, yes }: { task: Task; linkId: string; prereqText: string; yes: string }) {
  const { board } = usePlanner();
  const { on, endWait } = useTaskActions();
  const [askOn, setAskOn] = useState<string | null>(null);
  const moreTime = useRef<HTMLButtonElement>(null);
  const today = board.planningDate;
  return (
    <>
      <div className="choices">
        <ActionButton
          subject={task.id}
          type="button"
          aria-label={`${yes}, “${prereqText}” came through`}
          onClick={() => void endWait(task, linkId, prereqText)}
        >
          {yes}
        </ActionButton>
        <button
          ref={moreTime}
          type="button"
          aria-label={`More time for “${prereqText}”`}
          aria-expanded={askOn !== null}
          onClick={() => setAskOn(askOn === null ? addDays(today, MORE_DAYS) : null)}
        >
          More time
        </button>
      </div>
      {askOn !== null && (
        <form
          className="inline"
          onSubmit={(event) => {
            event.preventDefault();
            // The form goes away with the focus inside it.
            moreTime.current?.focus();
            setAskOn(null);
            void on(task, { type: "more_time", linkId, askOn }, `Ask about “${prereqText}” again later`);
          }}
        >
          <label>
            Ask again on
            <input type="date" min={addDays(today, 1)} value={askOn} onChange={(event) => setAskOn(event.target.value)} required />
          </label>
          <ActionButton type="submit">Save date</ActionButton>
        </form>
      )}
    </>
  );
}
