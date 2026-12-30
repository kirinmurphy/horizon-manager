import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, type Board, type CardRef } from "./api.ts";
import { Attention, CardReview, peopleDone } from "./Attention.tsx";
import { CardPanel, toDo } from "./CardPanel.tsx";
import { Data } from "./Data.tsx";
import { Dialog } from "./Dialog.tsx";
import { restoreFocus } from "./focus.ts";
import { cardKey, cardLabel, isHighlighted } from "./labels.ts";
import { Messages } from "./Messages.tsx";
import { NavigationProvider, useNavigation, type Navigation, type Overlay } from "./navigation.ts";
import { People } from "./People.tsx";
import { QuestionDialog } from "./Questions.tsx";
import { TaskDetails } from "./TaskDetails.tsx";
import { LinkForm, TaskMenu } from "./TaskMenu.tsx";
import { PlannerProvider, usePlanner, usePlannerState } from "./usePlanner.ts";
import { useTaskActions } from "./useTaskActions.ts";
import { useTaskDrag } from "./useTaskDrag.ts";

/** One tab each, in the order the service sends the cards. */
const TABS = ["Today", "Tomorrow", "Week", "Month", "Someday"] as const;
const [TODAY, TOMORROW, WEEK, MONTH, SOMEDAY] = [0, 1, 2, 3, 4];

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

/** The card a tab was stepped to, and the current card it was stepped from. */
interface Stepped {
  from: string;
  card: CardRef | null;
}

function Planner({ board }: { board: Board }) {
  const { question, notify, now } = usePlanner();
  const actions = useTaskActions();
  const [active, setActive] = useState<number>(TODAY);
  const [viewing, setViewing] = useState<Record<number, Stepped>>({});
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
  const { dragging, start, carriedRef } = useTaskDrag({
    isHighlighted: (task) => isHighlighted(task, now, board.settings.timeZone),
    onOrder: (task, card, place) => void actions.place(task, card, place),
    onCard: (task, card) => void actions.moveAway(task, card),
    onLink: (task, prereqId) => {
      const openNext = opener();
      // The prerequisite may be on a card that is not among the current ones.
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

  const current = (tab: number) => cardKey(board.cards[tab]?.card ?? { kind: "someday" });
  const view = (tab: number, card: CardRef | null) =>
    setViewing((all) => ({ ...all, [tab]: { from: current(tab), card } }));
  // Once the current card moves on, as at midnight, the tab shows it again.
  const viewed = (tab: number) => (viewing[tab]?.from === current(tab) ? viewing[tab].card : null);

  const showCard = (card: CardRef) => {
    const found = board.cards.findIndex((c) => cardKey(c.card) === cardKey(card));
    const later = card.kind === "day" && (card.period ?? "") > board.planningDate;
    const tab = found >= 0 ? found : { day: later ? TOMORROW : TODAY, week: WEEK, month: MONTH, someday: SOMEDAY }[card.kind];
    view(tab, found >= 0 ? null : card);
    setActive(tab);
    window.scrollTo({ top: 0 });
  };

  const dropKey = dragging?.target?.kind === "card" ? dragging.target.key : null;
  const navigation: Navigation = {
    open,
    opener,
    showCard,
    drag: dragging && { taskId: dragging.task.id, target: dragging.target },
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
      <nav className="tabs" aria-label="Cards">
        {TABS.map((name, i) => {
          const card = board.cards[i];
          const count = card ? toDo(card).length : 0;
          return (
            <button
              key={name}
              type="button"
              aria-current={i === active ? "page" : undefined}
              className={card && dropKey === cardKey(card.card) ? "drop-here" : undefined}
              data-kind={name.toLowerCase()}
              data-card-key={card && cardKey(card.card)}
              onClick={() => {
                // Tapping the open tab again returns from an earlier or later card.
                if (i === active) view(i, null);
                setActive(i);
                window.scrollTo({ top: 0 });
              }}
            >
              {name} {count > 0 && <small aria-label={`${count} to do`}>{count}</small>}
            </button>
          );
        })}
      </nav>
      <main className="board">
        {board.cards.map((card, i) => (
          <CardPanel
            key={TABS[i]}
            name={TABS[i] ?? ""}
            current={card}
            viewing={viewed(i)}
            active={i === active}
            onView={(next) => view(i, next)}
            alsoDone={i === TODAY ? peopleDone(board.attention) : []}
          >
            {i === TODAY && <Attention attention={board.attention} />}
            {i === SOMEDAY && <Upcoming board={board} />}
          </CardPanel>
        ))}
      </main>
      {dragging && (
        <div
          ref={carriedRef}
          className={["carried", isHighlighted(dragging.task, now, board.settings.timeZone) && "highlighted", dropKey && "over-card"].filter(Boolean).join(" ")}
          style={{ width: dragging.width }}
          aria-hidden="true"
        >
          <span>{dragging.task.text}</span>
        </div>
      )}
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
    case "menu": {
      // The board may have changed since the menu opened.
      const opened = overlay.card;
      const card = opened && (board.cards.find((c) => cardKey(c.card) === cardKey(opened.card)) ?? opened);
      const rows = card ? [...card.open, ...card.days, ...card.waiting, ...card.completed] : [];
      const task = rows.flatMap((row) => [row, ...(row.queue ?? [])]).find((other) => other.id === overlay.task.id);
      return <TaskMenu key={overlay.task.id} task={task ?? overlay.task} card={card} start={overlay.start ?? "actions"} />;
    }
    case "link":
      return (
        <Dialog title="Link these tasks?" onClose={onClose}>
          <LinkForm task={overlay.task} prereq={overlay.prereq} />
        </Dialog>
      );
    case "review":
      return <CardReview card={overlay.card} />;
    case "people":
      return <People />;
    case "data":
      return <Data />;
  }
}

/** Open work planned for later cards that no tab shows. */
function Upcoming({ board }: { board: Board }) {
  const { showCard } = useNavigation();
  if (board.upcoming.length === 0) return null;
  return (
    <section aria-label="Planned for later">
      <h3>Planned for later</h3>
      <ul className="choices">
        {board.upcoming.map(({ card, count, waiting }) => (
          <li key={cardKey(card)}>
            <button
              type="button"
              onClick={(event) => {
                // This button's own card is about to be hidden.
                event.currentTarget.blur();
                showCard(card);
                restoreFocus(() => [document.querySelector<HTMLElement>(".card.active h2")]);
              }}
            >
              {cardLabel(card, board.planningDate)} ({[count || "", waiting ? `${waiting} waiting` : ""].filter(Boolean).join(", ")})
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
