import { useId, useState } from "react";
import { api, type CardKind, type CardRef, type Delay, type Task } from "./api.ts";
import { addDays, cardKey, cardLabel, cardOn } from "./labels.ts";
import { useLoaded, usePlanner } from "./usePlanner.ts";

/** Chooses any current or future card. */
export function CardPicker({ current, onPick }: { current?: CardRef; onPick: (card: CardRef) => void }) {
  const { board } = usePlanner();
  const today = board.planningDate;
  const [kind, setKind] = useState<CardKind>("day");
  const [date, setDate] = useState("");
  const choices: CardRef[] = [
    cardOn("day", today),
    cardOn("day", addDays(today, 1)),
    cardOn("week", today),
    cardOn("week", addDays(today, 7)),
    cardOn("month", today),
    { kind: "someday" },
  ];
  return (
    <div className="picker">
      <div className="choices">
        {choices
          .filter((card) => !current || cardKey(card) !== cardKey(current))
          .map((card) => (
            <button key={cardKey(card)} type="button" onClick={() => onPick(card)}>
              {cardLabel(card, today)}
            </button>
          ))}
      </div>
      <form
        className="inline"
        onSubmit={(event) => {
          event.preventDefault();
          if (date) onPick(cardOn(kind, date));
        }}
      >
        <label>
          Another
          <select value={kind} onChange={(event) => setKind(event.target.value as CardKind)}>
            <option value="day">day</option>
            <option value="week">week, containing</option>
            <option value="month">month, containing</option>
          </select>
        </label>
        <label>
          Date
          <input type="date" min={today} value={date} onChange={(event) => setDate(event.target.value)} required />
        </label>
        <button type="submit">Choose this date</button>
      </form>
    </div>
  );
}

/** Finds one open task by typing part of its text. */
export function TaskPicker({
  label,
  exclude,
  onPick,
}: {
  label: string;
  exclude: string[];
  onPick: (task: Task) => void;
}) {
  const { board } = usePlanner();
  const [filter, setFilter] = useState("");
  const { value: tasks } = useLoaded(api.tasks, "tasks");
  const wanted = filter.trim().toLowerCase();
  const matches = (tasks ?? []).filter(
    (task) => !exclude.includes(task.id) && `${task.text} ${task.project ?? ""}`.toLowerCase().includes(wanted),
  );
  return (
    <div className="picker">
      <label>
        {label}
        <input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Type to search" />
      </label>
      <ul className="matches">
        {matches.map((task) => (
          <li key={task.id}>
            <button type="button" onClick={() => onPick(task)}>
              {task.text} <small>{cardLabel(task.card, board.planningDate)}</small>
            </button>
          </li>
        ))}
        {tasks && matches.length === 0 && <li className="muted">No open task matches.</li>}
      </ul>
    </div>
  );
}

export const NO_DELAY: Delay = { kind: "days", n: 0 };

export function DelayFields({ value, onChange }: { value: Delay; onChange: (delay: Delay) => void }) {
  const hint = useId();
  return (
    <fieldset className="inline" aria-describedby={hint}>
      <legend>Once that is done, wait</legend>
      <label>
        How long
        <input
          type="number"
          min={0}
          max={3650}
          inputMode="numeric"
          value={value.n}
          onChange={(event) => onChange({ ...value, n: Math.max(0, Math.trunc(Number(event.target.value))) })}
        />
      </label>
      <label>
        Unit
        <select
          value={value.kind || "days"}
          onChange={(event) => onChange({ ...value, kind: event.target.value as Delay["kind"] })}
        >
          <option value="days">days</option>
          <option value="hours">hours</option>
        </select>
      </label>
      <small id={hint}>0 means no wait. One day means the next calendar day; 24 hours means a full day of hours.</small>
    </fieldset>
  );
}
