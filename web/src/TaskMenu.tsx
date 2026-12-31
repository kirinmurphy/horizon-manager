import { useId, useState, type FormEvent } from "react";
import { api, type Blocker, type Delay, type Home, type ListView, type Task } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { Dialog } from "./Dialog.tsx";
import { blockerLabel, homeLabel, isIn, LIST_NAMES, topicsOf } from "./labels.ts";
import { LevelChoice } from "./levels.tsx";
import { useNavigation, type MenuStep } from "./navigation.ts";
import { levelsAt, stepTarget } from "./order.ts";
import { DelayFields, NO_DELAY, TaskPicker } from "./pickers.tsx";
import { useLoaded, usePlanner } from "./usePlanner.ts";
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
      {step === "unlink" && <Unlink task={task} />}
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
  const { board, now, busyWith } = usePlanner();
  const actions = useTaskActions();
  const levelOf = levelsAt(now, board.settings.timeZone);
  const up = list && stepTarget(task.id, list, -1, levelOf);
  const down = list && stepTarget(task.id, list, 1, levelOf);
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
      <LevelChoice level={task.level} saving={busyWith(task.id)} onChange={(level) => void actions.setLevel(task, level)} />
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
      {(inTheWay(task).length > 0 || (task.dependents?.length ?? 0) > 0) && (
        <button type="button" onClick={() => onStep("unlink")}>
          Unlink…
        </button>
      )}
      <button type="button" className="danger" onClick={run(() => actions.remove(task))}>
        Remove
      </button>
    </div>
  );
}

/** The links that hold a task up. */
function inTheWay(task: Task): Blocker[] {
  return task.blockers?.filter((blocker) => !blocker.satisfied) ?? [];
}

/** Every place a task can go, one press each, except the one it is in. */
function Move({ task, onStep }: { task: Task; onStep: (step: MenuStep) => void }) {
  const { open } = useNavigation();
  const { board } = usePlanner();
  const { move, takeOutOfNow } = useTaskActions();
  const [first] = inTheWay(task);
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
            aria-describedby={first && reason}
            onClick={run(() => move(task, { kind: "now" }))}
          >
            Put in Next
          </button>
        )}
        {task.inNow && (
          <button type="button" onClick={run(() => takeOutOfNow(task))}>
            Take out of Next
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
      {task.status === "waiting" && first && (
        <p id={reason} className="muted">
          It cannot go in Next yet. {blockerLabel(first, board.settings.timeZone)}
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
          Keep it in Next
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
  const [topicName, setTopicName] = useState<string>();
  const submit = useSubmit({ text, delay, topicName }, () => open(null));
  const save = (event: FormEvent) => {
    event.preventDefault();
    void submit(() =>
      act({ type: "create", text, prereqId: task.id, delay, name: topicName }, `Add “${text}” after “${task.text}”`),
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
      <SharedTopic tasks={[task]} name={topicName} onName={setTopicName} />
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
  const [topicName, setTopicName] = useState<string>();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        open(null);
        void on(task, { type: "link", prereqId: prereq.id, delay, name: topicName }, `Make “${task.text}” wait for “${prereq.text}”`);
      }}
    >
      <p className="preview">
        “{task.text}” waits for “{prereq.text}”
      </p>
      <SharedTopic tasks={[task, prereq]} name={topicName} onName={setTopicName} />
      {!(prereq.status === "done" && delay.n === 0) && <WhereItWaits task={task} prereq={prereq} newTopic={topicName} />}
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

/** Says which topic linked tasks will share, or offers to make one when none has any. */
function SharedTopic({ tasks, name, onName }: { tasks: Task[]; name: string | undefined; onName: (name: string | undefined) => void }) {
  const inTopic = tasks.filter((task) => task.home.kind === "topic");
  if (tasks.length > 1 && inTopic.length === tasks.length) return null;
  if (inTopic[0]) return <p className="muted">They will share the topic “{homeLabel(inTopic[0])}”.</p>;
  return (
    <div>
      <label className="option">
        <input type="checkbox" checked={name !== undefined} onChange={(event) => onName(event.target.checked ? "" : undefined)} />
        Make a topic for them
      </label>
      {name !== undefined && (
        <label>
          Topic name
          <input value={name} onChange={(event) => onName(event.target.value)} autoFocus pattern=".*\S.*" required maxLength={2000} />
        </label>
      )}
    </div>
  );
}

/** Says where a task goes when it has to wait: Next holds only what can start, and
 * the nearer lists hold nothing behind a task in Eventually. */
function WhereItWaits({ task, prereq, newTopic }: { task: Task; prereq?: Task; newTopic: string | undefined }) {
  const inNext = task.home.kind === "now" || task.inNow === true;
  const topic = [task, prereq].find((either) => either?.home.kind === "topic");
  const later = !topic && newTopic === undefined && prereq?.home.kind === "eventually" && prereq.status !== "done";
  if (!inNext && !(later && task.home.kind === "soon")) return null;
  const topicName = topic ? homeLabel(topic) : newTopic;
  const to = later ? LIST_NAMES.eventually : topicName === undefined ? LIST_NAMES.soon : topicName ? `the topic “${topicName}”` : "the new topic";
  const move = task.inNow ? "leaves Next and stays in" : `moves from ${homeLabel(task)} to`;
  return (
    <p className="muted">
      “{task.text}” has to wait, so it {move} {to}
      {later && `, where “${prereq.text}” is`}.
    </p>
  );
}

/** Every link of a task, in either direction, to take away. */
function Unlink({ task }: { task: Task }) {
  const { open } = useNavigation();
  const { unlink } = useTaskActions();
  const { value: tasks } = useLoaded(api.tasks, "tasks");
  const behind = tasks?.filter(({ id }) => task.dependents?.includes(id)) ?? [];
  const links = [
    ...inTheWay(task).map((blocker) => ({ next: task, blocker })),
    ...behind.flatMap((next) => inTheWay(next).filter(({ prereqId }) => prereqId === task.id).map((blocker) => ({ next, blocker }))),
  ];
  return (
    <section>
      <h3>Unlink</h3>
      {tasks && links.length === 0 && <p className="muted">It is not linked any more.</p>}
      <ul className="links">
        {links.map(({ next, blocker }) => (
          <li key={blocker.linkId}>
            <span>
              “{next.text}” waits for “{blocker.text}”
            </span>
            <button
              type="button"
              aria-label={`Unlink “${next.text}” from “${blocker.text}”`}
              onClick={() => {
                open(null);
                void unlink(next, blocker);
              }}
            >
              Unlink
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Adds a task that this one waits for, such as getting an estimate. */
function AddBefore({ task }: { task: Task }) {
  const { open } = useNavigation();
  const { on } = useTaskActions();
  const [text, setText] = useState("");
  const [deadline, setDeadline] = useState("");
  const [topicName, setTopicName] = useState<string>();
  const submit = useSubmit({ text, deadline, topicName }, () => open(null));
  const save = (event: FormEvent) => {
    event.preventDefault();
    void submit(() => on(task, { type: "create_before", text, deadline, name: topicName }, `Add “${text}” before “${task.text}”`));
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
      <SharedTopic tasks={[task]} name={topicName} onName={setTopicName} />
      <WhereItWaits task={task} newTopic={topicName} />
      <footer>
        <ActionButton type="submit">Add task</ActionButton>
      </footer>
    </form>
  );
}
