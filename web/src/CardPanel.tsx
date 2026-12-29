import { useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { api, type CardRef, type CardView, type Task } from "./api.ts";
import { cardDates, cardKey, cardLabel, cardOn, isHighlighted, stepCard } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { TaskRow } from "./TaskRow.tsx";
import { useLoaded, usePlanner } from "./usePlanner.ts";

/** One notecard, with controls to step to earlier and later ones of its kind. */
export function CardPanel({
  name,
  current,
  viewing,
  active,
  onView,
  alsoDone,
  children,
}: {
  /** The lasting name of its tab, such as Tomorrow. */
  name: string;
  current: CardView;
  /** The card shown instead of the current one, after stepping. */
  viewing: CardRef | null;
  /** Whether its tab is the open one. */
  active: boolean;
  onView: (card: CardRef | null) => void;
  /** Rows that end the completed list, for things done that are not tasks. */
  alsoDone: ReactNode[];
  children?: ReactNode;
}) {
  const { board } = usePlanner();
  const { drag, open } = useNavigation();
  // Kept here because stepping to another card briefly removes the box.
  const [typed, setTyped] = useState("");
  const shown = viewing ?? current.card;
  const known = board.cards.find((c) => cardKey(c.card) === cardKey(shown));
  const loaded = useLoaded(() => (known ? Promise.resolve(known) : api.card(shown)), cardKey(shown)).value;
  const card = known ?? loaded;
  const today = board.planningDate;
  const label = cardLabel(shown, today);
  const dated = shown.kind !== "someday";
  const view = (next: CardRef) => onView(cardKey(next) === cardKey(current.card) ? null : next);
  const droppable = card !== null && !card.past;
  const dropHere = drag?.target?.kind === "card" && drag.target.key === cardKey(shown);
  const reviewable = !viewing && (shown.kind === "week" || shown.kind === "month");

  return (
    <section
      className={["card", active && "active", dropHere && "drop-here", card?.past && "past"].filter(Boolean).join(" ")}
      aria-label={label}
      data-kind={name.toLowerCase()}
      data-card-key={droppable ? cardKey(shown) : undefined}
    >
      <header>
        <div className="title">
          <h2>{label}</h2>
          <p className="muted">{cardDates(shown)}</p>
        </div>
        {dated && (
          <nav aria-label={`Other cards like ${name}`}>
            <button type="button" className="quiet" aria-label={`Earlier than ${label}`} onClick={() => view(stepCard(shown, -1))}>
              ‹
            </button>
            <button type="button" className="quiet" aria-label={`Later than ${label}`} onClick={() => view(stepCard(shown, 1))}>
              ›
            </button>
            <GoToDate name={name} date={shown.period ?? ""} onPick={(date) => view(cardOn(shown.kind, date))} />
          </nav>
        )}
      </header>
      {viewing && (
        <button type="button" onClick={() => onView(null)}>
          Back to {cardLabel(current.card, today)}
        </button>
      )}
      {!viewing && children}
      {card ? <CardLists card={card} alsoDone={viewing ? [] : alsoDone} /> : <p className="muted">Loading…</p>}
      {reviewable && card && card.open.length > 0 && (
        <button type="button" onClick={() => open({ kind: "review", card: shown })}>
          Review {label.toLowerCase()}
        </button>
      )}
      {card && !card.past && <Capture card={shown} label={label} text={typed} setText={setTyped} />}
    </section>
  );
}

/** Goes to a date once it is complete. A typed or wheel-picked date changes in
 * steps, each a valid date, so those wait for Enter or for leaving the field. */
function GoToDate({ name, date, onPick }: { name: string; date: string; onPick: (date: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const inSteps = useRef(false);
  const go = (to: string | null) => {
    setDraft(null);
    inSteps.current = false;
    if (to && to !== date) onPick(to);
  };
  return (
    <label className="go-to" onPointerDown={(event) => (inSteps.current = event.pointerType !== "mouse")}>
      <span className="hidden">Go to date from {name}</span>
      <input
        type="date"
        value={draft ?? date}
        onKeyDown={(event) => {
          if (event.key === "Enter") go(draft);
          else inSteps.current = true;
        }}
        onChange={(event) => (inSteps.current ? setDraft(event.target.value) : go(event.target.value))}
        onBlur={() => go(draft)}
      />
    </label>
  );
}

/** The tasks a card has to do. A week includes those of its later days. */
export function toDo(card: CardView): Task[] {
  return [...card.open, ...card.days.filter((task) => task.status === "open")];
}

function CardLists({ card, alsoDone }: { card: CardView; alsoDone: ReactNode[] }) {
  const { board, now } = usePlanner();
  const { open } = useNavigation();
  const today = board.planningDate;
  const rows = (tasks: Task[]) => tasks.map((task) => <TaskRow key={task.id} task={task} card={card} />);
  // The service puts the highlighted tasks of each card first; a week also has those of its days.
  const first = (task: Task) => Number(isHighlighted(task, now, board.settings.timeZone));
  const work = toDo(card).sort((a, b) => first(b) - first(a));
  const completed = [...card.completed, ...card.days.filter((task) => task.status === "done")];
  // A waiting task sits with the row it waits for. The rest wait for something
  // this card does not show.
  const queued = new Set([...work, ...completed].flatMap((task) => task.queue?.map(({ id }) => id) ?? []));
  const waiting = [...card.waiting, ...card.days.filter((task) => task.status === "waiting")].filter(({ id }) => !queued.has(id));
  const empty = work.length + waiting.length + completed.length + alsoDone.length === 0;
  return (
    <>
      {empty && <p className="muted">{card.past ? "Nothing was completed here." : "Nothing here yet."}</p>}
      <ul className="tasks" aria-label="To do">
        {rows(work)}
      </ul>
      {waiting.length > 0 && (
        <details className="waiting">
          <summary>
            <span aria-hidden="true">⏳</span> {waiting.length} waiting on something else
          </summary>
          <ul className="tasks" aria-label="Waiting">
            {rows(waiting)}
          </ul>
        </details>
      )}
      {completed.length + alsoDone.length > 0 && (
        <ul className="tasks" aria-label="Completed">
          {rows(completed)}
          {alsoDone}
        </ul>
      )}
      {card.notes.length > 0 && (
        <ul className="notes" aria-label="Moved from here">
          {card.notes.map((note) => (
            <li key={note.taskId}>
              <button type="button" className="quiet" onClick={() => open({ kind: "task", taskId: note.taskId })}>
                <s>{note.text}</s>
                <small>
                  {note.source === "rule" ? "Brought to" : isSooner(note.to, card.card) ? "Prioritized to" : "Moved to"}{" "}
                  {cardLabel(note.to, today)}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const REACH = { day: 0, week: 1, month: 2, someday: 3 } as const;

/** Moving to a shorter-term card is a priority; anything else is just a move. */
function isSooner(to: CardRef, from: CardRef): boolean {
  return REACH[to.kind] < REACH[from.kind];
}

function Capture({
  card,
  label,
  text,
  setText,
}: {
  card: CardRef;
  label: string;
  text: string;
  setText: Dispatch<SetStateAction<string>>;
}) {
  const { act } = usePlanner();
  return (
    <form
      className="capture"
      onSubmit={(event) => {
        event.preventDefault();
        const typed = text.trim();
        if (!typed) return;
        setText("");
        void act({ type: "create", text: typed, card }, `Add “${typed}” to ${label}`).then((outcome) => {
          // A refused capture goes back in the box unless something new is there.
          if (outcome.state === "dropped") setText((now) => now || typed);
        });
      }}
    >
      <input
        aria-label={`Add a task to ${label}`}
        placeholder={`Add to ${label}`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        enterKeyHint="done"
        maxLength={2000}
      />
      <button type="submit" disabled={!text.trim()}>
        Add
      </button>
    </form>
  );
}
