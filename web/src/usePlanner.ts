import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, Refusal, subjectOf, Unreachable, type Board, type Command } from "./api.ts";
import { topicsOf } from "./labels.ts";
import { leftToSave } from "./replaces.ts";

const REFRESH_MS = 30_000;

/** A change that is not saved, as far as this page knows. It keeps its ID so that a retry
 * cannot repeat a change the service did save. */
export interface Unsaved {
  id: string;
  label: string;
  command: Command;
  /** When the owner made it, compared with others of this page. */
  made: number;
  /** Why the service refused it when it was retried. */
  refused?: string;
  /** Runs once it is saved, at the first try or at a retry. */
  onSaved?: () => void;
}

/** A refusal the owner can answer. `answer` takes the command to send instead,
 * or null to drop the change. */
export interface Question {
  /** The change it is about, as listed in `saving`. */
  id: string;
  refusal: Refusal;
  label: string;
  command: Command;
  /** Whether the owner saved a newer change to the same record on this page. */
  outdated: boolean;
  answer: (next: Command | null) => void;
}

export interface Notice {
  text: string;
  undo?: () => Promise<unknown>;
  /** The task, topic or person to return keyboard focus to. */
  taskId?: string;
}

/** What became of a change. `rev` is the revision it gave its record, which an undo
 * of it starts from. `command` is what was saved, with the owner's answers. */
export type Outcome =
  | { state: "saved"; actionId: string; subjectId?: string; rev?: number; command: Command }
  | { state: "unsaved" }
  | { state: "dropped" };

export interface Planner {
  board: Board;
  /** The service's time, which keeps running while the service cannot be reached. */
  now: number;
  /** Has a view of something the board does not carry reload with the board. A
   * change is finished only once every promise is. False says that the service
   * could not be reached. Returns how to stop. */
  onRefresh: (reload: () => Promise<boolean> | void) => () => void;
  offline: boolean;
  busy: boolean;
  /** Whether a change to this record is on its way. */
  busyWith: (id: string) => boolean;
  /** Changes on their way to the service, except one that waits for an answer. */
  saving: Unsaved[];
  unsaved: Unsaved[];
  question: Question | null;
  notice: Notice | null;
  /** Saves one owner action. `label` names it if it cannot be saved. */
  act: (command: Command, label: string, onSaved?: () => void) => Promise<Outcome>;
  retry: (item: Unsaved) => Promise<Outcome>;
  discard: (item: Unsaved) => void;
  refresh: () => Promise<void>;
  /** Whether only this page's own changes took a record from one revision to another. */
  onlyOwnChanges: (id: string, from: number, to: number) => boolean;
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
const QUESTIONS = new Set(["conflict", "open_tasks", "needs_resolution"]);

export function usePlannerState(): Omit<Planner, "board"> & { board: Board | null } {
  const [board, setBoard] = useState<Board | null>(null);
  const [now, setNow] = useState(0);
  /** How far the service's clock is ahead of this device's. */
  const ahead = useRef(0);
  const views = useRef(new Set<() => Promise<boolean> | void>());
  const latest = useRef<Board | null>(null);
  const [offline, setOffline] = useState(false);
  const [running, setRunning] = useState<Unsaved[]>([]);
  const [unsaved, setUnsaved] = useState<Unsaved[]>([]);
  const [question, setQuestion] = useState<Question | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const requested = useRef(0);
  const applied = useRef(0);
  const atRisk = unsaved.length + running.length > 0;
  const made = useRef(0);
  const lastAction = useRef<Promise<unknown>>(Promise.resolve());
  /** Maps a record and revision to the revision this page's own change gave it. */
  const ownChanges = useRef(new Map<string, number>());
  /** Maps a record to when the owner made the newest saved change to it on this page. */
  const newestSaved = useRef(new Map<string, number>());

  const loadBoard = useCallback(async () => {
    const turn = ++requested.current;
    try {
      const next = await api.board();
      // Answers can arrive out of order; an older one must not win.
      if (turn < applied.current) return;
      setOffline(false);
      applied.current = turn;
      ahead.current = Date.parse(next.now) - Date.now();
      setNow(Date.parse(next.now));
      latest.current = next;
      setBoard(next);
    } catch {
      // One left from before the device slept can fail after a newer one worked.
      if (turn >= applied.current) setOffline(true);
    }
  }, []);

  const refresh = useCallback(async () => {
    const loading = Promise.all([loadBoard(), ...[...views.current].map((reload) => reload())]);
    const turn = requested.current;
    const [, ...reloaded] = await loading;
    // As with the board, a newer refresh may have worked since.
    if (reloaded.includes(false) && turn >= applied.current) setOffline(true);
  }, [loadBoard]);

  const onRefresh = useCallback((reload: () => Promise<boolean> | void) => {
    views.current.add(reload);
    return () => void views.current.delete(reload);
  }, []);

  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState !== "visible") return;
      setNow(Date.now() + ahead.current);
      void refresh();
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
    if (!atRisk) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [atRisk]);

  const forget = (id: string) => setUnsaved((items) => items.filter((item) => item.id !== id));

  const keep = (item: Unsaved) =>
    setUnsaved((items) =>
      items.some((other) => other.id === item.id) ? items.map((other) => (other.id === item.id ? item : other)) : [...items, item],
    );

  const followOwn = (id: string, from: number): number => {
    let rev = from;
    for (let next = ownChanges.current.get(`${id}:${rev}`); next; next = ownChanges.current.get(`${id}:${rev}`)) rev = next;
    return rev;
  };

  /** Uses the newest revision when only this page has changed the record since. */
  const latestOwn = (command: Command): Command => {
    const subject = subjectOf(command);
    if (!subject || command.rev === undefined) return command;
    return { ...command, rev: followOwn(subject, command.rev) };
  };

  const deliver = useCallback(
    async (item: Unsaved, retried: boolean): Promise<Outcome> => {
      const { label, made, onSaved } = item;
      let id = item.id;
      const subject = subjectOf(item.command) ?? "";
      // Retrying a change after a newer one was saved keeps its old revision, so
      // that the service refuses it and the owner decides which of the two stays.
      const outdated = (newestSaved.current.get(subject) ?? 0) > made;
      let command = outdated ? item.command : latestOwn(item.command);
      for (;;) {
        try {
          const ack = await api.act(id, command);
          for (const [record, { from, to }] of Object.entries(ack.changed ?? {})) {
            ownChanges.current.set(`${record}:${from}`, to);
          }
          forget(id);
          newestSaved.current.set(subject, Math.max(made, newestSaved.current.get(subject) ?? 0));
          const saved = command;
          setUnsaved((items) =>
            items.flatMap((other) => {
              if (other.made > made) return [other];
              const rest = leftToSave(other.command, saved);
              return rest ? [{ ...other, command: rest }] : [];
            }),
          );
          onSaved?.();
          await refresh();
          return { state: "saved", actionId: id, subjectId: ack.subjectId, rev: ack.changed?.[ack.subjectId ?? ""]?.to, command };
        } catch (error) {
          if (error instanceof Unreachable) {
            keep({ id, label, command, made, onSaved });
            setOffline(true);
            return { state: "unsaved" };
          }
          if (!(error instanceof Refusal)) throw error;
          await refresh();
          if (!QUESTIONS.has(error.code)) {
            // The form a retried change came from is gone, and so is the box of a
            // topic that left. The list is then the only place that still holds
            // what the owner typed.
            if (retried || isBoxGone(command, latest.current)) {
              keep({ id, label, command, made, onSaved, refused: error.message });
              return { state: "unsaved" };
            }
            setNotice({ text: `${label}: ${error.message}` });
            return { state: "dropped" };
          }
          const refused = command;
          const next = await new Promise<Command | null>((answer) =>
            setQuestion({ id: item.id, refusal: error, label, command: refused, outdated, answer }),
          );
          setQuestion(null);
          forget(id);
          if (!next) return { state: "dropped" };
          // An answer is a new decision, so it is a new action.
          command = next;
          id = crypto.randomUUID();
        }
      }
    },
    [refresh],
  );

  // Actions run one at a time, in order. Each then starts from the result of the
  // one before, and only one can have a question open.
  const send = useCallback(
    (item: Unsaved, retried: boolean): Promise<Outcome> => {
      setRunning((items) => [...items, item]);
      const outcome = lastAction.current.then(() => deliver(item, retried)).finally(() => setRunning((items) => items.filter((other) => other !== item)));
      lastAction.current = outcome.catch(() => undefined);
      return outcome;
    },
    [deliver],
  );

  return useMemo(
    () => ({
      board,
      now,
      onRefresh,
      offline,
      busy: running.length > 0,
      busyWith: (id) => running.some(({ command }) => subjectOf(command) === id),
      saving: running.filter((item) => item.id !== question?.id),
      unsaved,
      question,
      notice,
      act: (command, label, onSaved) => send({ id: crypto.randomUUID(), label, command, made: ++made.current, onSaved }, false),
      retry: (item) => send(item, true),
      discard: (item) => {
        forget(item.id);
        void refresh();
      },
      refresh,
      onlyOwnChanges: (id, from, to) => followOwn(id, from) === to,
      notify: setNotice,
    }),
    [board, now, onRefresh, offline, running, unsaved, question, notice, send, refresh],
  );
}

/** Whether a task was typed into the box of a topic that is no longer in use. */
function isBoxGone({ type, home, prereqId }: Command, board: Board | null): boolean {
  const topicId = home?.topicId;
  return type === "create" && !prereqId && topicId !== undefined && board !== null && !topicsOf(board).some(({ id }) => id === topicId);
}

/** Loads something the board does not carry and reloads it with the board. Keeps
 * the last good answer while offline, or beside `missing` once the service no
 * longer has it. With `holds`, a change is finished only once this is loaded
 * again: the next change to a list starts from the order it shows. */
export function useLoaded<T>(load: () => Promise<T>, key: string, holds = false): { value: T | null; missing: string | null } {
  const { onRefresh } = usePlanner();
  const [state, setState] = useState<{ key: string; value: T | null; missing: string | null } | null>(null);
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });
  useEffect(() => {
    let asked = 0;
    let shown = 0;
    const reload = async () => {
      const turn = ++asked;
      // Answers can arrive out of order; an older one must not win.
      const show = (next: (last: T | null) => { value: T | null; missing: string | null }) => {
        if (turn < shown) return;
        shown = turn;
        setState((last) => ({ key, ...next(last?.key === key ? last.value : null) }));
      };
      try {
        const value = await loader.current();
        show(() => ({ value, missing: null }));
        return true;
      } catch (error) {
        if (!(error instanceof Refusal)) return false;
        show((value) => ({ value, missing: error.message }));
        return true;
      }
    };
    void reload();
    const stop = onRefresh(holds ? reload : () => void reload());
    return () => {
      shown = Infinity;
      stop();
    };
  }, [key, holds, onRefresh]);
  return state?.key === key ? state : { value: null, missing: null };
}
