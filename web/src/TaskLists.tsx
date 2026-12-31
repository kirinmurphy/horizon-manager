import type { ReactNode } from "react";
import type { ListView, Task } from "./api.ts";
import { AnnualLine } from "./AnnualLine.tsx";
import { inShownOrder, levelsAt, rowsOf, taskRow } from "./order.ts";
import { TaskRow } from "./TaskRow.tsx";
import { TopicLine } from "./Topics.tsx";
import { usePlanner } from "./usePlanner.ts";

/** The rows of a list or topic: what to do, what waits, and what was done today. */
export function TaskLists({ list, alsoDone = [] }: { list: ListView; alsoDone?: ReactNode[] }) {
  const { board, now } = usePlanner();
  const rows = (tasks: Task[]) => tasks.map((task) => <TaskRow key={task.id} task={task} list={list} />);
  const work = inShownOrder([...rowsOf(list), ...list.dueSoon.map(taskRow)], levelsAt(now, board.settings.timeZone));
  const empty = work.length + list.waiting.length + list.completed.length + alsoDone.length === 0;
  return (
    <>
      {empty && <p className="muted">Nothing here yet.</p>}
      <ul className="tasks" aria-label="To do">
        {work.map(({ id, task, topic, annual }) => {
          if (task) return <TaskRow key={id} task={task} list={list} />;
          return topic ? <TopicLine key={id} topic={topic} list={list} /> : <AnnualLine key={id} annual={annual} list={list} />;
        })}
      </ul>
      {list.waiting.length > 0 && (
        <ul className="tasks" aria-label="Waiting">
          {rows(list.waiting)}
        </ul>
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
