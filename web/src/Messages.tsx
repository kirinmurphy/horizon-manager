import { useEffect, useState } from "react";
import { ActionButton } from "./ActionButton.tsx";
import { restoreFocus, rowControls } from "./focus.ts";
import { usePlanner } from "./usePlanner.ts";

const NOTICE_MS = 10_000;
/** Saves are usually faster than this, and then need no message. */
const SLOW_MS = 1_000;

/** Connection trouble, unsaved changes and short notices. */
export function Messages() {
  return (
    <>
      <Connection />
      <Toast />
    </>
  );
}

function Connection() {
  const { board, offline, unsaved, refresh, retry, discard } = usePlanner();
  const today = board.cards[0].card;
  if (!offline && unsaved.length === 0) return null;
  return (
    <aside className="connection" role="alert">
      {offline && (
        <p>
          Horizon can’t be reached, so this may be out of date. Check that it is running on the Mac. On another device, check that the Mac is awake and that Tailscale is connected.{" "}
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
                <ActionButton type="button" onClick={() => void retry(item)}>
                  Retry
                </ActionButton>{" "}
                {item.refused && item.command.type === "create" && (
                  <ActionButton
                    type="button"
                    onClick={() =>
                      void retry({
                        id: item.id,
                        made: item.made,
                        label: `Add “${item.command.text}” to Today`,
                        command: { type: "create", text: item.command.text, card: today },
                      })
                    }
                  >
                    Add to Today
                  </ActionButton>
                )}{" "}
                <ActionButton type="button" onClick={() => discard(item)}>
                  Discard
                </ActionButton>
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  );
}

function Toast() {
  const { notice, notify, saving } = usePlanner();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, notify]);

  const waiting = saving.length > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [waiting]);

  const close = async (after?: () => Promise<unknown>) => {
    notify(null);
    await after?.();
    setClosed({ taskId: notice?.taskId });
  };

  // As state, this takes effect together with the board that brings the task back.
  const [closed, setClosed] = useState<{ taskId?: string } | null>(null);
  useEffect(() => {
    if (!closed) return;
    restoreFocus(() => [
      ...(closed.taskId ? rowControls(closed.taskId) : []),
      document.querySelector<HTMLElement>("dialog h2") ?? document.querySelector<HTMLElement>(".card.active h2"),
    ]);
  }, [closed]);

  return (
    <div className="toast" role="status">
      {slow && waiting && (
        <div>
          <span>Saving… {saving.map((item) => item.label).join("; ")}</span>
        </div>
      )}
      {notice && (
        <div>
          <span>{notice.text}</span>
          {notice.undo && (
            <button type="button" onClick={() => void close(notice.undo)}>
              Undo
            </button>
          )}
          <button type="button" aria-label="Dismiss" onClick={() => void close()}>
            ×
          </button>
        </div>
      )}
    </div>
  );
}
