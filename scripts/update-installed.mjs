#!/usr/bin/env node
// Updates the installed Horizon, the one a macOS login item runs, to this
// checkout's merged commit. It backs up first, and puts the earlier program and
// data back if the new one does not work. Safe to run again at any time.
//
// The closing commands run it after every merge and stop it after 10 minutes,
// showing only its last 10 lines. It never prints task content.
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, realpathSync, rmSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { PROGRAM_SOURCES } from "./program-sources.mjs";

const usage = `Usage: node scripts/update-installed.mjs [option]
  --check              report what an update would do, and change nothing
  --retry              try again a commit whose update failed
  --clear-interrupted  after checking Horizon, allow updates again following one that was cut off`;

const SELF = "node scripts/update-installed.mjs";
const ROOT = join(import.meta.dirname, "..");
const PROGRAM_PACKAGE = "github.com/kirinmurphy/horizon-manager/cmd/horizon";
const DEFAULT_PORT = "8790";

// The longest run is all of "prepare", then a swap that fails at its last step,
// then going back: 8 minutes 15 seconds, inside the closing commands' 10.
const LIMITS = {
  prepare: 240_000,
  // launchd force-stops a program after 5 seconds, unless the login item says otherwise.
  stop: 45_000,
  start: 45_000,
  copy: 15_000,
};

// SQLite would replay any of these over a database put in place beside them.
const HELPER_SUFFIXES = ["-wal", "-shm", "-journal"];

/** An expected end without success. Its lines are what the owner reads. */
class Stop extends Error {
  constructor(...lines) {
    super(lines.join("\n"));
  }
}

const say = (line) => console.log(line);
const short = (commit) => (commit ? commit.slice(0, 7) : "an unknown commit");
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const describe = ({ tasks, events }) => `${plural(tasks, "task", "tasks")} and ${plural(events, "history entry", "history entries")}`;
const lostRecords = (now, before) => now.tasks < before.tasks || now.events < before.events;
const timestamp = () => new Date().toISOString().replace(/[-:]/g, "");
const secondsLeft = (until) => Math.max(1, until - Date.now());

// ---- Child commands and stop requests ----

// Until the swap starts, a stop request ends the run. After that it is ignored:
// finishing takes less time than repairing a half-done swap by hand.
const stopRequest = new AbortController();
let swapping = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"]) {
  process.on(signal, () => {
    if (!swapping) stopRequest.abort(new Stop(`Stopped by ${signal}.`));
  });
}
// A closed terminal or pipe must not end a swap.
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});

const childEnv = { ...process.env, GIT_OPTIONAL_LOCKS: "0" };
// Set when a Git hook starts this script; they would point Git at another checkout.
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY"]) delete childEnv[name];

/** Runs a command in its own process group, so that Ctrl-C reaches only this script. */
async function run(command, args, { cwd = ROOT, until }) {
  const interrupt = swapping ? null : stopRequest.signal;
  interrupt?.throwIfAborted();
  const child = spawn(command, args, { cwd, env: childEnv, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (err = (err + chunk).slice(-64 * 1024)));
  const signalGroup = (signal) => {
    try {
      process.kill(-child.pid, signal);
    } catch {
      // The group has already ended.
    }
  };
  let timedOut = false;
  let force;
  const end = () => {
    signalGroup("SIGTERM");
    force = setTimeout(() => signalGroup("SIGKILL"), 1000);
  };
  const timer = setTimeout(() => {
    timedOut = true;
    end();
  }, secondsLeft(until));
  interrupt?.addEventListener("abort", end, { once: true });
  try {
    const code = await new Promise((resolve, reject) => {
      child.on("error", (error) => reject(new Stop(`Could not run ${command}: ${error.code ?? error.message}.`)));
      child.on("close", resolve);
    });
    interrupt?.throwIfAborted();
    return { ok: code === 0 && !timedOut, code, out, err, timedOut };
  } finally {
    clearTimeout(timer);
    clearTimeout(force);
    interrupt?.removeEventListener("abort", end);
  }
}

/** Runs a command that has to succeed, and returns its output. */
async function must(what, command, args, options) {
  const result = await run(command, args, options);
  if (result.ok) return result.out;
  const detail = `${result.out}\n${result.err}`.split("\n").map((line) => line.trimEnd()).filter(Boolean).slice(-5);
  throw new Stop(`${what} ${result.timedOut ? "took too long" : "failed"}.`, ...detail);
}

// ---- The installed copy ----

/** The last value of a Go flag, which may be written -name, --name, or with "=". */
function flagValue(args, name) {
  let value;
  args.forEach((arg, i) => {
    const [, key, inline] = /^--?([^=]+)(?:=(.*))?$/s.exec(arg) ?? [];
    if (key === name) value = inline ?? args[i + 1];
  });
  return value;
}

function defaultDataDir() {
  const base = process.platform === "darwin"
    ? join(homedir(), "Library/Application Support")
    : process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "Horizon");
}

/** Reads what the login item runs, or returns null when there is none. */
async function readLoginItem(until) {
  const label = process.env.HORIZON_UPDATE_LABEL || "local.horizon";
  if (!/^[\w.-]+$/.test(label)) throw new Stop("HORIZON_UPDATE_LABEL is not a login item name.");
  const plist = join(homedir(), "Library/LaunchAgents", `${label}.plist`);
  if (!existsSync(plist)) return null;
  const refuse = (why) => new Stop(`Not updated: the login item ${why}.`, `See ${plist} and "Start it at login" in the README.`);
  const item = JSON.parse(await must("Reading the login item", "plutil", ["-convert", "json", "-o", "-", plist], { until }));
  const [program, ...args] = item.ProgramArguments ?? [];
  const env = item.EnvironmentVariables ?? {};
  if (!program || !isAbsolute(program)) throw refuse("does not give the program's full path first in ProgramArguments");
  if (item.Program && item.Program !== program) throw refuse("names one program in Program and another in ProgramArguments");
  if (!item.RunAtLoad && !item.KeepAlive) throw refuse("would not start Horizon again after an update; it needs RunAtLoad");
  const port = flagValue(args, "port") ?? (env.HORIZON_V1_PORT || DEFAULT_PORT);
  if (!/^[1-9]\d*$/.test(port)) throw refuse("does not give Horizon a fixed port");
  const dataDir = flagValue(args, "data-dir") ?? (env.HORIZON_V1_DATA_DIR || defaultDataDir());
  if (!isAbsolute(dataDir)) throw refuse("does not give the data directory's full path");
  return {
    label, plist, program, port, dataDir,
    log: item.StandardErrorPath,
    domain: `gui/${process.getuid()}`,
    url: `http://localhost:${port}`,
    database: join(dataDir, "planner.db"),
    returning: join(dataDir, "planner.db.returning"),
    previous: `${program}.previous`,
    staged: `${program}.new`,
    stateFile: `${program}.update-state.json`,
    lockFile: `${program}.update-lock`,
  };
}

/** The commit a program was built from, or null when it is not a Horizon build. */
async function builtFrom(program, until) {
  const result = await run("go", ["version", "-m", program], { until });
  if (!result.ok) return null;
  const setting = (name) => new RegExp(`^\\s*build\\s+${name}=(.*)$`, "m").exec(result.out)?.[1];
  if (/^\s*path\s+(\S+)$/m.exec(result.out)?.[1] !== PROGRAM_PACKAGE) return null;
  return { commit: setting("vcs\\.revision") ?? null, clean: setting("vcs\\.modified") === "false" };
}

/** Asks Horizon for JSON. Errors never repeat a response body, which could hold tasks. */
function ask(horizon, method, path, until) {
  return new Promise((resolve, reject) => {
    const signals = [AbortSignal.timeout(secondsLeft(until)), ...(swapping ? [] : [stopRequest.signal])];
    const request = http.request({
      host: "127.0.0.1", port: horizon.port, method, path,
      agent: false, // no connection is left open to delay Horizon's stop
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.any(signals),
    }, (response) => {
      let body = "";
      response.on("data", (chunk) => (body += chunk));
      response.on("error", reject);
      response.on("end", () => {
        if (response.statusCode !== 200) return reject(new Error(`${path} answered ${response.statusCode}`));
        try {
          resolve(JSON.parse(body));
        } catch {
          reject(new Error(`${path} did not answer with JSON`));
        }
      });
    });
    request.on("error", reject);
    request.end(method === "POST" ? "{}" : undefined);
  });
}

async function answers(horizon, until) {
  try {
    return (await ask(horizon, "GET", "/api/health", Math.min(until, Date.now() + 5000))).service === "horizon";
  } catch {
    if (!swapping) stopRequest.signal.throwIfAborted();
    return false;
  }
}

async function readCounts(horizon, until) {
  const { tasks, events } = await ask(horizon, "GET", "/api/data", until);
  if (!Number.isInteger(tasks) || !Number.isInteger(events)) throw new Error("/api/data gave no counts");
  return { tasks, events };
}

// ---- Stopping and starting the login item ----

/**
 * Asks launchd about the login item until it gives a real answer, or returns null
 * when time runs out. "Not loaded" also means its process has ended: launchd lists
 * a stopped item until then.
 */
async function loginItemStatus(horizon, until) {
  while (Date.now() < until) {
    const result = await run("launchctl", ["print", `${horizon.domain}/${horizon.label}`], { until });
    if (result.code === 113) return { loaded: false, pid: null, runs: 0 };
    const number = (name) => Number(new RegExp(`^\\s*${name} = (\\d+)$`, "m").exec(result.out)?.[1] ?? 0);
    if (result.ok) return { loaded: true, pid: number("pid") || null, runs: number("runs") };
    await sleep(100);
  }
  return null;
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** Unloads the login item, so launchd cannot restart it, and waits for its process to end. */
async function stopHorizon(horizon) {
  const until = Date.now() + LIMITS.stop;
  const target = `${horizon.domain}/${horizon.label}`;
  const pids = new Set();
  let asked = false;
  while (Date.now() < until) {
    const status = await loginItemStatus(horizon, until);
    if (!status) break;
    if (status.pid) pids.add(status.pid);
    if (!status.loaded && ![...pids].some(isRunning)) return;
    if (status.loaded && !asked) {
      asked = (await run("launchctl", ["bootout", target], { until })).ok;
    }
    await sleep(100);
  }
  throw new Error("Horizon did not stop in time");
}

/** Loads the login item if needed, waits for Horizon to answer, and returns its counts. */
async function startHorizon(horizon) {
  const until = Date.now() + LIMITS.start;
  let problem = "it did not answer in time";
  let firstRun = null;
  while (Date.now() < until) {
    const status = await loginItemStatus(horizon, until);
    if (!status) break;
    // launchd can list the item just before its first run, as 0 runs.
    if (status.loaded) firstRun ??= Math.max(1, status.runs);
    if (!status.loaded) {
      // launchd refuses this for a moment after a stop, so it is tried again.
      const loaded = await run("launchctl", ["bootstrap", horizon.domain, horizon.plist], { until });
      if (!loaded.ok && !loaded.timedOut) problem = `launchctl could not load it (${loaded.err.trim().split("\n")[0]})`;
    } else if (await answers(horizon, until)) {
      return await readCounts(horizon, until);
    } else if (status.runs >= firstRun + 2) {
      // launchd waits 10 seconds between tries, so waiting longer only extends the outage.
      throw new Error("Horizon did not start: it stopped by itself twice");
    }
    await sleep(200);
  }
  throw new Error(`Horizon did not start: ${problem}`);
}

// ---- Files ----

/** Copies a file to a path that must not exist, with a time limit. */
async function copyFile(from, to, mode, until = Date.now() + LIMITS.copy) {
  await pipeline(createReadStream(from), createWriteStream(to, { flags: "wx", mode, flush: true }), {
    signal: AbortSignal.timeout(secondsLeft(until)),
  });
}

/** Puts a copy in place in one step: a reader sees the old file or the new one, never neither. */
async function replaceWithCopy(from, to, mode) {
  const partial = `${to}.partial`;
  await rm(partial, { force: true });
  await copyFile(from, partial, mode);
  await rename(partial, to);
}

async function readState(horizon) {
  let raw;
  try {
    raw = await readFile(horizon.stateFile, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  try {
    return JSON.parse(raw);
  } catch {
    // Never written this way by the script, so nothing about the last update is certain.
    return { status: "in progress", kept: {} };
  }
}

async function writeState(horizon, state) {
  const partial = `${horizon.stateFile}.partial`;
  await writeFile(partial, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600, flush: true });
  await rename(partial, horizon.stateFile);
}

/** One line for each file the state file names that is still there. */
function keptFiles(state) {
  const names = {
    previousProgram: "Previous program",
    backup: "Backup",
    before: "Database before the update",
    failed: "Database after the update",
  };
  return Object.entries(names)
    .filter(([key]) => state.kept?.[key] && existsSync(state.kept[key]))
    .map(([key, name]) => `  ${name}: ${state.kept[key]}`);
}

const INSPECT = "--inspect-database";

/** Prints a database's schema and counts. A separate process, so damage or a hang cannot stop an update. */
function inspectDatabase(path) {
  const db = new DatabaseSync(path);
  const value = (sql) => Object.values(db.prepare(sql).get())[0];
  if (value("PRAGMA integrity_check") !== "ok") throw new Error("the integrity check failed");
  say(JSON.stringify({
    application: value("PRAGMA application_id"),
    schema: value("PRAGMA user_version"),
    // The version alone would miss a table that was changed without raising it.
    structure: createHash("sha256").update(JSON.stringify(db.prepare("SELECT type, name, sql FROM sqlite_schema ORDER BY type, name").all())).digest("hex"),
    tasks: value("SELECT count(*) FROM tasks"),
    events: value("SELECT count(*) FROM events"),
  }));
  db.close();
}

/** Where a database copy is made. It gets its real name once complete, so that a cut-off copy is never offered for recovery. */
const unfinished = (folder) => `${folder}.unfinished`;

/** Copies the stopped database into a new private folder, then checks and reads the copy. */
async function copyDatabase(horizon, folder) {
  const until = Date.now() + LIMITS.copy;
  const partial = unfinished(folder);
  try {
    await mkdir(partial, { mode: 0o700 });
    for (const suffix of ["", ...HELPER_SUFFIXES]) {
      if (existsSync(horizon.database + suffix)) await copyFile(horizon.database + suffix, join(partial, `planner.db${suffix}`), 0o600, until);
    }
    await rename(partial, folder);
  } catch (error) {
    await rm(partial, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  if (!existsSync(horizon.database)) return null;
  const result = await run(process.execPath, [import.meta.filename, INSPECT, join(folder, "planner.db")], { until });
  return result.ok ? JSON.parse(result.out) : null;
}

/** Makes this the only update of the installed copy. The system drops the lock when the process ends, however it ends. */
function lock(horizon) {
  let db;
  try {
    db = new DatabaseSync(horizon.lockFile, { timeout: 0 });
    db.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    db?.close();
    if (error.errcode === 5) throw new Stop("Not updated: another update is running. Wait for it to finish.");
    // SQLite's own message would sound like damage to the owner's tasks.
    throw new Stop(`Not updated: the lock file ${horizon.lockFile} could not be used: ${error.message}.`);
  }
  return db;
}

// ---- Checks ----

async function git(args, until, cwd = ROOT) {
  return (await must(`git ${args[0]}`, "git", args, { cwd, until })).trim();
}

/** The merged commit this checkout may install. */
async function mergedCommit(until) {
  const refuse = (why) => new Stop(`Not updated: ${why}.`, "Only merged code is installed. Run this in the primary checkout, on an up-to-date main.");
  const [own, common] = (await git(["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], until)).split("\n");
  if (realpathSync(own) !== realpathSync(common)) throw refuse("this is a worktree, not the primary checkout");
  const branch = await run("git", ["symbolic-ref", "--quiet", "HEAD"], { until });
  if (branch.out.trim() !== "refs/heads/main") throw refuse("this checkout is not on main");
  const commit = await git(["rev-parse", "HEAD"], until);
  const upstream = await run("git", ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main"], { until });
  if (upstream.out.trim() !== commit) throw refuse("main differs from origin/main");
  if (await git(["diff", "--name-only", "HEAD"], until)) {
    throw new Stop("Not updated: this checkout has uncommitted edits to tracked files.", "Commit or discard them, then run this again.");
  }
  return commit;
}

/** Whether both commits build the same program. False when Git does not know the first one. */
async function sameProgram(from, to, until) {
  if (!from || !(await run("git", ["cat-file", "-e", `${from}^{commit}`], { until })).ok) return false;
  return (await git(["diff", "--name-only", from, to, "--", ...PROGRAM_SOURCES], until)) === "";
}

function interrupted(state) {
  return new Stop(
    `Not updated: an earlier update${state.commit ? ` to ${short(state.commit)}` : ""} was cut off${state.goingBack ? " while going back" : ""}.`,
    ...keptFiles(state),
    'Check Horizon. If it needs repair, see "Back up and recover" in the README.',
    `Then run: ${SELF} --clear-interrupted`,
  );
}

/** Returns the update to make, or null when the installed copy is up to date. */
async function findUpdate(horizon, { retry, until }) {
  const state = await readState(horizon);
  if (state && state.status !== "failed") throw interrupted(state);
  // update-host.mjs gives the set-aside database the owner has compared, or nothing
  // when there is none. It looks before this script has the lock, so an update by
  // hand can set another aside in between. By hand, the owner decides.
  const compared = process.env.HORIZON_UPDATE_COMPARED;
  const aside = state?.kept?.failed;
  if (compared !== undefined && aside && aside !== compared && existsSync(aside)) {
    throw new Stop("Not updated: an earlier update set newer data aside, and it has not been compared yet.", ...keptFiles(state));
  }
  const commit = await mergedCommit(until);
  const installed = await builtFrom(horizon.program, until);
  if (!installed) {
    throw new Stop(`Not updated: ${horizon.program} is not a Horizon program, or Go is missing.`, 'See "Start it at login" in the README.');
  }
  if (installed.clean && (await sameProgram(installed.commit, commit, until))) return null;
  if (!retry && state && (await sameProgram(state.commit, commit, until))) {
    throw new Stop(
      `Not updated: the update to ${short(state.commit)} failed before, and the program has not changed since.`,
      ...keptFiles(state),
      `To try again: ${SELF} --retry`,
    );
  }
  const status = await loginItemStatus(horizon, Math.min(until, Date.now() + 5000));
  if (!status) throw new Stop("Not updated: launchctl did not say whether Horizon is running.");
  if (!status.pid || !(await answers(horizon, until))) {
    throw new Stop(
      `Not updated: Horizon is not running from its login item at ${horizon.url}, so it cannot be backed up.`,
      status.loaded
        ? `Its login item is loaded, so see why it does not answer in ${horizon.log ?? "its log"}.`
        : `Start it with: launchctl bootstrap ${horizon.domain} ${horizon.plist}`,
    );
  }
  return { commit, installed: installed.commit };
}

// ---- Updating ----

/** Builds the commit in a temporary clone, leaving the new program beside the installed one. */
async function build(horizon, commit, until) {
  const folder = await mkdtemp(join(tmpdir(), "horizon-update-"));
  try {
    const source = join(folder, "source");
    const web = join(source, "web");
    say(`Building ${short(commit)}`);
    await must("Copying the source", "git", ["-c", "core.hooksPath=/dev/null", "clone", "--quiet", "--no-checkout", ROOT, source], { until });
    await must("Copying the source", "git", ["-c", "core.hooksPath=/dev/null", "checkout", "--quiet", "--detach", commit], { cwd: source, until });
    await must("Installing the web app's packages", "npm", ["ci", "--include=dev", "--no-audit", "--no-fund"], { cwd: web, until });
    await must("Building the web app", "npm", ["run", "build"], { cwd: web, until });
    const program = join(folder, "horizon");
    // -trimpath keeps the temporary folder's name out of the program.
    await must("Building the program", "go", ["build", "-trimpath", "-buildvcs=true", "-o", program, "./cmd/horizon"], { cwd: source, until });
    const built = await builtFrom(program, until);
    if (built?.commit !== commit || !built.clean) throw new Stop("The new program does not report the commit it was built from.");
    await rm(horizon.staged, { force: true });
    await copyFile(program, horizon.staged, 0o755, until);
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function backUp(horizon, until) {
  say("Backing up");
  let name;
  try {
    ({ name } = await ask(horizon, "POST", "/api/backups", until));
  } catch (error) {
    stopRequest.signal.throwIfAborted();
    throw new Stop(`The backup failed: ${error.message}.`);
  }
  const path = join(horizon.dataDir, "backups", String(name));
  // Also proves that this is the data directory the running copy uses.
  if (!/^horizon-[\w.-]+\.db$/.test(name) || !existsSync(path)) throw new Stop(`The backup is not in ${horizon.dataDir}, where the login item says the data is.`);
  return path;
}

/** Proves that files can be created in a folder. The error code tells the closing commands that a sandbox refused. */
async function checkWritable(folder) {
  const probe = join(folder, `.horizon-update-${randomUUID()}`);
  try {
    await writeFile(probe, "", { flag: "wx" });
    await rm(probe);
  } catch (error) {
    throw new Stop(`Not updated: cannot write to ${folder} (${error.code}).`);
  }
}

async function update(horizon, { commit, installed }, until) {
  const earlierState = await readState(horizon);
  let state;
  try {
    await checkWritable(horizon.dataDir);
    await build(horizon, commit, until);
    const backup = await backUp(horizon, until);
    state = {
      status: "in progress",
      commit,
      goingBack: false,
      kept: { backup, before: join(horizon.dataDir, `before-update-${timestamp()}`) },
    };
    if (Date.now() >= until) throw new Stop("Preparing the update took too long.");
    // No await between these two lines: a stop request counts fully or not at all.
    stopRequest.signal.throwIfAborted();
    swapping = true;
  } catch (error) {
    rmSync(horizon.staged, { force: true });
    if (error instanceof Stop) error.message += "\nNothing was replaced, and Horizon was not restarted.";
    throw error;
  }
  const before = await replaceProgram(horizon, state, earlierState);
  let counts;
  try {
    await rename(horizon.staged, horizon.program);
    say("Starting the new program");
    counts = await startHorizon(horizon);
    if (lostRecords(counts, before)) throw new Error(`it shows ${describe(counts)}, fewer than the ${describe(before)} before`);
  } catch (error) {
    await goBack(horizon, { state, before, installed, reason: error.message });
  }
  await finish(horizon, [state.kept.before], null, `Updated to ${short(commit)}, and it is running.`);
  say(`Updated Horizon from ${short(installed)} to ${short(commit)}. It has ${describe(counts)}.`);
}

/** Stops Horizon and copies its program and database. Nothing is replaced yet, so a failure only needs a restart. */
async function replaceProgram(horizon, state, earlierState) {
  try {
    await writeState(horizon, state);
    await replaceWithCopy(horizon.program, horizon.previous, 0o755);
    // Named only now: until this point the file may be from an older update.
    state.kept.previousProgram = horizon.previous;
    await writeState(horizon, state);
    say("Stopping Horizon");
    await stopHorizon(horizon);
    const helper = HELPER_SUFFIXES.find((suffix) => existsSync(horizon.database + suffix));
    if (helper) throw new Error(`planner.db${helper} is still there: Horizon was force-stopped, or another program is using the database`);
    const before = await copyDatabase(horizon, state.kept.before);
    if (!before) throw new Error("the copy of the database could not be checked");
    return before;
  } catch (error) {
    // A database copy that did not pass its check must not be offered for
    // recovery. The database itself is untouched. Restarting matters more than either.
    for (const path of [horizon.staged, state.kept.before]) await rm(path, { recursive: true, force: true }).catch(() => {});
    try {
      await startHorizon(horizon);
    } catch (again) {
      throw new Stop(
        `The update failed before anything was replaced: ${error.message}.`,
        `Horizon is not running: ${again.message}.`,
        ...keptFiles(state),
        `Once it runs again: ${SELF} --clear-interrupted`,
      );
    }
    const outcome = [`The update failed before anything was replaced: ${error.message}.`, `Horizon is running as before, at ${horizon.url}.`];
    await finish(horizon, [state.kept.before], earlierState, ...outcome);
    throw new Stop(...outcome);
  }
}

/** Removes copies that are no longer needed, then settles the state file. `outcome` is reported if that fails. */
async function finish(horizon, folders, state, ...outcome) {
  try {
    for (const folder of folders) await rm(folder, { recursive: true, force: true });
    if (state) await writeState(horizon, state);
    else await rm(horizon.stateFile, { force: true });
  } catch (error) {
    throw new Stop(...outcome, `Its temporary files could not be cleared: ${error.message}.`, `Delete ${folders.join(" and ")}, then run: ${SELF} --clear-interrupted`);
  }
}

/** Puts the previous program back, and its data too if the new one changed or damaged it. Always ends by throwing. */
async function goBack(horizon, { state, before, installed, reason }) {
  say(`The new program failed: ${reason}`);
  say("Going back");
  const failure = `The update to ${short(state.commit)} failed: ${reason}.`;
  const { kept } = state;
  let counts;
  let restored;
  try {
    state.goingBack = true;
    kept.failed = join(horizon.dataDir, `failed-update-${timestamp()}`);
    await writeState(horizon, state);
    await stopHorizon(horizon);
    const now = await copyDatabase(horizon, kept.failed);
    restored = !now || ["application", "schema", "structure"].some((key) => now[key] !== before[key]) || lostRecords(now, before);
    if (restored) {
      await rm(horizon.returning, { force: true });
      await copyFile(join(kept.before, "planner.db"), horizon.returning, 0o600);
      for (const suffix of HELPER_SUFFIXES) await rm(horizon.database + suffix, { force: true });
      // Horizon would create an empty database if this file were ever missing.
      await rename(horizon.returning, horizon.database);
    }
    await replaceWithCopy(horizon.previous, horizon.program, 0o755);
    counts = await startHorizon(horizon);
    const expected = restored ? before : now;
    if (lostRecords(counts, expected)) throw new Error(`it shows ${describe(counts)}, not ${describe(expected)}`);
  } catch (error) {
    // Holds every task, and the copy it was made from is still there.
    rmSync(horizon.returning, { force: true });
    throw new Stop(
      failure,
      `Going back failed too: ${error.message}. Nothing more was changed. Kept:`,
      ...keptFiles(state),
      'To repair it, see "Back up and recover" in the README.',
      `Once Horizon works: ${SELF} --clear-interrupted`,
    );
  }
  const running = `The previous Horizon (${short(installed)}) is running again, with ${describe(counts)}.`;
  const settled = { status: "failed", commit: state.commit, kept: { backup: kept.backup, ...(restored && { failed: kept.failed }) } };
  const outcome = [
    failure,
    running,
    restored ? "Its data is what it held when it was stopped. Set aside:" : "Its data is current. Kept:",
    ...keptFiles(settled),
    "Reload any open Horizon page before using it.",
  ];
  await finish(horizon, restored ? [kept.before] : [kept.before, kept.failed], settled, ...outcome);
  throw new Stop(...outcome, `This program is not tried again by itself. To try again: ${SELF} --retry`);
}

/** Allows updates again after one that was cut off, keeping every complete copy. */
async function clearInterrupted(horizon) {
  const state = await readState(horizon);
  if (!state || state.status === "failed") {
    say("No update was cut off, so there is nothing to clear.");
    return;
  }
  // Copies that were cut off. What each was made from is still there.
  const cutOff = [state.kept?.before, state.kept?.failed].filter(Boolean).map(unfinished);
  for (const path of [horizon.returning, ...cutOff]) await rm(path, { recursive: true, force: true });
  if (existsSync(horizon.previous)) {
    // The next update would replace it under its usual name.
    const aside = join(dirname(horizon.program), `horizon.interrupted-${timestamp()}`);
    await rename(horizon.previous, aside);
    say(`Kept the earlier program as ${aside}`);
  }
  if (state.goingBack) await writeState(horizon, { status: "failed", commit: state.commit, kept: { ...state.kept, previousProgram: undefined } });
  else await rm(horizon.stateFile, { force: true });
  say(state.goingBack ? `Cleared. The same program is tried again only with: ${SELF} --retry` : "Cleared. The next run can update Horizon.");
}

// ---- Entry point ----

async function check(horizon, until) {
  const found = await findUpdate(horizon, { retry: false, until });
  const counts = (await answers(horizon, until)) ? describe(await readCounts(horizon, until)) : null;
  say(found
    ? `An update is waiting: ${short(found.installed)} to ${short(found.commit)}. It would back up, build and restart Horizon.`
    : "Horizon is up to date.");
  if (counts) say(`Horizon now has ${counts}.`);
}

async function main(args) {
  if (args[0] === INSPECT && args.length === 2) return inspectDatabase(args[1]);
  const [option] = args;
  if (args.length > 1 || (option && !["--check", "--retry", "--clear-interrupted"].includes(option))) throw new Stop(usage);
  const until = Date.now() + LIMITS.prepare;
  const horizon = await readLoginItem(until);
  if (!horizon) {
    say("Horizon is not installed as a login item, so there is nothing to update.");
    return;
  }
  // Creating the lock file would be a change, and without one no update is running.
  if (option !== "--check") await checkWritable(dirname(horizon.program));
  const held = option === "--check" && !existsSync(horizon.lockFile) ? null : lock(horizon);
  try {
    if (option === "--check") return await check(horizon, until);
    if (option === "--clear-interrupted") return await clearInterrupted(horizon);
    const found = await findUpdate(horizon, { retry: option === "--retry", until });
    if (found) await update(horizon, found, until);
    else say("Horizon is up to date.");
  } finally {
    held?.close();
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  // One stream, so that the closing commands' last 10 lines keep their order.
  say(error instanceof Stop ? error.message : `Not updated: ${error.message}`);
  process.exitCode = 1;
}
