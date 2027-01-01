import type { Level, ListKind, ListView, TopicRow } from "./api.ts";
import { LIST_NAMES } from "./labels.ts";
import type { Place } from "./order.ts";
import { usePlanner } from "./usePlanner.ts";

/** The actions that topic rows, their menu and dragging share. */
export function useTopicActions() {
  const { board, act, notify } = usePlanner();

  /** The task or topic after this one, which Undo puts it before again. */
  const nextTo = (topic: TopicRow) => {
    const order = board.lists.find(({ home }) => home.kind === topic.list)?.order ?? [];
    return order[order.indexOf(topic.id) + 1];
  };

  const move = (topic: TopicRow, list: ListKind, back?: { beforeId?: string; level: Level }) =>
    act({ type: "move_topic", topicId: topic.id, rev: topic.rev, list, ...back }, `Move “${topic.name}” to ${LIST_NAMES[list]}`);

  return {
    move: async (topic: TopicRow, list: ListKind) => {
      const beforeId = nextTo(topic);
      const outcome = await move(topic, list);
      if (outcome.state === "saved") {
        notify({
          text: `Moved “${topic.name}” to ${LIST_NAMES[list]}`,
          taskId: topic.id,
          undo: () => move({ ...topic, rev: outcome.rev ?? topic.rev }, topic.list, { beforeId, level: topic.level }),
        });
      }
      return outcome;
    },

    place: (topic: TopicRow, list: ListView, { beforeId, level }: Place) =>
      act(
        { type: "reorder_topic", topicId: topic.id, listRev: list.rev, beforeId: beforeId ?? undefined, level },
        `Reorder “${topic.name}” in ${LIST_NAMES[topic.list]}`,
      ),

    archive: async (topic: TopicRow) => {
      const beforeId = nextTo(topic);
      const outcome = await act({ type: "archive_topic", topicId: topic.id, rev: topic.rev }, `Archive “${topic.name}”`);
      if (outcome.state === "saved") {
        const rev = outcome.rev ?? topic.rev;
        const undo = () => act({ type: "restore_topic", topicId: topic.id, rev, beforeId, level: topic.level }, `Restore “${topic.name}”`);
        notify({
          text: `Archived “${topic.name}”. You can find it in the Archive.`,
          // Restoring the topic would not bring back open tasks that left it.
          undo: outcome.command.choice ? undefined : undo,
        });
      }
      return outcome;
    },
  };
}
