import type { Task } from "./api.ts";

/** Says why what was typed for a removed task cannot be saved now. */
export function RemovedNote({ task }: { task: Task }) {
  return task.status === "archived" && <p role="status">This task was removed. Restore it to save this.</p>;
}
