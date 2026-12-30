import type { ReactNode } from "react";
import type { ListView, Task } from "./api.ts";
import { Icon, ICONS } from "./icons.tsx";
import { isHighlighted } from "./labels.ts";
import { inShownOrder, rowsOf, taskRow } from "./order.ts";
import { TaskRow } from "./TaskRow.tsx";
import { TopicLine } from "./Topics.tsx";
import { usePlanner } from "./usePlanner.ts";

/** The rows of a list or topic: what to do, what waits, and what was done today. */
export function TaskLists({ list, alsoDone = [] }: { list: ListView; alsoDone?: ReactNode[] }) {
  const { board, now } = usePlanner();
  const rows = (tasks: Task[]) => tasks.map((task) => <TaskRow key={task.id} task={task} list={list} />);
  const work = inShownOrder([...rowsOf(list), ...list.dueSoon.map(taskRow)], (task) => isHighlighted(task, now, board.settings.timeZone));
  // A waiting task sits with the row it waits for. The rest wait for tasks
  // this list does not show.
  const queued = new Set([...list.dueSoon, ...list.open, ...list.waiting, ...list.completed].flatMap((task) => task.queue?.map(({ id }) => id) ?? []));
  const waiting = list.waiting.filter(({ id }) => !queued.has(id));
  const empty = work.length + waiting.length + list.completed.length + alsoDone.length === 0;
  return (
    <>
      {empty && <p className="muted">Nothing here yet.</p>}
      <ul className="tasks" aria-label="To do">
        {work.map(({ id, task, topic }) => (task ? <TaskRow key={id} task={task} list={list} /> : <TopicLine key={id} topic={topic} list={list} />))}
      </ul>
      {waiting.length > 0 && (
        <details className="waiting" open={list.home.kind === "topic"}>
          <summary>
            <Icon path={ICONS.hourglass} /> {waiting.length} waiting
          </summary>
          <ul className="tasks" aria-label="Waiting">
            {rows(waiting)}
          </ul>
        </details>
      )}
      {list.completed.length + alsoDone.length > 0 && (
        <ul className="tasks" aria-label="Completed">
          {rows(list.completed)}
          {alsoDone}
        </ul>
      )}
    </>
  );
}
