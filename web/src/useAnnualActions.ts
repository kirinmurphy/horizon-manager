import type { Annual, AnnualOccurrence, ListView } from "./api.ts";
import type { Place } from "./order.ts";
import { usePlanner } from "./usePlanner.ts";

/** The actions on the yearly dates that Next shows. */
export function useAnnualActions() {
  const { act, notify } = usePlanner();

  const uncheck = ({ id, rev, name, on }: AnnualOccurrence) =>
    act({ type: "settle_annual", annualId: id, on, rev, undo: true }, `Undo: Checked off ${name}`);

  return {
    uncheck,

    checkOff: async (occurrence: AnnualOccurrence) => {
      const { id, rev, name, on } = occurrence;
      const text = `Checked off ${name}`;
      const outcome = await act({ type: "settle_annual", annualId: id, on, rev }, text);
      if (outcome.state === "saved") notify({ text, taskId: id, undo: () => uncheck({ ...occurrence, rev: outcome.rev ?? rev }) });
    },

    place: ({ id, name }: Annual, list: ListView, { beforeId }: Place) =>
      act({ type: "reorder_annual", annualId: id, listRev: list.rev, beforeId: beforeId ?? undefined }, `Reorder “${name}” in Next`),
  };
}
