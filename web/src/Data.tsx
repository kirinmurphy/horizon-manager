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
    <label>
      {label}
      <input
        type="number"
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
    setEdits({});
    notify({ text: "Settings saved" });
  };
  return (
    <form
      aria-label="Settings"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h3>Settings</h3>
      <label>
        Planning time zone
        <input list="zones" value={draft.timeZone} onChange={(event) => setEdits({ ...edits, timeZone: event.target.value })} required />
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
    <details>
      <summary>Removed tasks{tasks && ` (${tasks.length})`}</summary>
      <ul>
        {tasks?.map((task) => (
          <li key={task.id}>
            <button type="button" className="text" onClick={() => open({ kind: "task", taskId: task.id })}>
              {task.text}
            </button>
            <span className="meta">
              Removed {dateLabel(task.archivedOn ?? today, today)}, was on {cardLabel(task.card, today)}
            </span>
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
    <section aria-label="Backups">
      <h3>Backups and export</h3>
      <p className="muted">Horizon backs up every day and keeps each backup for 30 days.</p>
      <div className="choices">
        <button type="button" disabled={working} onClick={() => void run(api.backUp, "Backup saved")}>
          Back up now
        </button>
        <a className="button" href="/api/export" download>
          Export everything
        </a>
      </div>
      <p className="muted">
        An export is a readable file with all your tasks, people and history. Horizon does not delete it for you.
      </p>
      <ul>
        {data?.backups.map((backup) => (
          <li key={backup.name}>
            <span>{at(backup.createdAt)}</span>
            <span className="meta">
              {KIND[backup.kind]}, kept until {at(backup.expiresAt)}
            </span>
            <div className="choices">
              <button type="button" aria-label={`Restore the backup from ${at(backup.createdAt)}`} onClick={() => setAsking(backup)}>
                Restore…
              </button>
            </div>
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
    <section aria-label="History">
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
