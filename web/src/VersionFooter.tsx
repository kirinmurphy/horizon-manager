import { useRef } from "react";
import { api, type RunningVersion } from "./api.ts";
import { versionLabel } from "./labels.ts";
import { useLoaded, usePlanner } from "./usePlanner.ts";

/** Says which Horizon is running, and offers to reload a page that is older. */
export function VersionFooter() {
  const { board, now } = usePlanner();
  // The page came from the service that gave the first answer.
  const opened = useRef<RunningVersion | null>(null);
  const load = async () => {
    const running = await api.version();
    opened.current ??= running;
    return { running, replaced: running.version !== opened.current.version || running.commit !== opened.current.commit };
  };
  const { value } = useLoaded(load, "version");
  // Without an answer it is empty, but still keeps the list clear of the add box.
  return (
    <footer className="version">
      {value?.replaced ? (
        <>
          Now running {value.running.version}.{" "}
          <button type="button" className="link" onClick={() => window.location.reload()}>
            Reload
          </button>
        </>
      ) : (
        value && versionLabel(value.running, now, board.settings.timeZone)
      )}
    </footer>
  );
}
