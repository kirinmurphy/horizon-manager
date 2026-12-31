import type { KeyboardEvent, PointerEvent } from "react";
import type { Annual, AnnualOccurrence, ListView } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { AnnualForm } from "./AnnualPanel.tsx";
import { Dialog } from "./Dialog.tsx";
import { useKeptFocus } from "./focus.ts";
import { dateLabel } from "./labels.ts";
import { LevelName } from "./levels.tsx";
import { useNavigation } from "./navigation.ts";
import { levelsAt, stepTarget } from "./order.ts";
import { useAnnualActions } from "./useAnnualActions.ts";
import { usePlanner } from "./usePlanner.ts";

/** A yearly date among the tasks of Next. */
export function AnnualLine({ annual, list }: { annual: Annual; list: ListView }) {
  const { board, now, busy } = usePlanner();
  const { open, drag, startDrag } = useNavigation();
  const actions = useAnnualActions();
  const { id, rev, name, next } = annual;
  const row = useKeptFocus<HTMLLIElement>(id);
  const levelOf = levelsAt(now, board.settings.timeZone);
  const level = levelOf({ id, annual });
  const target = drag?.target;
  const classes = ["task", drag?.id === id && "dragging", target?.kind === "order" && target.nextTo === id && `drop-${target.side}`];

  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    const place = stepTarget(id, list, event.key === "ArrowUp" ? -1 : 1, levelOf);
    if (place && !busy) void actions.place(annual, list, place);
  };
  // A finger scrolls the page, so it drags only by the handle.
  const onPointerDown = (event: PointerEvent) => {
    const pressed = event.target as HTMLElement;
    if (!busy && (pressed.closest(".grip") || (event.pointerType === "mouse" && !pressed.closest("input")))) startDrag(event, { row: { id, annual }, list });
  };

  return (
    <li ref={row} data-row={id}>
      <div
        className={classes.filter(Boolean).join(" ")}
        data-annual-id={id}
        data-level={level || undefined}
        data-ordered=""
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
      >
        <CheckOff id={id} name={name} onChange={() => void actions.checkOff({ id, rev, name, on: next })} />
        <div className="body">
          <div className="main">
            <button type="button" className="text" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onClick={() => open({ kind: "annual", annual })}>
              {name}
              <LevelName level={level} />
            </button>
            <div className="facts">
              <small>{dateLabel(next, board.planningDate)}</small>
            </div>
          </div>
        </div>
        <span className="grip" aria-hidden="true">
          ⠿
        </span>
      </div>
    </li>
  );
}

/** A yearly date that was checked off today. */
export function AnnualDone({ occurrence }: { occurrence: AnnualOccurrence }) {
  const { uncheck } = useAnnualActions();
  const { id, name } = occurrence;
  const row = useKeptFocus<HTMLLIElement>(id);
  return (
    <li ref={row} data-row={id}>
      <div className="task done">
        <CheckOff id={id} name={name} done onChange={() => void uncheck(occurrence)} />
        <div className="body">
          <span className="text">{name}</span>
        </div>
      </div>
    </li>
  );
}

function CheckOff({ id, name, done = false, onChange }: { id: string; name: string; done?: boolean; onChange: () => void }) {
  const saving = usePlanner().busyWith(id);
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={done}
        // Disabling it would drop keyboard focus on every save.
        aria-disabled={saving || undefined}
        aria-label={`Done: ${name}`}
        onChange={() => !saving && onChange()}
      />
    </label>
  );
}

/** Edits a yearly date of Next, and moves it without a drag. */
export function AnnualPopup({ annual: opened }: { annual: Annual }) {
  const { board, now } = usePlanner();
  const { open } = useNavigation();
  const { place } = useAnnualActions();
  const [list] = board.lists;
  // An edit can take it out of Next while this is open.
  const annual = list.annual.find(({ id }) => id === opened.id) ?? opened;
  const levelOf = levelsAt(now, board.settings.timeZone);
  const move = (by: -1 | 1, label: string) => {
    const target = stepTarget(annual.id, list, by, levelOf);
    return (
      <ActionButton type="button" disabled={!target} onClick={() => target && void place(annual, list, target)}>
        {label}
      </ActionButton>
    );
  };
  return (
    <Dialog title={annual.name} onClose={() => open(null)}>
      <AnnualForm entry={annual} onDone={() => open(null)} />
      <div className="choices">
        {move(-1, "Move up")}
        {move(1, "Move down")}
      </div>
    </Dialog>
  );
}
