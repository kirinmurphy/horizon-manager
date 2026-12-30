import type { ListView, TopicList, TopicRow } from "./api.ts";
import { LIST_NAMES } from "./labels.ts";
import type { Place } from "./order.ts";
import { usePlanner } from "./usePlanner.ts";

/** The actions that topic rows, their menu and dragging share. */
export function useTopicActions() {
  const { board, act, notify } = usePlanner();

  /** The topic after this one, which Undo puts it before again. */
  const nextTo = (topic: TopicRow) => {
    const topics = board.lists.find(({ home }) => home.kind === topic.list)?.topics ?? [];
    return topics[topics.findIndex(({ id }) => id === topic.id) + 1]?.id;
  };

  const move = (topic: TopicRow, list: TopicList, beforeId?: string) =>
    act({ type: "move_topic", topicId: topic.id, rev: topic.rev, list, beforeId }, `Move “${topic.name}” to ${LIST_NAMES[list]}`);

  return {
    move: async (topic: TopicRow, list: TopicList) => {
      const beforeId = nextTo(topic);
      const outcome = await move(topic, list);
      if (outcome.state === "saved") {
        notify({
          text: `Moved “${topic.name}” to ${LIST_NAMES[list]}`,
          taskId: topic.id,
          undo: () => move({ ...topic, rev: outcome.rev ?? topic.rev }, topic.list, beforeId),
        });
      }
      return outcome;
    },

    place: (topic: TopicRow, list: ListView, { beforeId }: Place) =>
      act(
        { type: "reorder_topic", topicId: topic.id, listRev: list.topicsRev, beforeId: beforeId ?? undefined },
        `Reorder “${topic.name}” in ${LIST_NAMES[topic.list]}`,
      ),

    archive: async (topic: TopicRow) => {
      const beforeId = nextTo(topic);
      const outcome = await act({ type: "archive_topic", topicId: topic.id, rev: topic.rev }, `Archive “${topic.name}”`);
      if (outcome.state === "saved") {
        const rev = outcome.rev ?? topic.rev;
        const undo = () => act({ type: "restore_topic", topicId: topic.id, rev, beforeId }, `Restore “${topic.name}”`);
        notify({
          text: `Archived “${topic.name}”. You can find it in Settings.`,
          // Restoring the topic would not bring back open tasks that left it.
          undo: outcome.command.choice ? undefined : undo,
        });
      }
      return outcome;
    },
  };
}
