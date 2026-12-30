import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  api,
  type Attention as AttentionData,
  type BirthdayReminder,
  type CardKind,
  type CardRef,
  type Checkin,
  type Contact,
  type Task,
} from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { Dialog } from "./Dialog.tsx";
import { useKeptFocus } from "./focus.ts";
import { addDays, blockerLabel, cardLabel, cardOn, dateLabel, dueOf, nextFriday } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { CardPicker } from "./pickers.tsx";
import { usePlanner } from "./usePlanner.ts";
import { useTaskActions } from "./useTaskActions.ts";

/** What Today points out about work and people that live elsewhere. */
export function Attention({ attention }: { attention: AttentionData }) {
  const { reviews, warnings, available, checkins, birthdays, followUps, waitingBehind } = attention;
  const prompts = reviews.filter((task) => task.review === "prompt");
  const quiet = reviews.filter((task) => task.review === "quiet");
  const seenIn = useMarkSeen(prompts);
  return (
    <div className="attention" ref={seenIn}>
      <Group title="Is this still a priority?" items={prompts}>
        {(task) => <ReviewItem key={task.id} task={task} folded />}
      </Group>
      <Group title="Deadlines" items={warnings}>
        {(task) => <WarningItem key={task.id} task={task} folded />}
      </Group>
      <Group title="Newly available" items={available}>
        {(task) => <AvailableItem key={task.id} task={task} />}
      </Group>
      <Group title="Check in" items={checkins}>
        {(checkin) => <CheckinItem key={checkin.conditionId} checkin={checkin} />}
      </Group>
      <Group title="Birthdays" items={birthdays}>
        {(birthday) => <BirthdayItem key={birthday.id} birthday={birthday} />}
      </Group>
      <Group title="Get in touch" items={followUps}>
        {(contact) => <ContactItem key={contact.id} contact={contact} />}
      </Group>
      {waitingBehind.length > 0 && (
        <details>
          <summary>Still waiting from earlier cards ({waitingBehind.length})</summary>
          <ul>
            {waitingBehind.map((task) => (
              <WarningItem key={task.id} task={task} />
            ))}
          </ul>
        </details>
      )}
      {quiet.length > 0 && (
        <details>
          <summary>Reviews you skipped ({quiet.length})</summary>
          <ul>
            {quiet.map((task) => (
              <ReviewItem key={task.id} task={task} />
            ))}
          </ul>
        </details>
      )}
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

/** One thing to decide. Folded, it is a single line that opens to show its choices. */
function Reminder({
  title,
  reason,
  urgent = false,
  folded,
  children,
}: {
  title: ReactNode;
  /** Why it is here, on the folded line. */
  reason: string;
  urgent?: boolean;
  folded: boolean;
  children: ReactNode;
}) {
  const item = useKeptFocus<HTMLLIElement>();
  if (!folded) {
    return (
      <li ref={item}>
        {title}
        {children}
      </li>
    );
  }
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

/** Tells the service that prompts were shown, so that they turn quiet tomorrow.
 * The owner did not ask for this, so a failure is only tried again later.
 * Returns the ref of the element that shows them, which is hidden while another tab is open. */
function useMarkSeen(prompts: Task[]) {
  const { offline } = usePlanner();
  const ref = useRef<HTMLDivElement>(null);
  const reported = useRef<string[]>([]);
  useEffect(() => {
    const shown = prompts.map((task) => task.id);
    // A task that stopped asking can ask again after more carryovers.
    reported.current = reported.current.filter((id) => shown.includes(id));
    const fresh = shown.filter((id) => !reported.current.includes(id));
    if (offline || fresh.length === 0 || document.visibilityState !== "visible" || !ref.current?.offsetParent) return;
    // A dialog covers the prompts. Closing it runs this again.
    if (document.querySelector("dialog[open]")) return;
    reported.current.push(...fresh);
    api.act(crypto.randomUUID(), { type: "review_seen", tasks: fresh }).catch(() => {
      reported.current = reported.current.filter((id) => !fresh.includes(id));
    });
  }, [prompts, offline]);
  return ref;
}

const KEEP: Record<Exclude<CardKind, "someday">, string> = {
  day: "Keep today",
  week: "Keep this week",
  month: "Keep this month",
};
const DEFER: Record<Exclude<CardKind, "someday">, string> = {
  day: "Defer to This Week",
  week: "Defer to This Month",
  month: "Defer to Someday",
};

export function ReviewItem({ task, folded = false, onKept }: { task: Task; folded?: boolean; onKept?: () => void }) {
  const { board } = usePlanner();
  const [choosing, setChoosing] = useState(false);
  const { on, remove } = useTaskActions();
  const kind = task.card.kind;
  if (kind === "someday") return null;
  return (
    <Reminder title={folded ? task.text : <TaskLink task={task} />} reason="Keep?" folded={folded}>
      <div className="choices">
        <ActionButton
          subject={task.id}
          type="button"
          onClick={() => void on(task, { type: "review", choice: "keep" }, `${KEEP[kind]}: “${task.text}”`, onKept)}
        >
          {KEEP[kind]}
        </ActionButton>
        <ActionButton
          subject={task.id}
          type="button"
          onClick={() => void on(task, { type: "review", choice: "defer" }, `${DEFER[kind]}: “${task.text}”`)}
        >
          {DEFER[kind]}
        </ActionButton>
        <button type="button" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
          Choose another card
        </button>
        <ActionButton subject={task.id} type="button" onClick={() => void remove(task, true)}>
          Remove
        </ActionButton>
        {folded && <DetailsButton task={task} />}
      </div>
      {choosing && (
        <CardPicker
          current={task.card}
          onPick={(card) => {
            setChoosing(false);
            const label = `Move “${task.text}” to ${cardLabel(card, board.planningDate)}`;
            void on(task, { type: "review", choice: "move", card }, label);
          }}
        />
      )}
    </Reminder>
  );
}

function WarningItem({ task, folded = false }: { task: Task; folded?: boolean }) {
  const { board, now } = usePlanner();
  const { open } = useNavigation();
  const { on } = useTaskActions();
  const waiting = task.blockers?.filter((blocker) => !blocker.satisfied) ?? [];
  const due = dueOf(task, now, board.settings.timeZone);
  return (
    <Reminder title={folded ? task.text : <TaskLink task={task} />} reason={due?.text ?? "Waiting"} urgent={due !== null} folded={folded}>
      {due && !folded && <span className="meta urgent">{due.text}</span>}
      {waiting.map((blocker) => (
        <span key={blocker.linkId ?? blocker.conditionId} className="meta">
          {blockerLabel(blocker, board.settings.timeZone)}
        </span>
      ))}
      <div className="choices">
        {waiting.map((blocker) =>
          blocker.kind === "external" ? (
            <ActionButton
              subject={task.id}
              key={blocker.conditionId}
              type="button"
              onClick={() =>
                void on(
                  task,
                  { type: "resolve_condition", conditionId: blocker.conditionId },
                  `Stop waiting for ${blocker.text}`,
                )
              }
            >
              Got {blocker.text}
            </ActionButton>
          ) : (
            <button
              key={blocker.linkId}
              type="button"
              onClick={() => blocker.prereqId && open({ kind: "task", taskId: blocker.prereqId })}
            >
              Open “{blocker.text}”
            </button>
          ),
        )}
        <button type="button" onClick={() => open({ kind: "task", taskId: task.id })}>
          {task.deadline ? "Change deadline" : "Details"}
        </button>
        <button type="button" onClick={() => open({ kind: "menu", task, card: null, start: "follow-up" })}>
          Add follow-up
        </button>
        <button type="button" onClick={() => open({ kind: "menu", task, card: null, start: "move" })}>
          Move
        </button>
      </div>
    </Reminder>
  );
}

function AvailableItem({ task }: { task: Task }) {
  const { board, now } = usePlanner();
  const { open } = useNavigation();
  const { on, move } = useTaskActions();
  const due = dueOf(task, now, board.settings.timeZone);
  const today = board.planningDate;
  const undated = task.card.kind === "someday";
  const choices: CardRef[] = [cardOn("day", today), cardOn("day", addDays(today, 1)), cardOn("week", today)];
  return (
    <Reminder title={task.text} reason="Ready to start" folded>
      {due && <span className={due.near || due.urgent ? "meta urgent" : "meta"}>{due.text}</span>}
      <span className="meta">
        {undated ? "It has no date yet." : `Was planned for ${cardLabel(task.card, today)}`}
      </span>
      <div className="choices">
        {choices.map((card) => (
          <ActionButton subject={task.id} key={cardLabel(card, today)} type="button" onClick={() => void move(task, card)}>
            {cardLabel(card, today)}
          </ActionButton>
        ))}
        <button type="button" onClick={() => open({ kind: "menu", task, card: null, start: "move" })}>
          Later date
        </button>
        {undated && (
          <ActionButton
            subject={task.id}
            type="button"
            onClick={() => void on(task, { type: "dismiss_available" }, `Leave “${task.text}” on Someday`)}
          >
            Leave on Someday
          </ActionButton>
        )}
        <DetailsButton task={task} />
      </div>
    </Reminder>
  );
}

function CheckinItem({ checkin }: { checkin: Checkin }) {
  const { board } = usePlanner();
  const { on } = useTaskActions();
  const { task, conditionId, text } = checkin;
  const again = nextFriday(board.planningDate);
  const setCheckin = (date: string, label: string) => void on(task, { type: "set_checkin", conditionId, checkin: date }, label);
  return (
    <Reminder title={`Any news on ${text}?`} reason="Check in" folded>
      <TaskLink task={task} />
      <div className="choices">
        <ActionButton
          subject={task.id}
          type="button"
          onClick={() => void on(task, { type: "resolve_condition", conditionId }, `Stop waiting for ${text}`)}
        >
          Got {text}
        </ActionButton>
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

/** The rows of people already contacted today, as completed. */
export function peopleDone({ birthdaysDone, followUpsDone }: AttentionData): ReactNode[] {
  return [
    ...birthdaysDone.map((birthday) => <BirthdayItem key={birthday.id} birthday={birthday} done />),
    ...followUpsDone.map((contact) => <ContactItem key={contact.id} contact={contact} done />),
  ];
}

function BirthdayItem({ birthday, done }: { birthday: BirthdayReminder; done?: boolean }) {
  const { board } = usePlanner();
  const { name, on, kind } = birthday;
  const text = kind === "today" ? `${name}’s birthday is today` : `${name}’s birthday is ${dateLabel(on, board.planningDate)}`;
  return <PersonItem person={birthday} text={text} type="birthday_contacted" on={on} done={done} />;
}

function ContactItem({ contact, done }: { contact: Contact; done?: boolean }) {
  return <PersonItem person={contact} text={`Get in touch with ${contact.name}`} type="contact_contacted" done={done} />;
}

function PersonItem({
  person: { id, name, rev },
  text,
  type,
  on,
  done = false,
}: {
  person: { id: string; name: string; rev: number };
  text: string;
  type: "contact_contacted" | "birthday_contacted";
  /** The birthday's date in the year the reminder is about. */
  on?: string;
  done?: boolean;
}) {
  const item = useKeptFocus<HTMLLIElement>(id);
  const { act, busyWith, notify } = usePlanner();
  const saving = busyWith(id);
  const undo = (from = rev) => act({ type, personId: id, rev: from, on, undo: true }, `Undo contacting ${name}`);
  const toggle = async () => {
    if (done) {
      await undo();
      return;
    }
    const outcome = await act({ type, personId: id, rev, on }, `Mark as contacted: ${text}`);
    if (outcome.state === "saved") notify({ text: `Contacted ${name}`, taskId: id, undo: () => undo(outcome.rev) });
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
            aria-label={`Contacted: ${text}`}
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

function DetailsButton({ task }: { task: Task }) {
  const { open } = useNavigation();
  return (
    <button type="button" onClick={() => open({ kind: "task", taskId: task.id })}>
      Details
    </button>
  );
}

function TaskLink({ task }: { task: Task }) {
  const { open } = useNavigation();
  return (
    <button type="button" className="text" onClick={() => open({ kind: "task", taskId: task.id })}>
      {task.text}
    </button>
  );
}

/** A review of a whole week or month that the owner starts. */
export function CardReview({ card }: { card: CardRef }) {
  const { board } = usePlanner();
  const { open } = useNavigation();
  const [asked] = useState(() => board.cards.find((c) => c.card.kind === card.kind)?.open.map((task) => task.id) ?? []);
  const [answered, setAnswered] = useState<string[]>([]);
  const current = board.cards.find((c) => c.card.kind === card.kind && c.card.period === card.period);
  const left = current?.open.filter((task) => asked.includes(task.id) && !answered.includes(task.id)) ?? [];
  return (
    <Dialog title={`Review ${cardLabel(card, board.planningDate).toLowerCase()}`} onClose={() => open(null)}>
      {left.length === 0 && <p>That is everything on this card.</p>}
      <ul className="review">
        {left.map((task) => (
          <ReviewItem key={task.id} task={task} onKept={() => setAnswered((ids) => [...ids, task.id])} />
        ))}
      </ul>
    </Dialog>
  );
}
