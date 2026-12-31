import { useId, useRef, useState, type FormEvent, type PointerEvent } from "react";
import type { ListKind, ListView, TopicRow } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { Dialog } from "./Dialog.tsx";
import { useKeptFocus } from "./focus.ts";
import { homeKey, LIST_NAMES } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { levelsAt, stepTarget } from "./order.ts";
import { usePlanner } from "./usePlanner.ts";
import { useSubmit } from "./useSubmit.ts";
import { useTopicActions } from "./useTopicActions.ts";

/** A topic among the tasks of its list. */
export function TopicLine({ topic, list }: { topic: TopicRow; list: ListView }) {
  const { busy } = usePlanner();
  const { open, drag, startDrag, showTopic } = useNavigation();
  const { archive } = useTopicActions();
  const row = useKeptFocus<HTMLLIElement>(topic.id);
  const stateId = useId();
  const all = topic.done + topic.toDo;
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
    const control = pressed.closest(".more, .archive, .fill") !== null;
    if (!busy && (pressed.closest(".grip") || (event.pointerType === "mouse" && !control))) startDrag(event, { row: { id: topic.id, topic }, list });
  };
  return (
    <li ref={row} data-row={topic.id}>
      <div className={classes.filter(Boolean).join(" ")} data-topic-id={topic.id} data-ordered="" data-drop-key={key} onPointerDown={onPointerDown}>
        {all > 0 ? (
          <Ring done={topic.done} all={all} />
        ) : (
          <button type="button" className="check fill" aria-label={`Add the first task to ${topic.name}`} title="Add a task" onClick={() => showTopic(topic.list, topic.id, true)}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 4v16 M4 12h16" />
            </svg>
          </button>
        )}
        <div className="body">
          <button type="button" className="text" aria-label={topic.name} aria-describedby={isFinished(topic) ? stateId : undefined} onClick={() => showTopic(topic.list, topic.id)}>
            {topic.name}
            {isFinished(topic) && (
              <span id={stateId} className="state">
                {" "}
                All done
              </span>
            )}
          </button>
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

/** How much of a topic is done, as a ring that closes when all of it is. */
function Ring({ done, all }: { done: number; all: number }) {
  return (
    <span className="check">
      <svg className="ring" viewBox="0 0 24 24" role="img" aria-label={`${done} of ${all} done`}>
        <circle cx="12" cy="12" r="9.5" />
        {done > 0 && <circle className="part" cx="12" cy="12" r="9.5" pathLength="100" strokeDasharray={`${(100 * done) / all} 100`} />}
      </svg>
    </span>
  );
}

/** Whether every task of a topic is done, so that it can be put away. */
export function isFinished(topic: TopicRow): boolean {
  return topic.toDo === 0 && topic.done > 0;
}

/** Everything a topic can do without precise gestures. */
export function TopicMenu({ topic }: { topic: TopicRow }) {
  const { board, now } = usePlanner();
  const { open } = useNavigation();
  const actions = useTopicActions();
  const list = board.lists.find(({ home }) => home.kind === topic.list);
  const levelOf = levelsAt(now, board.settings.timeZone);
  const up = list && stepTarget(topic.id, list, -1, levelOf);
  const down = list && stepTarget(topic.id, list, 1, levelOf);
  const others = (Object.keys(LIST_NAMES) as ListKind[]).filter((kind) => kind !== topic.list);
  const run = (action: () => Promise<unknown>) => () => {
    open(null);
    void action();
  };
  return (
    <Dialog title={topic.name} onClose={() => open(null)}>
      <TopicForm topic={topic} />
      <div className="menu">
        {others.map((kind) => (
          <button key={kind} type="button" onClick={run(() => actions.move(topic, kind))}>
            Move to {LIST_NAMES[kind]}
          </button>
        ))}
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

export function NewTopic({ list }: { list: ListKind }) {
  const { open } = useNavigation();
  return (
    <Dialog title={`New topic in ${LIST_NAMES[list]}`} onClose={() => open(null)}>
      <TopicForm list={list} />
    </Dialog>
  );
}

/** Names a topic: an existing one, or a new one in `list`. */
function TopicForm({ topic, list }: { topic?: TopicRow; list?: ListKind }) {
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
        <input value={name} onChange={(event) => setName(event.target.value)} required maxLength={2000} data-first={!topic || undefined} />
      </label>
      <ActionButton type="submit">{topic ? "Rename" : "Create topic"}</ActionButton>
    </form>
  );
}
