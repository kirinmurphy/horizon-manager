import { useState, type FormEvent } from "react";
import type { CardRef, CardView, Delay, Task } from "./api.ts";
import { ActionButton } from "./ActionButton.tsx";
import { Dialog } from "./Dialog.tsx";
import { isHighlighted, nextFriday } from "./labels.ts";
import { useNavigation, type MenuStep } from "./navigation.ts";
import { CardByDate, CardPicker, DelayFields, NearCards, NO_DELAY, TaskPicker } from "./pickers.tsx";
import { usePlanner } from "./usePlanner.ts";
import { stepTarget, useTaskActions } from "./useTaskActions.ts";

/** Everything a task can do without precise gestures. */
export function TaskMenu({ task, card, start }: { task: Task; card: CardView | null; start: MenuStep }) {
  const { open } = useNavigation();
  const [step, setStep] = useState(start);
  const close = () => open(null);
  return (
    <Dialog title={task.text} onClose={close}>
      {step === "actions" && <Actions task={task} card={card} onStep={setStep} />}
      {(step === "move" || step === "move-date") && <Move task={task} byDate={step === "move-date"} />}
      {step === "follow-up" && <FollowUp task={task} />}
      {step === "wait-task" && <WaitForTask task={task} />}
      {step === "wait-other" && <WaitForOther task={task} />}
      {step !== "actions" && step !== start && (
        <footer>
          <button type="button" onClick={() => setStep("actions")}>
            Back
          </button>
        </footer>
      )}
    </Dialog>
  );
}

function Actions({ task, card, onStep }: { task: Task; card: CardView | null; onStep: (step: MenuStep) => void }) {
  const { open } = useNavigation();
  const { board, now } = usePlanner();
  const actions = useTaskActions();
  const lit = (other: Task) => isHighlighted(other, now, board.settings.timeZone);
  const up = card && stepTarget(task, card, -1, lit);
  const down = card && stepTarget(task, card, 1, lit);
  const run = (action: () => Promise<unknown>) => () => {
    open(null);
    void action();
  };
  return (
    <div className="menu">
      <section aria-label="Move to">
        <h3>Move to</h3>
        <NearCards current={placeOf(task)} onPick={(to) => run(() => actions.move(task, to))()}>
          <button type="button" onClick={() => onStep("move-date")}>
            Another date…
          </button>
        </NearCards>
      </section>
      <button type="button" onClick={() => open({ kind: "task", taskId: task.id })}>
        Details and history
      </button>
      <button type="button" onClick={run(() => actions.highlight(task))}>
        {task.circled ? "Remove highlight" : "Highlight"}
      </button>
      {card?.open.some((other) => other.id === task.id) && (
        <div className="pair">
          <ActionButton type="button" disabled={!up} onClick={run(async () => up && actions.place(task, card, up))}>
            Move up
          </ActionButton>
          <ActionButton type="button" disabled={!down} onClick={run(async () => down && actions.place(task, card, down))}>
            Move down
          </ActionButton>
        </div>
      )}
      <button type="button" onClick={() => onStep("follow-up")}>
        Add a follow-up task…
      </button>
      <button type="button" onClick={() => onStep("wait-task")}>
        Wait for another task…
      </button>
      <button type="button" onClick={() => onStep("wait-other")}>
        Wait for something else…
      </button>
      <button type="button" className="danger" onClick={run(() => actions.remove(task))}>
        Remove
      </button>
    </div>
  );
}

/** The card to leave out of the choices. Newly available work may stay where it is. */
function placeOf(task: Task): CardRef | undefined {
  return task.newlyAvailable ? undefined : task.card;
}

function Move({ task, byDate }: { task: Task; byDate: boolean }) {
  const { open } = useNavigation();
  const actions = useTaskActions();
  const onPick = (card: CardRef) => {
    open(null);
    void actions.move(task, card);
  };
  return (
    <>
      <h3>Move to</h3>
      {byDate ? <CardByDate onPick={onPick} /> : <CardPicker current={placeOf(task)} onPick={onPick} />}
    </>
  );
}

function FollowUp({ task }: { task: Task }) {
  const { act, board } = usePlanner();
  const { opener } = useNavigation();
  const [text, setText] = useState("");
  const [delay, setDelay] = useState<Delay>(NO_DELAY);
  // A task on a card that has ended is followed up on the current one.
  const card = board.cards.find((c) => c.card.kind === task.card.kind)?.card ?? task.card;
  const target = task.card.period && card.period && task.card.period > card.period ? task.card : card;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const openNext = opener();
    const outcome = await act(
      { type: "create", text, card: target, prereqId: task.id, delay },
      `Add “${text}” after “${task.text}”`,
    );
    if (outcome.state !== "dropped") openNext(null);
  };
  return (
    <form onSubmit={(event) => void submit(event)}>
      <h3>Add a follow-up task</h3>
      <label>
        Follow-up task
        <input value={text} onChange={(event) => setText(event.target.value)} required maxLength={2000} />
      </label>
      <p className="preview">
        “{text || "The follow-up"}” waits for “{task.text}”
      </p>
      <DelayFields value={delay} onChange={setDelay} />
      <footer>
        <ActionButton type="submit">Add follow-up</ActionButton>
      </footer>
    </form>
  );
}

function WaitForTask({ task }: { task: Task }) {
  const [prereq, setPrereq] = useState<Task | null>(null);
  if (prereq) return <LinkForm task={task} prereq={prereq} />;
  const linked = task.blockers?.flatMap((blocker) => blocker.prereqId ?? []) ?? [];
  return <TaskPicker label={`“${task.text}” waits for`} exclude={[task.id, ...linked]} onPick={setPrereq} />;
}

/** Shows which task waits for which before linking them. */
export function LinkForm({ task, prereq }: { task: Task; prereq: Task }) {
  const { open } = useNavigation();
  const { on } = useTaskActions();
  const [delay, setDelay] = useState<Delay>(NO_DELAY);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        open(null);
        void on(task, { type: "link", prereqId: prereq.id, delay }, `Make “${task.text}” wait for “${prereq.text}”`);
      }}
    >
      <p className="preview">
        “{task.text}” waits for “{prereq.text}”
      </p>
      <DelayFields value={delay} onChange={setDelay} />
      <footer>
        <button type="submit">Link them</button>
        <button type="button" onClick={() => open(null)}>
          Cancel
        </button>
      </footer>
    </form>
  );
}

function WaitForOther({ task }: { task: Task }) {
  const { board } = usePlanner();
  const { opener } = useNavigation();
  const { on } = useTaskActions();
  const [text, setText] = useState("");
  const [remind, setRemind] = useState(false);
  const [checkin, setCheckin] = useState(nextFriday(board.planningDate));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const openNext = opener();
    const outcome = await on(
      task,
      { type: "add_condition", text, checkin: remind ? checkin : "" },
      `Make “${task.text}” wait for ${text}`,
    );
    if (outcome.state !== "dropped") openNext(null);
  };
  return (
    <form onSubmit={(event) => void submit(event)}>
      <h3>Wait for something else</h3>
      <label>
        Waiting for
        <input value={text} onChange={(event) => setText(event.target.value)} placeholder="the estimate" required maxLength={2000} />
      </label>
      <label className="option">
        <input type="checkbox" checked={remind} onChange={(event) => setRemind(event.target.checked)} />
        Remind me to check in
      </label>
      {remind && (
        <label>
          Check in on
          <input
            type="date"
            min={board.planningDate}
            value={checkin}
            onChange={(event) => setCheckin(event.target.value)}
            required
          />
        </label>
      )}
      <footer>
        <ActionButton type="submit">Start waiting</ActionButton>
      </footer>
    </form>
  );
}
