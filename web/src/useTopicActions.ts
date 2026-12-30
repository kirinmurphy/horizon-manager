import type { ListView, TopicList, TopicRow } from "./api.ts";
import { LIST_NAMES } from "./labels.ts";
import type { Place } from "./order.ts";
import { usePlanner } from "./usePlanner.ts";

/** The actions that topic rows, their menu and dragging share. */
export function useTopicActions() {
  const { act, notify } = usePlanner();

  const move = (topic: TopicRow, list: TopicList) =>
    act({ type: "move_topic", topicId: topic.id, rev: topic.rev, list }, `Move “${topic.name}” to ${LIST_NAMES[list]}`);

  return {
    move: async (topic: TopicRow, list: TopicList) => {
      const outcome = await move(topic, list);
      if (outcome.state === "saved") {
        notify({
          text: `Moved “${topic.name}” to ${LIST_NAMES[list]}`,
          taskId: topic.id,
          undo: () => move({ ...topic, rev: outcome.rev ?? topic.rev }, topic.list),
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
      const outcome = await act({ type: "archive_topic", topicId: topic.id, rev: topic.rev }, `Archive “${topic.name}”`);
      if (outcome.state === "saved") {
        const rev = outcome.rev ?? topic.rev;
        const undo = () => act({ type: "restore_topic", topicId: topic.id, rev }, `Restore “${topic.name}”`);
        notify({
          text: `Archived “${topic.name}”. You can find it in Settings.`,
          // Restoring the topic would not bring back open tasks that left it.
          undo: topic.toDo === 0 ? undo : undefined,
        });
      }
      return outcome;
    },
  };
}
