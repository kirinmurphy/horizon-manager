// The service's contract. Every planning result comes from the service; nothing
// here decides where work belongs.

export type ListKind = "now" | "soon" | "eventually";
/** How much a task stands out: 0 is no level, 1 Priority, and 2 Urgent. */
export type Level = 0 | 1 | 2;

/** The lists that hold topics. */
export type TopicList = Exclude<ListKind, "now">;

/** The one place a task lives: a list or a topic. */
export interface Home {
  kind: ListKind | "topic";
  topicId?: string;
}

export interface Delay {
  kind: "" | "days" | "hours";
  n: number;
}

/** A task that another waits for, or waited for. */
export interface Blocker {
  text: string;
  linkId: string;
  prereqId: string;
  prereqDone?: boolean;
  delay?: Delay;
  /** When a running wait is over, so that Horizon asks about it. */
  asksAt?: string;
  /** Whether it is over already. */
  asks?: boolean;
  satisfied: boolean;
}

export interface Task {
  id: string;
  rev: number;
  text: string;
  note?: string;
  group?: string;
  icon?: string;
  warn?: boolean;
  home: Home;
  /** The name of the task's topic. */
  topic?: string;
  /** On a topic's task: it is in Next too. */
  inNow?: boolean;
  /** The level the owner gave it. Its deadline can call for a higher one. */
  level: Level;
  deadline?: string;
  deadlineTime?: string;
  /** The instant of a deadline that has a time. */
  dueAt?: string;
  /** An earlier date than the deadline, worked out from a task that waits for this one. */
  needed?: {
    date: string;
    forId: string;
    forText: string;
    /** The wait set between the two, when the date leaves just that. */
    waitDays?: number;
  };
  /** It was waiting and no longer is. */
  ready?: boolean;
  /** It waits, and its date can no longer be met. */
  atRisk?: boolean;
  status: "open" | "waiting" | "done" | "archived";
  completedOn?: string;
  archivedOn?: string;
  blockers?: Blocker[];
  dependents?: string[];
  /** On a list's rows: every task held up by this one, nearest first. */
  queue?: Task[];
}

export interface TopicRow {
  id: string;
  rev: number;
  name: string;
  list: TopicList;
  archived?: boolean;
  toDo: number;
  done: number;
  nextDate?: string;
}

export interface ListView {
  home: Home;
  rev: string;
  /** The IDs of `open`, `topics` and `annual`, which share one order. */
  order: string[];
  open: Task[];
  topics: TopicRow[];
  /** In Next: yearly dates that are close. */
  annual: Annual[];
  /** In Next: tasks that live elsewhere and are there for their date. */
  dueSoon: Task[];
  waiting: Task[];
  /** What was done here today. */
  completed: Task[];
}

export interface TopicView extends ListView {
  topic: TopicRow;
  /** What was done before today, latest first. */
  earlier: Task[];
}

/** A finished wait that only the owner can end. */
export interface Ask {
  task: Task;
  linkId: string;
  prereqText: string;
}

/** A waiting task whose date is close, and the running waits before it. */
export interface Held {
  task: Task;
  blockers: Blocker[];
}

/** A yearly date and one day that it falls on. */
export interface AnnualOccurrence {
  id: string;
  rev: number;
  name: string;
  on: string;
}

export interface Annual {
  id: string;
  rev: number;
  name: string;
  month: number;
  day: number;
  /** Days ahead to remind; the setting applies when it is missing. */
  notice?: number;
  next: string;
}

export interface Attention {
  asks: Ask[];
  held: Held[];
  /** The yearly dates checked off today. */
  annualDone: AnnualOccurrence[];
}

export interface Settings {
  timeZone: string;
  dueSoonDays: number;
  gapDays: number;
  annualNotice: number;
}

export interface Board {
  now: string;
  planningDate: string;
  settings: Settings;
  /** Next, Soon and Eventually. */
  lists: [ListView, ListView, ListView];
  attention: Attention;
}

export interface HistoryEvent {
  seq: number;
  at: string;
  planningDate: string;
  action: string;
  source: "owner" | "rule" | "import";
  from?: string;
  to?: string;
  data?: Record<string, unknown>;
}

export interface TaskDetail {
  task: Task;
  history: HistoryEvent[];
  /** The name of every topic, by ID. */
  topics: Record<string, string>;
  backupsUntil?: string;
}

export interface Archive {
  tasks: Task[];
  topics: TopicRow[];
}

export interface Backup {
  name: string;
  kind: "daily" | "manual" | "migration" | "prerestore";
  createdAt: string;
  expiresAt: string;
  size: number;
}

export interface DataInfo {
  tasks: number;
  events: number;
  backups: Backup[];
}

/** The Horizon that is running, which may be newer than this page. */
export interface RunningVersion {
  version: string;
  commit?: string;
  /** When its commit was made, which for merged code is the merge. */
  mergedAt?: string;
  /** Built with uncommitted edits, or without a record of its commit. */
  development: boolean;
}

export interface Resolution {
  do: "release" | "remove" | "replace";
  replacementId?: string;
}

export interface Command {
  type: string;
  taskId?: string;
  rev?: number;
  /** The order the owner saw when reordering. */
  listRev?: string;
  text?: string;
  note?: string;
  deadline?: string;
  deadlineTime?: string;
  level?: Level;
  /** Where a task goes, or the list being ordered. */
  home?: Home;
  /** False takes a topic's task out of Next, or keeps it out as it moves. */
  inNow?: boolean;
  beforeId?: string;
  confirm?: boolean;
  undo?: boolean;
  topicId?: string;
  list?: TopicList;
  /** What happens to the open tasks of an archived topic. */
  choice?: "keep" | "remove";
  /** The open tasks the owner was asked about. */
  seen?: string[];
  prereqId?: string;
  linkId?: string;
  delay?: Delay;
  askOn?: string;
  resolutions?: Record<string, Resolution>;
  undoActionId?: string;
  annualId?: string;
  /** Of a yearly date or topic, such as the new one for linked tasks. */
  name?: string;
  month?: number;
  day?: number;
  notice?: number;
  on?: string;
  settings?: Partial<Settings>;
}

/** The task, topic or yearly date that a command changes. */
export function subjectOf(command: Command): string | undefined {
  return command.taskId ?? command.topicId ?? command.annualId;
}

export interface Ack {
  id: string;
  subjectId?: string;
  /** The records this action gave a new revision. */
  changed?: Record<string, { from: number; to: number }>;
  duplicate: boolean;
}

export interface Affected {
  linkId: string;
  taskId: string;
  text: string;
  prereqId: string;
}

/** The service answered and refused; nothing was saved. */
export class Refusal extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: unknown,
  ) {
    super(message);
  }
}

/** No usable answer arrived, so the change may or may not have been saved. */
export class Unreachable extends Error {}

/** A sleeping Mac can leave a request without any answer. */
const LIMIT_MS = 15_000;
const BACKUP_LIMIT_MS = 120_000;

async function request<T>(path: string, body?: unknown, limit = LIMIT_MS): Promise<T> {
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch(path, {
      cache: "no-store",
      signal: AbortSignal.timeout(limit),
      ...(body === undefined
        ? {}
        : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    payload = await response.json();
  } catch {
    throw new Unreachable();
  }
  if (response.ok) return payload as T;
  const error = (payload as { error?: { code: string; message: string; details?: unknown } }).error;
  if (!error || response.status >= 500) throw new Unreachable();
  throw new Refusal(error.code, error.message, error.details);
}

export const api = {
  board: () => request<Board>("/api/board"),
  version: () => request<RunningVersion>("/api/health"),
  topic: (id: string) => request<TopicView>(`/api/topics/${encodeURIComponent(id)}`),
  tasks: () => request<Task[]>("/api/tasks"),
  /** A task with every task it is tied to by links. */
  linked: (id: string) => request<Task[]>(`/api/tasks/${encodeURIComponent(id)}/linked`),
  task: (id: string) => request<TaskDetail>(`/api/tasks/${encodeURIComponent(id)}`),
  completed: () => request<Task[]>("/api/completed"),
  archive: () => request<Archive>("/api/archive"),
  annual: () => request<Annual[]>("/api/annual"),
  data: () => request<DataInfo>("/api/data"),
  act: (id: string, command: Command) => request<Ack>("/api/actions", { ...command, id }),
  backUp: () => request<Backup>("/api/backups", {}, BACKUP_LIMIT_MS),
  restore: (name: string) => request<unknown>("/api/backups/restore", { name, confirm: true }, BACKUP_LIMIT_MS),
};
