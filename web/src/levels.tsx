import type { Level } from "./api.ts";
import { LEVEL_NAMES } from "./labels.ts";

/** Names a row's level for a screen reader, beside a sign that needs no color. */
export function LevelName({ level }: { level: Level }) {
  if (level === 0) return null;
  return (
    <>
      {level === 2 && (
        <span className="alarm" aria-hidden="true">
          !
        </span>
      )}
      <span className="hidden"> ({LEVEL_NAMES[level]})</span>
    </>
  );
}

/** Chooses the level the owner gives a task. */
export function LevelChoice({ level, saving, onChange }: { level: Level; saving: boolean; onChange: (level: Level) => void }) {
  return (
    <div className="levels" role="group" aria-label="Priority">
      {([0, 1, 2] as const).map((each) => (
        <button
          key={each}
          type="button"
          data-level={each || undefined}
          aria-pressed={level === each}
          aria-disabled={saving || undefined}
          onClick={() => !saving && level !== each && onChange(each)}
        >
          {LEVEL_NAMES[each]}
        </button>
      ))}
    </div>
  );
}
