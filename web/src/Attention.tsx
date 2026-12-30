import type { ReactNode } from "react";
import type { AnnualReminder, Ask, Attention as AttentionData, Blocker, Checkin, Command, Contact, Held, Task } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { useKeptFocus } from "./focus.ts";
import { annualLabel, blockerLabel, dateLabel, dayLabel, nextFriday } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { usePlanner } from "./usePlanner.ts";
import { useTaskActions } from "./useTaskActions.ts";
import { WaitAnswer } from "./WaitAnswer.tsx";

/** What Now points out besides the tasks that can be started. */
export function Attention({ attention }: { attention: AttentionData }) {
  const { asks, held, checkins, annual, followUps } = attention;
  return (
    <div className="attention">
      <Group title="Did it come through?" items={asks}>
        {(ask) => <AskItem key={ask.linkId} ask={ask} />}
      </Group>
      <Group title="Check in" items={checkins}>
        {(checkin) => <CheckinItem key={checkin.conditionId} checkin={checkin} />}
      </Group>
      <Group title="Held up" items={held}>
        {(item) => <HeldItem key={item.task.id} held={item} />}
      </Group>
      <Group title="Yearly dates" items={annual}>
        {(reminder) => <AnnualItem key={reminder.id} reminder={reminder} />}
      </Group>
      <Group title="Get in touch" items={followUps}>
        {(contact) => <ContactItem key={contact.id} contact={contact} />}
      </Group>
    </div>
  );
}

/** The reminders of one kind. Each line says what it is about, so there is no visible heading. */
function Group<T>({ title, items, children }: { title: string; items: T[]; children: (item: T) => ReactNode }) {
  if (items.length === 0) return null;
  return (
    <section aria-label={title}>
      <ul>{items.map(children)}</ul>
    </section>
  );
}

/** One thing to answer: a single line that opens to show its choices. */
function Reminder({ title, reason, urgent, children }: { title: string; reason: string; urgent?: boolean; children: ReactNode }) {
  const item = useKeptFocus<HTMLLIElement>();
  return (
    <li ref={item}>
      <details className="reminder">
        <summary>
          <span>{title}</span> <small className={urgent ? "urgent" : undefined}>{reason}</small>
        </summary>
        {children}
      </details>
    </li>
  );
}

function AskItem({ ask: { task, linkId, prereqText } }: { ask: Ask }) {
  return (
    <Reminder title={`Did “${prereqText}” come through?`} reason="Wait is over">
      <TaskLink task={task} before="Then you can start" />
      <DateNote task={task} />
      <WaitAnswer task={task} linkId={linkId} prereqText={prereqText} yes="Yes" />
    </Reminder>
  );
}

function HeldItem({ held: { task, blockers } }: { held: Held }) {
  const { board } = usePlanner();
  const date = dateNote(task, board.planningDate);
  return (
    <Reminder title={task.text} reason={date?.short ?? "Waiting"} urgent={date?.urgent}>
      <TaskLink task={task} before="Open" />
      {task.needed && <DateNote task={task} />}
      {blockers.map((blocker) => (
        <HeldBy key={blocker.linkId ?? blocker.conditionId} task={task} blocker={blocker} />
      ))}
    </Reminder>
  );
}

/** One of the things that hold a task up, with its answers. */
function HeldBy({ task, blocker }: { task: Task; blocker: Blocker }) {
  const { board } = usePlanner();
  const item = useKeptFocus<HTMLDivElement>();
  return (
    <div ref={item}>
      <span className="meta">{blockerLabel(blocker, board.settings.timeZone)}</span>
      {blocker.linkId ? (
        <WaitAnswer task={task} linkId={blocker.linkId} prereqText={blocker.text} yes="It came through" />
      ) : (
        <div className="choices">
          <Got task={task} conditionId={blocker.conditionId} text={blocker.text} />
        </div>
      )}
    </div>
  );
}

function CheckinItem({ checkin }: { checkin: Checkin }) {
  const { board } = usePlanner();
  const { on } = useTaskActions();
  const { task, conditionId, text } = checkin;
  const again = nextFriday(board.planningDate);
  const setCheckin = (date: string, label: string) => void on(task, { type: "set_checkin", conditionId, checkin: date }, label);
  return (
    <Reminder title={`Any news on ${text}?`} reason="Check in">
      <TaskLink task={task} before="Needed for" />
      <DateNote task={task} />
      <div className="choices">
        <Got task={task} conditionId={conditionId} text={text} />
        <ActionButton subject={task.id} type="button" onClick={() => setCheckin(again, `Ask about ${text} again`)}>
          Ask again {dateLabel(again, board.planningDate)}
        </ActionButton>
        <ActionButton subject={task.id} type="button" onClick={() => setCheckin("", `Stop asking about ${text}`)}>
          Stop asking
        </ActionButton>
      </div>
    </Reminder>
  );
}

/** Says that something outside Horizon has arrived. */
function Got({ task, conditionId, text }: { task: Task; conditionId?: string; text: string }) {
  const { on } = useTaskActions();
  return (
    <ActionButton
      subject={task.id}
      type="button"
      onClick={() => void on(task, { type: "resolve_condition", conditionId }, `Stop waiting for ${text}`)}
    >
      Got {text}
    </ActionButton>
  );
}

/** The rows of what was checked off today, as completed. */
export function remindersDone({ annualDone, followUpsDone }: AttentionData): ReactNode[] {
  return [
    ...annualDone.map((reminder) => <AnnualItem key={reminder.id} reminder={reminder} done />),
    ...followUpsDone.map((contact) => <ContactItem key={contact.id} contact={contact} done />),
  ];
}

function AnnualItem({ reminder, done }: { reminder: AnnualReminder; done?: boolean }) {
  const { board } = usePlanner();
  const { id, name, kind, on, rev } = reminder;
  const label = annualLabel(kind, name);
  return (
    <CheckedItem
      id={id}
      rev={rev}
      text={`${label} is ${dayLabel(on, board.planningDate)}`}
      command={{ type: "settle_annual", annualId: id, on }}
      saved={`Checked off ${label}`}
      done={done}
    />
  );
}

function ContactItem({ contact: { id, name, rev }, done }: { contact: Contact; done?: boolean }) {
  return (
    <CheckedItem
      id={id}
      rev={rev}
      text={`Get in touch with ${name}`}
      command={{ type: "contact_contacted", personId: id }}
      saved={`Contacted ${name}`}
      done={done}
    />
  );
}

/** A reminder with a checkbox, which clearing brings back. */
function CheckedItem({
  id,
  rev,
  text,
  command,
  saved,
  done = false,
}: {
  id: string;
  rev: number;
  text: string;
  command: Command;
  /** What the message says once it is checked off. */
  saved: string;
  done?: boolean;
}) {
  const item = useKeptFocus<HTMLLIElement>(id);
  const { act, busyWith, notify } = usePlanner();
  const saving = busyWith(id);
  const undo = (from = rev) => act({ ...command, rev: from, undo: true }, `Undo: ${saved}`);
  const toggle = async () => {
    if (done) {
      await undo();
      return;
    }
    const outcome = await act({ ...command, rev }, saved);
    if (outcome.state === "saved") notify({ text: saved, taskId: id, undo: () => undo(outcome.rev) });
  };
  return (
    <li ref={item} data-row={id}>
      <label className={done ? "task done" : "task"}>
        <span className="check">
          <input
            type="checkbox"
            checked={done !== saving}
            // Disabling it would drop keyboard focus on every save.
            aria-disabled={saving || undefined}
            aria-label={`Done: ${text}`}
            onChange={() => !saving && void toggle()}
          />
        </span>
        <span className="body">
          <span>{text}</span>
        </span>
      </label>
    </li>
  );
}

/** When a waiting task must be done, if it has a date. The short form leaves out
 * which task the date comes from. */
function dateNote(task: Task, today: string): { text: string; short: string; urgent: boolean } | null {
  const date = task.needed?.date ?? task.deadline;
  if (!date) return null;
  // Only a date the owner set is called a deadline.
  const by = `${task.needed ? "Needed by" : "Due"} ${dayLabel(date, today)}`;
  const source = task.needed ? ` for ${task.needed.forText}` : "";
  const risk = task.atRisk ? ", at risk" : "";
  return { text: by + source + risk, short: by + risk, urgent: date < today || task.atRisk === true };
}

function DateNote({ task }: { task: Task }) {
  const { board } = usePlanner();
  const note = dateNote(task, board.planningDate);
  return note && <span className={note.urgent ? "meta urgent" : "meta"}>{note.text}</span>;
}

function TaskLink({ task, before }: { task: Task; before?: string }) {
  const { open } = useNavigation();
  return (
    <button type="button" className={before ? "text meta" : "text"} onClick={() => open({ kind: "task", taskId: task.id })}>
      {before && `${before} `}
      {task.text}
    </button>
  );
}
