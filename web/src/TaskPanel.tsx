import { useLayoutEffect, useRef, useState } from "react";
import { api, Refusal, type ListView, type Task } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { Dialog } from "./Dialog.tsx";
import { isTouchFirst, submitOnEnter } from "./enter.ts";
import { openTab, restoreFocus, rowControls, topName } from "./focus.ts";
import { Icon, ICONS } from "./icons.tsx";
import { dateIn, dateLabel, dateLevel, homeLabel, isActive, LEVEL_NAMES, neededLabel, topicsOf } from "./labels.ts";
import { Layer } from "./Layer.tsx";
import { LevelChoice } from "./levels.tsx";
import { MoveList } from "./MoveList.tsx";
import { useNavigation } from "./navigation.ts";
import { NoteLinks } from "./NoteLinks.tsx";
import { useOpenDraft, type OpenDrafts } from "./openDrafts.ts";
import { levelsAt, stepTarget } from "./order.ts";
import { StepButtons } from "./StepButtons.tsx";
import { TaskHistory } from "./TaskHistory.tsx";
import { TaskLinks } from "./TaskLinks.tsx";
import { useLoaded, usePlanner } from "./usePlanner.ts";
import { useSubmit } from "./useSubmit.ts";
import { useTaskActions } from "./useTaskActions.ts";

/** Everything about a task, and everything it can do. `from` is the list it was opened
 * from, and `move` opens the places it can go to at once. */
export function TaskPanel({ taskId, from, move = false }: { taskId: string; from?: ListView; move?: boolean }) {
  const { open } = useNavigation();
  const { value: detail, missing } = useLoaded(() => loadTask(taskId), taskId);
  const list = useCurrentList(from);
  const actions = useTaskActions();
  const openDrafts = useRef(0);
  const [moving, setMoving] = useState(move);
  // What takes the task elsewhere closes the panel, unless something typed in it is
  // not saved yet.
  const leave = (action: () => Promise<unknown>) => {
    setMoving(false);
    if (openDrafts.current === 0) open(null);
    void action();
  };
  // The browser returns focus to what opened it, unless the task moved in its list
  // meanwhile. A link to another list has that list's name take it.
  useLayoutEffect(() => {
    const tab = openTab();
    return () => restoreFocus(() => [...(openTab() === tab ? rowControls(taskId) : []), topName()]);
  }, [taskId]);
  return (
    <Dialog title="Task" onClose={() => open(null)}>
      {missing && <p>{missing}</p>}
      {!detail && !missing && <p className="muted">Loading…</p>}
      {detail && (
        <>
          {!missing && (
            <>
              <About task={detail.task} list={list} moving={moving} onMoving={setMoving} leave={leave} />
              <TaskLinks task={detail.task} linked={detail.linked} openDrafts={openDrafts} />
            </>
          )}
          <EditForm task={detail.task} gone={missing !== null} openDrafts={openDrafts} />
          {!missing && <TaskHistory detail={detail} />}
          {!missing && isActive(detail.task) && (
            <button type="button" className="danger delete" onClick={() => leave(() => actions.remove(detail.task))}>
              <Icon path={ICONS.bin} />
              Delete Task
            </button>
          )}
        </>
      )}
    </Dialog>
  );
}

/** A task with those it is linked to. They come together, so that the panel does not
 * grow under a finger that is about to press something. */
async function loadTask(id: string) {
  const linked = api.linked(id).catch((error: unknown) => {
    // It refuses for a removed task, which can still be opened.
    if (error instanceof Refusal) return [];
    throw error;
  });
  const [detail, tasks] = await Promise.all([api.task(id), linked]);
  return { ...detail, linked: tasks };
}

/** A list as it is now: it may have changed since the task was opened from it. */
function useCurrentList(from: ListView | undefined): ListView | undefined {
  const { board } = usePlanner();
  const topicId = from?.home.topicId;
  // A change to its order is finished only once this has it.
  const topic = useLoaded<ListView | null>(async () => (topicId ? api.topic(topicId) : null), topicId ?? "", true).value;
  return topic ?? board.lists.find(({ home }) => home.kind === from?.home.kind) ?? from;
}

function Placement({ task }: { task: Task }) {
  const { board } = usePlanner();
  const { open, showHome } = useNavigation();
  const today = board.planningDate;
  const home = homeLabel(task);
  const active = isActive(task);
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
      </p>
      {needed && <p className={needed.urgent ? "urgent" : undefined}>{needed.text}</p>}
      {active && task.atRisk && <p className="urgent">At risk: the waits before it end after its date</p>}
      {task.status === "archived" && (
        <p className="muted">Restoring it does not bring back waits between tasks that were dropped when it was removed.</p>
      )}
    </div>
  );
}

interface AboutProps {
  task: Task;
  list: ListView | undefined;
  /** Whether the places it can go to are shown. */
  moving: boolean;
  onMoving: (moving: boolean) => void;
  /** Does what takes the task elsewhere. */
  leave: (action: () => Promise<unknown>) => void;
}

/** Where a task is, and the most used actions. */
function About({ task, list, moving, onMoving, leave }: AboutProps) {
  const { board, now, busyWith } = usePlanner();
  const actions = useTaskActions();
  const moveButton = useRef<HTMLButtonElement>(null);
  const active = isActive(task);
  const levelOf = levelsAt(now, board.settings.timeZone);
  const step = (by: -1 | 1) => list && stepTarget(task.id, list, by, levelOf);
  const byDate = dateLevel(task.deadline, dateIn(now, board.settings.timeZone));
  return (
    <div className="about">
      <div className="where">
        <Placement task={task} />
        {/* One takes the place of another, and its keyboard focus with it. */}
        <div>
          {active && (
            <button ref={moveButton} type="button" aria-expanded={moving} onClick={() => onMoving(!moving)}>
              Move <span aria-hidden="true">▾</span>
            </button>
          )}
          {task.status === "done" && (
            <ActionButton type="button" onClick={() => void actions.on(task, { type: "reopen" }, `Reopen “${task.text}”`)}>
              Reopen
            </ActionButton>
          )}
          {task.status === "archived" && (
            <ActionButton type="button" onClick={() => void actions.on(task, { type: "restore" }, `Restore “${task.text}”`)}>
              Restore
            </ActionButton>
          )}
        </div>
      </div>
      {active && moving && (
        <Layer onClose={() => onMoving(false)} className="opened" opener={moveButton}>
          <MoveList task={task} run={leave} />
        </Layer>
      )}
      {active && (
        <div className="ranks">
          <span aria-hidden="true">Priority</span>
          <LevelChoice level={task.level} saving={busyWith(task.id)} onChange={(level) => void actions.setLevel(task, level)} />
          {list?.order.includes(task.id) && (
            <StepButtons up={step(-1)} down={step(1)} onStep={(place) => void actions.place(task, list, place)} />
          )}
        </div>
      )}
      {active && byDate > task.level && <p className="muted">{LEVEL_NAMES[byDate]} today because of its deadline</p>}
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
    // What is being saved here still counts as one.
    if (openDrafts.current <= 1) open(null);
    else notify({ text: "Something else you typed for this task is not saved yet." });
  });
  const before = draftOf(base);
  const next = { ...draft, deadlineTime: draft.deadline ? draft.deadlineTime : "" };
  const changed = Object.entries(next).filter(([name, value]) => value !== before[name as keyof Draft] || resend.includes(name));
  useOpenDraft(changed.length > 0, openDrafts);

  const save = async () => {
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
        <textarea
          value={draft.text}
          onChange={(event) => change({ text: onOneLine(event.target) })}
          onKeyDown={submitOnEnter}
          enterKeyHint="done"
          rows={2}
          required
          maxLength={2000}
        />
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
        <textarea
          value={draft.note}
          onChange={(event) => change({ note: event.target.value })}
          onKeyDown={isTouchFirst() ? undefined : submitOnEnter}
          rows={3}
          maxLength={5000}
        />
      </label>
      <NoteLinks note={draft.note} />
      <ActionButton type="submit" disabled={changed.length === 0 || removed}>
        Save
      </ActionButton>
    </form>
  );
}

/** The text of a box that wraps but holds one line. Pasted line breaks become spaces,
 * and the cursor stays where it is. */
function onOneLine(box: HTMLTextAreaElement): string {
  if (box.value.includes("\n")) {
    const { selectionStart, selectionEnd } = box;
    box.value = box.value.replaceAll("\n", " ");
    box.setSelectionRange(selectionStart, selectionEnd);
  }
  return box.value;
}
