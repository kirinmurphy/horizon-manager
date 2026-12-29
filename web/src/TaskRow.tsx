import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { CardView, Task } from "./api.ts";
import { blockerLabel, cardLabel, deadlineLabel } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { usePlanner } from "./usePlanner.ts";
import { stepTarget, useTaskActions } from "./useTaskActions.ts";

export function TaskRow({ task, card }: { task: Task; card: CardView }) {
  const { board, busy } = usePlanner();
  const { open, drag, startDrag } = useNavigation();
  const actions = useTaskActions();
  const row = useKeptFocus(task.id);
  const done = task.status === "done";
  const active = task.status === "open" || task.status === "waiting";

  const step = (by: -1 | 1) => {
    const target = stepTarget(task, card, by);
    if (target) void actions.place(task, card, target.beforeId);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!active || busy) return;
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      step(event.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "c") void actions.circle(task);
    else if (event.key === "n") void actions.number(task);
    else if (event.key === "m") open({ kind: "menu", task, card });
  };

  // A finger scrolls the page, so it drags only by the handle.
  const onPointerDown = (event: PointerEvent) => {
    const pressed = event.target as HTMLElement;
    const handle = pressed.closest(".grip") !== null;
    const control = pressed.closest("input, .more") !== null;
    if (active && !busy && (handle || (event.pointerType === "mouse" && !control))) startDrag(event, task, card);
  };

  const target = drag?.target;
  const classes = [
    "task",
    task.circled && active && "circled",
    done && "done",
    drag?.taskId === task.id && "dragging",
    target?.kind === "link" && target.taskId === task.id && "drop-link",
    target?.kind === "order" && target.nextTo === task.id && `drop-${target.side}`,
  ];

  return (
    <li
      ref={row}
      data-row={task.id}
      className={classes.filter(Boolean).join(" ")}
      data-task-id={active ? task.id : undefined}
      data-ordered={task.status === "open" ? "" : undefined}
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
            aria-disabled={busy || undefined}
            aria-label={done ? `Reopen ${task.text}` : `Complete ${task.text}`}
            onChange={() => !busy && void (done ? actions.reopen(task, card) : actions.complete(task))}
          />
        </label>
      )}
      <div className="body">
        <button
          type="button"
          className="text"
          aria-keyshortcuts={active ? "Alt+ArrowUp Alt+ArrowDown c n m" : undefined}
          onClick={() => open({ kind: "task", taskId: task.id })}
        >
          {task.number !== undefined && <span className="number">{task.number}. </span>}
          {task.icon && `${task.icon} `}
          {task.text}
          {task.circled && active && <span className="hidden"> (must do)</span>}
        </button>
        <Meta task={task} today={board.planningDate} zone={board.settings.timeZone} />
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
    </li>
  );
}

/** When a focused row leaves its list, focus follows the task to its new place,
 * or goes to the card's heading if the task is no longer shown. */
function useKeptFocus(taskId: string) {
  const ref = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    const row = ref.current;
    return () => {
      if (!row?.contains(document.activeElement)) return;
      const heading = row.closest("section")?.querySelector("h2");
      // The new row exists only once this update is fully in the page.
      requestAnimationFrame(() => {
        for (const next of [document.querySelector<HTMLElement>(`[data-row="${CSS.escape(taskId)}"] :is(input, button)`), heading]) {
          if (document.activeElement === document.body) next?.focus({ preventScroll: true });
        }
      });
    };
  }, [taskId]);
  return ref;
}

function Meta({ task, today, zone }: { task: Task; today: string; zone: string }) {
  const urgent = task.deadlineState !== undefined;
  const waiting = task.blockers?.filter((blocker) => !blocker.satisfied) ?? [];
  return (
    <>
      {(task.project || task.group) && <span className="meta">{[task.project, task.group].filter(Boolean).join(" · ")}</span>}
      {task.deadline && task.status !== "done" && (
        <span className={urgent ? "meta urgent" : "meta"}>{deadlineLabel(task, today)}</span>
      )}
      {task.autoReason && task.status !== "done" && (
        <span className="meta">Brought to {cardLabel(task.card, today)} because of its deadline</span>
      )}
      {task.review && <span className="meta">Review waiting</span>}
      {task.status === "waiting" &&
        waiting.map((blocker) => (
          <span key={blocker.linkId ?? blocker.conditionId} className="meta">
            {blockerLabel(blocker, zone)}
          </span>
        ))}
    </>
  );
}
