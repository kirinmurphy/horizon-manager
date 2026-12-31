#!/usr/bin/env node
// Checks that a change to the program comes with a new version. AGENTS.md has
// the rules for choosing one.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PROGRAM_SOURCES } from "./program-sources.mjs";

const usage = `Usage: node scripts/check-version.mjs [base]
  Compares this checkout, with its uncommitted edits, to base (default: origin/main).`;

const ROOT = join(import.meta.dirname, "..");
const CHANGES = "internal/version/CHANGES.md";
const OUT_OF_BETA = "1.0.0";
const RULES = "See “Versions” in AGENTS.md.";

/** An expected failure. Its message is what the reader needs. */
class Failure extends Error {}

function check(base) {
  const path = join(ROOT, CHANGES);
  if (!existsSync(path)) throw new Failure(`${CHANGES} is missing. ${RULES}`);
  const entries = readEntries(readFileSync(path, "utf8"));
  const version = entries[0].version;

  const baseCommit = commitOf(base);
  const changed = changedSources(baseCommit);
  if (changed.length === 0) return "The program did not change, so it needs no new version.";
  if (!git("ls-tree", "--name-only", baseCommit, "--", CHANGES)) return `${version} is the first numbered version.`;

  const baseEntries = readEntries(git("show", `${baseCommit}:${CHANGES}`));
  const baseVersion = baseEntries[0].version;
  if (version === baseVersion) {
    if (changed.every((file) => file === CHANGES)) return `Only the wording of ${CHANGES} changed.`;
    throw new Failure(`The program changed, but its version is still ${version}. Add an entry to ${CHANGES}. ${RULES}`);
  }
  checkStep(entries, baseEntries);
  return `${version} follows ${baseVersion}.`;
}

function checkStep([first, ...older], baseEntries) {
  const baseVersion = baseEntries[0].version;
  const numbers = (entries) => entries.map(({ version }) => version).join(", ");
  if (numbers(older) !== numbers(baseEntries)) {
    throw new Failure(
      `Below ${first.version}, ${CHANGES} should have ${numbers(baseEntries)}, as the base has. ` +
        `Keep every entry of the base, also when taking a change back, and add yours above them. ${RULES}`,
    );
  }
  // Leaving the beta is the owner's decision, so it can follow any version.
  if (first.level === "Release") return;
  const expected = next(baseVersion, first.level);
  if (first.version !== expected) {
    throw new Failure(`“${first.level}:” after ${baseVersion} makes ${expected}, not ${first.version}. ${RULES}`);
  }
}

/** The version that a change of this level makes. */
function next(version, level) {
  const [major, minor, patch] = version.split(".").map(Number);
  if (level === "Fix") return `${major}.${minor}.${patch + 1}`;
  // During the beta, a breaking change raises the same number as a feature.
  if (level === "Feature" || major === 0) return `${major}.${minor + 1}.0`;
  return `${major + 1}.0.0`;
}

/** Reads every entry, newest first, and refuses a file that is not well formed. */
function readEntries(text) {
  const entries = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("##")) {
      const version = /^## ((?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2})$/.exec(line)?.[1];
      if (!version) throw new Failure(`${CHANGES}: “${line}” should be “## ” and a version, such as “## 0.2.0”.`);
      entries.push({ version, lines: [] });
    } else if (line.trim()) {
      entries.at(-1)?.lines.push(line);
    }
  }
  if (entries.length === 0) throw new Failure(`${CHANGES} has no entries. ${RULES}`);
  return entries.map(({ version, lines }, i) => {
    const level = /^(Breaking|Feature|Fix|Release): \S/.exec(lines[0] ?? "")?.[1];
    if (!level || lines.length !== 1) {
      throw new Failure(`${CHANGES}: ${version} needs exactly one line, starting with “Breaking:”, “Feature:” or “Fix:”.`);
    }
    if ((level === "Release") !== (version === OUT_OF_BETA)) {
      throw new Failure(`${CHANGES}: “Release:” belongs to ${OUT_OF_BETA} alone, which only the owner decides on. ${RULES}`);
    }
    const older = entries[i + 1]?.version;
    if (older && compare(version, older) <= 0) throw new Failure(`${CHANGES}: ${version} is above ${older}, but is not newer.`);
    return { version, level };
  });
}

function compare(a, b) {
  const [left, right] = [a, b].map((version) => version.split(".").map(Number));
  const at = left.findIndex((number, i) => number !== right[i]);
  return at < 0 ? 0 : left[at] - right[at];
}

/** The program source that this checkout changed since it left the base. */
function changedSources(baseCommit) {
  const fork = git("merge-base", baseCommit, "HEAD").trim();
  const edited = git("diff", "--name-only", "--no-renames", "-z", fork, "--", ...PROGRAM_SOURCES);
  const added = git("ls-files", "--others", "--exclude-standard", "-z", "--", ...PROGRAM_SOURCES);
  return `${edited}${added}`.split("\0").filter(Boolean);
}

function commitOf(base) {
  try {
    return git("rev-parse", "--verify", "--quiet", "--end-of-options", `${base}^{commit}`).trim();
  } catch {
    throw new Failure(`There is no commit “${base}” here to compare with.`);
  }
}

function git(...args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

const args = process.argv.slice(2);
if (args.length > 1 || args[0]?.startsWith("-")) {
  console.error(usage);
  process.exit(2);
}
try {
  console.log(check(args[0] ?? "origin/main"));
} catch (error) {
  if (!(error instanceof Failure)) throw error;
  console.error(error.message);
  process.exit(1);
}
