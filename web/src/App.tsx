import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, type Board, type Home, type ListKind, type ListView } from "./api.ts";
import { AnnualPanel } from "./AnnualPanel.tsx";
import { Attention, remindersDone } from "./Attention.tsx";
import { Data } from "./Data.tsx";
import { Dialog } from "./Dialog.tsx";
import { useFocusOnShown } from "./focus.ts";
import { isHighlighted, LIST_NAMES, topicsOf } from "./labels.ts";
import { ListPanel } from "./ListPanel.tsx";
import { Messages } from "./Messages.tsx";
import { NavigationProvider, type Navigation, type Overlay } from "./navigation.ts";
import { People } from "./People.tsx";
import { QuestionDialog } from "./Questions.tsx";
import { TaskDetails } from "./TaskDetails.tsx";
import { LinkForm, TaskMenu } from "./TaskMenu.tsx";
import { NewTopic, TopicMenu } from "./Topics.tsx";
import { PlannerProvider, useLoaded, usePlanner, usePlannerState } from "./usePlanner.ts";
import { useDrag, type Dragged } from "./useDrag.ts";
import { useTaskActions } from "./useTaskActions.ts";
import { useTopicActions } from "./useTopicActions.ts";

type Tab = ListKind | "annually";

const TABS: Record<Tab, string> = { ...LIST_NAMES, annually: "Annually" };

export function App() {
  const state = usePlannerState();
  if (!state.board) {
    return (
      <main className="starting">
        {state.offline ? (
          <>
            <h1>Horizon can’t be reached</h1>
            <p>Check that it is running on the Mac. On another device, check that the Mac is awake and that Tailscale is connected.</p>
            <button type="button" onClick={() => void state.refresh()}>
              Try again
            </button>
          </>
        ) : (
          <p>Opening Horizon…</p>
        )}
      </main>
    );
  }
  return (
    <PlannerProvider value={{ ...state, board: state.board }}>
      <Planner board={state.board} />
    </PlannerProvider>
  );
}

function Planner({ board }: { board: Board }) {
  const { question, notify, now } = usePlanner();
  const actions = useTaskActions();
  const topicActions = useTopicActions();
  const [active, setActive] = useState<Tab>("now");
  /** The topic open in each list. A topic that has left the list is not shown there. */
  const [opened, setOpened] = useState<Partial<Record<Tab, string | null>>>({});
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const showing = useRef<Overlay | null>(null);
  const open = useCallback((next: Overlay | null) => {
    showing.current = next;
    setOverlay(next);
  }, []);
  const opener = useCallback(() => {
    const before = showing.current;
    return (next: Overlay | null) => {
      if (showing.current === before) open(next);
    };
  }, [open]);
  const zone = board.settings.timeZone;
  const { dragging, start, carriedRef } = useDrag({
    isHighlighted: (task) => isHighlighted(task, now, zone),
    onOrder: (task, list, place) => void actions.place(task, list, place),
    onHome: (task, home) => void actions.move(task, home),
    onTopicOrder: (topic, list, place) => void topicActions.place(topic, list, place),
    onTopicList: (topic, list) => void topicActions.move(topic, list),
    onLink: (task, prereqId) => {
      const openNext = opener();
      // The board does not list everything a row can stand for, such as a topic's tasks.
      api.task(prereqId).then(
        (prereq) => openNext({ kind: "link", task, prereq: prereq.task }),
        () => notify({ text: "Horizon could not be reached, so nothing was linked." }),
      );
    },
  });

  const [layers, setLayers] = useState<HTMLElement[]>([]);
  const addLayer = useCallback((layer: HTMLElement) => {
    setLayers((all) => [...all, layer]);
    return () => setLayers((all) => all.filter((other) => other !== layer));
  }, []);
  const top = layers.at(-1);

  const show = (tab: Tab, topicId: string | null) => {
    setOpened((all) => ({ ...all, [tab]: topicId }));
    setActive(tab);
    window.scrollTo({ top: 0 });
  };

  const showHome = (home: Home) => {
    if (home.kind !== "topic") return show(home.kind, null);
    const topic = topicsOf(board).find(({ id }) => id === home.topicId);
    if (topic) show(topic.list, topic.id);
  };

  // Kept here because a topic's box leaves its list as the topic closes or moves.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const openTopicIn = (list: ListView) => list.topics.find(({ id }) => id === opened[list.home.kind as ListKind]) ?? null;
  const shown = board.lists.find(({ home }) => home.kind === active);
  useFocusOnShown(active, (shown && openTopicIn(shown)?.id) ?? null);

  const dropKey = dragging?.target?.kind === "home" ? dragging.target.key : null;
  const navigation: Navigation = {
    open,
    opener,
    showHome,
    showTopic: show,
    drag: dragging && { id: idOf(dragging.dragged), target: dragging.target },
    startDrag: start,
    addLayer,
  };

  return (
    <NavigationProvider value={navigation}>
      <header className="top">
        <h1>Horizon</h1>
        <button type="button" onClick={() => open({ kind: "people" })}>
          People
        </button>
        <button type="button" onClick={() => open({ kind: "data" })}>
          Settings
        </button>
      </header>
      {top ? createPortal(<Messages />, top) : <Messages />}
      <nav className="tabs" aria-label="Lists">
        {(Object.keys(TABS) as Tab[]).map((tab) => {
          const count = board.lists.find(({ home }) => home.kind === tab)?.count ?? 0;
          return (
            <button
              key={tab}
              type="button"
              aria-current={tab === active ? "page" : undefined}
              className={dropKey === tab ? "drop-here" : undefined}
              data-kind={tab}
              data-drop-key={tab === "annually" ? undefined : tab}
              // Tapping the open tab again returns from a topic to its list.
              onClick={() => show(tab, tab === active ? null : (opened[tab] ?? null))}
            >
              {TABS[tab]} {count > 0 && <small aria-label={`${count} to do`}>{count}</small>}
            </button>
          );
        })}
      </nav>
      <main className="board">
        {board.lists.map((list) => {
          const kind = list.home.kind as ListKind;
          return (
            <ListPanel
              key={kind}
              list={list}
              topic={openTopicIn(list)}
              active={kind === active}
              onTopic={(id) => show(kind, id)}
              alsoDone={kind === "now" ? remindersDone(board.attention) : []}
              typed={typed}
              setTyped={setTyped}
            >
              {kind === "now" && <Attention attention={board.attention} />}
            </ListPanel>
          );
        })}
        <AnnualPanel active={active === "annually"} />
      </main>
      {dragging && (
        <div
          ref={carriedRef}
          className={["carried", isLit(dragging.dragged, now, zone) && "highlighted", dropKey && "over-home"].filter(Boolean).join(" ")}
          style={{ width: dragging.width }}
          aria-hidden="true"
        >
          <span>{dragging.dragged.kind === "task" ? dragging.dragged.task.text : dragging.dragged.topic.name}</span>
        </div>
      )}
      {overlay && <OverlayDialog overlay={overlay} onClose={() => open(null)} />}
      {question && <QuestionDialog question={question} />}
    </NavigationProvider>
  );
}

function idOf(dragged: Dragged): string {
  return dragged.kind === "task" ? dragged.task.id : dragged.topic.id;
}

function isLit(dragged: Dragged, now: number, zone: string): boolean {
  return dragged.kind === "task" && isHighlighted(dragged.task, now, zone);
}

function OverlayDialog({ overlay, onClose }: { overlay: Overlay; onClose: () => void }) {
  const { board } = usePlanner();
  switch (overlay.kind) {
    case "task":
      return <TaskDetails key={overlay.taskId} taskId={overlay.taskId} />;
    case "menu":
      return <CurrentTaskMenu key={overlay.task.id} overlay={overlay} />;
    case "link":
      return (
        <Dialog title="Link these tasks?" onClose={onClose}>
          <LinkForm task={overlay.task} prereq={overlay.prereq} />
        </Dialog>
      );
    case "topic":
      return <TopicMenu key={overlay.topic.id} topic={topicsOf(board).find(({ id }) => id === overlay.topic.id) ?? overlay.topic} />;
    case "new-topic":
      return <NewTopic list={overlay.list} />;
    case "people":
      return <People />;
    case "data":
      return <Data />;
  }
}

/** A task's menu, kept up to date: the list may have changed since it opened. */
function CurrentTaskMenu({ overlay }: { overlay: Overlay & { kind: "menu" } }) {
  const { board } = usePlanner();
  const { home } = overlay.list ?? {};
  const topicId = home?.topicId;
  const topic = useLoaded(async () => (topicId ? api.topic(topicId) : null), topicId ?? "", true).value;
  const list = topic ?? board.lists.find((other) => other.home.kind === home?.kind) ?? overlay.list;
  const rows = list ? [...list.dueSoon, ...list.open, ...list.waiting, ...list.completed] : [];
  const task = rows.flatMap((row) => [row, ...(row.queue ?? [])]).find((other) => other.id === overlay.task.id);
  return <TaskMenu task={task ?? overlay.task} list={list} start={overlay.start ?? "actions"} />;
}
