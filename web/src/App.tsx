import { useEffect, useState } from "react";
import type { Board, CardRef } from "./api.ts";
import { Attention, CardReview } from "./Attention.tsx";
import { CardPanel } from "./CardPanel.tsx";
import { Data } from "./Data.tsx";
import { Dialog } from "./Dialog.tsx";
import { cardKey, cardLabel } from "./labels.ts";
import { NavigationProvider, useNavigation, type Navigation, type Overlay } from "./navigation.ts";
import { People } from "./People.tsx";
import { QuestionDialog } from "./Questions.tsx";
import { TaskDetails } from "./TaskDetails.tsx";
import { LinkForm, TaskMenu } from "./TaskMenu.tsx";
import { PlannerProvider, usePlanner, usePlannerState } from "./usePlanner.ts";
import { useTaskActions } from "./useTaskActions.ts";
import { useTaskDrag } from "./useTaskDrag.ts";

const NOTICE_MS = 10_000;

/** One column each, in the order the service sends the cards. */
const COLUMNS = ["Today", "Tomorrow", "Week", "Month", "Someday"] as const;
const [TODAY, TOMORROW, WEEK, MONTH, SOMEDAY] = [0, 1, 2, 3, 4];

export function App() {
  const state = usePlannerState();
  if (!state.board) {
    return (
      <main className="starting">
        {state.offline ? (
          <>
            <h1>Horizon can’t be reached</h1>
            <p>Check that the Mac is awake and that Tailscale is connected on this device.</p>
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
  const { question } = usePlanner();
  const actions = useTaskActions();
  const [active, setActive] = useState<number>(TODAY);
  const [viewing, setViewing] = useState<Record<number, CardRef | null>>({});
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const { dragging, start } = useTaskDrag({
    onOrder: (task, card, beforeId) => void actions.place(task, card, beforeId),
    onCard: (task, card) => void actions.move(task, card),
    onLink: (task, prereqId) => {
      const prereq = board.cards.flatMap((c) => [...c.open, ...c.waiting]).find((other) => other.id === prereqId);
      if (prereq) setOverlay({ kind: "link", task, prereq });
    },
  });

  const showCard = (card: CardRef) => {
    const current = board.cards.findIndex((c) => cardKey(c.card) === cardKey(card));
    const later = card.kind === "day" && (card.period ?? "") > board.planningDate;
    const column = current >= 0 ? current : { day: later ? TOMORROW : TODAY, week: WEEK, month: MONTH, someday: SOMEDAY }[card.kind];
    setViewing((all) => ({ ...all, [column ?? TODAY]: current >= 0 ? null : card }));
    setActive(column ?? TODAY);
    window.scrollTo({ top: 0 });
  };

  const navigation: Navigation = {
    open: setOverlay,
    showCard,
    drag: dragging && { taskId: dragging.task.id, target: dragging.target },
    startDrag: start,
  };

  return (
    <NavigationProvider value={navigation}>
      <header className="top">
        <h1>Horizon</h1>
        <button type="button" className="quiet" onClick={() => setOverlay({ kind: "people" })}>
          People
        </button>
        <button type="button" className="quiet" onClick={() => setOverlay({ kind: "data" })}>
          Settings
        </button>
      </header>
      <Connection />
      <main className={dragging ? "board is-dragging" : "board"}>
        {board.cards.map((card, i) => (
          <CardPanel
            key={COLUMNS[i]}
            name={COLUMNS[i] ?? ""}
            current={card}
            viewing={viewing[i] ?? null}
            active={i === active}
            onView={(next) => setViewing((all) => ({ ...all, [i]: next }))}
          >
            {i === TODAY && <Attention attention={board.attention} />}
            {i === SOMEDAY && <Upcoming board={board} />}
          </CardPanel>
        ))}
      </main>
      <nav className="tabs" aria-label="Cards">
        {COLUMNS.map((name, i) => {
          const card = board.cards[i];
          return (
            <button
              key={name}
              type="button"
              aria-current={i === active ? "page" : undefined}
              data-card-key={card && cardKey(card.card)}
              onClick={() => {
                // Tapping the open tab again returns from an earlier or later card.
                if (i === active) setViewing((all) => ({ ...all, [i]: null }));
                setActive(i);
                window.scrollTo({ top: 0 });
              }}
            >
              {name} {card && card.open.length > 0 && <small aria-label={`${card.open.length} to do`}>{card.open.length}</small>}
            </button>
          );
        })}
      </nav>
      <Toast />
      {overlay && <OverlayDialog overlay={overlay} onClose={() => setOverlay(null)} />}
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
      const task = card && [...card.open, ...card.waiting].find((other) => other.id === overlay.task.id);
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

/** Open work planned for later cards that no column shows. */
function Upcoming({ board }: { board: Board }) {
  const { showCard } = useNavigation();
  if (board.upcoming.length === 0) return null;
  return (
    <section aria-label="Planned for later">
      <h3>Planned for later</h3>
      <ul className="choices">
        {board.upcoming.map(({ card, count }) => (
          <li key={cardKey(card)}>
            <button type="button" onClick={() => showCard(card)}>
              {cardLabel(card, board.planningDate)} ({count})
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Connection() {
  const { board, offline, unsaved, busy, refresh, retry, discard } = usePlanner();
  const today = board.cards[0].card;
  if (!offline && unsaved.length === 0) return null;
  return (
    <aside className="connection" role="alert">
      {offline && (
        <p>
          Horizon can’t be reached, so this may be out of date. Check that the Mac is awake and that Tailscale is connected.{" "}
          <button type="button" onClick={() => void refresh()}>
            Reconnect
          </button>
        </p>
      )}
      {unsaved.length > 0 && (
        <>
          <p>Not saved yet. Keep this page open until you retry.</p>
          <ul aria-label="Unsaved changes">
            {unsaved.map((item) => (
              <li key={item.id}>
                <span>
                  {item.label}
                  {item.refused && `: ${item.refused}`}
                </span>{" "}
                <button type="button" disabled={busy} onClick={() => void retry(item)}>
                  Retry
                </button>{" "}
                {item.refused && item.command.type === "create" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void retry({
                        id: item.id,
                        label: `Add “${item.command.text}” to Today`,
                        command: { type: "create", text: item.command.text, card: today },
                      })
                    }
                  >
                    Add to Today
                  </button>
                )}{" "}
                <button type="button" disabled={busy} onClick={() => discard(item)}>
                  Discard
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  );
}

function Toast() {
  const { notice, notify } = usePlanner();
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, notify]);
  return (
    <div className="toast" role="status">
      {notice && (
        <div>
          <span>{notice.text}</span>
          {notice.undo && (
            <button
              type="button"
              onClick={() => {
                notify(null);
                notice.undo?.();
              }}
            >
              Undo
            </button>
          )}
          <button type="button" aria-label="Dismiss" onClick={() => notify(null)}>
            ×
          </button>
        </div>
      )}
    </div>
  );
}
