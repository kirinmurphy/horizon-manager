import { useId, useState, type KeyboardEvent } from "react";
import { api, type Delay, type Task } from "./api.ts";
import { isEnter } from "./enter.ts";
import { Hint } from "./Hint.tsx";
import { homeLabel } from "./labels.ts";
import { useLoaded } from "./usePlanner.ts";

/** Finds one open task by typing part of its text. */
export function TaskPicker({
  label,
  offers,
  onPick,
  autoFocus = false,
}: {
  label: string;
  offers: (task: Task) => boolean;
  onPick: (task: Task) => void;
  autoFocus?: boolean;
}) {
  const [filter, setFilter] = useState("");
  const { value: tasks } = useLoaded(api.tasks, "tasks");
  const wanted = filter.trim().toLowerCase();
  const matches = (tasks ?? []).filter(
    (task) => offers(task) && `${task.text} ${homeLabel(task)}`.toLowerCase().includes(wanted),
  );
  const first = wanted ? matches[0] : undefined;
  // The search can be part of a form, which this Enter must not submit.
  const onKeyDown = (event: KeyboardEvent) => {
    if (!isEnter(event)) return;
    event.preventDefault();
    if (first) onPick(first);
  };
  return (
    <div className="picker">
      <label>
        {label}
        <input
          type="search"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Type to search"
          autoFocus={autoFocus}
          data-first={autoFocus || undefined}
        />
      </label>
      <ul className="matches">
        {matches.map((task) => (
          <li key={task.id}>
            <button type="button" className={task === first ? "chosen" : undefined} onClick={() => onPick(task)}>
              {task.text} <small>{homeLabel(task)}</small>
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
  // A link without a wait is saved without a unit.
  const kind = value.kind || "days";
  return (
    <fieldset className="inline wait" aria-describedby={hint}>
      <legend>Once that is done, wait</legend>
      <label className="short">
        How long
        <input
          type="number"
          min={0}
          max={3650}
          inputMode="numeric"
          value={value.n}
          onChange={(event) => onChange({ kind, n: Math.max(0, Math.trunc(Number(event.target.value))) })}
        />
      </label>
      <label className="medium">
        Unit
        <select
          value={kind}
          onChange={(event) => onChange({ ...value, kind: event.target.value as Delay["kind"] })}
        >
          <option value="days">days</option>
          <option value="hours">hours</option>
        </select>
      </label>
      <Hint id={hint} about="About waits">
        0 means no wait. One day means the next calendar day; 24 hours means a full day of hours.
      </Hint>
    </fieldset>
  );
}
