import { useState, type ReactNode } from "react";
import { api, type Task, type TopicRow } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { Dialog } from "./Dialog.tsx";
import { useKeptFocus } from "./focus.ts";
import { dateLabel, homeLabel, LIST_NAMES } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { Confirm } from "./TaskDetails.tsx";
import { useLoaded, usePlanner } from "./usePlanner.ts";

/** What is no longer in the lists. */
export function Archive() {
  const { open } = useNavigation();
  return (
    <Dialog title="Archive" onClose={() => open(null)}>
      <Folded title="Completed tasks">
        <Completed />
      </Folded>
      <Folded title="Removed tasks">
        <Removed />
      </Folded>
      <Folded title="Archived topics">
        <ArchivedTopics />
      </Folded>
    </Dialog>
  );
}

/** A section that loads what it shows only once it is opened. */
function Folded({ title, children }: { title: string; children: ReactNode }) {
  const [opened, setOpened] = useState(false);
  return (
    <details className="panel" onToggle={(event) => event.currentTarget.open && setOpened(true)}>
      <summary>{title}</summary>
      {opened && children}
    </details>
  );
}

/** Every completed task by the day it was done, latest first. */
function Completed() {
  const { board } = usePlanner();
  const { value: tasks } = useLoaded(api.completed, "completed");
  if (!tasks) return <p className="muted">Loading…</p>;
  if (tasks.length === 0) return <p className="muted">None</p>;
  const days = new Map<string, Task[]>();
  for (const task of tasks) {
    const date = task.completedOn ?? "";
    days.set(date, [...(days.get(date) ?? []), task]);
  }
  return [...days].map(([date, done]) => (
    <section key={date}>
      <h4>{date ? dateLabel(date, board.planningDate) : "No date recorded"}</h4>
      <ul>
        {done.map((task) => (
          <li key={task.id} className="line">
            <TaskButton task={task} />
            <small>{homeLabel(task)}</small>
          </li>
        ))}
      </ul>
    </section>
  ));
}

function Removed() {
  const { board } = usePlanner();
  const { value: archive } = useLoaded(api.archive, "archive");
  if (!archive) return <p className="muted">Loading…</p>;
  const today = board.planningDate;
  return (
    <ul>
      {archive.tasks.map((task) => (
        <li key={task.id} className="line">
          <TaskButton task={task} />
          <small>
            {dateLabel(task.archivedOn ?? today, today)}, from {homeLabel(task)}
          </small>
        </li>
      ))}
      {archive.tasks.length === 0 && <li className="muted">None</li>}
    </ul>
  );
}

function TaskButton({ task }: { task: Task }) {
  const { open } = useNavigation();
  return (
    <button type="button" className="text" onClick={() => open({ kind: "task", taskId: task.id })}>
      {task.text}
    </button>
  );
}

function ArchivedTopics() {
  const { value: archive } = useLoaded(api.archive, "archive");
  if (!archive) return <p className="muted">Loading…</p>;
  return (
    <ul>
      {archive.topics.map((topic) => (
        <ArchivedTopic key={topic.id} topic={topic} />
      ))}
      {archive.topics.length === 0 && <li className="muted">None</li>}
    </ul>
  );
}

function ArchivedTopic({ topic }: { topic: TopicRow }) {
  const { act, busy } = usePlanner();
  const [asking, setAsking] = useState(false);
  const row = useKeptFocus<HTMLLIElement>();
  const { id, rev, name, done, list } = topic;
  return (
    <li ref={row} className="line">
      <span>{name}</span>
      <small>{done} completed</small>
      <div className="choices">
        <ActionButton
          type="button"
          aria-label={`Restore ${name}`}
          onClick={() => void act({ type: "restore_topic", topicId: id, rev }, `Restore “${name}” to ${LIST_NAMES[list]}`)}
        >
          Restore
        </ActionButton>
        <button type="button" className="danger" aria-label={`Delete ${name} permanently`} onClick={() => setAsking(true)}>
          Delete…
        </button>
      </div>
      {asking && (
        <Confirm
          action="Delete topic permanently"
          busy={busy}
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            void act({ type: "delete_topic", topicId: id, rev, confirm: true }, `Permanently delete the topic “${name}”`);
          }}
        >
          This deletes the topic’s name, and it cannot be undone. Its completed and removed tasks stay, as single tasks in Soon.
          Backups still contain the name until they expire. Files you exported, the records kept from an import and the planner you
          imported from may still contain it.
        </Confirm>
      )}
    </li>
  );
}
