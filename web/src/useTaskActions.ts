import type { Blocker, Command, Home, Level, ListView, Task } from "./api.ts";
import { homeName, LEVEL_NAMES } from "./labels.ts";
import type { Place } from "./order.ts";
import { usePlanner, type Outcome } from "./usePlanner.ts";

interface MoveOptions {
  /** False takes a task that goes to a topic out of Next. */
  inNow?: boolean;
  /** The name of a topic to create for the task. */
  newTopic?: string;
}

/** The actions that rows, a task's panel and Next's reminders share. Each sends the
 * revision of the task the owner was looking at. */
export function useTaskActions() {
  const { board, act, notify } = usePlanner();

  const on = (task: Task, command: Command, label: string, onSaved?: () => void): Promise<Outcome> =>
    act({ taskId: task.id, rev: task.rev, ...command }, label, onSaved);

  /** Carries out a change and offers to undo it. The undo starts from the version
   * the change gave the task, so that a later change on another device is asked
   * about first. */
  const undoable = async (task: Task, change: { command: Command; label: string; done: string }, undo: (actionId: string) => Command) => {
    const outcome = await on(task, change.command, change.label);
    if (outcome.state === "saved") {
      notify({
        text: change.done,
        taskId: task.id,
        undo: () => on({ ...task, rev: outcome.rev ?? task.rev }, undo(outcome.actionId), `Undo: ${change.done}`),
      });
    }
    return outcome;
  };
  const undoMove = (undoActionId: string): Command => ({ type: "undo_move", undoActionId });

  return {
    on,

    complete: (task: Task) =>
      undoable(
        task,
        { command: { type: "complete" }, label: `Complete “${task.text}”`, done: `Completed “${task.text}”` },
        () => ({ type: "reopen", undo: true }),
      ),

    reopen: (task: Task) =>
      on(task, { type: "reopen", undo: task.completedOn === board.planningDate }, `Reopen “${task.text}”`),

    setLevel: (task: Task, level: Level) =>
      on(task, { type: "mark", level }, level === 0 ? `Remove the level of “${task.text}”` : `Make “${task.text}” ${LEVEL_NAMES[level]}`),

    move: (task: Task, home: Home, { inNow, newTopic }: MoveOptions = {}) => {
      const to = newTopic ?? homeName(home, board);
      return undoable(
        task,
        { command: { type: "move", home, inNow, name: newTopic }, label: `Move “${task.text}” to ${to}`, done: `Moved “${task.text}” to ${to}` },
        undoMove,
      );
    },

    /** Leaves a topic's task in its topic only. */
    takeOutOfNow: (task: Task) =>
      undoable(
        task,
        { command: { type: "move", home: task.home, inNow: false }, label: `Take “${task.text}” out of Next`, done: `Took “${task.text}” out of Next` },
        undoMove,
      ),

    /** Says that what a finished task led to has come. */
    endWait: (task: Task, linkId: string, prereqText: string) =>
      undoable(
        task,
        { command: { type: "end_wait", linkId }, label: `“${prereqText}” came through`, done: `“${prereqText}” came through` },
        () => ({ type: "end_wait", linkId, undo: true }),
      ),

    /** Stops a task from waiting for another. */
    unlink: (task: Task, { linkId, text }: Blocker) => {
      const done = `Unlinked “${task.text}” from “${text}”`;
      return undoable(
        task,
        { command: { type: "unlink", linkId }, label: `Unlink “${task.text}” from “${text}”`, done },
        (undoActionId) => ({ type: "undo_unlink", undoActionId }),
      );
    },

    place: (task: Task, list: ListView, { beforeId, level }: Place) =>
      act(
        { type: "reorder", taskId: task.id, home: list.home, listRev: list.rev, beforeId: beforeId ?? undefined, level },
        `Reorder “${task.text}” in ${homeName(list.home, board)}`,
      ),

    remove: async (task: Task) => {
      const outcome = await on(task, { type: "remove" }, `Remove “${task.text}”`);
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
