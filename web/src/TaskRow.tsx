import type { KeyboardEvent, PointerEvent, ReactNode } from "react";
import type { Level, ListKind, ListView, Task } from "./api.ts";
import { useKeptFocus } from "./focus.ts";
import { blockerLabel, dateIn, dueOf, homeKey, homeLabel, inTheWay, isActive, levelOf, LIST_NAMES, neededLabel, topicsOf } from "./labels.ts";
import { LevelName } from "./levels.tsx";
import { useNavigation } from "./navigation.ts";
import { NoteMark } from "./NoteLinks.tsx";
import { levelsAt, stepTarget, taskRow } from "./order.ts";
import { usePlanner } from "./usePlanner.ts";
import { useTaskActions } from "./useTaskActions.ts";

/** What a row adds when it stands for a link of an open task. */
interface LinkParts {
  /** Ends the row. */
  end: ReactNode;
  /** Goes below it. */
  below?: ReactNode;
}

/** One line of a list. Next also shows tasks that live elsewhere. A link of an open task
 * has nowhere to be dragged. */
export function TaskRow({ task, list, link }: { task: Task; list: ListView; link?: LinkParts }) {
  const { board, now, busy, busyWith } = usePlanner();
  const saving = busyWith(task.id);
  const { open, popTopic, popLinked, drag, startDrag } = useNavigation();
  const actions = useTaskActions();
  const row = useKeptFocus<HTMLLIElement>(task.id);
  // A topic is where the owner follows what comes after what.
  const inTopic = list.home.kind === "topic";
  const zone = board.settings.timeZone;
  const done = task.status === "done";
  const active = isActive(task);
  // It always comes after the tasks that can start, so there is nowhere to drag it.
  const waits = task.status === "waiting";
  const level = active ? levelOf(task, dateIn(now, zone)) : 0;
  const due = active ? dueOf(task, now, zone) : null;
  const needed = active ? neededLabel(task, board.planningDate) : null;
  // The next row says what it waits for, so the name is only for a length of time or a second date.
  const namesNeeded = inTopic && (task.needed?.waitDays !== undefined || due !== null);
  const elsewhere = homeKey(task.home) !== homeKey(list.home);
  const shownInNext = active && task.inNow && list.home.kind !== "now";
  // An open topic or set of linked tasks shows what waits for what, and so does a topic's badge.
  const holdsUp = inTopic || task.home.kind === "topic" ? 0 : (task.queue?.length ?? 0);
  // An archived topic cannot be opened.
  const topicId = topicsOf(board).find(({ id }) => id === task.home.topicId)?.id;

  const step = (by: -1 | 1) => {
    const target = stepTarget(task.id, list, by, levelsAt(now, zone));
    // An order is only known once every earlier change is saved.
    if (target && !busy) void actions.place(task, list, target);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!active || saving) return;
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      step(event.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "c") void actions.setLevel(task, ((task.level + 1) % 3) as Level);
    else if (event.key === "m") {
      // The letter would be typed into the box that opens.
      event.preventDefault();
      open({ kind: "task", taskId: task.id, list, move: true });
    }
  };

  // A finger scrolls the page, so it drags only by the handle.
  const onPointerDown = (event: PointerEvent) => {
    const pressed = event.target as HTMLElement;
    const handle = pressed.closest(".grip") !== null;
    const control = pressed.closest("input, .press") !== null;
    if (active && !waits && !link && !busy && (handle || (event.pointerType === "mouse" && !control))) startDrag(event, { row: taskRow(task), list });
  };

  const target = drag?.target;
  const classes = [
    "task",
    done && "done",
    drag?.id === task.id && "dragging",
    target?.kind === "link" && target.taskId === task.id && "drop-link",
    target?.kind === "order" && target.nextTo === task.id && `drop-${target.side}`,
  ];

  return (
    <li ref={row} data-row={task.id}>
      <div
        className={classes.filter(Boolean).join(" ")}
        data-task-id={active && !link ? task.id : undefined}
        data-level={level || undefined}
        data-ordered={list.order.includes(task.id) ? "" : undefined}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
      >
        {waits ? (
          <label className="check" title={blockedBy(task)}>
            <input type="checkbox" disabled aria-label={`Complete ${task.text}`} />
          </label>
        ) : (
          <label className="check">
            <input
              type="checkbox"
              checked={done}
              // Disabling it would drop keyboard focus on every save.
              aria-disabled={saving || undefined}
              aria-label={done ? `Reopen ${task.text}` : `Complete ${task.text}`}
              onChange={() => !saving && void (done ? actions.reopen(task) : actions.complete(task))}
            />
          </label>
        )}
        <div className="body">
          <div className="main">
            <button
              type="button"
              className="text"
              aria-keyshortcuts={active ? "Alt+ArrowUp Alt+ArrowDown c m" : undefined}
              onClick={() => open({ kind: "task", taskId: task.id, list })}
            >
              {task.icon && `${task.icon} `}
              {task.text}
              {task.note && <NoteMark note={task.note} />}
              <LevelName level={level} />
            </button>
            <div className="facts">
              {active && task.ready && <small className="ready">Ready</small>}
              {active && task.atRisk && <small className="urgent">At risk</small>}
              {needed && (
                <small className={needed.urgent ? "urgent" : undefined} title={needed.text}>
                  {namesNeeded ? needed.text : needed.short}
                </small>
              )}
              {/* Outside its topic, a row gives only its earliest date. */}
              {due && (inTopic || !needed) && (
                <small className={due.urgent ? "urgent" : due.near ? "near" : undefined} title={due.exact}>
                  {due.text}
                </small>
              )}
              {holdsUp > 0 && (
                <button type="button" className="count press" aria-haspopup="dialog" title="Show the linked tasks" onClick={() => popLinked(task.id)}>
                  <span className="badge">
                    {holdsUp} waiting<span className="hidden"> for {task.text}</span>
                  </span>
                </button>
              )}
              {task.group && <small>{task.group}</small>}
            </div>
            {waits && <Waits task={task} list={list} zone={zone} />}
          </div>
          {(elsewhere || shownInNext) && (
            <div className="places">
              {elsewhere && topicId !== undefined && (
                <button
                  type="button"
                  className="place press"
                  data-kind="topic"
                  aria-haspopup="dialog"
                  aria-label={`Open the topic ${homeLabel(task)}`}
                  title={`Open the topic ${homeLabel(task)}`}
                  onClick={() => popTopic(topicId)}
                >
                  <span className="badge">{homeLabel(task)}</span>
                </button>
              )}
              {elsewhere && topicId === undefined && task.home.kind === "topic" && (
                <small className="place badge" data-kind="topic">
                  {homeLabel(task)}
                </small>
              )}
              {elsewhere && task.home.kind !== "topic" && <ListBadge kind={task.home.kind}>{homeLabel(task)}</ListBadge>}
              {shownInNext && <ListBadge kind="now">In Next</ListBadge>}
            </div>
          )}
        </div>
        {link?.end}
        {active && !link && (
          <span className="grip" aria-hidden="true">
            ⠿
          </span>
        )}
      </div>
      {link?.below}
    </li>
  );
}

/** Names a list that a task is in, and leads there. */
function ListBadge({ kind, children }: { kind: ListKind; children: string }) {
  const { open, showHome } = useNavigation();
  const name = `Go to ${LIST_NAMES[kind]}`;
  return (
    <button
      type="button"
      className="place press"
      data-kind={kind}
      aria-label={name}
      title={name}
      onClick={() => {
        // It can be in the panel of a task, which would cover the list.
        open(null);
        showHome({ kind });
      }}
    >
      <span className="badge">{children}</span>
    </button>
  );
}

function blockedBy(task: Task): string {
  const names = inTheWay(task).map(({ text }) => `“${text}”`);
  return `Blocked by ${names.join(" and ")}`;
}

/** What a task waits for. In a topic, the date of the task before it can already say
 * how long the wait between them is. */
function Waits({ task, list, zone }: { task: Task; list: ListView; zone: string }) {
  const rows = list.home.kind === "topic" ? [...list.open, ...list.waiting] : [];
  const saysHowLong = (prereqId: string) => {
    const needed = rows.find(({ id }) => id === prereqId)?.needed;
    return needed?.forId === task.id && needed.waitDays !== undefined;
  };
  return inTheWay(task).map((blocker) => (
    <small key={blocker.linkId} className="waits">
      {blockerLabel(saysHowLong(blocker.prereqId) ? { ...blocker, delay: undefined } : blocker, zone)}
    </small>
  ));
}
