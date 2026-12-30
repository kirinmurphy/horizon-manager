// The service's contract. Every planning result comes from the service; nothing
// here decides where work belongs.

export type CardKind = "day" | "week" | "month" | "someday";
export interface CardRef {
  kind: CardKind;
  period?: string;
}

export interface Delay {
  kind: "" | "days" | "hours";
  n: number;
}

export interface Blocker {
  kind: "task" | "external";
  text: string;
  linkId?: string;
  prereqId?: string;
  prereqDone?: boolean;
  delay?: Delay;
  releaseAt?: string;
  conditionId?: string;
  checkin?: string;
  satisfied: boolean;
}

export interface Task {
  id: string;
  rev: number;
  text: string;
  project?: string;
  group?: string;
  icon?: string;
  warn?: boolean;
  card: CardRef;
  circled: boolean;
  deadline?: string;
  deadlineTime?: string;
  /** The instant of a deadline that has a time. */
  dueAt?: string;
  deadlineState?: "conflict" | "soon" | "today" | "overdue";
  autoReason?: "deadline_day" | "deadline_week";
  status: "open" | "waiting" | "done" | "archived";
  completedOn?: string;
  archivedOn?: string;
  carryovers: number;
  review?: "prompt" | "quiet";
  newlyAvailable?: boolean;
  blockers?: Blocker[];
  dependents?: string[];
  /** On a card's rows: every task held up by this one, nearest first. */
  queue?: Task[];
}

export interface Note {
  taskId: string;
  text: string;
  to: CardRef;
  source: "owner" | "rule";
  status: Task["status"];
  now: CardRef;
}

export interface CardView {
  card: CardRef;
  rev: string;
  past: boolean;
  open: Task[];
  waiting: Task[];
  completed: Task[];
  /** On a week: the tasks of its days after today, whatever their status. */
  days: Task[];
  notes: Note[];
}

export interface Checkin {
  task: Task;
  conditionId: string;
  text: string;
  due: string;
}

export interface BirthdayReminder {
  id: string;
  name: string;
  on: string;
  kind: "advance" | "today";
  rev: number;
}

export interface Contact {
  id: string;
  name: string;
  flagged: boolean;
  lastContacted?: string;
  rev: number;
}

export interface Birthday {
  id: string;
  name: string;
  month: number;
  day: number;
  next: string;
  rev: number;
}

export interface Attention {
  reviews: Task[];
  warnings: Task[];
  available: Task[];
  checkins: Checkin[];
  birthdays: BirthdayReminder[];
  followUps: Contact[];
  /** People already contacted today. */
  birthdaysDone: BirthdayReminder[];
  followUpsDone: Contact[];
  waitingBehind: Task[];
}

export interface Settings {
  timeZone: string;
  weekDays: number;
  todayDays: number;
  birthdayLead: number;
}

export interface Board {
  now: string;
  planningDate: string;
  settings: Settings;
  cards: [CardView, CardView, CardView, CardView, CardView];
  attention: Attention;
  upcoming: { card: CardRef; count: number; waiting: number }[];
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
  backupsUntil?: string;
}

export interface People {
  birthdays: Birthday[];
  contacts: Contact[];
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

export interface Resolution {
  do: "release" | "remove" | "replace";
  replacementId?: string;
}

export interface Command {
  type: string;
  taskId?: string;
  rev?: number;
  cardRev?: string;
  text?: string;
  project?: string;
  deadline?: string;
  deadlineTime?: string;
  circled?: boolean;
  card?: CardRef;
  beforeId?: string;
  confirm?: boolean;
  undo?: boolean;
  choice?: "keep" | "defer" | "move" | "remove";
  tasks?: string[];
  prereqId?: string;
  linkId?: string;
  delay?: Delay;
  conditionId?: string;
  checkin?: string;
  resolutions?: Record<string, Resolution>;
  undoActionId?: string;
  personId?: string;
  name?: string;
  month?: number;
  day?: number;
  flagged?: boolean;
  on?: string;
  settings?: Partial<Settings>;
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
  card: (c: CardRef) => request<CardView>(`/api/card?${new URLSearchParams({ kind: c.kind, period: c.period ?? "" })}`),
  tasks: () => request<Task[]>("/api/tasks"),
  task: (id: string) => request<TaskDetail>(`/api/tasks/${encodeURIComponent(id)}`),
  archive: () => request<Task[]>("/api/archive"),
  people: () => request<People>("/api/people"),
  data: () => request<DataInfo>("/api/data"),
  act: (id: string, command: Command) => request<Ack>("/api/actions", { ...command, id }),
  backUp: () => request<Backup>("/api/backups", {}, BACKUP_LIMIT_MS),
  restore: (name: string) => request<unknown>("/api/backups/restore", { name, confirm: true }, BACKUP_LIMIT_MS),
};
