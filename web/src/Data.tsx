import { useState, type ReactNode } from "react";
import { api, Refusal, type Backup, type Settings, type Task, type TopicRow } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { Dialog } from "./Dialog.tsx";
import { useKeptFocus } from "./focus.ts";
import { dateLabel, homeLabel, instantLabel, LIST_NAMES } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { Confirm } from "./TaskDetails.tsx";
import { useLoaded, usePlanner } from "./usePlanner.ts";

/** Settings, what is no longer in the lists, backups and history. */
export function Data() {
  const { open } = useNavigation();
  return (
    <Dialog title="Settings and data" onClose={() => open(null)}>
      <SettingsForm />
      <Folded title="Completed tasks">
        <Completed />
      </Folded>
      <Folded title="Removed tasks">
        <Removed />
      </Folded>
      <Folded title="Archived topics">
        <ArchivedTopics />
      </Folded>
      <Backups />
      <AllHistory />
    </Dialog>
  );
}

function SettingsForm() {
  const { board, act, notify } = usePlanner();
  // Only edited fields are sent, so another device's change to the rest stays.
  const [edits, setEdits] = useState<Partial<Settings>>({});
  const draft = { ...board.settings, ...edits };
  const number = (name: "dueSoonDays" | "gapDays" | "annualNotice", label: string) => (
    <label className="field">
      {label}
      <input
        type="number"
        inputMode="numeric"
        min={0}
        max={60}
        required
        value={draft[name]}
        onChange={(event) => setEdits({ ...edits, [name]: Number(event.target.value) })}
      />
    </label>
  );
  const save = async () => {
    const outcome = await act({ type: "settings", settings: edits }, "Save settings");
    if (outcome.state !== "saved") return;
    // Keep what was typed while this was being saved.
    setEdits((now) => Object.fromEntries(Object.entries(now).filter(([name, value]) => value !== edits[name as keyof Settings])));
    notify({ text: "Settings saved" });
  };
  return (
    <form
      className="panel"
      aria-label="Settings"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h3>Planning</h3>
      <label className="field">
        Time zone
        <input className="zone" list="zones" value={draft.timeZone} onChange={(event) => setEdits({ ...edits, timeZone: event.target.value })} required />
        <datalist id="zones">
          {Intl.supportedValuesOf("timeZone").map((zone) => (
            <option key={zone} value={zone} />
          ))}
        </datalist>
      </label>
      {number("dueSoonDays", "Days before a date to show a task in Next")}
      {number("gapDays", "Days to leave between tasks that wait for each other")}
      {number("annualNotice", "Days before a yearly date to remind me")}
      <ActionButton type="submit">Save settings</ActionButton>
    </form>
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

const KIND: Record<Backup["kind"], string> = {
  daily: "Daily",
  manual: "Made by you",
  migration: "Before an update",
  prerestore: "Before a restore",
};

function Backups() {
  const { board, refresh, notify } = usePlanner();
  const { value: data } = useLoaded(api.data, "data");
  const [asking, setAsking] = useState<Backup | null>(null);
  const [working, setWorking] = useState(false);
  const at = (instant: string) => instantLabel(instant, board.settings.timeZone);

  const run = async (work: () => Promise<unknown>, done: string) => {
    setWorking(true);
    try {
      await work();
      notify({ text: done });
    } catch (error) {
      notify({
        text: error instanceof Refusal ? error.message : "Horizon could not be reached. Check the backup list before trying again.",
      });
    }
    setWorking(false);
    setAsking(null);
    await refresh();
  };

  return (
    <section className="panel" aria-label="Backups">
      <h3>Backups and export</h3>
      <p className="muted">Made every day and kept for 30 days. An export is a readable file with everything; Horizon never deletes it.</p>
      <div className="choices">
        {/* Disabling it would drop keyboard focus on every backup. */}
        <button type="button" aria-disabled={working || undefined} onClick={() => !working && void run(api.backUp, "Backup saved")}>
          Back up now
        </button>
        <a className="button" href="/api/export" download>
          Export everything
        </a>
      </div>
      <ul>
        {data?.backups.map((backup) => (
          <li key={backup.name} className="line">
            <span>{at(backup.createdAt)}</span>
            <small title={`Kept until ${at(backup.expiresAt)}`}>{KIND[backup.kind]}</small>
            <button type="button" aria-label={`Restore the backup from ${at(backup.createdAt)}`} onClick={() => setAsking(backup)}>
              Restore…
            </button>
            {asking?.name === backup.name && (
              <Confirm
                action="Restore this backup"
                busy={working}
                onCancel={() => setAsking(null)}
                onConfirm={() => void run(() => api.restore(backup.name), "Backup restored")}
              >
                Everything goes back to how it was on {at(backup.createdAt)}. Later changes are replaced, and tasks you deleted
                permanently since then come back. Horizon first backs up what you have now.
              </Confirm>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function AllHistory() {
  const { act, busy } = usePlanner();
  const { value: data } = useLoaded(api.data, "data");
  const [asking, setAsking] = useState(false);
  return (
    <section className="panel" aria-label="History">
      <h3>History</h3>
      <p className="muted">
        {data ? `Recorded changes: ${data.events}. Tasks: ${data.tasks}.` : "Loading…"} History is kept until you clear it.
      </p>
      <button type="button" className="danger" onClick={() => setAsking(true)}>
        Clear all history…
      </button>
      {asking && (
        <Confirm
          action="Clear all history"
          busy={busy}
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            void act({ type: "clear_history", confirm: true }, "Clear all history");
          }}
        >
          This deletes the recorded changes of every task, topic, yearly date and person. Your tasks,
          links and dates stay as they are. It cannot be undone, but backups still contain the history until they expire.
        </Confirm>
      )}
    </section>
  );
}
