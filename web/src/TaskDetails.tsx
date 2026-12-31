import { useRef, useState } from "react";
import { api, type Blocker, type Delay, type Task, type TaskDetail } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { Dialog } from "./Dialog.tsx";
import { useKeptFocus } from "./focus.ts";
import { dateLabel, delayLabel, historyLabel, homeLabel, instantLabel, neededLabel, topicsOf } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { NoteLinks } from "./NoteLinks.tsx";
import { useOpenDraft, type OpenDrafts } from "./openDrafts.ts";
import { DelayFields, NO_DELAY } from "./pickers.tsx";
import { useLoaded, usePlanner } from "./usePlanner.ts";
import { useSubmit } from "./useSubmit.ts";
import { useTaskActions } from "./useTaskActions.ts";
import { WaitAnswer } from "./WaitAnswer.tsx";

export function TaskDetails({ taskId }: { taskId: string }) {
  const { open } = useNavigation();
  const { value: detail, missing } = useLoaded(() => api.task(taskId), taskId);
  const openDrafts = useRef(0);
  return (
    <Dialog title="Task" onClose={() => open(null)}>
      {missing && <p>{missing}</p>}
      {!detail && !missing && <p className="muted">Loading…</p>}
      {detail && (
        <>
          {!missing && <Placement task={detail.task} />}
          <EditForm task={detail.task} gone={missing !== null} openDrafts={openDrafts} />
          {!missing && (
            <>
              <Waiting task={detail.task} openDrafts={openDrafts} />
              <FollowUps task={detail.task} />
              <History detail={detail} />
              <Permanent detail={detail} />
            </>
          )}
        </>
      )}
    </Dialog>
  );
}

function Placement({ task }: { task: Task }) {
  const { board } = usePlanner();
  const { open, showHome } = useNavigation();
  const { on } = useTaskActions();
  const today = board.planningDate;
  const home = homeLabel(task);
  const active = task.status === "open" || task.status === "waiting";
  const status = {
    open: "To do in",
    waiting: "Waiting in",
    done: `Completed${task.completedOn ? ` ${dateLabel(task.completedOn, today)}` : ", with no date recorded"}, in`,
    archived: `Removed ${dateLabel(task.archivedOn ?? today, today)}, was in`,
  }[task.status];
  const needed = active ? neededLabel(task, today) : null;
  // An archived topic is in no list.
  const listed = task.home.kind !== "topic" || topicsOf(board).some(({ id }) => id === task.home.topicId);
  return (
    <div>
      {task.status === "archived" && <h3>{task.text}</h3>}
      <p>
        {status}{" "}
        {task.status !== "archived" && listed ? (
          <button
            type="button"
            className="link"
            aria-label={`Show in ${home}`}
            onClick={() => {
              open(null);
              showHome(task.home);
            }}
          >
            {home}
          </button>
        ) : (
          home
        )}
        {task.status === "open" && task.home.kind !== "now" && task.inNow && ", and in Next"}
        {active && (
          <button type="button" className="link beside" onClick={() => open({ kind: "menu", task, list: null, start: "move" })}>
            Move
          </button>
        )}
      </p>
      {needed && <p className={needed.urgent ? "urgent" : undefined}>{needed.text}</p>}
      {active && task.atRisk && <p className="urgent">At risk: the waits before it end after its date</p>}
      {task.status === "archived" && (
        <p className="muted">Restoring it does not bring back waits between tasks that were dropped when it was removed.</p>
      )}
      {(task.status === "done" || task.status === "archived") && (
        <div className="choices">
          {task.status === "done" && (
            <ActionButton type="button" onClick={() => void on(task, { type: "reopen" }, `Reopen “${task.text}”`)}>
              Reopen
            </ActionButton>
          )}
          {task.status === "archived" && (
            <ActionButton type="button" onClick={() => void on(task, { type: "restore" }, `Restore “${task.text}”`)}>
              Restore
            </ActionButton>
          )}
        </div>
      )}
    </div>
  );
}

interface Draft {
  text: string;
  note: string;
  deadline: string;
  deadlineTime: string;
}

function draftOf(task: Task): Draft {
  return {
    text: task.text,
    note: task.note ?? "",
    deadline: task.deadline ?? "",
    deadlineTime: task.deadlineTime ?? "",
  };
}

function EditForm({ task, gone, openDrafts }: { task: Task; gone: boolean; openDrafts: OpenDrafts }) {
  const { onlyOwnChanges, notify } = usePlanner();
  const { open } = useNavigation();
  const { on } = useTaskActions();
  // Once editing starts, the draft stays tied to the version it started from,
  // so that a newer one is never overwritten unseen. What was sent without being
  // saved is sent again, even if it was changed back since.
  const [edit, setEdit] = useState<{ base: Task; draft: Draft; resend: string[] } | null>(null);
  // What was just saved stands in for the task until that version is loaded.
  const [saved, setSaved] = useState<Task | null>(null);
  const latest = saved && saved.rev > task.rev ? saved : task;
  const base = edit?.base ?? latest;
  const draft = edit?.draft ?? draftOf(latest);
  const removed = gone || task.status === "archived";
  const resend = edit?.resend ?? [];
  const change = (part: Partial<Draft>) => setEdit({ base, draft: { ...draft, ...part }, resend });
  const submit = useSubmit(draft, () => {
    if (openDrafts.current === 0) open(null);
    else notify({ text: "The date or wait you changed in this task is not saved yet." });
  });

  const save = async () => {
    const before = draftOf(base);
    const next = { ...draft, deadlineTime: draft.deadline ? draft.deadlineTime : "" };
    const changed = Object.entries(next).filter(([name, value]) => value !== before[name as keyof Draft] || resend.includes(name));
    const outcome = await submit(() => on(base, { type: "edit", ...Object.fromEntries(changed) }, `Edit “${base.text}”`));
    if (outcome.state === "unsaved") {
      setEdit((now) => now && { ...now, resend: changed.map(([name]) => name) });
    } else if (outcome.state === "saved") {
      // Anything typed since is a change to what was just saved.
      const stored = { ...base, ...next, rev: outcome.rev ?? base.rev };
      setSaved(stored);
      setEdit((now) => (now && now.draft !== draft ? { base: stored, draft: now.draft, resend: [] } : null));
    }
  };

  // What the owner typed stays readable even if the task went away meanwhile.
  if (removed && !edit) return null;
  return (
    <form
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {removed && (
        <p role="status">
          {gone ? "This task was deleted, so your edit can’t be saved." : "This task was removed. Restore it to save your edit."}
        </p>
      )}
      {!removed && !onlyOwnChanges(task.id, base.rev, latest.rev) && (
        <p role="status">
          This task changed since you started editing.{" "}
          <button type="button" onClick={() => setEdit(null)}>
            Load the latest version
          </button>
        </p>
      )}
      <label>
        Task
        <textarea value={draft.text} onChange={(event) => change({ text: event.target.value })} rows={2} required maxLength={2000} />
      </label>
      <div className="inline">
        <label className="medium">
          Deadline
          <input type="date" value={draft.deadline} onChange={(event) => change({ deadline: event.target.value })} />
        </label>
        <label className="medium">
          Time
          <input
            type="time"
            value={draft.deadlineTime}
            disabled={!draft.deadline}
            onChange={(event) => change({ deadlineTime: event.target.value })}
          />
        </label>
      </div>
      <label>
        Note
        <textarea value={draft.note} onChange={(event) => change({ note: event.target.value })} rows={3} maxLength={5000} />
      </label>
      <NoteLinks note={draft.note} />
      <ActionButton type="submit" disabled={!edit || removed}>
        Save
      </ActionButton>
    </form>
  );
}

function Waiting({ task, openDrafts }: { task: Task; openDrafts: OpenDrafts }) {
  if (!task.blockers?.length) return null;
  return (
    <section className="panel">
      <h3>Waits for</h3>
      <ul>
        {task.blockers.map((blocker) => (
          <BlockerItem key={blocker.linkId} task={task} blocker={blocker} openDrafts={openDrafts} />
        ))}
      </ul>
    </section>
  );
}

function BlockerItem({ task, blocker, openDrafts }: { task: Task; blocker: Blocker; openDrafts: OpenDrafts }) {
  const { board } = usePlanner();
  const { open } = useNavigation();
  const { on, unlink } = useTaskActions();
  // The draft keeps the version of the task it started from, so that a newer one is
  // never overwritten unseen.
  const [delay, setDelay] = useState<{ base: Task; value: Delay } | null>(null);
  const active = task.status === "open" || task.status === "waiting";
  const savedDelay = blocker.delay ?? NO_DELAY;
  // A draft counts only when it says something else than what is saved.
  useOpenDraft(active && delay !== null && delayLabel(delay.value) !== delayLabel(savedDelay), openDrafts);
  const { linkId, prereqId, text } = blocker;
  return (
    <li>
      <span className={blocker.satisfied ? "met" : ""}>
        {blocker.asks && "Did "}
        <button type="button" className="link" aria-label={`Open “${text}”`} onClick={() => open({ kind: "task", taskId: prereqId })}>
          {text}
        </button>
        {blocker.asks
          ? " come through?"
          : blocker.asksAt
            ? ` is done. Horizon asks ${instantLabel(blocker.asksAt, board.settings.timeZone)}`
            : savedDelay.n > 0 && `, then a wait of ${delayLabel(savedDelay)}`}
        {blocker.satisfied && " (done)"}
      </span>
      {active && (
        <>
          <div className="choices">
            <button type="button" onClick={() => setDelay(delay ? null : { base: task, value: savedDelay })}>
              Change
            </button>
            <ActionButton type="button" onClick={() => void unlink(task, blocker)}>
              Unlink
            </ActionButton>
          </div>
          {blocker.asksAt && (
            <WaitAnswer task={task} linkId={linkId} prereqText={text} yes="It came through" openDrafts={openDrafts} />
          )}
          {delay && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                setDelay(null);
                void on(delay.base, { type: "set_delay", linkId, delay: delay.value }, `Change the wait after “${text}”`);
              }}
            >
              <DelayFields value={delay.value} onChange={(value) => setDelay({ ...delay, value })} />
              <button type="submit">Save wait</button>
            </form>
          )}
        </>
      )}
    </li>
  );
}

function FollowUps({ task }: { task: Task }) {
  const { open } = useNavigation();
  const { value: tasks } = useLoaded(api.tasks, "tasks");
  const waiting = tasks?.filter((other) => task.dependents?.includes(other.id)) ?? [];
  if (waiting.length === 0) return null;
  return (
    <section className="panel">
      <h3>Waiting for this</h3>
      <ul>
        {waiting.map((other) => (
          <li key={other.id}>
            <button type="button" className="link" onClick={() => open({ kind: "task", taskId: other.id })}>
              {other.text}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function History({ detail }: { detail: TaskDetail }) {
  const { board } = usePlanner();
  return (
    <section className="panel">
      <h3>History</h3>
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
    </section>
  );
}

function Permanent({ detail: { task, history, backupsUntil } }: { detail: TaskDetail }) {
  const { board, busy, act } = usePlanner();
  const { opener } = useNavigation();
  const { on } = useTaskActions();
  const [asking, setAsking] = useState<"clear" | "erase" | null>(null);
  return (
    <section className="panel">
      <h3>Permanent changes</h3>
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
    </section>
  );
}

export function Confirm({
  action,
  busy,
  onConfirm,
  onCancel,
  children,
}: {
  action: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children: React.ReactNode;
}) {
  const group = useKeptFocus<HTMLDivElement>();
  return (
    <div ref={group} className="confirm" role="group" aria-label={action}>
      <p>{children}</p>
      <div className="choices">
        <button type="button" className="danger" disabled={busy} onClick={onConfirm}>
          {action}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
