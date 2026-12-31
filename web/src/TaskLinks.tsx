import { useState, type FormEvent, type ReactNode } from "react";
import { type Blocker, type Delay, type Task } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { Dialog } from "./Dialog.tsx";
import { delayLabel, homeLabel, instantLabel, inTheWay, isActive, LIST_NAMES } from "./labels.ts";
import { Layer } from "./Layer.tsx";
import { useOpenDraft, type OpenDrafts } from "./openDrafts.ts";
import { UNORDERED } from "./order.ts";
import { useNavigation } from "./navigation.ts";
import { DelayFields, NO_DELAY, TaskPicker } from "./pickers.tsx";
import { RemovedNote } from "./RemovedNote.tsx";
import { TaskRow } from "./TaskRow.tsx";
import { usePlanner } from "./usePlanner.ts";
import { useSubmit } from "./useSubmit.ts";
import { useTaskActions } from "./useTaskActions.ts";
import { useAskAgain, WaitAnswer } from "./WaitAnswer.tsx";

interface FormProps {
  task: Task;
  openDrafts?: OpenDrafts;
  onClose: () => void;
}

/** The forms that link a task to another, by the button that opens each and names it. */
const FORMS = { "Add a follow up task": FollowUp, "Add a task to do first": AddBefore, "Link to a task to do first": WaitForTask };

/** What a task waits for and what waits for it, with what adds to either. `linked` has
 * the tasks at the other end. */
export function TaskLinks({ task, linked, openDrafts }: { task: Task; linked: Task[]; openDrafts: OpenDrafts }) {
  const [opened, setOpened] = useState<keyof typeof FORMS | null>(null);
  const Form = opened && FORMS[opened];
  const behind = linked.filter(({ id }) => task.dependents?.includes(id));
  const ahead = task.blockers ?? [];
  const active = isActive(task);
  const close = () => setOpened(null);
  if (!active && !opened && behind.length + ahead.length === 0) return null;
  return (
    <section className="panel links" aria-label="Links">
      {ahead.length > 0 && (
        <>
          <h3>Waits for</h3>
          <ul className="tasks" aria-label="Waits for">
            {ahead.map((blocker) => (
              <Ahead
                key={blocker.linkId}
                task={task}
                blocker={blocker}
                prereq={linked.find(({ id }) => id === blocker.prereqId)}
                openDrafts={openDrafts}
              />
            ))}
          </ul>
        </>
      )}
      {behind.length > 0 && (
        <>
          <h3>Waiting for this</h3>
          <ul className="tasks" aria-label="Waiting for this">
            {behind.map((next) => (
              <Behind key={next.id} task={task} next={next} />
            ))}
          </ul>
        </>
      )}
      {active && (
        <div className="adds">
          {(Object.keys(FORMS) as (keyof typeof FORMS)[]).map((name) => (
            <button key={name} type="button" className="link" aria-haspopup="dialog" onClick={() => setOpened(name)}>
              {name}
            </button>
          ))}
        </div>
      )}
      {Form && (
        <Dialog title={opened} onClose={close}>
          <Form task={task} openDrafts={openDrafts} onClose={close} />
        </Dialog>
      )}
    </section>
  );
}

/** A task that waits for this one. */
function Behind({ task, next }: { task: Task; next: Task }) {
  const link = inTheWay(next).find(({ prereqId }) => prereqId === task.id);
  return <TaskRow task={next} list={UNORDERED} link={{ end: isActive(task) && link && <Unlink next={next} blocker={link} /> }} />;
}

function Unlink({ next, blocker }: { next: Task; blocker: Blocker }) {
  const { unlink } = useTaskActions();
  return (
    <ActionButton type="button" className="unlink" aria-label={`Unlink “${next.text}” from “${blocker.text}”`} onClick={() => void unlink(next, blocker)}>
      Unlink
    </ActionButton>
  );
}

/** A task that this one waits for, with the wait after it. */
function Ahead({ task, blocker, prereq, openDrafts }: { task: Task; blocker: Blocker; prereq: Task | undefined; openDrafts: OpenDrafts }) {
  const { board } = usePlanner();
  const { open } = useNavigation();
  const { on } = useTaskActions();
  // The draft keeps the version of the task it started from, so that a newer one is
  // never overwritten unseen.
  const [delay, setDelay] = useState<{ base: Task; value: Delay } | null>(null);
  // Removing the task replaces the row that this is typed in.
  const askAgain = useAskAgain();
  const active = isActive(task);
  const savedDelay = blocker.delay ?? NO_DELAY;
  // A draft counts only when it says something else than what is saved.
  useOpenDraft(delay !== null && delayLabel(delay.value) !== delayLabel(savedDelay), openDrafts);
  const { linkId, text } = blocker;
  const change = savedDelay.n > 0 ? "Change the wait" : "Add a wait";
  const wait = waitLabel(blocker, board.settings.timeZone);
  // A removed task has nothing to change here, but keeps what was typed.
  const below = (wait || active || delay) && (
    <div className="below">
      <p>
        {wait && <span>{wait}</span>}
        {active && (
          <button
            type="button"
            className="link"
            aria-label={`${change} for “${text}”`}
            aria-expanded={delay !== null}
            onClick={() => setDelay(delay ? null : { base: task, value: savedDelay })}
          >
            {change}
          </button>
        )}
      </p>
      {blocker.asksAt && (
        <WaitAnswer task={task} linkId={linkId} prereqText={text} yes="It came through" openDrafts={openDrafts} askAgain={askAgain} />
      )}
      {delay && (
        <Layer onClose={() => setDelay(null)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setDelay(null);
              void on(delay.base, { type: "set_delay", linkId, delay: delay.value }, `Change the wait after “${text}”`);
            }}
          >
            <DelayFields value={delay.value} onChange={(value) => setDelay({ ...delay, value })} />
            <RemovedNote task={task} />
            <button type="submit" disabled={!active}>
              Save wait
            </button>
          </form>
        </Layer>
      )}
    </div>
  );
  const end = active && <Unlink next={task} blocker={blocker} />;
  if (prereq) return <TaskRow task={prereq} list={UNORDERED} link={{ end, below }} />;
  // A removed task keeps what it waits for, but the service lists nothing linked to it.
  return (
    <li>
      <div className="task">
        <div className="body">
          <button type="button" className="text" onClick={() => open({ kind: "task", taskId: blocker.prereqId })}>
            {text}
          </button>
        </div>
        {end}
      </div>
      {below}
    </li>
  );
}

/** The wait after a task that comes first, if there is one. */
function waitLabel({ delay = NO_DELAY, satisfied, asks, asksAt }: Blocker, zone: string): string | null {
  if (satisfied) return delay.n > 0 ? `The wait of ${delayLabel(delay)} is over` : null;
  if (asks) return "Did it come through?";
  if (asksAt) return `Horizon asks ${instantLabel(asksAt, zone)}`;
  return delay.n > 0 ? `Then a wait of ${delayLabel(delay)}` : null;
}

function FollowUp({ task, openDrafts, onClose }: FormProps) {
  const { act } = usePlanner();
  const [text, setText] = useState("");
  const [delay, setDelay] = useState<Delay>(NO_DELAY);
  const [topicName, setTopicName] = useState<string>();
  const submit = useSubmit({ text, delay, topicName }, onClose);
  useOpenDraft(text !== "" || delay.n > 0 || Boolean(topicName), openDrafts);
  const save = (event: FormEvent) => {
    event.preventDefault();
    void submit(() =>
      act({ type: "create", text, prereqId: task.id, delay, name: topicName }, `Add “${text}” after “${task.text}”`),
    );
  };
  return (
    <form onSubmit={save}>
      <label>
        Follow-up task
        <input value={text} autoFocus data-first onChange={(event) => setText(event.target.value)} required maxLength={2000} />
      </label>
      <p className="preview">
        “{text || "The follow-up"}” waits for “{task.text}”
      </p>
      <SharedTopic tasks={[task]} name={topicName} onName={setTopicName} />
      <DelayFields value={delay} onChange={setDelay} />
      <FormEnd task={task} onClose={onClose}>
        Add follow-up
      </FormEnd>
    </form>
  );
}

/** Adds a task that this one waits for, such as getting an estimate. */
function AddBefore({ task, openDrafts, onClose }: FormProps) {
  const { on } = useTaskActions();
  const [text, setText] = useState("");
  const [deadline, setDeadline] = useState("");
  const [topicName, setTopicName] = useState<string>();
  const submit = useSubmit({ text, deadline, topicName }, onClose);
  useOpenDraft(text !== "" || deadline !== "" || Boolean(topicName), openDrafts);
  const save = (event: FormEvent) => {
    event.preventDefault();
    void submit(() => on(task, { type: "create_before", text, deadline, name: topicName }, `Add “${text}” before “${task.text}”`));
  };
  return (
    <form onSubmit={save}>
      <label>
        Task to do first
        <input
          value={text}
          autoFocus
          data-first
          onChange={(event) => setText(event.target.value)}
          placeholder="Get an estimate"
          required
          maxLength={2000}
        />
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
      <FormEnd task={task} onClose={onClose}>
        Add task
      </FormEnd>
    </form>
  );
}

function WaitForTask({ task, openDrafts, onClose }: FormProps) {
  const [prereq, setPrereq] = useState<Task | null>(null);
  if (prereq) return <LinkForm task={task} prereq={prereq} openDrafts={openDrafts} onClose={onClose} />;
  const linked = task.blockers?.map((blocker) => blocker.prereqId) ?? [];
  return (
    // The browser would have Escape only clear the search.
    <Layer onClose={onClose}>
      <TaskPicker label={`“${task.text}” waits for`} offers={(other) => other.id !== task.id && !linked.includes(other.id)} onPick={setPrereq} autoFocus />
      <footer>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </footer>
    </Layer>
  );
}

/** The buttons of a form about a task. What was typed stays after the task is removed,
 * and can be saved once it is back. */
function FormEnd({ task, onClose, autoFocus, children }: { task: Task; onClose: () => void; autoFocus?: boolean; children: ReactNode }) {
  const removed = task.status === "archived";
  return (
    <>
      <RemovedNote task={task} />
      <footer>
        <ActionButton type="submit" disabled={removed} autoFocus={autoFocus} data-first={autoFocus || undefined}>
          {children}
        </ActionButton>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </footer>
    </>
  );
}

/** Shows which task waits for which before linking them. */
export function LinkForm({ task, prereq, openDrafts, onClose }: { prereq: Task } & FormProps) {
  const { on } = useTaskActions();
  const [delay, setDelay] = useState<Delay>(NO_DELAY);
  const [topicName, setTopicName] = useState<string>();
  useOpenDraft(delay.n > 0 || Boolean(topicName), openDrafts);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onClose();
        void on(task, { type: "link", prereqId: prereq.id, delay, name: topicName }, `Make “${task.text}” wait for “${prereq.text}”`);
      }}
    >
      <p className="preview">
        “{task.text}” waits for “{prereq.text}”
      </p>
      <SharedTopic tasks={[task, prereq]} name={topicName} onName={setTopicName} />
      {!(prereq.status === "done" && delay.n === 0) && <WhereItWaits task={task} prereq={prereq} newTopic={topicName} />}
      <DelayFields value={delay} onChange={setDelay} />
      <FormEnd task={task} onClose={onClose} autoFocus>
        Link them
      </FormEnd>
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
