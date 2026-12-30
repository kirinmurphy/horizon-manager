import type { ReactNode } from "react";
import type { ListKind, ListView, TopicList } from "./api.ts";
import { Capture, type Typed } from "./Capture.tsx";
import { LIST_NAMES } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { TaskLists } from "./TaskLists.tsx";

/** One of the three lists. */
export function ListPanel({
  list,
  active,
  alsoDone,
  typed,
  children,
}: {
  list: ListView;
  /** Whether its tab is the open one. */
  active: boolean;
  /** Rows that end the completed list, for things done that are not tasks. */
  alsoDone: ReactNode[];
  typed: Typed;
  children?: ReactNode;
}) {
  const { open } = useNavigation();
  const kind = list.home.kind as ListKind;
  const name = LIST_NAMES[kind];
  return (
    <section className={active ? "card active" : "card"} aria-label={name} data-kind={kind}>
      <header>
        <div className="title">
          <h2>{name}</h2>
        </div>
        {kind !== "now" && (
          <button type="button" className="quiet" onClick={() => open({ kind: "new-topic", list: kind satisfies TopicList })}>
            New topic
          </button>
        )}
      </header>
      {children}
      <TaskLists list={list} alsoDone={alsoDone} />
      <Capture home={list.home} label={name} typed={typed} />
    </section>
  );
}
