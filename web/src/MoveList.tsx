import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { Task } from "./api.ts";
import { isEnter, isTouchFirst } from "./enter.ts";
import { blockerLabel, homeLabel, inTheWay, isIn, LIST_NAMES, topicsOf } from "./labels.ts";
import { usePlanner } from "./usePlanner.ts";
import { useTaskActions } from "./useTaskActions.ts";

const LISTS = ["now", "soon", "eventually"] as const;

interface Option {
  key: string;
  name: string;
  detail?: string;
  /** Missing for a place that the task cannot go to yet. */
  go?: () => Promise<unknown>;
}

/** Every place a task can go, except where it is. Typing narrows them, and can name a
 * new topic. `run` carries out what was chosen. */
export function MoveList({ task, run }: { task: Task; run: (action: () => Promise<unknown>) => void }) {
  const { board } = usePlanner();
  const { move } = useTaskActions();
  const [text, setText] = useState("");
  // What the arrow keys chose. Typing chooses anew.
  const [picked, setPicked] = useState<string | null>(null);
  const [keep, setKeep] = useState(true);
  const id = useId();
  const box = useRef<HTMLUListElement>(null);
  const inNext = isIn(task, { kind: "now" });
  // What a move to a topic does with the task's place in Next.
  const inNow = inNext && !keep ? false : undefined;

  const typed = text.trim();
  const isTyped = (name: string) => name.toLowerCase() === typed.toLowerCase();
  const matches = usePlaces(task, inNow).filter(({ name }) => name.toLowerCase().includes(typed.toLowerCase()));
  const create: Option = {
    key: "new",
    name: `Create the topic “${typed}”`,
    go: () => move(task, { kind: "topic" }, { inNow, newTopic: typed }),
  };
  // Naming where it already is chooses nothing by itself, and names no new topic.
  const isHere = isTyped(homeLabel(task)) || LISTS.some((kind) => isIn(task, { kind }) && isTyped(LIST_NAMES[kind]));
  const canCreate = typed !== "" && !isHere && !topicsOf(board).some(({ name }) => isTyped(name));
  const shown = canCreate ? [...matches, create] : matches;
  // The name of a place it cannot go to yet stands for no other place that holds the word.
  const isBarred = matches.some(({ name, go }) => !go && isTyped(name));
  const ready = shown.filter(({ go }) => go);
  const best = matches.find(({ name, go }) => go && isTyped(name)) ?? (matches.length > 0 ? matches.find(({ go }) => go) : ready[0]);
  const chosen = ready.find(({ key }) => key === picked) ?? (typed && !isHere && !isBarred ? best : undefined);

  const chosenKey = chosen?.key;
  useEffect(() => {
    if (chosenKey) box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [chosenKey]);

  const take = ({ go }: Option) => {
    if (go) run(go);
  };
  const step = (by: -1 | 1) => {
    const at = chosen ? ready.indexOf(chosen) + by : by === 1 ? 0 : ready.length - 1;
    setPicked(ready[Math.max(0, Math.min(at, ready.length - 1))]?.key ?? null);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (isEnter(event)) {
      event.preventDefault();
      if (chosen) take(chosen);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      step(event.key === "ArrowDown" ? 1 : -1);
    }
  };

  const [blocker] = inTheWay(task);
  return (
    <div className="picker">
      <label>
        Move to
        <input
          role="combobox"
          aria-expanded="true"
          aria-controls={id}
          aria-autocomplete="list"
          aria-activedescendant={chosen && `${id}-${chosen.key}`}
          value={text}
          placeholder="Find a place, or name a new topic"
          autoFocus={!isTouchFirst()}
          autoComplete="off"
          maxLength={2000}
          onChange={(event) => {
            setText(event.target.value);
            setPicked(null);
          }}
          onKeyDown={onKeyDown}
        />
      </label>
      {inNext && (
        <label className="option">
          <input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} />
          <span>
            Keep it in Next <small>if it goes to a topic</small>
          </span>
        </label>
      )}
      <ul ref={box} id={id} className="matches" role="listbox" aria-label="Places">
        {shown.map((option) => (
          <li
            key={option.key}
            id={`${id}-${option.key}`}
            role="option"
            aria-selected={option === chosen}
            aria-disabled={option.go ? undefined : true}
            // The text field keeps the focus, and with it what the keys do.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => take(option)}
          >
            {option.name} {option.detail && <small>{option.detail}</small>}
          </li>
        ))}
      </ul>
      {isHere && <p className="muted">It is there already.</p>}
      {task.status === "waiting" && blocker && (
        <p className="muted">It cannot go in Next yet. {blockerLabel(blocker, board.settings.timeZone)}</p>
      )}
    </div>
  );
}

/** The lists and topics a task is not in. */
function usePlaces(task: Task, inNow: boolean | undefined): Option[] {
  const { board } = usePlanner();
  const { move, takeOutOfNow } = useTaskActions();
  const stays = task.home.kind === "topic" ? `and stay in ${homeLabel(task)}` : undefined;
  const places: Option[] = [];
  if (!isIn(task, { kind: "now" })) {
    const go = () => move(task, { kind: "now" });
    places.push({ key: "now", name: LIST_NAMES.now, detail: stays, go: task.status === "waiting" ? undefined : go });
  }
  for (const kind of ["soon", "eventually"] as const) {
    if (task.home.kind !== kind) places.push({ key: kind, name: LIST_NAMES[kind], go: () => move(task, { kind }) });
  }
  if (task.inNow) places.push({ key: "out", name: "Take out of Next", detail: stays, go: () => takeOutOfNow(task) });
  for (const { id: topicId, name, list } of topicsOf(board)) {
    if (topicId === task.home.topicId) continue;
    places.push({ key: topicId, name, detail: LIST_NAMES[list], go: () => move(task, { kind: "topic", topicId }, { inNow }) });
  }
  return places;
}
