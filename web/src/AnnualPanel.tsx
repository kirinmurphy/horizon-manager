import { useEffect, useState } from "react";
import { api, type Annual } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { Confirm } from "./Confirm.tsx";
import { restoreFocus, useKeptFocus } from "./focus.ts";
import { Icon, ICONS } from "./icons.tsx";
import { addDays, dateLabel, monthDay, monthName } from "./labels.ts";
import { Layer } from "./Layer.tsx";
import { useLoaded, usePlanner } from "./usePlanner.ts";
import { useSubmit } from "./useSubmit.ts";

/** How many days ahead a date stands out in the list. */
const CLOSE_DAYS = 7;

/** The dates that return every year, next one first. */
export function AnnualPanel({ active }: { active: boolean }) {
  const { value: annual } = useLoaded(api.annual, "annual");
  return (
    <section className={active ? "card active" : "card"} aria-label="Annually" data-kind="annually">
      {!annual && <p className="muted">Loading…</p>}
      {annual?.length === 0 && <p className="muted">Nothing here yet.</p>}
      <ul className="annual" aria-label="Yearly dates">
        {annual?.map((entry) => (
          <AnnualRow key={entry.id} entry={entry} />
        ))}
      </ul>
      <div className="panel">
        <h3>Add a yearly date</h3>
        <AnnualForm />
      </div>
    </section>
  );
}

function AnnualRow({ entry }: { entry: Annual }) {
  const { board, act, busy } = usePlanner();
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const row = useKeptFocus<HTMLLIElement>();
  const { id, rev, name, month, day, next } = entry;
  useEffect(() => {
    if (!editing) return;
    // Runs once the form has left the page, with the focus inside it.
    return () => restoreFocus(() => [row.current?.querySelector("button")]);
  }, [editing, row]);
  if (editing) {
    return (
      <li ref={row}>
        <Layer onClose={() => setEditing(false)}>
          <AnnualForm entry={entry} onDone={() => setEditing(false)} />
        </Layer>
      </li>
    );
  }
  const today = board.planningDate;
  const near = next <= addDays(today, CLOSE_DAYS);
  const label = next <= addDays(today, 1) ? dateLabel(next, today) : monthDay(month, day);
  return (
    <li ref={row} className="line">
      <span>{name}</span>
      <small className={near ? "close" : undefined}>{label}</small>
      <div className="choices">
        <button type="button" className="icon quiet" title="Edit" aria-label={`Edit ${name}`} onClick={() => setEditing(true)}>
          <Icon path={ICONS.edit} />
        </button>
        <ActionButton type="button" className="icon quiet" title="Delete" aria-label={`Delete ${name}`} onClick={() => setAsking(true)}>
          <Icon path={ICONS.bin} />
        </ActionButton>
      </div>
      {asking && (
        <Confirm
          action="Delete yearly date"
          busy={busy}
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            void act({ type: "delete_annual", annualId: id, rev }, `Delete the yearly date ${name}`);
          }}
        >
          This cannot be undone.
        </Confirm>
      )}
    </li>
  );
}

/** Adds a yearly date, or edits one. */
export function AnnualForm({ entry, onDone }: { entry?: Annual; onDone?: () => void }) {
  const { board, act } = usePlanner();
  // The draft stays tied to the version it started from, so that a newer one is
  // never overwritten unseen.
  const [rev, setRev] = useState(entry?.rev);
  const [name, setName] = useState(entry?.name ?? "");
  const [month, setMonth] = useState(entry?.month ?? 1);
  const [day, setDay] = useState(entry?.day ?? 1);
  const [notice, setNotice] = useState(entry?.notice?.toString() ?? "");
  const submit = useSubmit({ name, month, day, notice }, () => {
    if (entry) return onDone?.();
    setName("");
    setNotice("");
  });
  const save = async () => {
    const values = { name, month, day, notice: notice === "" ? undefined : Number(notice) };
    const outcome = await submit(() => act({ type: "save_annual", annualId: entry?.id, rev, ...values }, `Save the yearly date ${name}`));
    if (entry && outcome.state === "saved") setRev(outcome.rev ?? rev);
  };
  return (
    <form
      className="annual-form"
      aria-label={entry ? `Edit ${entry.name}` : "Add a yearly date"}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label className="event">
        Event name
        <input value={name} placeholder="Sam Birthday" onChange={(event) => setName(event.target.value)} autoFocus={entry !== undefined} required maxLength={2000} />
      </label>
      <div className="when">
        <label>
          Month
          <select value={month} onChange={(event) => setMonth(Number(event.target.value))}>
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i} value={i + 1}>
                {monthName(i + 1)}
              </option>
            ))}
          </select>
        </label>
        <label className="day">
          Day
          <input type="number" inputMode="numeric" min={1} max={31} value={day} onChange={(event) => setDay(Number(event.target.value))} required />
        </label>
        <label className="notice">
          Days Notice
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={365}
            value={notice}
            placeholder={`${board.settings.annualNotice}`}
            onChange={(event) => setNotice(event.target.value)}
          />
        </label>
        <ActionButton type="submit">{entry ? "Save" : "Add"}</ActionButton>
        {entry && (
          <button type="button" className="icon quiet" aria-label="Cancel" title="Cancel" onClick={onDone}>
            <Icon path={ICONS.close} />
          </button>
        )}
      </div>
    </form>
  );
}
