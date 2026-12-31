import { useState, type ReactNode } from "react";
import { api, type Affected, type Command, type ListView, type Resolution, type Task } from "./api.ts";
import { Dialog } from "./Dialog.tsx";
import { blockerLabel, dateLabel, delayLabel, homeLabel, homeName, LEVEL_NAMES, LIST_NAMES, monthDay } from "./labels.ts";
import { Layer } from "./Layer.tsx";
import { rowName, rowsOf } from "./order.ts";
import { TaskPicker } from "./pickers.tsx";
import { useLoaded, usePlanner, type Question } from "./usePlanner.ts";

/** Asks the owner about a change the service would not make on its own. */
export function QuestionDialog({ question }: { question: Question }) {
  const { refusal, command } = question;
  if (refusal.code === "open_tasks") return <OpenTasksQuestion question={question} />;
  if (refusal.code === "needs_resolution") return <DependentsQuestion question={question} />;
  if (command.type === "reorder" || command.type === "reorder_annual") return <OrderConflict question={question} />;
  if (command.topicId) return <TopicConflict question={question} />;
  if (command.annualId) return <AnnualConflict question={question} />;
  return <TaskConflict question={question} />;
}

/** A topic with open tasks is archived only once the owner says where they go. */
function OpenTasksQuestion({ question }: { question: Question }) {
  const { ids } = question.refusal.details as { ids: string[] };
  const { board } = usePlanner();
  const inNext = board.lists[0].topics.some(({ id }) => id === question.command.topicId);
  const count = ids.length;
  const choose = (choice: "keep" | "remove") => question.answer({ ...question.command, choice, seen: ids });
  return (
    <Dialog title="This topic still has open tasks" onClose={() => question.answer(null)}>
      <p>
        {count === 1 ? "One task is" : `${count} tasks are`} not done. Kept tasks become single tasks in the topic’s list, and those in Next stay
        in Next.{inNext && " Those that have to wait go to Soon."}
      </p>
      <footer>
        <button type="button" onClick={() => choose("keep")}>
          Keep {count === 1 ? "it" : "them"}
        </button>
        <button type="button" className="danger" onClick={() => choose("remove")}>
          Remove {count === 1 ? "it" : "them"}
        </button>
        <button type="button" onClick={() => question.answer(null)}>
          Cancel
        </button>
      </footer>
    </Dialog>
  );
}

function DependentsQuestion({ question }: { question: Question }) {
  const affected = question.refusal.details as Affected[];
  const { topicId } = question.command;
  const [answers, setAnswers] = useState<Record<string, Resolution>>({});
  const [replacing, setReplacing] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const set = (linkId: string, resolution: Resolution) => setAnswers((all) => ({ ...all, [linkId]: resolution }));
  // Without a task to wait for, choosing to wait for another is no answer yet.
  const stopSearching = (linkId: string) => {
    setReplacing(null);
    setAnswers((all) => Object.fromEntries(Object.entries(all).filter(([id, answer]) => id !== linkId || answer.replacementId)));
  };
  const complete = affected.every(({ linkId }) => {
    const answer = answers[linkId];
    return answer && (answer.do !== "replace" || answer.replacementId);
  });
  return (
    <Dialog title="Other tasks are waiting for this" onClose={() => question.answer(null)}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          question.answer({ ...question.command, resolutions: { ...question.command.resolutions, ...answers } });
        }}
      >
        <p>Decide what happens to each one before it is removed.</p>
        {affected.map(({ linkId, taskId, text, prereqId }) => (
          <fieldset key={linkId}>
            <legend>{text}</legend>
            <label className="option">
              <input
                type="radio"
                name={linkId}
                checked={answers[linkId]?.do === "release"}
                onChange={() => set(linkId, { do: "release" })}
              />
              Stop waiting for it
            </label>
            <label className="option">
              <input
                type="radio"
                name={linkId}
                checked={answers[linkId]?.do === "remove"}
                onChange={() => set(linkId, { do: "remove" })}
              />
              Remove this too
            </label>
            <label className="option">
              <input
                type="radio"
                name={linkId}
                checked={answers[linkId]?.do === "replace"}
                onChange={() => {
                  set(linkId, { do: "replace" });
                  setReplacing(linkId);
                }}
              />
              Wait for another task instead{names[linkId] && answers[linkId]?.do === "replace" ? `: ${names[linkId]}` : ""}
            </label>
            {replacing === linkId && answers[linkId]?.do === "replace" && (
              <Layer onClose={() => stopSearching(linkId)}>
                <TaskPicker
                  label="Task to wait for"
                  offers={(task) => task.id !== taskId && task.id !== prereqId && (!topicId || task.home.topicId !== topicId)}
                  onPick={(task) => {
                    set(linkId, { do: "replace", replacementId: task.id });
                    setNames((all) => ({ ...all, [linkId]: task.text }));
                    setReplacing(null);
                  }}
                />
              </Layer>
            )}
          </fieldset>
        ))}
        <footer>
          <button type="submit" className="danger" disabled={!complete}>
            Continue
          </button>
          <button type="button" onClick={() => question.answer(null)}>
            Cancel
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

/** Puts the newest version next to the change that was refused. */
function Conflict({
  question,
  ready,
  missing,
  onApply,
  children,
}: {
  question: Question;
  /** Whether the latest version is known, so that the change can be made to it. */
  ready: boolean;
  /** Why there is no latest version. */
  missing?: string | null;
  onApply: () => void;
  /** The latest version. */
  children: ReactNode;
}) {
  return (
    <Dialog title={question.outdated ? "You changed this since" : "Changed on another device"} onClose={() => question.answer(null)}>
      <p>Nothing of yours was saved. Check the latest version, then decide.</p>
      <h3>Latest version</h3>
      {missing ? <p>{missing}</p> : ready ? children : <p className="muted">Loading…</p>}
      <h3>Your change</h3>
      <p>{question.label}</p>
      <Draft command={question.command} />
      <footer>
        <button type="button" disabled={!ready || Boolean(missing)} onClick={onApply}>
          Apply my change
        </button>
        <button type="button" onClick={() => question.answer(null)}>
          Keep the latest version
        </button>
      </footer>
    </Dialog>
  );
}

function TaskConflict({ question }: { question: Question }) {
  const { command } = question;
  const taskId = command.taskId ?? "";
  const { value, missing } = useLoaded(() => api.task(taskId), taskId);
  return (
    <Conflict
      question={question}
      ready={value !== null}
      missing={missing}
      onApply={() => value && question.answer({ ...command, rev: value.task.rev })}
    >
      {value && <LatestTask task={value.task} />}
    </Conflict>
  );
}

/** The order of a list or topic changed. */
function OrderConflict({ question }: { question: Question }) {
  const { board } = usePlanner();
  const { command } = question;
  // Only Next puts yearly dates in an order.
  const { kind, topicId } = command.home ?? { kind: "now" };
  const topic = useLoaded(async () => (topicId ? api.topic(topicId) : null), topicId ?? "");
  const list = topicId ? topic.value : board.lists.find(({ home }) => home.kind === kind);
  return (
    <Conflict question={question} ready={Boolean(list)} missing={topic.missing} onApply={() => list && question.answer({ ...command, listRev: list.rev })}>
      {list && <CurrentOrder list={list} />}
    </Conflict>
  );
}

function CurrentOrder({ list }: { list: ListView }) {
  return (
    <ol>
      {rowsOf(list).map((row) => (
        <li key={row.id}>{rowName(row)}</li>
      ))}
    </ol>
  );
}

function TopicConflict({ question }: { question: Question }) {
  const { board } = usePlanner();
  const { command } = question;
  const topicId = command.topicId ?? "";
  const { value, missing } = useLoaded(() => api.topic(topicId), topicId);
  const topic = value?.topic;
  const reorders = command.type === "reorder_topic";
  const list = board.lists.find(({ home }) => home.kind === topic?.list);
  return (
    <Conflict
      question={question}
      ready={Boolean(topic)}
      missing={missing}
      onApply={() => topic && question.answer(reorders ? { ...command, listRev: list?.rev } : { ...command, rev: topic.rev })}
    >
      {topic && (
        <p>
          {topic.name}, {topic.archived ? "archived" : `in ${LIST_NAMES[topic.list]}`}
        </p>
      )}
      {reorders && list && <CurrentOrder list={list} />}
    </Conflict>
  );
}

function AnnualConflict({ question }: { question: Question }) {
  const { value } = useLoaded(api.annual, "annual");
  const latest = value?.find((entry) => entry.id === question.command.annualId);
  return (
    <Conflict
      question={question}
      ready={Boolean(latest)}
      missing={value && !latest ? "No longer on the list" : null}
      onApply={() => latest && question.answer({ ...question.command, rev: latest.rev })}
    >
      {latest && <Fields fields={annualFields(latest)} />}
    </Conflict>
  );
}

function annualFields({ name, month, day, notice }: Pick<Command, "name" | "month" | "day" | "notice">): Field[] {
  return [
    ["Name", name],
    ["Day", month && day ? monthDay(month, day) : undefined],
    ["Days Notice", month === undefined ? undefined : (notice?.toString() ?? "As in Settings")],
  ];
}

function LatestTask({ task }: { task: Task }) {
  const { board } = usePlanner();
  const today = board.planningDate;
  return (
    <dl>
      <dt>Text</dt>
      <dd>{task.text}</dd>
      {task.note && (
        <>
          <dt>Note</dt>
          <dd className="note">{task.note}</dd>
        </>
      )}
      <dt>List</dt>
      <dd>
        {homeLabel(task)}
        {task.inNow && ", and in Next"}
      </dd>
      <dt>Level</dt>
      <dd>{LEVEL_NAMES[task.level]}</dd>
      <dt>Status</dt>
      <dd>{{ open: "Open", waiting: "Waiting", done: "Completed", archived: "Removed" }[task.status]}</dd>
      {task.deadline && (
        <>
          <dt>Deadline</dt>
          <dd>{[dateLabel(task.deadline, today), task.deadlineTime].filter(Boolean).join(" ")}</dd>
        </>
      )}
      {task.blockers
        ?.filter((blocker) => !blocker.satisfied)
        .map((blocker) => (
          <dd key={blocker.linkId}>{blockerLabel(blocker, board.settings.timeZone)}</dd>
        ))}
    </dl>
  );
}

/** What the refused change would set. */
function Draft({ command }: { command: Command }) {
  const { board } = usePlanner();
  const today = board.planningDate;
  return (
    <Fields
      fields={[
        ["Text", command.text],
        ["Note", command.note],
        ...annualFields(command),
        ["Deadline", command.deadline && `${dateLabel(command.deadline, today)} ${command.deadlineTime ?? ""}`],
        ["Deadline time", command.deadline === undefined ? command.deadlineTime : undefined],
        ["List", command.list ? LIST_NAMES[command.list] : command.home && (command.name === undefined ? homeName(command.home, board) : undefined)],
        ["Ask again", command.askOn && dateLabel(command.askOn, today)],
        ["Wait", command.delay && delayLabel(command.delay)],
      ]}
    />
  );
}

/** A name and its value: undefined leaves it out, and empty means none. */
type Field = [name: string, value: string | undefined];

function Fields({ fields }: { fields: Field[] }) {
  return (
    <dl>
      {fields.map(([name, value]) =>
        value === undefined ? null : (
          <div key={name}>
            <dt>{name}</dt>
            <dd className="note">{value || "None"}</dd>
          </div>
        ),
      )}
    </dl>
  );
}
