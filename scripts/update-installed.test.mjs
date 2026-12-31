// Tests update-installed.mjs against real Horizon programs, each with its own
// home folder, data directory, made-up tasks, login item name and port.
//
// Small stand-ins replace launchctl, plutil and npm, so this also runs on Linux.
// On a Mac, HORIZON_TEST_REAL_LAUNCHD=1 adds two runs against the real ones.
import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const REPO = join(import.meta.dirname, "..");
const SCRIPT = "scripts/update-installed.mjs";
const TASKS = ["Feed the quokka", "Polish the wombat"];
const LATE_TASK = "Call the numbat";
const REAL_LAUNCHD = process.platform === "darwin" && process.env.HORIZON_TEST_REAL_LAUNCHD === "1";

const base = realpathSync(mkdtempSync(join(tmpdir(), "horizon-update-test-")));
const template = join(base, "template");
const standIns = join(base, "bin");
const installedProgram = join(base, "installed");

// Read before HOME changes, so that every build shares the machine's caches.
const goEnv = JSON.parse(spawnSync("go", ["env", "-json", "GOCACHE", "GOMODCACHE", "GOPATH"], { cwd: REPO, encoding: "utf8" }).stdout);
const npmCache = spawnSync("npm", ["config", "get", "cache"], { encoding: "utf8" }).stdout.trim();
// Fixed dates give the same change the same commit in every clone.
const gitEnv = {
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com", GIT_AUTHOR_DATE: "2027-01-01T00:00:00Z",
  GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com", GIT_COMMITTER_DATE: "2027-01-01T00:00:00Z",
};

function command(cwd, name, ...args) {
  const result = spawnSync(name, args, { cwd, encoding: "utf8", env: { ...process.env, ...goEnv, ...gitEnv } });
  assert.equal(result.status, 0, `${name} ${args.join(" ")}: ${result.error ?? result.stderr}`);
  return result.stdout.trim();
}

async function until(what, probe, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) {
    const value = await probe();
    if (value) return value;
  }
  throw new Error(`gave up waiting until ${what}`);
}

// ---- Stand-ins ----

// Behaves as launchd was measured to: bootout returns before the process has
// ended, bootstrap fails with error 5 until it has, and a crash is restarted.
// A file in $STAND_IN/flags changes that for one test.
const LAUNCHCTL = `#!${process.execPath}
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const { join } = require("node:path");
const home = process.env.STAND_IN;
const statusFile = join(home, "status.json");
const flag = (name) => { try { return fs.readFileSync(join(home, "flags", name), "utf8"); } catch { return null; } };
const status = () => { try { return JSON.parse(fs.readFileSync(statusFile, "utf8")); } catch { return null; } };
const save = (value) => { fs.writeFileSync(statusFile + ".new", JSON.stringify(value)); fs.renameSync(statusFile + ".new", statusFile); };
const fail = (code, text) => { console.error(text); process.exit(code); };
const [action, target, plist] = process.argv.slice(2);
fs.appendFileSync(join(home, "calls"), action + "\\n");

async function main() {
  if (action === "print") {
    // Every other answer, from the first, is an error that says nothing about Horizon.
    if (flag("flaky-print") !== null) {
      const odd = flag("flaky-print") !== "odd";
      fs.writeFileSync(join(home, "flags", "flaky-print"), odd ? "odd" : "even");
      if (odd) fail(1, "made-up launchctl error");
    }
    const now = status();
    if (!now) fail(113, 'Bad request.\\nCould not find service "' + target + '" in domain for user gui');
    console.log("\\tstate = running\\n\\truns = " + now.runs + (now.pid ? "\\n\\tpid = " + now.pid : ""));
  } else if (action === "bootstrap") {
    if (status()) fail(5, "Bootstrap failed: 5: Input/output error");
    if (flag("refuse-bootstrap") !== null) fail(5, "Bootstrap failed: 5: Input/output error");
    save({ pid: null, runs: 0 });
    spawn(process.execPath, [__filename, "supervise", target, plist], { detached: true, stdio: "ignore" }).unref();
  } else if (action === "bootout") {
    const now = status();
    if (!now) fail(3, "Boot-out failed: 3: No such process");
    if (flag("never-stop") !== null) return;
    const late = flag("add-before-stop");
    if (late) {
      const { url, body } = JSON.parse(late);
      await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      fs.rmSync(join(home, "flags", "add-before-stop"));
    }
    fs.writeFileSync(join(home, "stop"), "");
  } else if (action === "supervise") {
    const item = JSON.parse(fs.readFileSync(plist, "utf8"));
    const [program, ...args] = item.ProgramArguments;
    fs.rmSync(join(home, "stop"), { force: true });
    let child = null;
    let runs = 0;
    const log = fs.openSync(join(home, "horizon.log"), "a");
    const start = () => {
      child = spawn(program, args, { env: { ...process.env, ...item.EnvironmentVariables }, stdio: ["ignore", log, log] });
      save({ pid: child.pid, runs: ++runs });
      child.on("exit", (code) => {
        child = null;
        save({ pid: null, runs });
        if (code !== 0) setTimeout(() => { if (!fs.existsSync(join(home, "stop"))) start(); }, 400);
      });
    };
    start();
    let asked = 0;
    setInterval(() => {
      if (!fs.existsSync(join(home, "stop"))) return;
      if (child && !asked) { asked = Date.now(); child.kill("SIGTERM"); }
      if (child && Date.now() - asked > 5000) child.kill("SIGKILL");
      if (child) return;
      const leave = flag("leave-helper");
      if (leave) fs.writeFileSync(leave, "");
      const unreadable = flag("make-unreadable");
      if (unreadable) fs.chmodSync(unreadable, 0);
      fs.rmSync(statusFile);
      process.exit();
    }, 20);
  }
}
main();
`;

const PLUTIL = `#!/bin/sh
for file; do :; done
cat "$file"
`;

const NPM = `#!/bin/sh
[ -e "$STAND_IN/flags/fail-build" ] && { echo "made-up build error"; exit 1; }
[ "$1" = ci ] && exit 0
mkdir -p dist && echo '<!doctype html><title>Horizon</title>' >dist/index.html
`;

// ---- New versions of Horizon ----

const edit = (path, from, to) => (clone) => {
  const file = join(clone, path);
  const text = readFileSync(file, "utf8");
  assert.ok(text.includes(from), `${path} no longer contains ${JSON.stringify(from)}`);
  writeFileSync(file, text.replace(from, () => to));
};
const MAIN = "cmd/horizon/main.go";
const OPEN = "\ts, err := store.Open(";
const afterOpening = (code) => edit(MAIN, "\tdefer s.Close()\n", `\tdefer s.Close()\n${code}\n`);
const beforeOpening = (code) => edit(MAIN, OPEN, `${code}\n${OPEN}`);
const withSQL = edit(MAIN, 'import (\n', 'import (\n\t"database/sql"\n');
const changeData = (statements) => `	if raw, err := sql.Open("sqlite", filepath.Join(*dir, "planner.db")); err == nil {
		_, _ = raw.Exec("${statements}")
		_ = raw.Close()
	}`;
const deleteTasks = changeData("DELETE FROM links; DELETE FROM tasks");
const refuseToServe = '	if *port != "" {\n		return errors.New("made-up failure")\n	}';

const versions = {
  works: [(clone) => appendFileSync(join(clone, MAIN), "\n// A newer version.\n")],
  wontStart: [beforeOpening(refuseToServe)],
  upgradesThenFails: [
    edit("internal/store/schema.go", "\n`}}\n", "\n`}, {sql: `CREATE TABLE later (id TEXT)`}}\n"),
    afterOpening(refuseToServe),
  ],
  deletesTasks: [withSQL, beforeOpening(deleteTasks)],
  deletesTasksThenFails: [withSQL, beforeOpening(`${deleteTasks}\n${refuseToServe}`)],
  deletesHistory: [withSQL, beforeOpening(changeData("DELETE FROM events"))],
  renamesTableThenFails: [withSQL, beforeOpening(`${changeData("ALTER TABLE meta RENAME TO moved")}\n${refuseToServe}`)],
  damagesDatabase: [beforeOpening('	_ = os.WriteFile(filepath.Join(*dir, "planner.db"), []byte(strings.Repeat("damaged ", 4096)), 0o600)')],
  onlyDocsAndTests: [(clone) => {
    appendFileSync(join(clone, "README.md"), "\nMore.\n");
    appendFileSync(join(clone, "internal/store/links_test.go"), "\n// More.\n");
    appendFileSync(join(clone, "web/src/labels.test.ts"), "\n// More.\n");
    appendFileSync(join(clone, "web/e2e/now.spec.ts"), "\n// More.\n");
  }],
};

// ---- One installed Horizon ----

const freePorts = [8796, 8797, 8798, 8799];
const waiting = [];
const takePort = () => (freePorts.length ? Promise.resolve(freePorts.pop()) : new Promise((resolve) => waiting.push(resolve)));
const givePort = (port) => (waiting.length ? waiting.shift()(port) : freePorts.push(port));

class Installed {
  constructor(port, { settings = "options", real = false } = {}) {
    this.port = port;
    this.url = `http://127.0.0.1:${port}`;
    this.real = real;
    this.home = mkdtempSync(join(base, "home-"));
    this.clone = join(this.home, "checkout");
    this.data = settings === "defaults"
      ? join(this.home, process.platform === "darwin" ? "Library/Application Support/Horizon" : ".config/Horizon")
      : join(this.home, "planner data");
    this.label = `test.horizon-update.${randomUUID()}`;
    assert.notEqual(this.label, "local.horizon");
    this.programs = join(this.home, "programs");
    this.program = join(this.programs, "horizon");
    this.plist = join(this.home, "Library/LaunchAgents", `${this.label}.plist`);
    this.standIn = join(this.home, "stand-in");
    for (const folder of [this.programs, join(this.home, "Library/LaunchAgents"), join(this.standIn, "flags")]) mkdirSync(folder, { recursive: true });
    cpSync(template, this.clone, { recursive: true });
    // A link, because macOS scans every new copy of a program. The script never writes into the file.
    linkSync(installedProgram, this.program);
    const { args, env } = {
      options: { args: ["--port", String(port), `--data-dir=${this.data}`], env: {} },
      environment: { args: [], env: { HORIZON_V1_PORT: String(port), HORIZON_V1_DATA_DIR: this.data } },
      // The port is still given: the default one serves the owner's real tasks.
      defaults: { args: [`-port=${port}`], env: {} },
    }[settings];
    const item = { Label: this.label, ProgramArguments: [this.program, "serve", ...args], EnvironmentVariables: env, RunAtLoad: true, KeepAlive: { SuccessfulExit: false } };
    writeFileSync(this.plist, JSON.stringify(item));
    if (real) command(this.home, "plutil", "-convert", "xml1", this.plist);
    this.env = {
      ...process.env, ...goEnv, HOME: this.home, TMPDIR: this.home, npm_config_cache: npmCache,
      HORIZON_UPDATE_LABEL: this.label, STAND_IN: this.standIn,
      XDG_CONFIG_HOME: join(this.home, ".config"),
      PATH: real ? process.env.PATH : standIns + delimiter + process.env.PATH,
    };
  }

  launchctl(action) {
    const domain = `gui/${process.getuid()}`;
    const args = action === "bootstrap" ? [domain, this.plist] : [`${domain}/${this.label}`];
    return spawnSync("launchctl", [action, ...args], { env: this.env, encoding: "utf8" });
  }

  async start() {
    assert.equal(this.launchctl("bootstrap").status, 0);
    await this.healthy();
    for (const text of TASKS) await this.act(this.adding(text));
  }

  async stop() {
    this.launchctl("bootout");
    await until("Horizon stops", () => this.launchctl("print").status !== 0, 15_000);
  }

  healthy = () => until("Horizon answers", () => fetch(`${this.url}/api/health`).then((r) => r.ok, () => false));
  adding = (text) => ({ id: randomUUID(), type: "create", text, home: { kind: "eventually" } });

  async act(action) {
    const response = await fetch(`${this.url}/api/actions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action) });
    assert.equal(response.status, 200, await response.text());
  }

  async tasks() {
    const response = await fetch(`${this.url}/api/export`);
    return [...(await response.text()).matchAll(/"[Tt]ext":\s*"([^"]+)"/g)].map((m) => m[1]).sort();
  }

  pid = () => Number(/pid = (\d+)/.exec(this.launchctl("print").stdout)?.[1]);
  flag = (name, content = "") => writeFileSync(join(this.standIn, "flags", name), content);
  unflag = (name) => rmSync(join(this.standIn, "flags", name));
  git = (...args) => command(this.clone, "git", ...args);
  commit = () => this.git("rev-parse", "HEAD");
  runningCommit = () => /vcs\.revision=(\w+)/.exec(command(this.home, "go", "version", "-m", this.program))[1];
  backups = () => readdirSync(join(this.data, "backups")).filter((name) => name.includes("manual"));
  copies = (kind) => readdirSync(this.data).filter((name) => name.startsWith(`${kind}-update-`));
  state = () => (existsSync(`${this.program}.update-state.json`) ? JSON.parse(readFileSync(`${this.program}.update-state.json`, "utf8")) : null);

  editLoginItem(change) {
    const item = JSON.parse(readFileSync(this.plist, "utf8"));
    change(item);
    writeFileSync(this.plist, JSON.stringify(item));
  }

  /** Merges a change: commits it on main, which origin/main then matches. */
  merge(version) {
    for (const change of versions[version]) change(this.clone);
    this.git("commit", "--quiet", "--all", "--message", version);
    this.git("update-ref", "refs/remotes/origin/main", "HEAD");
    return this.commit();
  }

  spawnUpdate(...args) {
    const child = spawn(process.execPath, [join(this.clone, SCRIPT), ...args], { cwd: this.home, env: this.env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    const ended = new Promise((resolve) => child.on("close", (code) => {
      for (const text of [...TASKS, LATE_TASK]) assert.ok(!output.includes(text), "the output repeats task text");
      // The closing commands show no more than this.
      resolve({ code, output, tail: output.trimEnd().split("\n").slice(-10).join("\n") });
    }));
    return { child, ended };
  }

  update = (...args) => this.spawnUpdate(...args).ended;

  async succeeds(...args) {
    const result = await this.update(...args);
    assert.equal(result.code, 0, result.output);
    return result;
  }

  async fails(expected, ...args) {
    const result = await this.update(...args);
    assert.equal(result.code, 1, result.output);
    assert.match(result.tail, expected);
    return result;
  }

  async restores() {
    assert.deepEqual(await this.tasks(), TASKS);
    assert.equal(this.runningCommit(), command(template, "git", "rev-parse", "HEAD"));
    assert.equal(this.state().status, "failed");
    assert.deepEqual(this.copies("before"), []);
  }

  async destroy() {
    for (const name of readdirSync(join(this.standIn, "flags"))) this.unflag(name);
    await this.stop();
    rmSync(this.home, { recursive: true, force: true });
  }
}

function scenario(name, options, body) {
  if (typeof options === "function") return scenario(name, {}, options);
  test(name, { skip: options.skip }, async () => {
    const port = await takePort();
    const horizon = new Installed(port, options);
    try {
      if (!options.stopped) await horizon.start();
      await body(horizon);
    } finally {
      await horizon.destroy();
      givePort(port);
    }
  });
}

/** Fails unless `body` leaves the process, program and backups as they were. */
async function untouched(horizon, body) {
  const facts = () => ({ pid: horizon.pid(), commit: horizon.runningCommit(), files: readdirSync(horizon.programs), data: readdirSync(horizon.data), backups: horizon.backups() });
  const earlier = facts();
  await body();
  const now = facts();
  // The lock file stays; it holds nothing.
  now.files = now.files.filter((file) => earlier.files.includes(file) || file !== "horizon.update-lock");
  assert.deepEqual(now, earlier);
}

before(() => {
  mkdirSync(standIns);
  for (const [name, text] of Object.entries({ launchctl: LAUNCHCTL, plutil: PLUTIL, npm: NPM })) {
    writeFileSync(join(standIns, name), text);
    chmodSync(join(standIns, name), 0o755);
  }
  command(base, "git", "clone", "--quiet", REPO, template);
  command(template, "git", "checkout", "--quiet", "-B", "main");
  for (const file of [SCRIPT, "scripts/program-sources.mjs"]) {
    cpSync(join(REPO, file), join(template, file));
    command(template, "git", "add", file);
  }
  command(template, "git", "commit", "--quiet", "--allow-empty", "--message", "Script under test");
  command(template, "git", "update-ref", "refs/remotes/origin/main", "HEAD");
  writeFileSync(join(template, "web/dist/index.html"), "<!doctype html>");
  command(template, "go", "build", "-trimpath", "-o", installedProgram, "./cmd/horizon");
}, { timeout: 240_000 });

after(() => rmSync(base, { recursive: true, force: true }));

describe("update-installed", { concurrency: 4, timeout: 600_000 }, () => {
  // First, because each waits out a 45-second limit while the others run beside it.
  scenario("keeps the old program when Horizon will not stop", async (horizon) => {
    const commit = horizon.merge("works");
    horizon.flag("never-stop");
    const pid = horizon.pid();
    await horizon.fails(/did not stop in time[\s\S]*running as before/);
    assert.equal(horizon.pid(), pid);
    assert.equal(horizon.state(), null);
    horizon.unflag("never-stop");
    await horizon.succeeds();
    assert.equal(horizon.runningCommit(), commit);
  });
  scenario("names every kept file when Horizon will not start again before anything was replaced", async (horizon) => {
    const commit = horizon.merge("works");
    const database = join(horizon.data, "planner.db");
    horizon.flag("make-unreadable", database);
    horizon.flag("refuse-bootstrap");
    const { tail } = await horizon.fails(/before anything was replaced[\s\S]*Horizon is not running/);
    // The copy never finished, so it must not be offered for recovery.
    assert.deepEqual(horizon.copies("before"), []);
    assert.ok(!tail.includes("before-update-"), tail);
    const { status, kept } = horizon.state();
    assert.equal(status, "in progress");
    const files = Object.values(kept).filter(existsSync);
    assert.equal(files.length, 2);
    for (const path of files) assert.ok(tail.includes(path), `${path} is not in:\n${tail}`);
    chmodSync(database, 0o600);
    horizon.unflag("make-unreadable");
    horizon.unflag("refuse-bootstrap");

    await horizon.fails(/was cut off/);
    await horizon.succeeds("--clear-interrupted");
    assert.equal(horizon.launchctl("bootstrap").status, 0);
    await horizon.healthy();
    await horizon.succeeds();
    assert.equal(horizon.runningCommit(), commit);
    assert.deepEqual(await horizon.tasks(), TASKS);
  });

  scenario("names every kept file when going back fails", async (horizon) => {
    horizon.merge("upgradesThenFails");
    const { ended } = horizon.spawnUpdate();
    await until("going back starts", () => horizon.state()?.goingBack, 60_000);
    horizon.flag("refuse-bootstrap");
    const { code, tail } = await ended;
    assert.equal(code, 1);
    assert.match(tail, /Going back failed too/);
    const kept = Object.values(horizon.state().kept);
    assert.equal(kept.length, 4);
    for (const path of kept) assert.ok(existsSync(path) && tail.includes(path), `${path} is not in:\n${tail}`);
    assert.ok(existsSync(join(horizon.data, "planner.db")));
    horizon.unflag("refuse-bootstrap");

    const refusal = await horizon.fails(/cut off while going back/);
    for (const path of kept) assert.ok(refusal.tail.includes(path));
    // As a forced stop while the database was being put back would leave.
    writeFileSync(join(horizon.data, "planner.db.returning"), "unfinished");
    await horizon.succeeds("--clear-interrupted");
    assert.ok(!existsSync(join(horizon.data, "planner.db.returning")));
    for (const path of kept.filter((path) => path.startsWith(horizon.data))) assert.ok(existsSync(path));
    assert.ok(readdirSync(horizon.programs).some((name) => name.startsWith("horizon.interrupted-")));
    assert.equal(horizon.launchctl("bootstrap").status, 0);
    await horizon.healthy();
    assert.deepEqual(await horizon.tasks(), TASKS);
    await horizon.fails(/failed before/);
  });
  for (const settings of ["options", "environment", "defaults"]) {
    scenario(`updates the copy whose port and data directory come from ${settings}`, { settings }, async (horizon) => {
      const commit = horizon.merge("works");
      const { tail } = await horizon.succeeds();
      assert.match(tail, /It has 2 tasks and 2 history entries\./);
      assert.equal(horizon.runningCommit(), commit);
      assert.deepEqual(await horizon.tasks(), TASKS);
      assert.equal(horizon.backups().length, 1);
      assert.deepEqual([...horizon.copies("before"), ...horizon.copies("failed")], []);
      assert.equal(horizon.state(), null);
      assert.deepEqual(readdirSync(horizon.programs).sort(), ["horizon", "horizon.previous", "horizon.update-lock"]);
      assert.deepEqual(readdirSync(horizon.home).filter((name) => name.startsWith("horizon-update-")), []);

      await untouched(horizon, async () => assert.match((await horizon.succeeds()).tail, /up to date/));
    });
  }

  scenario("does nothing when Horizon is not installed", async (horizon) => {
    horizon.merge("works");
    await untouched(horizon, async () => {
      const plist = readFileSync(horizon.plist);
      rmSync(horizon.plist);
      assert.match((await horizon.succeeds()).tail, /not installed/);
      writeFileSync(horizon.plist, plist);
    });
  });

  scenario("does nothing when only docs or tests changed, running or stopped", async (horizon) => {
    horizon.merge("onlyDocsAndTests");
    await untouched(horizon, async () => assert.match((await horizon.succeeds()).tail, /up to date/));
    await horizon.stop();
    assert.match((await horizon.succeeds()).tail, /up to date/);
    assert.notEqual(horizon.launchctl("print").status, 0);
  });

  scenario("refuses anything but merged code in the primary checkout", async (horizon) => {
    horizon.merge("works");
    await untouched(horizon, async () => {
      horizon.git("switch", "--quiet", "--create", "feature");
      await horizon.fails(/not on main/);
      horizon.git("switch", "--quiet", "main");

      appendFileSync(join(horizon.clone, "README.md"), "\nEdited.\n");
      await horizon.fails(/uncommitted edits/);
      horizon.git("commit", "--quiet", "--all", "--message", "Not merged");
      await horizon.fails(/differs from origin\/main/);
      horizon.git("update-ref", "refs/remotes/origin/main", "HEAD");

      const primary = horizon.clone;
      horizon.git("worktree", "add", "--quiet", "--force", join(horizon.home, "worktree"), "main");
      horizon.clone = join(horizon.home, "worktree");
      await horizon.fails(/this is a worktree/);
      horizon.clone = primary;
    });
  });

  scenario("does not take a failed launchctl call for an answer", async (horizon) => {
    const commit = horizon.merge("works");
    horizon.flag("flaky-print");
    await horizon.succeeds();
    horizon.unflag("flaky-print");
    assert.equal(horizon.runningCommit(), commit);
    assert.deepEqual(await horizon.tasks(), TASKS);
  });

  scenario("refuses while Horizon does not answer", async (horizon) => {
    horizon.merge("works");
    await horizon.stop();
    await horizon.fails(/not running from its login item/);
    assert.deepEqual(horizon.backups(), []);
    assert.notEqual(horizon.launchctl("print").status, 0);
  });

  scenario("refuses a login item that runs something other than Horizon", async (horizon) => {
    horizon.merge("works");
    const program = readFileSync(horizon.program);
    writeFileSync(`${horizon.program}.wrapper`, "#!/bin/sh\n", { mode: 0o755 });
    horizon.editLoginItem((item) => (item.ProgramArguments[0] = `${horizon.program}.wrapper`));
    await horizon.fails(/is not a Horizon program/);
    assert.equal(readFileSync(`${horizon.program}.wrapper`, "utf8"), "#!/bin/sh\n");
    assert.deepEqual(readFileSync(horizon.program), program);
  });

  scenario("refuses a login item it could not safely start Horizon from again", async (horizon) => {
    horizon.merge("works");
    const original = readFileSync(horizon.plist);
    const refusals = [
      [/full path first in ProgramArguments/, (item) => (item.ProgramArguments[0] = "horizon")],
      [/names one program in Program and another/, (item) => (item.Program = `${horizon.program}.other`)],
      [/would not start Horizon again/, (item) => { delete item.RunAtLoad; delete item.KeepAlive; }],
      // Never leave the port out here: the default one serves the owner's real tasks.
      [/does not give Horizon a fixed port/, (item) => item.ProgramArguments.push("--port=0")],
      [/data directory's full path/, (item) => item.ProgramArguments.push("--data-dir=planner data")],
    ];
    await untouched(horizon, async () => {
      for (const [expected, change] of refusals) {
        horizon.editLoginItem(change);
        await horizon.fails(expected);
        writeFileSync(horizon.plist, original);
      }
    });
  });

  scenario("refuses when the running Horizon keeps its data somewhere else", async (horizon) => {
    horizon.merge("works");
    const elsewhere = join(horizon.home, "elsewhere");
    mkdirSync(elsewhere);
    horizon.editLoginItem((item) => item.ProgramArguments.push(`--data-dir=${elsewhere}`));
    const facts = () => ({ pid: horizon.pid(), commit: horizon.runningCommit(), state: horizon.state(), copies: horizon.copies("before") });
    const earlier = facts();
    const { tail } = await horizon.fails(/The backup is not in .*elsewhere/);
    assert.match(tail, /Horizon was not restarted/);
    assert.deepEqual(facts(), earlier);
    assert.deepEqual(readdirSync(elsewhere), []);
    assert.deepEqual(await horizon.tasks(), TASKS);
  });

  scenario("leaves Horizon running when the build or the backup fails", async (horizon) => {
    horizon.merge("works");
    await untouched(horizon, async () => {
      horizon.flag("fail-build");
      const { tail } = await horizon.fails(/failed\.\nmade-up build error/);
      assert.match(tail, /Horizon was not restarted/);
      horizon.unflag("fail-build");

      chmodSync(join(horizon.data, "backups"), 0o500);
      await horizon.fails(/The backup failed/);
      chmodSync(join(horizon.data, "backups"), 0o700);
    });
    assert.equal(horizon.state(), null);
    await horizon.succeeds();
  });

  scenario("stops before the swap when asked to", async (horizon) => {
    horizon.merge("works");
    await untouched(horizon, async () => {
      const { child, ended } = horizon.spawnUpdate();
      child.stdout.once("data", () => child.kill("SIGTERM"));
      const { code, tail } = await ended;
      assert.equal(code, 1);
      assert.match(tail, /Stopped by SIGTERM/);
    });
    assert.deepEqual(readdirSync(horizon.home).filter((name) => name.startsWith("horizon-update-")), []);
  });

  scenario("names a folder it may not write to, with the error a sandbox gives", async (horizon) => {
    horizon.merge("works");
    await untouched(horizon, async () => {
      chmodSync(horizon.programs, 0o500);
      const { tail } = await horizon.fails(/cannot write to .* \((EACCES|EPERM)\)/);
      assert.ok(tail.includes(horizon.programs), tail);
      chmodSync(horizon.programs, 0o700);
      chmodSync(horizon.data, 0o500);
      await horizon.fails(/cannot write to .* \((EACCES|EPERM)\)/);
      chmodSync(horizon.data, 0o700);
    });
  });

  scenario("refuses while another update runs", async (horizon) => {
    horizon.merge("works");
    const first = horizon.spawnUpdate();
    await new Promise((resolve) => first.child.stdout.once("data", resolve));
    await horizon.fails(/another update is running/);
    await horizon.fails(/another update is running/, "--check");
    assert.equal((await first.ended).code, 0);
  });


  scenario("keeps the old program when a database helper file remains, and still remembers an earlier failure", async (horizon) => {
    horizon.merge("wontStart");
    await horizon.fails(/stopped by itself twice/);
    const failed = horizon.state();
    horizon.flag("leave-helper", join(horizon.data, "planner.db-wal"));
    await horizon.fails(/planner\.db-wal is still there[\s\S]*running as before/, "--retry");
    await horizon.restores();
    assert.deepEqual(horizon.state(), failed);
    await horizon.fails(/failed before/);
  });

  scenario("goes back when the new program will not start, and does not try it again by itself", async (horizon) => {
    horizon.merge("wontStart");
    const { tail } = await horizon.fails(/did not start/);
    assert.match(tail, /is running again, with 2 tasks/);
    assert.match(tail, /Its data is current/);
    await horizon.restores();
    assert.deepEqual(horizon.copies("failed"), []);

    await untouched(horizon, async () => {
      await horizon.fails(/failed before/);
      horizon.merge("onlyDocsAndTests");
      await horizon.fails(/failed before/);
    });
    await horizon.fails(/did not start/, "--retry");
    await horizon.restores();

    horizon.git("revert", "--no-edit", "HEAD~1");
    const commit = horizon.merge("works");
    await horizon.succeeds();
    assert.equal(horizon.runningCommit(), commit);
    assert.equal(horizon.state(), null);
  });

  scenario("puts the data back when the new program upgraded it and then failed", async (horizon) => {
    horizon.merge("upgradesThenFails");
    horizon.flag("add-before-stop", JSON.stringify({ url: `${horizon.url}/api/actions`, body: horizon.adding(LATE_TASK) }));
    const { tail } = await horizon.fails(/is running again, with 3 tasks/);
    assert.deepEqual(await horizon.tasks(), [LATE_TASK, ...TASKS].sort());
    assert.equal(horizon.state().status, "failed");
    assert.deepEqual(horizon.copies("before"), []);
    const [aside] = horizon.copies("failed");
    assert.ok(tail.includes(join(horizon.data, aside)), tail);
    assert.equal(statSync(join(horizon.data, aside)).mode & 0o777, 0o700);
    assert.equal(statSync(join(horizon.data, aside, "planner.db")).mode & 0o777, 0o600);
    const schemaOf = (path) => {
      const database = new DatabaseSync(path, { readOnly: true });
      try {
        return database.prepare("PRAGMA user_version").get().user_version;
      } finally {
        database.close();
      }
    };
    assert.equal(schemaOf(join(horizon.data, aside, "planner.db")), schemaOf(join(horizon.data, "planner.db")) + 1);
  });

  for (const [version, reason] of Object.entries({
    deletesTasks: /shows 0 tasks and 2 history entries/,
    deletesHistory: /shows 2 tasks and 0 history entries/,
    deletesTasksThenFails: /did not start/,
    renamesTableThenFails: /did not start/,
    damagesDatabase: /did not start/,
  })) {
    scenario(`puts the data back when the new program ${version}`, async (horizon) => {
      horizon.merge(version);
      const { tail } = await horizon.fails(reason);
      assert.match(tail, /is running again, with 2 tasks and 2 history entries/);
      await horizon.restores();
      assert.equal(horizon.copies("failed").length, 1);
    });
  }


  scenario("refuses after a forced stop during the swap, until cleared", async (horizon) => {
    const commit = horizon.merge("works");
    const { child, ended } = horizon.spawnUpdate();
    await until("the database is copied", () => horizon.copies("before").some((name) => !name.endsWith(".unfinished")), 60_000);
    child.kill("SIGKILL");
    await ended;
    const refusal = await horizon.fails(/was cut off/);
    const kept = Object.values(horizon.state().kept).filter(existsSync);
    assert.equal(kept.length, 3);
    for (const path of kept) assert.ok(refusal.tail.includes(path));

    // As a forced stop during the copy would leave.
    mkdirSync(`${horizon.state().kept.before}.unfinished`);
    await horizon.succeeds("--clear-interrupted");
    assert.equal(horizon.copies("before").length, 1);
    assert.equal(horizon.state(), null);
    if (horizon.launchctl("print").status !== 0) assert.equal(horizon.launchctl("bootstrap").status, 0);
    await horizon.healthy();
    await horizon.succeeds();
    assert.equal(horizon.runningCommit(), commit);
    assert.deepEqual(await horizon.tasks(), TASKS);
  });

  scenario("finishes the swap despite stop requests and a closed output", async (horizon) => {
    const commit = horizon.merge("works");
    const { child, ended } = horizon.spawnUpdate();
    await until("the swap starts", () => horizon.state(), 60_000);
    child.stdout.destroy();
    child.stderr.destroy();
    for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) child.kill(signal);
    assert.equal((await ended).code, 0);
    assert.equal(horizon.runningCommit(), commit);
    assert.deepEqual(await horizon.tasks(), TASKS);
  });

  scenario("reports a waiting update with --check, and changes nothing", async (horizon) => {
    horizon.merge("works");
    await untouched(horizon, async () => {
      const { tail } = await horizon.succeeds("--check");
      assert.match(tail, /An update is waiting/);
      assert.match(tail, /2 tasks and 2 history entries/);
    });
    assert.deepEqual(readdirSync(horizon.programs), ["horizon"]);
  });

  scenario("updates through the real launchctl", { real: true, skip: !REAL_LAUNCHD }, async (horizon) => {
    const commit = horizon.merge("works");
    await horizon.succeeds();
    assert.equal(horizon.runningCommit(), commit);
    assert.deepEqual(await horizon.tasks(), TASKS);
  });

  scenario("goes back through the real launchctl", { real: true, skip: !REAL_LAUNCHD }, async (horizon) => {
    horizon.merge("upgradesThenFails");
    await horizon.fails(/stopped by itself twice[\s\S]*is running again, with 2 tasks/);
    await horizon.restores();
  });
});
