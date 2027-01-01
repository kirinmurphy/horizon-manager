import { useLayoutEffect } from "react";
import { api, type TopicRow } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { Capture, type Typed } from "./Capture.tsx";
import { Dialog } from "./Dialog.tsx";
import { openTab, restoreFocus, rowControls } from "./focus.ts";
import { TaskLists } from "./TaskLists.tsx";
import { TaskRow } from "./TaskRow.tsx";
import { isFinished } from "./Topics.tsx";
import { useLoaded } from "./usePlanner.ts";
import { useTopicActions } from "./useTopicActions.ts";

/** An open topic, over its list. */
export function TopicPopup({ topic, adding, typed, onClose }: { topic: TopicRow; adding: boolean; typed: Typed; onClose: () => void }) {
  const { id } = topic;
  const { archive } = useTopicActions();
  const { value: view } = useLoaded(() => api.topic(id), id, true);
  // The browser returns focus to what opened it, unless that has gone.
  useLayoutEffect(() => () => restoreFocus(() => [...rowControls(id), openTab()]), [id]);
  return (
    <Dialog title={topic.name} onClose={onClose}>
      {isFinished(topic) && (
        <p className="offer">
          Everything here is done.{" "}
          <ActionButton type="button" onClick={() => void archive(topic)}>
            Archive topic
          </ActionButton>
        </p>
      )}
      {!view && <p className="muted">Loading…</p>}
      {view && <TaskLists list={view} />}
      {view && view.earlier.length > 0 && (
        <details className="earlier">
          <summary>Completed earlier ({view.earlier.length})</summary>
          <ul className="tasks" aria-label="Completed earlier">
            {view.earlier.map((task) => (
              <TaskRow key={task.id} task={task} list={view} />
            ))}
          </ul>
        </details>
      )}
      <Capture home={{ kind: "topic", topicId: id }} label={topic.name} typed={typed} ready={adding} />
    </Dialog>
  );
}
