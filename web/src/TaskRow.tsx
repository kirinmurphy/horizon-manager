import { useId, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { ListView, Task } from "./api.ts";
import { useKeptFocus } from "./focus.ts";
import { blockerLabel, dueOf, homeKey, homeLabel, isHighlighted, neededLabel } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { NoteMarks } from "./NoteLinks.tsx";
import { stepTarget, taskRow } from "./order.ts";
import { usePlanner } from "./usePlanner.ts";
import { useTaskActions } from "./useTaskActions.ts";

/** One line of a list, which opens to show the tasks that wait for it. */
export function TaskRow({
  task,
  list,
  behind,
}: {
  task: Task;
  /** The list or topic showing the row. Now also shows tasks that live
   * elsewhere, and so does a queue. */
  list: ListView;
  /** The task whose queue this row is in. */
  behind?: Task;
}) {
  const { board, now, busy, busyWith } = usePlanner();
  const saving = busyWith(task.id);
  const { open, popTopic, drag, startDrag } = useNavigation();
  const actions = useTaskActions();
  const row = useKeptFocus<HTMLLIElement>(task.id);
  // A topic is where the owner follows what comes after what.
  const inTopic = list.home.kind === "topic";
  const [expanded, setExpanded] = useState(inTopic);
  const queueId = useId();
  const zone = board.settings.timeZone;
  const done = task.status === "done";
  const active = task.status === "open" || task.status === "waiting";
  const due = active ? dueOf(task, now, zone) : null;
  const needed = active ? neededLabel(task, board.planningDate) : null;
  const elsewhere = homeKey(task.home) !== homeKey(list.home);
  const queue = task.queue ?? [];
  // Outside its topic, a row gives only its earliest date, and the topic shows the rest.
  const { topicId } = task.home;
  const toTopic = !inTopic && topicId !== undefined;

  const lit = (other: Task) => isHighlighted(other, now, zone);
  const step = (by: -1 | 1) => {
    const target = stepTarget(task.id, list, by, lit);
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
    if (event.key === "c") void actions.highlight(task);
    else if (event.key === "m") open({ kind: "menu", task, list });
  };

  // A finger scrolls the page, so it drags only by the handle.
  const onPointerDown = (event: PointerEvent) => {
    const pressed = event.target as HTMLElement;
    const handle = pressed.closest(".grip") !== null;
    const control = pressed.closest("input, .more, .queue-toggle, .note-mark") !== null;
    if (active && !busy && (handle || (event.pointerType === "mouse" && !control))) startDrag(event, { row: taskRow(task), list });
  };

  const target = drag?.target;
  const classes = [
    "task",
    active && isHighlighted(task, now, zone) && "highlighted",
    done && "done",
    drag?.id === task.id && "dragging",
    target?.kind === "link" && target.taskId === task.id && "drop-link",
    target?.kind === "order" && target.nextTo === task.id && `drop-${target.side}`,
  ];

  return (
    <li ref={row} data-row={task.id}>
      <div
        className={classes.filter(Boolean).join(" ")}
        data-task-id={active ? task.id : undefined}
        data-ordered={list.order.includes(task.id) ? "" : undefined}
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
              onChange={() => !saving && void (done ? actions.reopen(task) : actions.complete(task))}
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
          {active && task.ready && <small className="ready">Ready</small>}
          {active && task.atRisk && <small className="urgent">At risk</small>}
          {needed && (
            <small className={needed.urgent ? "urgent" : undefined} title={inTopic ? undefined : needed.text}>
              {inTopic ? needed.text : needed.short}
            </small>
          )}
          {due && (inTopic || !needed) && (
            <small className={due.urgent ? "urgent" : due.near ? "near" : undefined} title={due.exact}>
              {due.text}
            </small>
          )}
          {queue.length > 0 && (
            <button
              type="button"
              className="queue-toggle"
              aria-haspopup={toTopic ? "dialog" : undefined}
              aria-expanded={toTopic ? undefined : expanded}
              aria-controls={!toTopic && expanded ? queueId : undefined}
              onClick={() => (toTopic ? popTopic(topicId) : setExpanded(!expanded))}
            >
              {queue.length} waiting
              <span className="hidden"> for {task.text}</span>
            </button>
          )}
          {elsewhere && (
            <small className="place" data-kind={task.home.kind}>
              {homeLabel(task)}
            </small>
          )}
          {active && task.inNow && list.home.kind !== "now" && (
            <small className="place" data-kind="now">
              In Now
            </small>
          )}
          {task.group && <small>{task.group}</small>}
          <NoteMarks task={task} />
          {task.status === "waiting" && <Waits task={task} behind={behind} zone={zone} />}
        </div>
        {active && (
          <>
            <button type="button" className="more quiet" aria-label={`Actions for ${task.text}`} onClick={() => open({ kind: "menu", task, list })}>
              ⋯
            </button>
            <span className="grip" aria-hidden="true">
              ⠿
            </span>
          </>
        )}
      </div>
      {expanded && !toTopic && queue.length > 0 && (
        <ul id={queueId} className="queue" aria-label={`Waiting for ${task.text}`}>
          {queue.map((next) => (
            <TaskRow key={next.id} task={next} list={list} behind={task} />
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
    .filter(({ prereqId, delay, asksAt }) => !behind || prereqId !== behind.id || delay?.n || asksAt)
    .map((blocker) => (
      <small key={blocker.linkId ?? blocker.conditionId} className="waits">
        {blockerLabel(blocker, zone)}
      </small>
    ));
}
