#!/usr/bin/env node
// Keeps the Horizon on an always-on Mac at the merged version. A login item runs
// it every 15 minutes. It brings a clone reserved for updates to GitHub's main,
// then runs that clone's update-installed.mjs, which owns the backup, the swap
// and going back.
//
// It runs from its own folder, beside config.json, so that a changed clone cannot
// change the checks made on it. That is why it imports nothing from the
// repository. Its log holds outcomes only, never the output of other commands.
import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { readFile, readdir, rename, writeFile } from "node:fs/promises";
import http from "node:http";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

const usage = `Usage: node update-host.mjs [option]
  --check   report what a check would find, and change nothing
  --pause   stop updating, and wait for a running update to finish
  --resume  update again`;

const FOLDER = import.meta.dirname;
const FILES = {
  config: join(FOLDER, "config.json"),
  state: join(FOLDER, "state.json"),
  stateLock: join(FOLDER, "state.lock"),
  lock: join(FOLDER, "update.lock"),
  log: join(FOLDER, "update.log"),
};
const INCOMING = "refs/horizon/incoming";
const TRACKING = "refs/remotes/origin/main";
const LOG_LINES = 1000; // about ten days
const LIMITS = {
  command: 20_000,
  network: 120_000,
  health: 5000,
  state: 10_000,
  // Longer than one whole check: the download, then up to 8 minutes 15 seconds of installing.
  pause: 900_000,
};

/** An expected result that ends the run. `outcome` is its first word in the log. */
class Stop extends Error {
  constructor(outcome, ...lines) {
    super(lines.join("\n"));
    this.outcome = outcome;
  }
}
// "blocked" needs the owner. "failed" is tried again by itself at the next check.
const blocked = (...lines) => new Stop("blocked", ...lines);
const failed = (...lines) => new Stop("failed", ...lines);

const say = (line) => console.log(line);
const short = (commit) => (commit ? commit.slice(0, 7) : "an unknown commit");

// ---- Child commands and stop requests ----

const childEnv = {
  ...process.env,
  GIT_OPTIONAL_LOCKS: "0",
  // Nobody is there to answer a question.
  GIT_TERMINAL_PROMPT: "0",
  GIT_ASKPASS: "/usr/bin/false",
};
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY"]) delete childEnv[name];

let running = null;
let stopSignal = null;
// The installer ends early when asked before its swap, and finishes a swap it
// has begun, so a stop request is passed on and its end is waited for.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    stopSignal = signal;
    signalGroup(running, "SIGTERM");
  });
}

function signalGroup(child, signal) {
  try {
    if (child?.pid) process.kill(-child.pid, signal);
  } catch {
    // The group has already ended.
  }
}

/**
 * Runs a command in its own process group. Without `limit` it may take as long as
 * it needs. `evenIfStopped` is for finding out what an installation did, and
 * `finish` for a step that must not be left half done.
 */
async function run(command, args, { cwd = FOLDER, limit, env = childEnv, evenIfStopped = false, finish = false } = {}) {
  if (stopSignal && !evenIfStopped) throw failed(`Stopped by ${stopSignal}.`);
  const child = spawn(command, args, { cwd, env, detached: true, stdio: ["ignore", "pipe", "ignore"] });
  if (!finish) running = child;
  let out = "";
  child.stdout.on("data", (chunk) => (out = (out + chunk).slice(-1024 * 1024)));
  let timedOut = false;
  let force;
  const timer = limit && setTimeout(() => {
    timedOut = true;
    // Asked first, so that Git can remove its lock files.
    signalGroup(child, "SIGTERM");
    force = setTimeout(() => signalGroup(child, "SIGKILL"), 2000);
  }, limit);
  try {
    const code = await new Promise((resolve, reject) => {
      child.on("error", (error) => reject(blocked(`Could not run ${command} (${error.code}). Check the PATH in the login item.`)));
      child.on("close", resolve);
    });
    // What a stopped command answered means nothing.
    if (stopSignal && !evenIfStopped) throw failed(`Stopped by ${stopSignal}.`);
    return { ok: code === 0 && !timedOut, code, out: out.trim(), timedOut };
  } finally {
    clearTimeout(timer);
    clearTimeout(force);
    running = null;
  }
}

// ---- Files beside this script ----

async function readJSON(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw blocked(`${path} could not be read: ${error.code ?? "it is not JSON"}.`);
  }
}

async function replaceFile(path, text) {
  await writeFile(`${path}.partial`, text, { mode: 0o600, flush: true });
  await rename(`${path}.partial`, path);
}

const readState = async () => (await readJSON(FILES.state)) ?? {};

/**
 * Changes state.json. `change` gets the current state, and returns the new one or
 * null to leave it. This has a lock of its own, because --pause has to write while
 * a running update holds the other one, and must not overwrite why that stopped.
 */
async function changeState(change) {
  const end = Date.now() + LIMITS.state;
  let held;
  while (!(held = tryLock(FILES.stateLock))) {
    if (Date.now() > end) throw blocked(`${FILES.stateLock} stayed in use, so ${FILES.state} was not changed.`);
    await sleep(50);
  }
  try {
    const next = change(await readState());
    if (next) await replaceFile(FILES.state, `${JSON.stringify(next, null, 2)}\n`);
  } finally {
    held.close();
  }
}

async function record(outcome, message) {
  const earlier = existsSync(FILES.log) ? (await readFile(FILES.log, "utf8")).split("\n").filter(Boolean) : [];
  const line = `${new Date().toISOString()} ${outcome}: ${message.replaceAll("\n", " ")}`;
  await replaceFile(FILES.log, `${[...earlier, line].slice(-LOG_LINES).join("\n")}\n`);
}

/** Takes a lock that ends with this process, or returns null while another process has it. */
function tryLock(path) {
  let db;
  try {
    db = new DatabaseSync(path, { timeout: 0 });
    db.exec("BEGIN EXCLUSIVE");
    return db;
  } catch (error) {
    db?.close();
    if (error.errcode === 5) return null;
    throw blocked(`The lock file ${path} could not be used: ${error.message}.`);
  }
}

/** Whether another process has a lock. Never creates its file. */
function isLocked(path) {
  if (!existsSync(path)) return false;
  const held = tryLock(path);
  held?.close();
  return !held;
}

const inside = (path, folder) => {
  const way = relative(folder, path);
  return way === "" || (!way.startsWith("..") && !isAbsolute(way));
};

async function readConfig() {
  const config = await readJSON(FILES.config);
  if (!config) throw blocked(`${FILES.config} is missing. See "Update the always-on Mac by itself" in the README.`);
  const wrong = (why) => blocked(`${FILES.config}: ${why}.`);
  for (const name of ["repository", "clone", "loginItem", "port", "dataDir", "hosts"]) {
    if (typeof config[name] !== "string" || !config[name]) throw wrong(`"${name}" has to be text`);
  }
  if (!/^[\w.-]+$/.test(config.loginItem)) throw wrong('"loginItem" is not a login item name');
  if (/^https?:\/\/[^/]*@/i.test(config.repository)) throw wrong('"repository" must not hold a user name, password or token');
  for (const name of ["clone", "dataDir"]) {
    if (!isAbsolute(config[name])) throw wrong(`"${name}" has to be a full path`);
    if (!existsSync(config[name])) throw blocked(`${config[name]} does not exist.`);
    config[name] = realpathSync(config[name]);
  }
  if (inside(config.clone, config.dataDir) || inside(config.dataDir, config.clone)) throw wrong("the clone and the data directory have to be separate");
  if (inside(realpathSync(FOLDER), config.clone)) throw blocked("This copy of update-host.mjs is inside the clone. Install it in its own folder.");
  return config;
}

// ---- The installed Horizon ----

/** The last value of a Go flag, which may be written -name, --name, or with "=". */
function flagValue(args, name) {
  let value;
  args.forEach((arg, i) => {
    const [, key, inline] = /^--?([^=]+)(?:=(.*))?$/s.exec(arg) ?? [];
    if (key === name) value = inline ?? args[i + 1];
  });
  return value;
}

/** Reads the login item, and refuses one that differs from config.json. */
async function readLoginItem(config) {
  const plist = join(homedir(), "Library/LaunchAgents", `${config.loginItem}.plist`);
  if (!existsSync(plist)) throw blocked(`Horizon's login item is missing: ${plist}.`);
  const read = await run("plutil", ["-convert", "json", "-o", "-", plist], { limit: LIMITS.command });
  if (!read.ok) throw blocked(`${plist} could not be read.`);
  const item = JSON.parse(read.out);
  const [program, ...args] = item.ProgramArguments ?? [];
  const env = item.EnvironmentVariables ?? {};
  if (!program || !isAbsolute(program)) throw blocked(`${plist} does not give the program's full path.`);
  const actual = {
    port: flagValue(args, "port") ?? env.HORIZON_V1_PORT ?? "8790",
    dataDir: flagValue(args, "data-dir") ?? env.HORIZON_V1_DATA_DIR ?? join(homedir(), "Library/Application Support/Horizon"),
    hosts: flagValue(args, "hosts") ?? env.HORIZON_V1_HOSTS ?? "",
  };
  if (existsSync(actual.dataDir)) actual.dataDir = realpathSync(actual.dataDir);
  for (const name of ["port", "dataDir", "hosts"]) {
    if (actual[name] !== config[name]) throw blocked(`${plist} and ${FILES.config} give a different ${name}.`);
  }
  return { program, stateFile: `${program}.update-state.json`, lockFile: `${program}.update-lock` };
}

/** Asks for the health page under a name that Horizon has to accept. */
function answers(port, host) {
  return new Promise((resolve) => {
    const request = http.get({ host: "127.0.0.1", port, path: "/api/health", headers: { Host: host }, agent: false, signal: AbortSignal.timeout(LIMITS.health) }, (response) => {
      let body = "";
      response.on("data", (chunk) => (body += chunk));
      response.on("error", () => resolve(false));
      response.on("end", () => {
        try {
          resolve(response.statusCode === 200 && JSON.parse(body).service === "horizon");
        } catch {
          resolve(false);
        }
      });
    });
    request.on("error", () => resolve(false));
  });
}

/** The installer skips an unchanged program without looking at the running one, so this does. */
async function checkRunning(config) {
  if (!existsSync(join(config.dataDir, "planner.db"))) throw blocked(`There is no planner.db in ${config.dataDir}. Do not start Horizon there: it would begin an empty planner.`);
  const status = await run("launchctl", ["print", `gui/${process.getuid()}/${config.loginItem}`], { limit: LIMITS.command });
  if (!/^\s*pid = \d+$/m.test(status.out)) throw blocked("Horizon is not running from its login item.");
  if (!(await answers(config.port, `localhost:${config.port}`))) throw blocked(`Horizon does not answer on port ${config.port}.`);
  const refused = [];
  for (const name of config.hosts.split(",").map((host) => host.trim())) {
    if (!(await answers(config.port, name))) refused.push(name);
  }
  if (refused.length) throw blocked("Horizon does not answer to its private name. Restart it, so that it reads its login item again.");
}

/** Names the build that is installed, such as "1a2b3c4", or "1a2b3c4 with edits": the installer replaces that one even by the same commit. */
async function installedBuild(program) {
  const { out } = await run("go", ["version", "-m", program], { limit: LIMITS.command, evenIfStopped: true });
  const commit = /^\s*build\s+vcs\.revision=(\w+)$/m.exec(out)?.[1];
  return short(commit) + (/^\s*build\s+vcs\.modified=true$/m.test(out) ? " with edits" : "");
}

const readInstallerState = async (horizon) => (existsSync(horizon.stateFile) ? readFile(horizon.stateFile, "utf8") : null);

function parseInstallerState(raw) {
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    // The installer treats this the same way.
    return { status: "in progress" };
  }
}

/** Stops while an earlier update needs the owner. */
async function checkEarlierUpdate(horizon) {
  if (isLocked(horizon.lockFile)) throw failed("Another update of Horizon is running.");
  const state = parseInstallerState(await readInstallerState(horizon));
  if (!state) return;
  if (state.status !== "failed") throw blocked('An update was cut off. See "After an update that failed" in the README.');
  await checkSetAside(state);
}

/** Stops when an update set newer data aside that the owner has not compared yet. */
async function checkSetAside(state) {
  const aside = state?.kept?.failed;
  if (!aside || !existsSync(aside) || (await readState()).reviewed === aside) return;
  throw await suspend(aside);
}

/**
 * Pauses updates after a rollback that put older data back: the copy it set aside
 * may hold edits that Horizon had confirmed. Returns the error to report.
 */
async function suspend(aside) {
  const reason = `The last update failed, and Horizon went back to its earlier data. ${aside} may hold later edits.`;
  if (!checking) await pauseFor(reason, aside);
  return blocked(reason, "Compare it with Horizon, then run this with --resume.");
}

const withPause = (state, reason, aside) => ({ ...state, paused: { at: new Date().toISOString(), reason, aside } });
const pauseFor = (reason, aside) => changeState((state) => withPause(state, reason, aside));

// ---- The clone ----

const gitOptions = [
  "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "maintenance.auto=false", "-c", "gc.auto=0",
  "-c", "credential.interactive=false", "-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=30",
];

const tryGit = (config, args) => run("git", [...gitOptions, ...args], { cwd: config.clone, limit: LIMITS.command });

/** Runs a Git command that talks to GitHub, with the SSH key the clone is set up to use, if any. */
async function remoteGit(config, args) {
  const ssh = (await tryGit(config, ["config", "--get", "core.sshCommand"])).out || "ssh";
  const env = { ...childEnv, GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? `${ssh} -o BatchMode=yes -o ConnectTimeout=20` };
  return run("git", [...gitOptions, ...args], { cwd: config.clone, limit: LIMITS.network, env });
}

async function git(config, ...args) {
  const result = await tryGit(config, args);
  if (!result.ok) throw blocked(`git ${args[0]} failed in ${config.clone}.`);
  return result.out;
}

/** Refuses a clone that is anything but an unedited main of the expected repository. Returns its commit. */
async function checkClone(config) {
  const refuse = (why) => blocked(`The clone ${config.clone} ${why}. Nothing in it was changed.`);
  const [top, own, common] = (await git(config, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir")).split("\n");
  if (realpathSync(top) !== config.clone) throw refuse("is a folder inside another repository");
  if (realpathSync(own) !== realpathSync(common)) throw refuse("is a linked worktree");
  if ((await tryGit(config, ["config", "--get-all", "remote.origin.url"])).out !== config.repository) throw refuse("does not come from the expected repository");
  if ((await tryGit(config, ["symbolic-ref", "--quiet", "HEAD"])).out !== "refs/heads/main") throw refuse("is not on main");
  if (await git(config, "status", "--porcelain", "--untracked-files=all")) throw refuse("has edits or new files");
  // Git reports no edits in files marked this way.
  if (/^(?!H )/m.test(await git(config, "ls-files", "-v"))) throw refuse("has files whose edits are hidden from Git");
  return git(config, "rev-parse", "HEAD");
}

async function isAncestor(config, older, newer) {
  const { code, timedOut } = await tryGit(config, ["merge-base", "--is-ancestor", older, newer]);
  if (timedOut || (code !== 0 && code !== 1)) throw failed(`Git could not compare the versions in ${config.clone}.`);
  return code === 0;
}

/** Brings the clone to GitHub's main, only ever forward. Returns the commit. */
async function advance(config) {
  const local = await checkClone(config);
  try {
    // By address and to a ref of its own: origin/main moves only after the checks below.
    const fetched = await remoteGit(config, [
      "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", "--refmap=", config.repository, `+refs/heads/main:${INCOMING}`,
    ]);
    if (!fetched.ok) throw failed(`GitHub could not be ${fetched.timedOut ? "reached in time" : "read"}.`);
    const incoming = await git(config, "rev-parse", "--verify", `${INCOMING}^{commit}`);
    const trusted = await git(config, "rev-parse", "--verify", `${TRACKING}^{commit}`);
    if (!(await isAncestor(config, trusted, incoming))) throw blocked("main on GitHub was rewritten: it no longer contains the last version seen here. Nothing was installed.");
    if (!(await isAncestor(config, local, incoming))) throw blocked(`The clone ${config.clone} has commits that are not on GitHub's main. Nothing in it was changed.`);
    await git(config, "update-ref", TRACKING, incoming, trusted);
    const merged = await run("git", [...gitOptions, "merge", "--quiet", "--ff-only", incoming], { cwd: config.clone, limit: LIMITS.command, finish: true });
    if (!merged.ok) throw blocked(`The clone ${config.clone} could not be brought to ${short(incoming)}.`);
    const now = await checkClone(config);
    if (now !== incoming || (await git(config, "rev-parse", TRACKING)) !== incoming) throw blocked(`The clone ${config.clone} did not reach ${short(incoming)}.`);
    return incoming;
  } finally {
    if (!stopSignal) await tryGit(config, ["update-ref", "-d", INCOMING]);
  }
}

// ---- Installing ----

/** The backups made on request. The installer makes one just before it stops Horizon. */
const requestedBackups = async (config) => (await readdir(join(config.dataDir, "backups")).catch(() => [])).filter((name) => name.includes("manual"));

/** Runs the clone's installer, and returns what happened as an outcome and a message. */
async function install(config, horizon, commit) {
  const earlier = { build: await installedBuild(horizon.program), state: await readInstallerState(horizon), backups: await requestedBackups(config) };
  const { reviewed = "" } = await readState();
  // No await between this and the start: a stop request would not reach the installer.
  if (stopSignal) throw failed(`Stopped by ${stopSignal}.`);
  const { ok } = await run(process.execPath, [join(config.clone, "scripts/update-installed.mjs")], {
    cwd: config.clone,
    evenIfStopped: true,
    // The installer looks for data set aside again once it has its lock.
    env: { ...process.env, HORIZON_UPDATE_LABEL: config.loginItem, HORIZON_UPDATE_COMPARED: reviewed },
  });
  const raw = await readInstallerState(horizon);
  const state = parseInstallerState(raw);
  const details = `For details, run: node ${join(config.clone, "scripts/update-installed.mjs")}`;
  if (state && state.status !== "failed") throw blocked('The update was cut off or could not go back. See "After an update that failed" in the README.', details);
  await checkSetAside(state);
  if (state && raw !== earlier.state) {
    throw blocked(`The update to ${short(state.commit)} failed, and the earlier Horizon is running again with its current data. A newer version is tried when it is merged.`);
  }
  if (!ok && stopSignal) throw failed(`Stopped by ${stopSignal}. Horizon was not replaced.`);
  if (!ok && (await requestedBackups(config)).some((name) => !earlier.backups.includes(name))) {
    // Trying again would interrupt Horizon at every check.
    const reason = "The last update stopped after its backup, before replacing Horizon. Horizon may not stop, or its database may be damaged. A backup you made yourself during a failed build looks the same.";
    await pauseFor(reason);
    throw blocked(reason, "Check Horizon, then run this with --resume.", details);
  }
  if (!ok && state) throw failed(`Not updated. The update to ${short(state.commit)} failed earlier, and no newer version could be installed.`, details);
  if (!ok) throw failed("The update could not be prepared. Horizon was left as it was.", details);
  const installed = await installedBuild(horizon.program);
  return installed === earlier.build
    ? ["current", `Horizon is up to date. It is built from ${installed}, and main is ${short(commit)}.`]
    : ["updated", `Horizon was updated from ${earlier.build} to ${installed}.`];
}

/** Says when the merged copy of this script differs from the one that is running. */
async function newerScript(config) {
  const merged = join(config.clone, "scripts/update-host.mjs");
  if (!existsSync(merged) || (await readFile(merged)).equals(await readFile(import.meta.filename))) return "";
  return "\nThe merged update-host.mjs differs from this copy. The README says how to replace it.";
}

// ---- Commands ----

let checking = false;

async function preflight() {
  const config = await readConfig();
  for (const [tool, arg] of [["git", "--version"], ["go", "version"], ["npm", "--version"]]) {
    if (!(await run(tool, [arg], { limit: LIMITS.command })).ok) throw blocked(`${tool} does not work. Check the PATH in the login item.`);
  }
  const horizon = await readLoginItem(config);
  await checkEarlierUpdate(horizon);
  await checkRunning(config);
  return { config, horizon };
}

const pausedMessage = ({ paused }) => `Updates are paused since ${paused.at}. ${paused.reason}`;

async function updateHost() {
  const state = await readState();
  if (state.paused) return ["paused", pausedMessage(state)];
  const { config, horizon } = await preflight();
  const commit = await advance(config);
  // A pause asked for during the download still counts.
  const now = await readState();
  if (now.paused) return ["paused", pausedMessage(now)];
  // So does an update by hand that ended during it.
  await checkEarlierUpdate(horizon);
  const [outcome, message] = await install(config, horizon, commit);
  return [outcome, message + (await newerScript(config))];
}

async function check() {
  const state = await readState();
  if (state.paused) say(pausedMessage(state));
  if (isLocked(FILES.lock)) throw failed("Another check is running.");
  const { config, horizon } = await preflight();
  const local = await checkClone(config);
  const remote = await remoteGit(config, ["ls-remote", "--exit-code", config.repository, "refs/heads/main"]);
  if (!remote.ok) throw failed(`GitHub could not be ${remote.timedOut ? "reached in time" : "read"}.`);
  const commit = remote.out.split(/\s/)[0];
  say("Horizon is running, and the clone is ready.");
  say(`Horizon is built from ${await installedBuild(horizon.program)}.`);
  say(commit === local
    ? `The clone is at GitHub's main, ${short(commit)}.`
    : `GitHub's main is at ${short(commit)}, and the clone at ${short(local)}. The next check brings it up to date.`);
  const note = await newerScript(config);
  if (note) say(note.trim());
}

const OWN_PAUSE = "You paused them.";

async function pause() {
  // Never replaces the reason of a pause that needs the owner.
  await changeState((state) => (state.paused ? null : withPause(state, OWN_PAUSE)));
  const end = Date.now() + LIMITS.pause;
  const config = await readConfig().catch(() => null);
  const horizon = config && (await readLoginItem(config).catch(() => null));
  const busy = () => isLocked(FILES.lock) || (horizon && isLocked(horizon.lockFile));
  if (busy()) say("Waiting for a running update to finish");
  while (busy()) {
    if (stopSignal) throw failed("Updates are paused, but one is still running.");
    if (Date.now() > end) throw blocked("Updates are paused, but one is still running after 15 minutes.");
    await sleep(500);
  }
  say("Updates are paused, and none is running.");
  // Read again: the update waited for may have stopped updates itself.
  const { reason } = (await readState()).paused;
  if (reason !== OWN_PAUSE) say(`They also wait for you: ${reason}`);
}

async function resume() {
  const held = tryLock(FILES.lock);
  if (!held) throw failed("Another check is running. Try again when it has finished.");
  try {
    let ended;
    await changeState(({ paused, ...state }) => {
      ended = paused;
      if (!paused) return null;
      // Only what the pause named has been looked at.
      return paused.aside ? { ...state, reviewed: paused.aside } : state;
    });
    if (!ended) return say("Updates were not paused.");
    say(`This ends the pause of ${ended.at}. ${ended.reason}`);
    say("Updates continue at the next check.");
  } finally {
    held.close();
  }
}

async function scheduled() {
  const held = tryLock(FILES.lock);
  if (!held) throw failed("Another check is running.");
  try {
    let result;
    try {
      result = await updateHost();
    } catch (error) {
      result = [error instanceof Stop ? error.outcome : "failed", error.message];
      process.exitCode = 1;
    }
    say(`${result[0]}: ${result[1]}`);
    await record(...result);
  } finally {
    held.close();
  }
}

const [option, ...rest] = process.argv.slice(2);
const command = { undefined: scheduled, "--check": check, "--pause": pause, "--resume": resume }[option];
checking = option === "--check";
try {
  if (!command || rest.length) throw new Error(usage);
  await command();
} catch (error) {
  // The login item keeps this stream, for what could not reach the log.
  console.error(error.message);
  process.exitCode = 1;
}
