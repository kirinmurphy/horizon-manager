import { useRef, useState } from "react";
import type { Task } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { addDays, dateIn, isActive } from "./labels.ts";
import { Layer } from "./Layer.tsx";
import { useOpenDraft, type OpenDrafts } from "./openDrafts.ts";
import { RemovedNote } from "./RemovedNote.tsx";
import { usePlanner } from "./usePlanner.ts";
import { useTaskActions } from "./useTaskActions.ts";

const MORE_DAYS = 7;

/** A date to ask again that is not saved yet. It keeps the version of the task it
 * started from, so that a newer one is never overwritten unseen. */
interface AskAgain {
  base: Task;
  askOn: string;
}

export const useAskAgain = () => useState<AskAgain | null>(null);

/** Says that what a finished task led to has come, or when to ask about it again.
 * `askAgain` holds the date where this can go away and come back while it is typed. */
export function WaitAnswer({
  task,
  linkId,
  prereqText,
  yes,
  openDrafts,
  askAgain,
}: {
  task: Task;
  linkId: string;
  prereqText: string;
  yes: string;
  openDrafts?: OpenDrafts;
  askAgain?: ReturnType<typeof useAskAgain>;
}) {
  const { board } = usePlanner();
  const { on, endWait } = useTaskActions();
  const own = useAskAgain();
  const [draft, setDraft] = askAgain ?? own;
  useOpenDraft(draft !== null, openDrafts);
  const moreTime = useRef<HTMLButtonElement>(null);
  const active = isActive(task);
  const today = board.planningDate;
  // A wait can still be counting. More time is then more than it already has.
  const asksAt = task.blockers?.find((blocker) => blocker.linkId === linkId)?.asksAt;
  const asksOn = asksAt ? dateIn(Date.parse(asksAt), board.settings.timeZone) : today;
  const suggested = addDays(asksOn > today ? asksOn : today, MORE_DAYS);
  return (
    <>
      {active && (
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
            aria-expanded={draft !== null}
            onClick={() => setDraft(draft ? null : { base: task, askOn: suggested })}
          >
            More time
          </button>
        </div>
      )}
      {draft && (
        <Layer onClose={() => setDraft(null)}>
          <form
            className="inline"
            onSubmit={(event) => {
              event.preventDefault();
              // The form goes away with the focus inside it.
              moreTime.current?.focus();
              setDraft(null);
              void on(draft.base, { type: "more_time", linkId, askOn: draft.askOn }, `Ask about “${prereqText}” again later`);
            }}
          >
            <label>
              Ask again on
              <input
                type="date"
                min={addDays(today, 1)}
                value={draft.askOn}
                onChange={(event) => setDraft({ ...draft, askOn: event.target.value })}
                required
              />
            </label>
            <RemovedNote task={task} />
            <ActionButton type="submit" disabled={!active}>
              Save date
            </ActionButton>
          </form>
        </Layer>
      )}
    </>
  );
}
