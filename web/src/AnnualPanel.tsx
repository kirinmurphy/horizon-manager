import { useEffect, useState } from "react";
import { api, type Annual, type AnnualKind } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { restoreFocus, useKeptFocus } from "./focus.ts";
import { dateLabel, monthDay, monthName } from "./labels.ts";
import { Confirm } from "./TaskDetails.tsx";
import { useLoaded, usePlanner } from "./usePlanner.ts";
import { useSubmit } from "./useSubmit.ts";

const KINDS: Record<AnnualKind, string> = { birthday: "Birthday", anniversary: "Anniversary", other: "Other" };

/** The dates that return every year, next one first. */
export function AnnualPanel({ active }: { active: boolean }) {
  const { value: annual } = useLoaded(api.annual, "annual");
  return (
    <section className={active ? "card active" : "card"} aria-label="Annually" data-kind="annually">
      <header>
        <div className="title">
          <h2>Annually</h2>
          <p className="muted">Now reminds you of each one before its day.</p>
        </div>
      </header>
      {!annual && <p className="muted">Loading…</p>}
      {annual?.length === 0 && <p className="muted">Nothing here yet.</p>}
      <ul className="annual" aria-label="Yearly dates">
        {annual?.map((entry) => (
          <AnnualRow key={entry.id} entry={entry} />
        ))}
      </ul>
      <h3>Add a yearly date</h3>
      <AnnualForm />
    </section>
  );
}

function AnnualRow({ entry }: { entry: Annual }) {
  const { board, act, busy } = usePlanner();
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const row = useKeptFocus<HTMLLIElement>();
  const { id, rev, name, kind, month, day, notice, next } = entry;
  useEffect(() => {
    if (!editing) return;
    // Runs once the form has left the page, with the focus inside it.
    return () => restoreFocus(() => [row.current?.querySelector("button")]);
  }, [editing, row]);
  if (editing) {
    return (
      <li ref={row}>
        <AnnualForm entry={entry} onDone={() => setEditing(false)} />
      </li>
    );
  }
  const year = next.slice(0, 4) === board.planningDate.slice(0, 4) ? "" : `, ${next.slice(0, 4)}`;
  const soon = dateLabel(next, board.planningDate);
  return (
    <li ref={row} className="line">
      <span>{name}</span>
      <small>
        {kind !== "other" && `${KINDS[kind]} · `}
        {soon === "Today" || soon === "Tomorrow" ? soon : `${monthDay(month, day)}${year}`}
        {notice !== undefined && ` · ${days(notice)} ahead`}
      </small>
      <div className="choices">
        <button type="button" className="icon" title="Edit" aria-label={`Edit ${name}`} onClick={() => setEditing(true)}>
          <span aria-hidden="true">✎</span>
        </button>
        <ActionButton type="button" className="icon" title="Delete" aria-label={`Delete ${name}`} onClick={() => setAsking(true)}>
          <span aria-hidden="true">×</span>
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

function days(count: number): string {
  return `${count} ${count === 1 ? "day" : "days"}`;
}

function AnnualForm({ entry, onDone }: { entry?: Annual; onDone?: () => void }) {
  const { board, act } = usePlanner();
  // The draft stays tied to the version it started from, so that a newer one is
  // never overwritten unseen.
  const [rev, setRev] = useState(entry?.rev);
  const [name, setName] = useState(entry?.name ?? "");
  const [kind, setKind] = useState<AnnualKind>(entry?.kind ?? "birthday");
  const [month, setMonth] = useState(entry?.month ?? 1);
  const [day, setDay] = useState(entry?.day ?? 1);
  const [notice, setNotice] = useState(entry?.notice?.toString() ?? "");
  const submit = useSubmit({ name, kind, month, day, notice }, () => {
    if (entry) return onDone?.();
    setName("");
    setNotice("");
  });
  const save = async () => {
    const values = { name, kind, month, day, notice: notice === "" ? undefined : Number(notice) };
    const outcome = await submit(() => act({ type: "save_annual", annualId: entry?.id, rev, ...values }, `Save the yearly date ${name}`));
    if (entry && outcome.state === "saved") setRev(outcome.rev ?? rev);
  };
  return (
    <form
      className="inline"
      aria-label={entry ? `Edit ${entry.name}` : "Add a yearly date"}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label>
        Name
        <input value={name} onChange={(event) => setName(event.target.value)} autoFocus={entry !== undefined} required maxLength={2000} />
      </label>
      <label className="month">
        Type
        <select value={kind} onChange={(event) => setKind(event.target.value as AnnualKind)}>
          {Object.entries(KINDS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="month">
        Month
        <select value={month} onChange={(event) => setMonth(Number(event.target.value))}>
          {Array.from({ length: 12 }, (_, i) => (
            <option key={i} value={i + 1}>
              {monthName(i + 1)}
            </option>
          ))}
        </select>
      </label>
      <label className="short">
        Day
        <input type="number" inputMode="numeric" min={1} max={31} value={day} onChange={(event) => setDay(Number(event.target.value))} required />
      </label>
      <label className="medium">
        Days of notice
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
        <button type="button" onClick={onDone}>
          Cancel
        </button>
      )}
    </form>
  );
}
