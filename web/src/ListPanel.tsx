import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { Home, ListKind, ListView, TopicRow } from "./api.ts";
import { homeKey, LIST_NAMES } from "./labels.ts";
import { TaskLists } from "./TaskLists.tsx";
import { TopicContent, TopicRows } from "./Topics.tsx";
import { usePlanner } from "./usePlanner.ts";

/** One of the three lists, or the topic that is open inside it. */
export function ListPanel({
  list,
  topic,
  active,
  onTopic,
  alsoDone,
  typed,
  setTyped,
  children,
}: {
  list: ListView;
  /** The topic shown instead of the list. */
  topic: TopicRow | null;
  /** Whether its tab is the open one. */
  active: boolean;
  /** Opens a topic, or goes back to the list. */
  onTopic: (id: string | null) => void;
  /** Rows that end the completed list, for things done that are not tasks. */
  alsoDone: ReactNode[];
  /** What is typed but not added, by where it would go. */
  typed: Record<string, string>;
  setTyped: Dispatch<SetStateAction<Record<string, string>>>;
  children?: ReactNode;
}) {
  const name = LIST_NAMES[list.home.kind as ListKind];
  const home: Home = topic ? { kind: "topic", topicId: topic.id } : list.home;
  const key = homeKey(home);
  return (
    <section className={active ? "card active" : "card"} aria-label={topic?.name ?? name} data-kind={list.home.kind}>
      {topic ? (
        <TopicContent key={topic.id} topic={topic} onBack={() => onTopic(null)} />
      ) : (
        <>
          <header>
            <div className="title">
              <h2>{name}</h2>
            </div>
          </header>
          {children}
          {list.home.kind !== "now" && <TopicRows list={list} onOpen={onTopic} />}
          <TaskLists list={list} alsoDone={alsoDone} />
        </>
      )}
      <Capture
        home={home}
        label={topic?.name ?? name}
        text={typed[key] ?? ""}
        setText={(next) => setTyped((all) => ({ ...all, [key]: typeof next === "function" ? next(all[key] ?? "") : next }))}
      />
    </section>
  );
}

function Capture({
  home,
  label,
  text,
  setText,
}: {
  home: Home;
  label: string;
  text: string;
  setText: Dispatch<SetStateAction<string>>;
}) {
  const { act } = usePlanner();
  return (
    <form
      className="capture"
      onSubmit={(event) => {
        event.preventDefault();
        const typed = text.trim();
        if (!typed) return;
        setText("");
        void act({ type: "create", text: typed, home }, `Add “${typed}” to ${label}`).then((outcome) => {
          // A refused capture goes back in the box unless something new is there.
          if (outcome.state === "dropped") setText((now) => now || typed);
        });
      }}
    >
      <input
        aria-label={`Add a task to ${label}`}
        placeholder={`Add to ${label}`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        enterKeyHint="done"
        maxLength={2000}
      />
      <button type="submit" disabled={!text.trim()}>
        Add
      </button>
    </form>
  );
}
