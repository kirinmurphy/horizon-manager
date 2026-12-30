import { useRef, useState, type FormEvent, type PointerEvent } from "react";
import { api, type ListView, type TopicList, type TopicRow } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { Dialog } from "./Dialog.tsx";
import { useKeptFocus } from "./focus.ts";
import { dayLabel, homeKey, LIST_NAMES } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { stepIn } from "./order.ts";
import { TaskLists } from "./TaskLists.tsx";
import { TaskRow } from "./TaskRow.tsx";
import { useLoaded, usePlanner } from "./usePlanner.ts";
import { useSubmit } from "./useSubmit.ts";
import { useTopicActions } from "./useTopicActions.ts";

/** The topics of Soon or Eventually, above their single tasks. */
export function TopicRows({ list, onOpen }: { list: ListView; onOpen: (id: string) => void }) {
  const { open } = useNavigation();
  return (
    <>
      <div className="heading">
        {list.topics.length > 0 && <h3>Topics</h3>}
        <button type="button" className="quiet" onClick={() => open({ kind: "new-topic", list: list.home.kind as TopicList })}>
          New topic
        </button>
      </div>
      {list.topics.length > 0 && (
        <ul className="tasks" aria-label="Topics">
          {list.topics.map((topic) => (
            <TopicLine key={topic.id} topic={topic} list={list} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </>
  );
}

function TopicLine({ topic, list, onOpen }: { topic: TopicRow; list: ListView; onOpen: (id: string) => void }) {
  const { board, busy } = usePlanner();
  const { open, drag, startDrag } = useNavigation();
  const { archive } = useTopicActions();
  const row = useKeptFocus<HTMLLIElement>(topic.id);
  const key = homeKey({ kind: "topic", topicId: topic.id });
  const target = drag?.target;
  const classes = [
    "task topic",
    drag?.id === topic.id && "dragging",
    target?.kind === "home" && target.key === key && "drop-here",
    target?.kind === "order" && target.nextTo === topic.id && `drop-${target.side}`,
  ];
  // A finger scrolls the page, so it drags only by the handle.
  const onPointerDown = (event: PointerEvent) => {
    const pressed = event.target as HTMLElement;
    const control = pressed.closest(".more, .archive") !== null;
    if (!busy && (pressed.closest(".grip") || (event.pointerType === "mouse" && !control))) startDrag(event, { kind: "topic", topic, list });
  };
  return (
    <li ref={row} data-row={topic.id}>
      <div className={classes.filter(Boolean).join(" ")} data-topic-id={topic.id} data-drop-key={key} onPointerDown={onPointerDown}>
        <div className="body">
          <button type="button" className="text" onClick={() => onOpen(topic.id)}>
            {topic.name}
          </button>
          <small>{summaryOf(topic, board.planningDate)}</small>
          {isFinished(topic) && (
            <ActionButton type="button" className="archive quiet" aria-label={`Archive ${topic.name}`} onClick={() => void archive(topic)}>
              Archive
            </ActionButton>
          )}
        </div>
        <button type="button" className="more quiet" aria-label={`Actions for ${topic.name}`} onClick={() => open({ kind: "topic", topic })}>
          ⋯
        </button>
        <span className="grip" aria-hidden="true">
          ⠿
        </span>
      </div>
    </li>
  );
}

/** Whether every task of a topic is done, so that it can be put away. */
function isFinished(topic: TopicRow): boolean {
  return topic.toDo === 0 && topic.done > 0;
}

function summaryOf(topic: TopicRow, today: string): string {
  if (isFinished(topic)) return "All done";
  if (topic.toDo === 0) return "No tasks yet";
  return [`${topic.toDo} to do`, `${topic.canStart} can start`, topic.nextDate && `next date ${dayLabel(topic.nextDate, today)}`]
    .filter(Boolean)
    .join(" · ");
}

/** An open topic, inside the tab of its list. */
export function TopicContent({ topic, onBack }: { topic: TopicRow; onBack: () => void }) {
  const { board } = usePlanner();
  const { open } = useNavigation();
  const { archive } = useTopicActions();
  const { value: view } = useLoaded(() => api.topic(topic.id), topic.id, true);
  return (
    <>
      <header>
        <div className="title">
          <h2>{topic.name}</h2>
          <p className="muted">{summaryOf(topic, board.planningDate)}</p>
        </div>
        <nav aria-label="Topic">
          <button type="button" className="quiet" onClick={onBack}>
            ‹ {LIST_NAMES[topic.list]}
          </button>
          <button type="button" className="more quiet" aria-label={`Actions for ${topic.name}`} onClick={() => open({ kind: "topic", topic })}>
            ⋯
          </button>
        </nav>
      </header>
      {isFinished(topic) && (
        <p className="offer">
          Everything here is done.{" "}
          <ActionButton type="button" onClick={() => void archive(topic)}>
            Archive topic
          </ActionButton>
        </p>
      )}
      {!view && <p className="muted">Loading…</p>}
      {view && <TaskLists list={view} />}
      {view && view.earlier.length > 0 && (
        <details className="earlier">
          <summary>Completed earlier ({view.earlier.length})</summary>
          <ul className="tasks" aria-label="Completed earlier">
            {view.earlier.map((task) => (
              <TaskRow key={task.id} task={task} list={view} />
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** Everything a topic can do without precise gestures. */
export function TopicMenu({ topic }: { topic: TopicRow }) {
  const { board } = usePlanner();
  const { open } = useNavigation();
  const actions = useTopicActions();
  const list = board.lists.find(({ home }) => home.kind === topic.list);
  const up = list && stepIn(list.topics, topic.id, -1);
  const down = list && stepIn(list.topics, topic.id, 1);
  const other: TopicList = topic.list === "soon" ? "eventually" : "soon";
  const run = (action: () => Promise<unknown>) => () => {
    open(null);
    void action();
  };
  return (
    <Dialog title={topic.name} onClose={() => open(null)}>
      <TopicForm topic={topic} />
      <div className="menu">
        <button type="button" onClick={run(() => actions.move(topic, other))}>
          Move to {LIST_NAMES[other]}
        </button>
        <div className="pair">
          <ActionButton type="button" disabled={!up} onClick={run(async () => up && actions.place(topic, list, up))}>
            Move up
          </ActionButton>
          <ActionButton type="button" disabled={!down} onClick={run(async () => down && actions.place(topic, list, down))}>
            Move down
          </ActionButton>
        </div>
        <button type="button" onClick={run(() => actions.archive(topic))}>
          Archive{topic.toDo > 0 && "…"}
        </button>
      </div>
    </Dialog>
  );
}

export function NewTopic({ list }: { list: TopicList }) {
  const { open } = useNavigation();
  return (
    <Dialog title={`New topic in ${LIST_NAMES[list]}`} onClose={() => open(null)}>
      <TopicForm list={list} />
    </Dialog>
  );
}

/** Names a topic: an existing one, or a new one in `list`. */
function TopicForm({ topic, list }: { topic?: TopicRow; list?: TopicList }) {
  const { act } = usePlanner();
  const { open, showTopic } = useNavigation();
  // The draft stays tied to the version it started from, so that a newer one is
  // never overwritten unseen.
  const [rev, setRev] = useState(topic?.rev);
  const [name, setName] = useState(topic?.name ?? "");
  const closed = useRef(false);
  const submit = useSubmit(name, () => {
    closed.current = true;
    open(null);
  });
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const outcome = await submit(() =>
      act({ type: "save_topic", topicId: topic?.id, rev, name, list }, topic ? `Rename “${topic.name}” to “${name}”` : `Create the topic “${name}”`),
    );
    if (outcome.state !== "saved") return;
    if (topic) setRev(outcome.rev ?? rev);
    // An owner who closed the form meanwhile has gone on to something else.
    else if (list && outcome.subjectId && closed.current) showTopic(list, outcome.subjectId);
  };
  return (
    <form className="inline" onSubmit={(event) => void save(event)}>
      <label>
        Name
        <input value={name} onChange={(event) => setName(event.target.value)} required maxLength={2000} />
      </label>
      <ActionButton type="submit">{topic ? "Rename" : "Create topic"}</ActionButton>
    </form>
  );
}
