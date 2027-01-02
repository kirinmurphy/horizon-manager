// A disposable installed Horizon for the tests of the update scripts: a real
// program with its own home folder, data directory, made-up tasks, login item
// name and port.
//
// Small stand-ins replace launchctl, plutil and npm, so this also runs on Linux.
import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

export const REPO = join(import.meta.dirname, "..");
const SCRIPTS = ["scripts/update-installed.mjs", "scripts/program-sources.mjs", "scripts/update-host.mjs"];
export const TASKS = ["Feed the quokka", "Polish the wombat"];
export const LATE_TASK = "Call the numbat";
export const REAL_LAUNCHD = process.platform === "darwin" && process.env.HORIZON_TEST_REAL_LAUNCHD === "1";

export const base = realpathSync(mkdtempSync(join(tmpdir(), "horizon-update-test-")));
export const template = join(base, "template");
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

export function command(cwd, name, ...args) {
  const result = spawnSync(name, args, { cwd, encoding: "utf8", env: { ...process.env, ...goEnv, ...gitEnv } });
  assert.equal(result.status, 0, `${name} ${args.join(" ")}: ${result.error ?? result.stderr}`);
  return result.stdout.trim();
}

export async function until(what, probe, ms = 30_000) {
  for (const end = Date.now() + ms; ; await sleep(25)) {
    const value = await probe();
    if (value) return value;
    // After the probe, because another test can block this process past the end.
    if (Date.now() >= end) throw new Error(`gave up waiting until ${what}`);
  }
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
    if (flag("hold-start") !== null) {
      const parent = process.ppid;
      fs.writeFileSync(join(home, "held-start"), "");
      while (flag("hold-start") !== null) {
        // An update that was killed must not start Horizon later.
        if (process.ppid !== parent) process.exit(1);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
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
[ "$1" = --version ] && { echo 0.0.0; exit 0; }
[ -e "$STAND_IN/flags/fail-build" ] && { echo "made-up build error"; exit 1; }
if [ -e "$STAND_IN/flags/hold-build" ]; then
  : >"$STAND_IN/held-build"
  while [ -e "$STAND_IN/flags/hold-build" ]; do sleep 0.1; done
fi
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

export class Installed {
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

  /**
   * Asks Horizon from a process of its own. Horizon drops a connection that sends
   * nothing for 10 seconds, and other tests can block this process for longer.
   */
  async ask(path, body) {
    const post = body ? ["--header", "Content-Type: application/json", "--data", JSON.stringify(body)] : [];
    return (await promisify(execFile)("curl", ["--silent", "--show-error", "--fail", ...post, this.url + path])).stdout;
  }

  healthy = () => until("Horizon answers", () => this.ask("/api/health").then(() => true, () => false));
  adding = (text) => ({ id: randomUUID(), type: "create", text, home: { kind: "eventually" } });

  act = (action) => this.ask("/api/actions", action);

  async tasks() {
    return [...(await this.ask("/api/export")).matchAll(/"[Tt]ext":\s*"([^"]+)"/g)].map((m) => m[1]).sort();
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

  /** Commits a change on the main of a checkout. */
  commitVersion(version, checkout) {
    for (const change of versions[version]) change(checkout);
    command(checkout, "git", "commit", "--quiet", "--all", "--message", version);
  }

  /** Merges a change: commits it on main, which origin/main then matches. */
  merge(version) {
    this.commitVersion(version, this.clone);
    this.git("update-ref", "refs/remotes/origin/main", "HEAD");
    return this.commit();
  }

  script = () => join(this.clone, "scripts/update-installed.mjs");

  spawnUpdate(...args) {
    const child = spawn(process.execPath, [this.script(), ...args], { cwd: this.home, env: this.env, stdio: ["ignore", "pipe", "pipe"] });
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

  /**
   * Starts an update, and returns once it waits at "build", before anything is
   * replaced, or at "start", where the swap starts the new program. It stays there
   * until `release`, so a test can act during it even when this process is blocked
   * for seconds by another test. At "start" the script waits up to 45 seconds.
   */
  async spawnHeldUpdate(step) {
    this.flag(`hold-${step}`);
    const update = this.spawnUpdate();
    const held = join(this.standIn, `held-${step}`);
    await until(`the update is held at its ${step}`, () => existsSync(held), 60_000);
    const release = () => {
      this.unflag(`hold-${step}`);
      rmSync(held);
    };
    return { ...update, release };
  }

  update(...args) {
    return this.spawnUpdate(...args).ended;
  }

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

/**
 * Returns a function that defines a test with its own installed Horizon. Test
 * files run at the same time, so each brings its own ports, one for each test
 * that may run at once. HORIZON_TEST_PORTS gives others, such as 8811,8812, to
 * run parts of one file side by side. Set it for one file, never for check.sh.
 */
export function scenarios(ownPorts, Kind = Installed) {
  const freePorts = process.env.HORIZON_TEST_PORTS?.split(",").map(Number) ?? ownPorts;
  const waiting = [];
  const takePort = () => (freePorts.length ? Promise.resolve(freePorts.pop()) : new Promise((resolve) => waiting.push(resolve)));
  const givePort = (port) => (waiting.length ? waiting.shift()(port) : freePorts.push(port));
  return function scenario(name, options, body) {
    if (typeof options === "function") return scenario(name, {}, options);
    test(name, { skip: options.skip }, async () => {
      const port = await takePort();
      const horizon = new Kind(port, options);
      try {
        if (!options.stopped) await horizon.start();
        await body(horizon);
      } finally {
        await horizon.destroy();
        givePort(port);
      }
    });
  };
}

/** Fails unless `body` leaves the process, program and backups as they were. */
export async function untouched(horizon, body) {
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
  for (const file of SCRIPTS) {
    cpSync(join(REPO, file), join(template, file));
    command(template, "git", "add", file);
  }
  command(template, "git", "commit", "--quiet", "--allow-empty", "--message", "Script under test");
  command(template, "git", "update-ref", "refs/remotes/origin/main", "HEAD");
  writeFileSync(join(template, "web/dist/index.html"), "<!doctype html>");
  command(template, "go", "build", "-trimpath", "-o", installedProgram, "./cmd/horizon");
}, { timeout: 240_000 });

after(() => rmSync(base, { recursive: true, force: true }));
