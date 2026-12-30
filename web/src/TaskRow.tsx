import { useId, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { CardView, Task } from "./api.ts";
import { useKeptFocus } from "./focus.ts";
import { blockerLabel, briefCardLabel, cardKey, dueOf, isHighlighted } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { usePlanner } from "./usePlanner.ts";
import { stepTarget, useTaskActions } from "./useTaskActions.ts";

/** One line of a card, which opens to show the tasks that wait for it. */
export function TaskRow({
  task,
  card,
  behind,
}: {
  task: Task;
  /** The card showing the row. A week also shows tasks of its days, and a queue
   * shows tasks of any card. */
  card: CardView;
  /** The task whose queue this row is in. */
  behind?: Task;
}) {
  const { board, now, busy, busyWith } = usePlanner();
  const saving = busyWith(task.id);
  const { open, drag, startDrag } = useNavigation();
  const actions = useTaskActions();
  const row = useKeptFocus<HTMLLIElement>(task.id);
  const [expanded, setExpanded] = useState(false);
  const queueId = useId();
  const zone = board.settings.timeZone;
  const done = task.status === "done";
  const active = task.status === "open" || task.status === "waiting";
  const elsewhere = cardKey(task.card) !== cardKey(card.card);
  const due = active ? dueOf(task, now, zone) : null;
  // A deadline named by its day already says which day the task is on.
  const placed = elsewhere && !(due && !due.near && task.card.kind === "day" && task.card.period === task.deadline);
  const queue = task.queue ?? [];
  const project = [task.project, task.group].filter(Boolean).join(" · ");

  const lit = (other: Task) => isHighlighted(other, now, zone);
  const step = (by: -1 | 1) => {
    const target = stepTarget(task, card, by, lit);
    // An order is only known once every earlier change is saved.
    if (target && !busy) void actions.place(task, card, target);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!active || saving) return;
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      step(event.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "c") void actions.highlight(task);
    else if (event.key === "m") open({ kind: "menu", task, card });
  };

  // A finger scrolls the page, so it drags only by the handle.
  const onPointerDown = (event: PointerEvent) => {
    const pressed = event.target as HTMLElement;
    const handle = pressed.closest(".grip") !== null;
    const control = pressed.closest("input, .more, .queue-toggle") !== null;
    if (active && !busy && (handle || (event.pointerType === "mouse" && !control))) startDrag(event, task, card);
  };

  const target = drag?.target;
  const classes = [
    "task",
    active && isHighlighted(task, now, zone) && "highlighted",
    done && "done",
    drag?.taskId === task.id && "dragging",
    target?.kind === "link" && target.taskId === task.id && "drop-link",
    target?.kind === "order" && target.nextTo === task.id && `drop-${target.side}`,
  ];

  return (
    <li ref={row} data-row={task.id}>
      <div
        className={classes.filter(Boolean).join(" ")}
        data-task-id={active ? task.id : undefined}
        data-ordered={task.status === "open" && !elsewhere ? "" : undefined}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
      >
        {task.status === "waiting" ? (
          <span className="blocked-mark" aria-hidden="true">
            ⏳
          </span>
        ) : (
          <label className="check">
            <input
              type="checkbox"
              checked={done}
              // Disabling it would drop keyboard focus on every save.
              aria-disabled={saving || undefined}
              aria-label={done ? `Reopen ${task.text}` : `Complete ${task.text}`}
              onChange={() => !saving && void (done ? actions.reopen(task, card) : actions.complete(task))}
            />
          </label>
        )}
        <div className="body">
          <button
            type="button"
            className="text"
            aria-keyshortcuts={active ? "Alt+ArrowUp Alt+ArrowDown c m" : undefined}
            onClick={() => open({ kind: "task", taskId: task.id })}
          >
            {task.icon && `${task.icon} `}
            {task.text}
            {task.circled && active && <span className="hidden"> (high priority)</span>}
          </button>
          {due && (
            <small className={due.urgent ? "urgent" : due.near ? "near" : undefined} title={due.exact}>
              {due.text}
            </small>
          )}
          {placed && (
            <small className="place" data-kind={task.card.kind}>
              {briefCardLabel(task.card, board.planningDate)}
            </small>
          )}
          {queue.length > 0 ? (
            <button
              type="button"
              className="queue-toggle"
              aria-expanded={expanded}
              aria-controls={expanded ? queueId : undefined}
              onClick={() => setExpanded(!expanded)}
            >
              {project} ({queue.length} wtg)
              <span className="hidden"> waiting for {task.text}</span>
            </button>
          ) : (
            project && <small>{project}</small>
          )}
          {task.status === "waiting" && <Waits task={task} behind={behind} zone={zone} />}
        </div>
        {active && (
          <>
            <button type="button" className="more quiet" aria-label={`Actions for ${task.text}`} onClick={() => open({ kind: "menu", task, card })}>
              ⋯
            </button>
            <span className="grip" aria-hidden="true">
              ⠿
            </span>
          </>
        )}
      </div>
      {expanded && queue.length > 0 && (
        <ul id={queueId} className="queue" aria-label={`Waiting for ${task.text}`}>
          {queue.map((next) => (
            <TaskRow key={next.id} task={next} card={card} behind={task} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** What a task waits for, except what its place in a queue already says. */
function Waits({ task, behind, zone }: { task: Task; behind?: Task; zone: string }) {
  return task.blockers
    ?.filter((blocker) => !blocker.satisfied)
    .filter(({ prereqId, delay, releaseAt }) => !behind || prereqId !== behind.id || delay?.n || releaseAt)
    .map((blocker) => (
      <small key={blocker.linkId ?? blocker.conditionId} className="waits">
        {blockerLabel(blocker, zone)}
      </small>
    ));
}
