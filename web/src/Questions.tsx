import { useState } from "react";
import { api, type Affected, type CardRef, type Command, type Resolution, type Task } from "./api.ts";
import { Dialog } from "./Dialog.tsx";
import { blockerLabel, cardDates, cardKey, cardLabel, dateLabel, delayLabel, monthDay } from "./labels.ts";
import { TaskPicker } from "./pickers.tsx";
import { useLoaded, usePlanner, type Question } from "./usePlanner.ts";

/** Asks the owner about a change the service would not make on its own. */
export function QuestionDialog({ question }: { question: Question }) {
  switch (question.refusal.code) {
    case "deadline_conflict":
      return <DeadlineQuestion question={question} />;
    case "needs_resolution":
      return <DependentsQuestion question={question} />;
    default:
      return question.command.personId ? <PersonConflict question={question} /> : <TaskConflict question={question} />;
  }
}

function DeadlineQuestion({ question }: { question: Question }) {
  const { board } = usePlanner();
  const { card, deadline } = question.refusal.details as { card: CardRef; deadline: string };
  const [changed, setChanged] = useState("");
  const today = board.planningDate;
  // No deadline fits Someday, so there it can only be dropped.
  const undated = card.kind === "someday";
  return (
    <Dialog title={undated ? "Someday has no date" : "That is after the deadline"} onClose={() => question.answer(null)}>
      <dl>
        <dt>Deadline</dt>
        <dd>{dateLabel(deadline, today)}</dd>
        <dt>New card</dt>
        <dd>
          {cardLabel(card, today)} ({cardDates(card)})
        </dd>
      </dl>
      <form
        className="inline"
        onSubmit={(event) => {
          event.preventDefault();
          question.answer({ ...question.command, deadline: undated ? "" : changed });
        }}
      >
        {!undated && (
          <label>
            New deadline
            <input type="date" value={changed} onChange={(event) => setChanged(event.target.value)} required />
          </label>
        )}
        <button type="submit">{undated ? "Remove deadline" : "Change deadline"}</button>
      </form>
      <footer>
        <button type="button" onClick={() => question.answer({ ...question.command, confirm: true })}>
          Move anyway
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
  const [answers, setAnswers] = useState<Record<string, Resolution>>({});
  const [replacing, setReplacing] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const set = (linkId: string, resolution: Resolution) => setAnswers((all) => ({ ...all, [linkId]: resolution }));
  const complete = affected.every(({ linkId }) => {
    const answer = answers[linkId];
    return answer && (answer.do !== "replace" || answer.replacementId);
  });
  return (
    <Dialog title="Other tasks are waiting for this" onClose={() => question.answer(null)}>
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
            <TaskPicker
              label="Task to wait for"
              exclude={[taskId, prereqId]}
              onPick={(task) => {
                set(linkId, { do: "replace", replacementId: task.id });
                setNames((all) => ({ ...all, [linkId]: task.text }));
                setReplacing(null);
              }}
            />
          )}
        </fieldset>
      ))}
      <footer>
        <button
          type="button"
          className="danger"
          disabled={!complete}
          onClick={() =>
            question.answer({
              ...question.command,
              resolutions: { ...question.command.resolutions, ...answers },
            })
          }
        >
          Continue
        </button>
        <button type="button" onClick={() => question.answer(null)}>
          Cancel
        </button>
      </footer>
    </Dialog>
  );
}

const conflictTitle = ({ outdated }: Question) => (outdated ? "You changed this since" : "Changed on another device");

/** Puts the newest version next to the change that was refused. */
function TaskConflict({ question }: { question: Question }) {
  const { board } = usePlanner();
  const { command } = question;
  const taskId = command.taskId ?? "";
  const { value, missing } = useLoaded(() => api.task(taskId), taskId);
  const reorders = command.type === "reorder";
  const card = useLoaded(() => (value ? api.card(value.task.card) : Promise.resolve(null)), value ? cardKey(value.task.card) : "none").value;
  const ready = value !== null && !missing && (!reorders || card !== null);

  const reapply = () => {
    if (!value) return;
    question.answer(reorders ? { ...command, cardRev: card?.rev } : { ...command, rev: value.task.rev });
  };

  return (
    <Dialog title={conflictTitle(question)} onClose={() => question.answer(null)}>
      <p>Nothing of yours was saved. Check the latest version, then decide.</p>
      {missing && <p>{missing}</p>}
      {value && !missing && (
        <>
          <h3>Latest version</h3>
          <LatestTask task={value.task} />
          {reorders && card && (
            <ol>
              {card.open.map((task) => (
                <li key={task.id}>{task.text}</li>
              ))}
            </ol>
          )}
        </>
      )}
      <h3>Your change</h3>
      <p>{question.label}</p>
      <Draft command={command} today={board.planningDate} />
      <footer>
        <button type="button" disabled={!ready} onClick={reapply}>
          Apply my change
        </button>
        <button type="button" onClick={() => question.answer(null)}>
          Keep the latest version
        </button>
      </footer>
    </Dialog>
  );
}

function LatestTask({ task }: { task: Task }) {
  const { board } = usePlanner();
  const today = board.planningDate;
  return (
    <dl>
      <dt>Text</dt>
      <dd>{task.text}</dd>
      <dt>Card</dt>
      <dd>{cardLabel(task.card, today)}</dd>
      <dt>Status</dt>
      <dd>{{ open: "Open", waiting: "Waiting", done: "Completed", archived: "Removed" }[task.status]}</dd>
      {task.project && (
        <>
          <dt>Project</dt>
          <dd>{task.project}</dd>
        </>
      )}
      {task.deadline && (
        <>
          <dt>Deadline</dt>
          <dd>{[dateLabel(task.deadline, today), task.deadlineTime].filter(Boolean).join(" ")}</dd>
        </>
      )}
      {task.blockers
        ?.filter((blocker) => !blocker.satisfied)
        .map((blocker) => (
          <dd key={blocker.linkId ?? blocker.conditionId}>
            {blockerLabel(blocker, board.settings.timeZone)}
            {blocker.checkin && `, check in ${dateLabel(blocker.checkin, today)}`}
          </dd>
        ))}
    </dl>
  );
}

function Draft({ command, today }: { command: Command; today: string }) {
  const fields: [string, string | undefined][] = [
    ["Text", command.text],
    ["Name", command.name],
    ["Birthday", command.month && command.day ? monthDay(command.month, command.day) : undefined],
    ["Project", command.project],
    ["Deadline", command.deadline && `${dateLabel(command.deadline, today)} ${command.deadlineTime ?? ""}`],
    ["Deadline time", command.deadline === undefined ? command.deadlineTime : undefined],
    ["Card", command.card && cardLabel(command.card, today)],
    ["Check in", command.checkin && dateLabel(command.checkin, today)],
    ["Wait", command.delay && delayLabel(command.delay)],
  ];
  return (
    <dl>
      {fields.map(([name, value]) =>
        value === undefined ? null : (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value || "None"}</dd>
          </div>
        ),
      )}
    </dl>
  );
}

function PersonConflict({ question }: { question: Question }) {
  const { board } = usePlanner();
  const { value } = useLoaded(api.people, "people");
  const { personId } = question.command;
  const latest = value && [...value.birthdays, ...value.contacts].find((person) => person.id === personId);
  return (
    <Dialog title={conflictTitle(question)} onClose={() => question.answer(null)}>
      <p>Nothing of yours was saved. Check the latest version, then decide.</p>
      <h3>Latest version</h3>
      <p>
        {latest ? latest.name : value ? "No longer on the list" : "Loading…"}
        {latest && "month" in latest && `, ${monthDay(latest.month, latest.day)}`}
        {latest && "flagged" in latest && latest.flagged && ", marked for a follow-up"}
      </p>
      <h3>Your change</h3>
      <p>{question.label}</p>
      <Draft command={question.command} today={board.planningDate} />
      <footer>
        <button
          type="button"
          disabled={!latest}
          onClick={() => latest && question.answer({ ...question.command, rev: latest.rev })}
        >
          Apply my change
        </button>
        <button type="button" onClick={() => question.answer(null)}>
          Keep the latest version
        </button>
      </footer>
    </Dialog>
  );
}
