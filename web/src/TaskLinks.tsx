import { useState, type FormEvent, type ReactNode } from "react";
import { api, type Blocker, type Delay, type Task } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { delayLabel, homeLabel, instantLabel, inTheWay, isActive, LIST_NAMES } from "./labels.ts";
import { Layer } from "./Layer.tsx";
import { useNavigation } from "./navigation.ts";
import { useOpenDraft, type OpenDrafts } from "./openDrafts.ts";
import { DelayFields, NO_DELAY, TaskPicker } from "./pickers.tsx";
import { useLoaded, usePlanner } from "./usePlanner.ts";
import { useSubmit } from "./useSubmit.ts";
import { useTaskActions } from "./useTaskActions.ts";
import { WaitAnswer } from "./WaitAnswer.tsx";

interface FormProps {
  task: Task;
  openDrafts?: OpenDrafts;
  onClose: () => void;
}

/** The forms that link a task to another, by the button that opens each. */
const FORMS = { "+ Follow-up": FollowUp, "+ Do first": AddBefore, "+ Wait for…": WaitForTask };

/** What a task waits for and what waits for it, with what adds to either. */
export function TaskLinks({ task, openDrafts }: { task: Task; openDrafts: OpenDrafts }) {
  // More than one can be open, so that opening another drops nothing typed.
  const [opened, setOpened] = useState<string[]>([]);
  const { value: tasks } = useLoaded(api.tasks, "tasks");
  const behind = tasks?.filter(({ id }) => task.dependents?.includes(id)) ?? [];
  const active = isActive(task);
  const close = (name: string) => setOpened((names) => names.filter((other) => other !== name));
  if (!active && opened.length + behind.length + (task.blockers?.length ?? 0) === 0) return null;
  return (
    <section className="panel" aria-label="Links">
      {task.blockers && task.blockers.length > 0 && (
        <>
          <h3>Waits for</h3>
          <ul>
            {task.blockers.map((blocker) => (
              <BlockerItem key={blocker.linkId} task={task} blocker={blocker} openDrafts={openDrafts} />
            ))}
          </ul>
        </>
      )}
      {behind.length > 0 && (
        <>
          <h3>Waiting for this</h3>
          <ul>
            {behind.map((next) => (
              <BehindItem key={next.id} task={task} next={next} />
            ))}
          </ul>
        </>
      )}
      {active && (
        <div className="choices">
          {Object.keys(FORMS).map((name) => (
            <button
              key={name}
              type="button"
              aria-expanded={opened.includes(name)}
              onClick={() => (opened.includes(name) ? close(name) : setOpened([...opened, name]))}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      {Object.entries(FORMS).map(
        ([name, Form]) =>
          opened.includes(name) && (
            <Layer key={name} onClose={() => close(name)} className="opened">
              <Form task={task} openDrafts={openDrafts} onClose={() => close(name)} />
            </Layer>
          ),
      )}
    </section>
  );
}

/** A task that waits for this one. */
function BehindItem({ task, next }: { task: Task; next: Task }) {
  const { open } = useNavigation();
  const link = inTheWay(next).find(({ prereqId }) => prereqId === task.id);
  return (
    <li className="line">
      <span>
        <button type="button" className="link" aria-label={`Open “${next.text}”`} onClick={() => open({ kind: "task", taskId: next.id })}>
          {next.text}
        </button>
      </span>
      {isActive(task) && link && <Unlink next={next} blocker={link} />}
    </li>
  );
}

function Unlink({ next, blocker }: { next: Task; blocker: Blocker }) {
  const { unlink } = useTaskActions();
  return (
    <ActionButton type="button" aria-label={`Unlink “${next.text}” from “${blocker.text}”`} onClick={() => void unlink(next, blocker)}>
      Unlink
    </ActionButton>
  );
}

function BlockerItem({ task, blocker, openDrafts }: { task: Task; blocker: Blocker; openDrafts: OpenDrafts }) {
  const { board } = usePlanner();
  const { open } = useNavigation();
  const { on } = useTaskActions();
  // The draft keeps the version of the task it started from, so that a newer one is
  // never overwritten unseen.
  const [delay, setDelay] = useState<{ base: Task; value: Delay } | null>(null);
  const active = isActive(task);
  const savedDelay = blocker.delay ?? NO_DELAY;
  // A draft counts only when it says something else than what is saved.
  useOpenDraft(delay !== null && delayLabel(delay.value) !== delayLabel(savedDelay), openDrafts);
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
        <div className="choices">
          <button
            type="button"
            aria-label={`Change the wait for “${text}”`}
            aria-expanded={delay !== null}
            onClick={() => setDelay(delay ? null : { base: task, value: savedDelay })}
          >
            Change
          </button>
          <Unlink next={task} blocker={blocker} />
        </div>
      )}
      {blocker.asksAt && (
        <WaitAnswer task={task} linkId={linkId} prereqText={text} yes="It came through" openDrafts={openDrafts} />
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
            <button type="submit" disabled={!active}>
              Save wait
            </button>
          </form>
        </Layer>
      )}
    </li>
  );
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
        <input value={text} autoFocus onChange={(event) => setText(event.target.value)} required maxLength={2000} />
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
    <TaskPicker label={`“${task.text}” waits for`} offers={(other) => other.id !== task.id && !linked.includes(other.id)} onPick={setPrereq} autoFocus />
  );
}

/** The buttons of a form about a task. What was typed stays after the task is removed,
 * and can be saved once it is back. */
function FormEnd({ task, onClose, autoFocus, children }: { task: Task; onClose: () => void; autoFocus?: boolean; children: ReactNode }) {
  const removed = task.status === "archived";
  return (
    <>
      {removed && <p role="status">This task was removed. Restore it to save this.</p>}
      <footer>
        <ActionButton type="submit" disabled={removed} autoFocus={autoFocus}>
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
