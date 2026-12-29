import { useState } from "react";
import { api, Refusal, type Backup, type Settings } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { Dialog } from "./Dialog.tsx";
import { cardLabel, dateLabel, instantLabel } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { Confirm } from "./TaskDetails.tsx";
import { useLoaded, usePlanner } from "./usePlanner.ts";

/** Settings, removed tasks, backups and history. */
export function Data() {
  const { open } = useNavigation();
  return (
    <Dialog title="Settings and data" onClose={() => open(null)}>
      <SettingsForm />
      <Archive />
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
  const number = (name: "weekDays" | "todayDays" | "birthdayLead", label: string) => (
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
      {number("weekDays", "Days before a deadline to bring a task to This Week")}
      {number("todayDays", "Days before a deadline to bring a task to Today")}
      {number("birthdayLead", "Days before a birthday to remind me")}
      <ActionButton type="submit">Save settings</ActionButton>
    </form>
  );
}

function Archive() {
  const { board } = usePlanner();
  const { open } = useNavigation();
  const { value: tasks } = useLoaded(api.archive, "archive");
  const today = board.planningDate;
  return (
    <details className="panel">
      <summary>Removed tasks{tasks && ` (${tasks.length})`}</summary>
      <ul>
        {tasks?.map((task) => (
          <li key={task.id} className="line">
            <button type="button" className="text" onClick={() => open({ kind: "task", taskId: task.id })}>
              {task.text}
            </button>
            <small>
              {dateLabel(task.archivedOn ?? today, today)}, from {cardLabel(task.card, today)}
            </small>
          </li>
        ))}
        {tasks?.length === 0 && <li className="muted">None</li>}
      </ul>
    </details>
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
        <button type="button" disabled={working} onClick={() => void run(api.backUp, "Backup saved")}>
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
          This deletes the recorded changes of every task and person, including the notes about where tasks moved. Your tasks,
          links and dates stay as they are. It cannot be undone, but backups still contain the history until they expire.
        </Confirm>
      )}
    </section>
  );
}
