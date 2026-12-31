import { useState } from "react";
import type { TaskDetail } from "./api.ts";
import { Confirm } from "./Confirm.tsx";
import { historyLabel, instantLabel } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { usePlanner } from "./usePlanner.ts";
import { useTaskActions } from "./useTaskActions.ts";

/** What happened to a task, and the changes that cannot be undone. */
export function TaskHistory({ detail }: { detail: TaskDetail }) {
  const { board } = usePlanner();
  return (
    <details className="panel">
      <summary>History and permanent changes</summary>
      {detail.history.length === 0 && <p className="muted">No history is kept for this task.</p>}
      <ol className="history" aria-label="History">
        {detail.history.map((event) => (
          <li key={event.seq}>
            {historyLabel(event, board.planningDate, detail.topics)}
            <small>
              {instantLabel(event.at, board.settings.timeZone)}
              {event.source === "rule" && ", automatic"}
            </small>
          </li>
        ))}
      </ol>
      <Permanent detail={detail} />
    </details>
  );
}

function Permanent({ detail: { task, history, backupsUntil } }: { detail: TaskDetail }) {
  const { board, busy, act } = usePlanner();
  const { opener } = useNavigation();
  const { on } = useTaskActions();
  const [asking, setAsking] = useState<"clear" | "erase" | null>(null);
  return (
    <>
      <div className="choices">
        <button type="button" disabled={history.length === 0} onClick={() => setAsking("clear")}>
          Clear this history…
        </button>
        <button type="button" className="danger" onClick={() => setAsking("erase")}>
          Delete permanently…
        </button>
      </div>
      {asking === "clear" && (
        <Confirm
          key="clear"
          action="Clear history"
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            void act({ type: "clear_history", taskId: task.id, confirm: true }, `Clear the history of “${task.text}”`);
          }}
          busy={busy}
        >
          This deletes {history.length} recorded {history.length === 1 ? "change" : "changes"} to this task. The task itself
          stays as it is.
        </Confirm>
      )}
      {asking === "erase" && (
        <Confirm
          key="erase"
          action="Delete permanently"
          onCancel={() => setAsking(null)}
          onConfirm={async () => {
            const openNext = opener();
            const outcome = await on(task, { type: "erase", confirm: true }, `Permanently delete “${task.text}”`);
            if (outcome.state !== "dropped") openNext(null);
          }}
          busy={busy}
        >
          This deletes the task and its history from Horizon, and it cannot be undone.{" "}
          {task.topic === task.text && "Its topic keeps the same name. "}
          {backupsUntil
            ? `Backups that still contain it are kept until ${instantLabel(backupsUntil, board.settings.timeZone)}. `
            : "No current backup contains it. "}
          Files you exported, the records kept from an import and the planner you imported from may still contain it.
        </Confirm>
      )}
    </>
  );
}
