import { api, type CardRef, type CardView, type Command, type Task } from "./api.ts";
import { cardLabel } from "./labels.ts";
import { usePlanner, type Outcome } from "./usePlanner.ts";

/** The actions that rows, menus and Today's reminders share. Each sends the
 * revision of the task the owner was looking at. */
export function useTaskActions() {
  const { board, act, notify } = usePlanner();
  const today = board.planningDate;

  const on = (task: Task, command: Command, label: string): Promise<Outcome> =>
    act({ taskId: task.id, rev: task.rev, ...command }, label);

  const undoCompletion = async (task: Task) => {
    const latest = await api.task(task.id).catch(() => null);
    if (!latest) {
      notify({ text: "Horizon could not be reached, so nothing was undone." });
      return;
    }
    await on(latest.task, { type: "reopen", undo: true }, `Undo completing “${task.text}”`);
  };

  return {
    on,

    complete: async (task: Task) => {
      const outcome = await on(task, { type: "complete" }, `Complete “${task.text}”`);
      if (outcome.state === "saved") {
        notify({ text: `Completed “${task.text}”`, taskId: task.id, undo: () => undoCompletion(task) });
      }
      return outcome;
    },

    reopen: (task: Task, card: CardView) =>
      on(task, { type: "reopen", undo: !card.past }, `Reopen “${task.text}”`),

    circle: (task: Task) =>
      on(task, { type: "mark", circled: !task.circled }, `${task.circled ? "Remove the circle from" : "Circle"} “${task.text}”`),

    number: (task: Task) =>
      on(task, { type: "mark", numbered: !task.numbered }, `${task.numbered ? "Remove the number from" : "Number"} “${task.text}”`),

    move: (task: Task, card: CardRef) =>
      on(task, { type: "move", card }, `Move “${task.text}” to ${cardLabel(card, today)}`),

    place: (task: Task, card: CardView, beforeId: string | null) =>
      act(
        { type: "reorder", taskId: task.id, cardRev: card.rev, beforeId: beforeId ?? undefined },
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

/** Where a one-step move would put a task, or undefined when it cannot go
 * further. Circled work always stays above the rest. */
export function stepTarget(task: Task, card: CardView, by: -1 | 1): { beforeId: string | null } | undefined {
  const at = card.open.findIndex((other) => other.id === task.id);
  const neighbor = card.open[at + by];
  if (at < 0 || !neighbor || neighbor.circled !== task.circled) return undefined;
  return { beforeId: by === -1 ? neighbor.id : (card.open[at + 2]?.id ?? null) };
}
