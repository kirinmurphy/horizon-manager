import type { ReactNode } from "react";
import type { ListView, Task } from "./api.ts";
import { isHighlighted } from "./labels.ts";
import { inShownOrder } from "./order.ts";
import { TaskRow } from "./TaskRow.tsx";
import { usePlanner } from "./usePlanner.ts";

/** The tasks of a list or topic: what to do, what waits, and what was done today. */
export function TaskLists({ list, alsoDone = [] }: { list: ListView; alsoDone?: ReactNode[] }) {
  const { board, now } = usePlanner();
  const rows = (tasks: Task[]) => tasks.map((task) => <TaskRow key={task.id} task={task} list={list} />);
  const work = inShownOrder(list.open, (task) => isHighlighted(task, now, board.settings.timeZone));
  // A waiting task sits with the row it waits for. The rest wait for something
  // this list does not show.
  const queued = new Set([...list.dueSoon, ...work, ...list.waiting, ...list.completed].flatMap((task) => task.queue?.map(({ id }) => id) ?? []));
  const waiting = list.waiting.filter(({ id }) => !queued.has(id));
  const empty = [list.dueSoon, list.topics, work, waiting, list.completed, alsoDone].every((part) => part.length === 0);
  const heading = list.dueSoon.length > 0 ? "Your list" : list.topics.length > 0 ? "Tasks" : null;
  return (
    <>
      {empty && <p className="muted">Nothing here yet.</p>}
      {list.dueSoon.length > 0 && (
        <>
          <h3>Due soon</h3>
          <ul className="tasks" aria-label="Due soon">
            {rows(list.dueSoon)}
          </ul>
        </>
      )}
      {heading && work.length > 0 && <h3>{heading}</h3>}
      <ul className="tasks" aria-label="To do">
        {rows(work)}
      </ul>
      {waiting.length > 0 && (
        <details className="waiting" open={list.home.kind === "topic"}>
          <summary>
            <span aria-hidden="true">⏳</span> {waiting.length} waiting on something else
          </summary>
          <ul className="tasks" aria-label="Waiting">
            {rows(waiting)}
          </ul>
        </details>
      )}
      {list.completed.length + alsoDone.length > 0 && (
        <>
          <h3>Completed today</h3>
          <ul className="tasks" aria-label="Completed">
            {rows(list.completed)}
            {alsoDone}
          </ul>
        </>
      )}
    </>
  );
}
