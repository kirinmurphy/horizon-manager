import { useId, useState, type FormEvent } from "react";
import type { Delay, Home, ListView, Task } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { Dialog } from "./Dialog.tsx";
import { blockerLabel, isHighlighted, isIn, LIST_NAMES, topicsOf } from "./labels.ts";
import { useNavigation, type MenuStep } from "./navigation.ts";
import { stepTarget } from "./order.ts";
import { DelayFields, NO_DELAY, TaskPicker } from "./pickers.tsx";
import { usePlanner } from "./usePlanner.ts";
import { useSubmit } from "./useSubmit.ts";
import { useTaskActions } from "./useTaskActions.ts";

/** Everything a task can do without precise gestures. */
export function TaskMenu({ task, list, start }: { task: Task; list: ListView | null; start: MenuStep }) {
  const { open } = useNavigation();
  const [step, setStep] = useState(start);
  const close = () => open(null);
  return (
    <Dialog title={task.text} onClose={close}>
      {step === "actions" && <Actions task={task} list={list} onStep={setStep} />}
      {step === "move" && <Move task={task} onStep={setStep} />}
      {step === "topic" && <MoveToTopic task={task} />}
      {step === "follow-up" && <FollowUp task={task} />}
      {step === "wait-task" && <WaitForTask task={task} />}
      {step === "before" && <AddBefore task={task} />}
      {step !== "actions" && step !== start && (
        <footer>
          <button type="button" onClick={() => setStep(start)}>
            Back
          </button>
        </footer>
      )}
    </Dialog>
  );
}

function Actions({ task, list, onStep }: { task: Task; list: ListView | null; onStep: (step: MenuStep) => void }) {
  const { open } = useNavigation();
  const { board, now } = usePlanner();
  const actions = useTaskActions();
  const lit = (other: Task) => isHighlighted(other, now, board.settings.timeZone);
  const up = list && stepTarget(task.id, list, -1, lit);
  const down = list && stepTarget(task.id, list, 1, lit);
  const run = (action: () => Promise<unknown>) => () => {
    open(null);
    void action();
  };
  return (
    <div className="menu">
      <Move task={task} onStep={onStep} />
      <button type="button" onClick={() => open({ kind: "task", taskId: task.id })}>
        Details and history
      </button>
      <button type="button" onClick={run(() => actions.highlight(task))}>
        {task.circled ? "Remove highlight" : "Highlight"}
      </button>
      {list?.order.includes(task.id) && (
        <div className="pair">
          <ActionButton type="button" disabled={!up} onClick={run(async () => up && actions.place(task, list, up))}>
            Move up
          </ActionButton>
          <ActionButton type="button" disabled={!down} onClick={run(async () => down && actions.place(task, list, down))}>
            Move down
          </ActionButton>
        </div>
      )}
      <button type="button" onClick={() => onStep("follow-up")}>
        Add a follow-up task…
      </button>
      <button type="button" onClick={() => onStep("before")}>
        Add a task to do first…
      </button>
      <button type="button" onClick={() => onStep("wait-task")}>
        Wait for another task…
      </button>
      <button type="button" className="danger" onClick={run(() => actions.remove(task))}>
        Remove
      </button>
    </div>
  );
}

/** Every place a task can go, one press each, except the one it is in. */
function Move({ task, onStep }: { task: Task; onStep: (step: MenuStep) => void }) {
  const { open } = useNavigation();
  const { board } = usePlanner();
  const { move, takeOutOfNow } = useTaskActions();
  const inTheWay = task.blockers?.find((blocker) => !blocker.satisfied);
  const reason = useId();
  const run = (action: () => Promise<unknown>) => () => {
    open(null);
    void action();
  };
  return (
    <section aria-label="Move to">
      <h3>Move to</h3>
      <div className="choices">
        {!isIn(task, { kind: "now" }) && (
          <button
            type="button"
            disabled={task.status === "waiting"}
            aria-describedby={inTheWay && reason}
            onClick={run(() => move(task, { kind: "now" }))}
          >
            Put in Now
          </button>
        )}
        {task.inNow && (
          <button type="button" onClick={run(() => takeOutOfNow(task))}>
            Take out of Now
          </button>
        )}
        {(["soon", "eventually"] as const)
          .filter((kind) => task.home.kind !== kind)
          .map((kind) => (
            <button key={kind} type="button" onClick={run(() => move(task, { kind }))}>
              {LIST_NAMES[kind]}
            </button>
          ))}
        <button type="button" onClick={() => onStep("topic")}>
          {task.home.kind === "topic" ? "Another topic…" : "A topic…"}
        </button>
      </div>
      {task.status === "waiting" && inTheWay && (
        <p id={reason} className="muted">
          It cannot go in Now yet. {blockerLabel(inTheWay, board.settings.timeZone)}
        </p>
      )}
    </section>
  );
}

/** Chooses a topic, or names a new one. */
function MoveToTopic({ task }: { task: Task }) {
  const { open } = useNavigation();
  const { board } = usePlanner();
  const { move } = useTaskActions();
  const [name, setName] = useState("");
  const [keep, setKeep] = useState(true);
  const inNow = isIn(task, { kind: "now" });
  const topics = topicsOf(board).filter((topic) => topic.id !== task.home.topicId);
  const go = (home: Home, newTopic?: string) => {
    open(null);
    void move(task, home, { inNow: inNow && !keep ? false : undefined, newTopic });
  };
  return (
    <div className="picker">
      {inNow && (
        <label className="option">
          <input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} />
          Keep it in Now
        </label>
      )}
      {topics.length > 0 && (
        <ul className="matches" aria-label="Topics">
          {topics.map((topic) => (
            <li key={topic.id}>
              <button type="button" onClick={() => go({ kind: "topic", topicId: topic.id })}>
                {topic.name} <small>{LIST_NAMES[topic.list]}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="inline"
        onSubmit={(event) => {
          event.preventDefault();
          go({ kind: "topic" }, name.trim());
        }}
      >
        <label>
          New topic
          <input value={name} onChange={(event) => setName(event.target.value)} pattern=".*\S.*" required maxLength={2000} />
        </label>
        <button type="submit">Create and move</button>
      </form>
    </div>
  );
}

function FollowUp({ task }: { task: Task }) {
  const { act } = usePlanner();
  const { open } = useNavigation();
  const [text, setText] = useState("");
  const [delay, setDelay] = useState<Delay>(NO_DELAY);
  const submit = useSubmit({ text, delay }, () => open(null));
  const save = (event: FormEvent) => {
    event.preventDefault();
    void submit(() =>
      act({ type: "create", text, prereqId: task.id, delay }, `Add “${text}” after “${task.text}”`),
    );
  };
  return (
    <form onSubmit={save}>
      <h3>Add a follow-up task</h3>
      <label>
        Follow-up task
        <input value={text} onChange={(event) => setText(event.target.value)} required maxLength={2000} />
      </label>
      <p className="preview">
        “{text || "The follow-up"}” waits for “{task.text}”
      </p>
      <SharedTopic tasks={[task]} />
      <DelayFields value={delay} onChange={setDelay} />
      <footer>
        <ActionButton type="submit">Add follow-up</ActionButton>
      </footer>
    </form>
  );
}

function WaitForTask({ task }: { task: Task }) {
  const [prereq, setPrereq] = useState<Task | null>(null);
  if (prereq) return <LinkForm task={task} prereq={prereq} />;
  const linked = task.blockers?.map((blocker) => blocker.prereqId) ?? [];
  return <TaskPicker label={`“${task.text}” waits for`} offers={(other) => other.id !== task.id && !linked.includes(other.id)} onPick={setPrereq} />;
}

/** Shows which task waits for which before linking them. */
export function LinkForm({ task, prereq }: { task: Task; prereq: Task }) {
  const { open } = useNavigation();
  const { on } = useTaskActions();
  const [delay, setDelay] = useState<Delay>(NO_DELAY);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        open(null);
        void on(task, { type: "link", prereqId: prereq.id, delay }, `Make “${task.text}” wait for “${prereq.text}”`);
      }}
    >
      <p className="preview">
        “{task.text}” waits for “{prereq.text}”
      </p>
      <SharedTopic tasks={[task, prereq]} />
      <DelayFields value={delay} onChange={setDelay} />
      <footer>
        <button type="submit">Link them</button>
        <button type="button" onClick={() => open(null)}>
          Cancel
        </button>
      </footer>
    </form>
  );
}

/** Says where linked tasks go, unless each has a topic already. */
function SharedTopic({ tasks }: { tasks: Task[] }) {
  if (tasks.every((task) => task.home.kind === "topic")) return null;
  return <p className="muted">They will share a topic.</p>;
}

/** Adds a task that this one waits for, such as getting an estimate. */
function AddBefore({ task }: { task: Task }) {
  const { open } = useNavigation();
  const { on } = useTaskActions();
  const [text, setText] = useState("");
  const [deadline, setDeadline] = useState("");
  const submit = useSubmit({ text, deadline }, () => open(null));
  const save = (event: FormEvent) => {
    event.preventDefault();
    void submit(() => on(task, { type: "create_before", text, deadline }, `Add “${text}” before “${task.text}”`));
  };
  return (
    <form onSubmit={save}>
      <h3>Add a task to do first</h3>
      <label>
        Task to do first
        <input value={text} onChange={(event) => setText(event.target.value)} placeholder="Get an estimate" required maxLength={2000} />
      </label>
      <label>
        Deadline
        <input type="date" value={deadline} onChange={(event) => setDeadline(event.target.value)} />
      </label>
      <p className="preview">
        “{task.text}” waits for “{text || "the new task"}”
      </p>
      <SharedTopic tasks={[task]} />
      <footer>
        <ActionButton type="submit">Add task</ActionButton>
      </footer>
    </form>
  );
}
