import { useState } from "react";
import { api, type Birthday, type Contact } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { Dialog } from "./Dialog.tsx";
import { useKeptFocus } from "./focus.ts";
import { dateLabel, monthDay } from "./labels.ts";
import { useNavigation } from "./navigation.ts";
import { Confirm } from "./TaskDetails.tsx";
import { useLoaded, usePlanner } from "./usePlanner.ts";

export function People() {
  const { open } = useNavigation();
  const { value: people } = useLoaded(api.people, "people");
  return (
    <Dialog title="People" onClose={() => open(null)}>
      {!people && <p className="muted">Loading…</p>}
      {people && (
        <>
          <section aria-label="Birthdays">
            <h3>Birthdays</h3>
            <ul>
              {people.birthdays.map((birthday) => (
                <BirthdayRow key={birthday.id} birthday={birthday} />
              ))}
            </ul>
            <h4>Add a birthday</h4>
            <BirthdayForm />
          </section>
          <section aria-label="Contacts">
            <h3>Contacts</h3>
            <ul>
              {people.contacts.map((contact) => (
                <ContactRow key={contact.id} contact={contact} />
              ))}
            </ul>
            <h4>Add a contact</h4>
            <ContactForm />
          </section>
        </>
      )}
    </Dialog>
  );
}

function BirthdayRow({ birthday }: { birthday: Birthday }) {
  const { board, act, busy } = usePlanner();
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const row = useKeptFocus<HTMLLIElement>();
  const { id, rev, name, month, day, next } = birthday;
  if (editing) {
    return (
      <li>
        <BirthdayForm birthday={birthday} onDone={() => setEditing(false)} />
      </li>
    );
  }
  return (
    <li ref={row}>
      <span>
        {name}, {monthDay(month, day)}
      </span>
      <span className="meta">Next: {dateLabel(next, board.planningDate)}</span>
      <div className="choices">
        <button type="button" aria-label={`Edit ${name}’s birthday`} onClick={() => setEditing(true)}>
          Edit
        </button>
        <ActionButton
          type="button"
          aria-label={`Delete ${name}’s birthday`}
          onClick={() => setAsking(true)}
        >
          Delete
        </ActionButton>
      </div>
      {asking && (
        <Confirm
          action="Delete birthday"
          busy={busy}
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            void act({ type: "delete_birthday", personId: id, rev }, `Delete the birthday of ${name}`);
          }}
        >
          This cannot be undone.
        </Confirm>
      )}
    </li>
  );
}

function BirthdayForm({ birthday, onDone }: { birthday?: Birthday; onDone?: () => void }) {
  const { act } = usePlanner();
  const [name, setName] = useState(birthday?.name ?? "");
  const [month, setMonth] = useState(birthday?.month ?? 1);
  const [day, setDay] = useState(birthday?.day ?? 1);
  const save = async () => {
    const outcome = await act(
      { type: "save_birthday", personId: birthday?.id, rev: birthday?.rev, name, month, day },
      `Save the birthday of ${name}`,
    );
    if (outcome.state === "dropped") return;
    if (!birthday) setName("");
    onDone?.();
  };
  return (
    <form
      className="inline"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label>
        Name
        <input value={name} onChange={(event) => setName(event.target.value)} required />
      </label>
      <label>
        Month
        <select value={month} onChange={(event) => setMonth(Number(event.target.value))}>
          {Array.from({ length: 12 }, (_, i) => (
            <option key={i} value={i + 1}>
              {monthDay(i + 1, 1).replace(/[\s\d.]+/g, "")}
            </option>
          ))}
        </select>
      </label>
      <label>
        Day
        <input type="number" min={1} max={31} value={day} onChange={(event) => setDay(Number(event.target.value))} required />
      </label>
      <ActionButton type="submit">
        {birthday ? "Save" : "Add birthday"}
      </ActionButton>
      {birthday && (
        <button type="button" onClick={onDone}>
          Cancel
        </button>
      )}
    </form>
  );
}

function ContactRow({ contact }: { contact: Contact }) {
  const { board, act, busy } = usePlanner();
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const row = useKeptFocus<HTMLLIElement>();
  const { id, rev, name, flagged, lastContacted } = contact;
  if (editing) {
    return (
      <li>
        <ContactForm contact={contact} onDone={() => setEditing(false)} />
      </li>
    );
  }
  return (
    <li ref={row}>
      <span>{name}</span>
      {lastContacted && <span className="meta">Last contacted: {dateLabel(lastContacted, board.planningDate)}</span>}
      <div className="choices">
        <label className="option">
          <input
            type="checkbox"
            checked={flagged}
            disabled={busy}
            onChange={() =>
              void act(
                { type: "save_contact", personId: id, rev, name, flagged: !flagged },
                `${flagged ? "Stop reminding" : "Remind"} me about ${name}`,
              )
            }
          />
          Remind me on Today
        </label>
        <ActionButton
          type="button"
          aria-label={`Contacted ${name}`}
          onClick={() => void act({ type: "contact_contacted", personId: id, rev }, `Mark as contacted: ${name}`)}
        >
          Contacted
        </ActionButton>
        <button type="button" aria-label={`Edit ${name}`} onClick={() => setEditing(true)}>
          Edit
        </button>
        <ActionButton
          type="button"
          aria-label={`Delete ${name}`}
          onClick={() => setAsking(true)}
        >
          Delete
        </ActionButton>
      </div>
      {asking && (
        <Confirm
          action="Delete contact"
          busy={busy}
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            void act({ type: "delete_contact", personId: id, rev }, `Delete the contact ${name}`);
          }}
        >
          This cannot be undone.
        </Confirm>
      )}
    </li>
  );
}

function ContactForm({ contact, onDone }: { contact?: Contact; onDone?: () => void }) {
  const { act } = usePlanner();
  const [name, setName] = useState(contact?.name ?? "");
  const save = async () => {
    const outcome = await act({ type: "save_contact", personId: contact?.id, rev: contact?.rev, name }, `Save the contact ${name}`);
    if (outcome.state === "dropped") return;
    if (!contact) setName("");
    onDone?.();
  };
  return (
    <form
      className="inline"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label>
        Name
        <input value={name} onChange={(event) => setName(event.target.value)} required />
      </label>
      <ActionButton type="submit">
        {contact ? "Save" : "Add contact"}
      </ActionButton>
      {contact && (
        <button type="button" onClick={onDone}>
          Cancel
        </button>
      )}
    </form>
  );
}
