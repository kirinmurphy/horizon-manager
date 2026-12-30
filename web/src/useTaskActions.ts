import type { CardRef, CardView, Command, Task } from "./api.ts";
import { cardLabel } from "./labels.ts";
import { usePlanner, type Outcome } from "./usePlanner.ts";

/** The actions that rows, menus and Today's reminders share. Each sends the
 * revision of the task the owner was looking at. */
export function useTaskActions() {
  const { board, act, notify } = usePlanner();
  const today = board.planningDate;

  const on = (task: Task, command: Command, label: string, onSaved?: () => void): Promise<Outcome> =>
    act({ taskId: task.id, rev: task.rev, ...command }, label, onSaved);

  /** Undoes from the version the change gave the task, so that a later change on
   * another device is asked about first. */
  const undo = (task: Task, outcome: Outcome & { state: "saved" }, command: Command, label: string) =>
    on({ ...task, rev: outcome.rev ?? task.rev }, command, label);

  const move = (task: Task, card: CardRef) =>
    on(task, { type: "move", card }, `Move “${task.text}” to ${cardLabel(card, today)}`);

  return {
    on,

    complete: async (task: Task) => {
      const outcome = await on(task, { type: "complete" }, `Complete “${task.text}”`);
      if (outcome.state === "saved") {
        notify({ text: `Completed “${task.text}”`, taskId: task.id, undo: () => undo(task, outcome, { type: "reopen", undo: true }, `Undo completing “${task.text}”`) });
      }
      return outcome;
    },

    reopen: (task: Task, card: CardView) =>
      on(task, { type: "reopen", undo: !card.past }, `Reopen “${task.text}”`),

    highlight: (task: Task) =>
      on(task, { type: "mark", circled: !task.circled }, `${task.circled ? "Remove the highlight from" : "Highlight"} “${task.text}”`),

    move,

    /** Moves a task to a card that is out of view, so it says where the task went. */
    moveAway: async (task: Task, card: CardRef) => {
      const outcome = await move(task, card);
      if (outcome.state === "saved") {
        notify({
          text: `Moved “${task.text}” to ${cardLabel(card, today)}`,
          undo: () => undo(task, outcome, { type: "undo_move", undoActionId: outcome.actionId }, `Undo moving “${task.text}”`),
        });
      }
    },

    place: (task: Task, card: CardView, { beforeId, circled }: Place) =>
      act(
        { type: "reorder", taskId: task.id, cardRev: card.rev, beforeId: beforeId ?? undefined, circled },
        `Reorder “${task.text}” on ${cardLabel(card.card, today)}`,
      ),

    remove: async (task: Task, viaReview = false) => {
      const command: Command = viaReview ? { type: "review", choice: "remove" } : { type: "remove" };
      const outcome = await on(task, command, `Remove “${task.text}”`);
      if (outcome.state === "saved") {
        notify({
          text: `Removed “${task.text}”`,
          taskId: task.id,
          undo: () => act({ type: "undo_remove", undoActionId: outcome.actionId }, `Undo removing “${task.text}”`),
        });
      }
      return outcome;
    },
  };
}

/** A place in a card's order. */
export interface Place {
  /** The task to go before, or null to go last. */
  beforeId: string | null;
  /** Set when the task must gain or lose its highlight to stand there. */
  circled?: boolean;
}

/** A card's open tasks in the order they are shown. The clock can highlight one
 * before the service sends the new order. */
export function inShownOrder(tasks: Task[], isHighlighted: (task: Task) => boolean): Task[] {
  return [...tasks].sort((a, b) => Number(isHighlighted(b)) - Number(isHighlighted(a)));
}

/** Where dropping a task beside another puts it, or null when it cannot go
 * there. Highlighted work always stays above the rest, so crossing that line
 * changes the highlight, which a close deadline does not allow. */
export function dropPlace(
  task: Task,
  card: CardView,
  nextTo: string,
  side: "before" | "after",
  isHighlighted: (task: Task) => boolean,
): Place | null {
  const shown = inShownOrder(card.open, isHighlighted);
  const others = shown.filter((other) => other.id !== task.id);
  const at = others.findIndex((other) => other.id === nextTo) + (side === "after" ? 1 : 0);
  if (at === shown.findIndex((other) => other.id === task.id)) return null;
  const beforeId = others[at]?.id ?? null;
  const above = others.filter(isHighlighted).length;
  const circled = at === above ? isHighlighted(task) : at < above;
  if (circled === isHighlighted(task)) return { beforeId };
  return isHighlighted({ ...task, circled }) === circled ? { beforeId, circled } : null;
}

/** Where a one-step move would put a task, or undefined when it cannot go
 * further. Highlighted work always stays above the rest. */
export function stepTarget(
  task: Task,
  card: CardView,
  by: -1 | 1,
  isHighlighted: (task: Task) => boolean,
): Place | undefined {
  const shown = inShownOrder(card.open, isHighlighted);
  const at = shown.findIndex((other) => other.id === task.id);
  const neighbor = shown[at + by];
  if (at < 0 || !neighbor || isHighlighted(neighbor) !== isHighlighted(task)) return undefined;
  return { beforeId: by === -1 ? neighbor.id : (shown[at + 2]?.id ?? null) };
}
