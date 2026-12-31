import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, type Board, type Home, type ListKind, type ListView } from "./api.ts";
import { AnnualDone, AnnualPopup } from "./AnnualLine.tsx";
import { AnnualPanel } from "./AnnualPanel.tsx";
import { Archive } from "./Archive.tsx";
import { Attention } from "./Attention.tsx";
import { Data } from "./Data.tsx";
import { Dialog } from "./Dialog.tsx";
import { useFocusOnShown, useFocusRecovery } from "./focus.ts";
import { LIST_NAMES, topicsOf } from "./labels.ts";
import { Icon, ICONS, Logo } from "./icons.tsx";
import { LinkedPopup, loadLinked } from "./LinkedPopup.tsx";
import { ListPanel } from "./ListPanel.tsx";
import { Messages } from "./Messages.tsx";
import { NavigationProvider, type Navigation, type Overlay } from "./navigation.ts";
import { levelsAt, rowName } from "./order.ts";
import { QuestionDialog } from "./Questions.tsx";
import { css, skyAt } from "./sky.ts";
import { TaskDetails } from "./TaskDetails.tsx";
import { LinkForm, TaskMenu } from "./TaskMenu.tsx";
import { TopicPopup } from "./TopicPopup.tsx";
import { NewTopic, TopicMenu } from "./Topics.tsx";
import { PlannerProvider, useLoaded, usePlanner, usePlannerState } from "./usePlanner.ts";
import { useAnnualActions } from "./useAnnualActions.ts";
import { useDrag } from "./useDrag.ts";
import { useTaskActions } from "./useTaskActions.ts";
import { useTopicActions } from "./useTopicActions.ts";
import { VersionFooter } from "./VersionFooter.tsx";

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
  const annualActions = useAnnualActions();
  const [active, setActive] = useState<Tab>("now");
  const [topicId, setTopicId] = useState<string | null>(null);
  const topic = topicsOf(board).find(({ id }) => id === topicId) ?? null;
  const shownTopic = useRef<string | null>(null);
  const [linkedId, setLinkedId] = useState<string | null>(null);
  const shownLinked = useRef<string | null>(null);
  useEffect(() => {
    shownLinked.current = linkedId;
  }, [linkedId]);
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
  const levelOf = levelsAt(now, zone);
  const sky = skyAt(now, zone);
  const { dragging, start, carriedRef } = useDrag({
    levelOf,
    onOrder: (task, list, place) => void actions.place(task, list, place),
    onHome: (task, home) => void actions.move(task, home),
    onTopicOrder: (topic, list, place) => void topicActions.place(topic, list, place),
    onTopicList: (topic, list) => void topicActions.move(topic, list),
    onAnnualOrder: (annual, list, place) => void annualActions.place(annual, list, place),
    onLink: (task, prereqId) => {
      const openNext = opener();
      const [topicThen, linkedThen] = [shownTopic.current, shownLinked.current];
      // The board does not list everything a row can stand for, such as a topic's tasks.
      api.task(prereqId).then(
        (prereq) => {
          if (shownTopic.current === topicThen && shownLinked.current === linkedThen) openNext({ kind: "link", task, prereq: prereq.task });
        },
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

  // A topic that goes away while it is open, such as to the archive, must not open
  // by itself when it returns.
  const shownId = topic?.id ?? null;
  useEffect(() => {
    const left = shownTopic.current;
    shownTopic.current = shownId;
    if (left && !shownId) setTopicId((id) => (id === left ? null : id));
  }, [shownId]);

  // One of the two is open at a time.
  const popTopic = (id: string | null) => {
    setLinkedId(null);
    setTopicId(id);
  };
  const popLinked = (taskId: string) => {
    setTopicId(null);
    setLinkedId(taskId);
  };
  const show = (tab: Tab) => {
    popTopic(null);
    setActive(tab);
    window.scrollTo({ top: 0 });
  };
  const showTopic = (list: Tab, id: string) => {
    if (list !== active) show(list);
    popTopic(id);
  };

  const showHome = (home: Home) => {
    if (home.kind !== "topic") return show(home.kind);
    const next = topicsOf(board).find(({ id }) => id === home.topicId);
    if (next) showTopic(next.list, next.id);
  };

  // Kept here because a topic's box goes away as the topic closes.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const drafts = { all: typed, set: setTyped };
  useFocusOnShown(active);
  useFocusRecovery();

  const dropKey = dragging?.target?.kind === "home" ? dragging.target.key : null;
  const navigation: Navigation = {
    open,
    opener,
    showHome,
    showTopic,
    popTopic,
    popLinked,
    drag: dragging && { id: dragging.dragged.row.id, target: dragging.target },
    startDrag: start,
    addLayer,
  };

  const row = dragging?.dragged.row;
  const carried = dragging && row && (
    <div
      ref={carriedRef}
      data-level={levelOf(row) || undefined}
      className={["carried", dropKey && "over-home"].filter(Boolean).join(" ")}
      style={{ width: dragging.width }}
      aria-hidden="true"
    >
      <span>{rowName(row)}</span>
    </div>
  );

  return (
    <NavigationProvider value={navigation}>
      <header className="top" style={{ color: css(sky.ink), backgroundImage: `linear-gradient(${css(sky.top)}, ${css(sky.bottom)})` }}>
        <h1>
          <Logo sky={sky} />
        </h1>
        <button type="button" className="icon quiet" aria-label="Archive" title="Archive" onClick={() => open({ kind: "archive" })}>
          <Icon path={ICONS.cabinet} />
        </button>
        <button type="button" className="icon quiet" aria-label="Settings" title="Settings" onClick={() => open({ kind: "data" })}>
          <Icon path={ICONS.settings} />
        </button>
      </header>
      {top ? createPortal(<Messages />, top) : <Messages />}
      <nav className="tabs" aria-label="Lists">
        {(Object.keys(TABS) as Tab[]).map((tab) => (
          <button
            key={tab}
            type="button"
            aria-current={tab === active ? "page" : undefined}
            className={dropKey === tab ? "drop-here" : undefined}
            data-kind={tab}
            data-drop-key={tab === "annually" ? undefined : tab}
            onClick={() => show(tab)}
          >
            {TABS[tab]}
          </button>
        ))}
      </nav>
      <main className="board">
        {board.lists.map((list) => {
          const kind = list.home.kind as ListKind;
          return (
            <ListPanel
              key={kind}
              list={list}
              active={kind === active}
              alsoDone={kind === "now" ? board.attention.annualDone.map((each) => <AnnualDone key={each.id} occurrence={each} />) : []}
              typed={drafts}
            >
              {kind === "now" && <Attention attention={board.attention} />}
            </ListPanel>
          );
        })}
        <AnnualPanel active={active === "annually"} />
      </main>
      <VersionFooter />
      {top ? createPortal(carried, top) : carried}
      {topic && <TopicPopup key={topic.id} topic={topic} typed={drafts} onClose={() => setTopicId(null)} />}
      {linkedId && <LinkedPopup key={linkedId} taskId={linkedId} onClose={() => setLinkedId(null)} />}
      {overlay && <OverlayDialog overlay={overlay} onClose={() => open(null)} />}
      {question && <QuestionDialog question={question} />}
    </NavigationProvider>
  );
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
    case "annual":
      return <AnnualPopup key={overlay.annual.id} annual={overlay.annual} />;
    case "new-topic":
      return <NewTopic list={overlay.list} />;
    case "archive":
      return <Archive />;
    case "data":
      return <Data />;
  }
}

/** A task's menu, kept up to date: the list may have changed since it opened. */
function CurrentTaskMenu({ overlay }: { overlay: Overlay & { kind: "menu" } }) {
  const { board } = usePlanner();
  const { home } = overlay.list ?? {};
  const topicId = home?.topicId;
  const load = async () => (topicId ? api.topic(topicId) : home?.kind === "topic" ? loadLinked(overlay.task.id) : null);
  const popup = useLoaded<ListView | null>(load, topicId ?? overlay.task.id, true).value;
  const list = popup ?? board.lists.find((other) => other.home.kind === home?.kind) ?? overlay.list;
  const rows = list ? [...list.dueSoon, ...list.open, ...list.waiting, ...list.completed] : [];
  const task = rows.find((other) => other.id === overlay.task.id);
  return <TaskMenu task={task ?? overlay.task} list={list} start={overlay.start ?? "actions"} />;
}
