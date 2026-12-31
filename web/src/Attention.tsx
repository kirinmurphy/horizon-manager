import type { ReactNode } from "react";
import type { Ask, Attention as AttentionData, Blocker, Held, Task } from "./api.ts";
import { useKeptFocus } from "./focus.ts";
import { blockerLabel, dayLabel } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { usePlanner } from "./usePlanner.ts";
import { WaitAnswer } from "./WaitAnswer.tsx";

/** What Next points out besides the tasks that can be started. */
export function Attention({ attention }: { attention: AttentionData }) {
  const { asks, held } = attention;
  return (
    <div className="attention">
      <Group title="Did it come through?" items={asks}>
        {(ask) => <AskItem key={ask.linkId} ask={ask} />}
      </Group>
      <Group title="Held up" items={held}>
        {(item) => <HeldItem key={item.task.id} held={item} />}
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
        <HeldBy key={blocker.linkId} task={task} blocker={blocker} />
      ))}
    </Reminder>
  );
}

/** One of the waits that hold a task up, with its answers. */
function HeldBy({ task, blocker }: { task: Task; blocker: Blocker }) {
  const { board } = usePlanner();
  const item = useKeptFocus<HTMLDivElement>();
  return (
    <div ref={item}>
      <span className="meta">{blockerLabel(blocker, board.settings.timeZone)}</span>
      <WaitAnswer task={task} linkId={blocker.linkId} prereqText={blocker.text} yes="It came through" />
    </div>
  );
}

/** When a waiting task must be done, if it has a date. The short form leaves out
 * which task the date comes from. */
function dateNote(task: Task, today: string): { text: string; short: string; urgent: boolean } | null {
  const date = task.needed?.date ?? task.deadline;
  if (!date) return null;
  const by = `Due ${dayLabel(date, today)}`;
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
