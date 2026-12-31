import { useLayoutEffect } from "react";
import { api, type ListView, type Task } from "./api.ts";
import { Dialog } from "./Dialog.tsx";
import { openTab, restoreFocus, rowControls } from "./focus.ts";
import { TaskLists } from "./TaskLists.tsx";
import { useLoaded } from "./usePlanner.ts";

/** A task with all it is linked to, shown as an open topic shows its tasks. */
export function LinkedPopup({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const { value: list, missing } = useLoaded(() => loadLinked(taskId), taskId, true);
  // The browser returns focus to what opened it, unless that has gone.
  useLayoutEffect(() => () => restoreFocus(() => [...rowControls(taskId), openTab()]), [taskId]);
  return (
    <Dialog title="Linked tasks" onClose={onClose}>
      <div className="linked">
        {missing && <p>{missing}</p>}
        {!list && !missing && <p className="muted">Loading…</p>}
        {list && !missing && <TaskLists list={list} />}
      </div>
    </Dialog>
  );
}

/** Linked tasks as the list of a topic that has no name. They live in other lists,
 * so none of them has a place of its own to change here. */
export async function loadLinked(taskId: string): Promise<ListView> {
  const tasks = await api.linked(taskId);
  const being = (status: Task["status"]) => tasks.filter((task) => task.status === status);
  return { home: { kind: "topic" }, rev: "", order: [], open: [], topics: [], annual: [], dueSoon: being("open"), waiting: being("waiting"), completed: being("done") };
}
