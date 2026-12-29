import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, Refusal, Unreachable, type Board, type Command } from "./api.ts";

const REFRESH_MS = 30_000;

/** A change whose save was never confirmed. It keeps its ID so that a retry
 * cannot repeat a change the service did save. */
export interface Unsaved {
  id: string;
  label: string;
  command: Command;
}

/** A refusal the owner can answer. `answer` takes the command to send instead,
 * or null to drop the change. */
export interface Question {
  refusal: Refusal;
  label: string;
  command: Command;
  answer: (next: Command | null) => void;
}

export interface Notice {
  text: string;
  undo?: () => void;
}

export type Outcome = { state: "saved"; actionId: string; subjectId?: string } | { state: "unsaved" } | { state: "dropped" };

export interface Planner {
  board: Board;
  /** Rises whenever the board was refreshed, so other views know to reload. */
  version: number;
  offline: boolean;
  busy: boolean;
  unsaved: Unsaved[];
  question: Question | null;
  notice: Notice | null;
  /** Saves one owner action. `label` names it if it cannot be saved. */
  act: (command: Command, label: string) => Promise<Outcome>;
  retry: (item: Unsaved) => Promise<Outcome>;
  discard: (item: Unsaved) => void;
  refresh: () => Promise<void>;
  notify: (notice: Notice | null) => void;
}

const PlannerContext = createContext<Planner | null>(null);
export const PlannerProvider = PlannerContext.Provider;

export function usePlanner(): Planner {
  const planner = useContext(PlannerContext);
  if (!planner) throw new Error("usePlanner needs a PlannerProvider");
  return planner;
}

/** Commands whose refusal is a question rather than an error. */
const QUESTIONS = new Set(["conflict", "deadline_conflict", "needs_resolution"]);

export function usePlannerState(): Omit<Planner, "board"> & { board: Board | null } {
  const [board, setBoard] = useState<Board | null>(null);
  const [version, setVersion] = useState(0);
  const [offline, setOffline] = useState(false);
  const [running, setRunning] = useState(0);
  const [unsaved, setUnsaved] = useState<Unsaved[]>([]);
  const [question, setQuestion] = useState<Question | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const requested = useRef(0);
  const applied = useRef(0);

  const refresh = useCallback(async () => {
    const turn = ++requested.current;
    try {
      const next = await api.board();
      setOffline(false);
      // Answers can arrive out of order; an older one must not win.
      if (turn < applied.current) return;
      applied.current = turn;
      setBoard(next);
      setVersion((v) => v + 1);
    } catch {
      setOffline(true);
    }
  }, []);

  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    void refresh();
    const timer = setInterval(refreshIfVisible, REFRESH_MS);
    document.addEventListener("visibilitychange", refreshIfVisible);
    window.addEventListener("focus", refreshIfVisible);
    window.addEventListener("online", refreshIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
      window.removeEventListener("focus", refreshIfVisible);
      window.removeEventListener("online", refreshIfVisible);
    };
  }, [refresh]);

  useEffect(() => {
    if (unsaved.length === 0) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved.length]);

  const forget = (id: string) => setUnsaved((items) => items.filter((item) => item.id !== id));

  const send = useCallback(
    async (firstId: string, first: Command, label: string): Promise<Outcome> => {
      setRunning((n) => n + 1);
      let id = firstId;
      let command = first;
      try {
        for (;;) {
          try {
            const ack = await api.act(id, command);
            forget(id);
            await refresh();
            return { state: "saved", actionId: id, subjectId: ack.subjectId };
          } catch (error) {
            if (error instanceof Unreachable) {
              const item = { id, label, command };
              setUnsaved((items) => [...items.filter((other) => other.id !== item.id), item]);
              setOffline(true);
              return { state: "unsaved" };
            }
            if (!(error instanceof Refusal)) throw error;
            forget(id);
            await refresh();
            if (!QUESTIONS.has(error.code)) {
              setNotice({ text: `${label}: ${error.message}` });
              return { state: "dropped" };
            }
            const refused = command;
            const next = await new Promise<Command | null>((answer) =>
              setQuestion({ refusal: error, label, command: refused, answer }),
            );
            setQuestion(null);
            if (!next) return { state: "dropped" };
            // An answer is a new decision, so it is a new action.
            command = next;
            id = crypto.randomUUID();
          }
        }
      } finally {
        setRunning((n) => n - 1);
      }
    },
    [refresh],
  );

  return useMemo(
    () => ({
      board,
      version,
      offline,
      busy: running > 0,
      unsaved,
      question,
      notice,
      act: (command, label) => send(crypto.randomUUID(), command, label),
      retry: (item) => send(item.id, item.command, item.label),
      discard: (item) => {
        forget(item.id);
        void refresh();
      },
      refresh,
      notify: setNotice,
    }),
    [board, version, offline, running, unsaved, question, notice, send, refresh],
  );
}

/** Loads something the board does not carry and reloads it when the board
 * changes. Keeps the last good answer while offline. */
export function useLoaded<T>(load: () => Promise<T>, key: string): { value: T | null; missing: string | null } {
  const { version } = usePlanner();
  const [state, setState] = useState<{ key: string; value: T | null; missing: string | null } | null>(null);
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });
  useEffect(() => {
    let current = true;
    loader.current().then(
      (value) => current && setState({ key, value, missing: null }),
      (error: unknown) => {
        if (current && error instanceof Refusal) setState({ key, value: null, missing: error.message });
      },
    );
    return () => {
      current = false;
    };
  }, [key, version]);
  return state?.key === key ? state : { value: null, missing: null };
}
