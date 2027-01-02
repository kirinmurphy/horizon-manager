// Tests update-host.mjs as an always-on Mac runs it: from its own folder, against
// a clone of a repository on this disk that stands in for GitHub. On a Mac,
// HORIZON_TEST_REAL_LAUNCHD=1 adds a run by a real, throwaway login item.
import assert from "node:assert/strict";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { describe } from "node:test";
import { Installed, LATE_TASK, REAL_LAUNCHD, REPO, TASKS, command, scenarios, template, until, untouched } from "./installed-horizon.fixture.mjs";

const HOST_NAME = "my-mac.example-tailnet.ts.net";
const SECRET = "made-up-secret-in-the-environment";

class Host extends Installed {
  constructor(port, options) {
    super(port, options);
    this.github = join(this.home, "github.git");
    this.laptop = join(this.home, "laptop");
    this.folder = join(this.home, "updater");
    mkdirSync(this.folder, { mode: 0o700 });
    command(this.home, "git", "clone", "--quiet", "--bare", template, this.github);
    command(this.home, "git", "clone", "--quiet", this.github, this.laptop);
    this.git("remote", "set-url", "origin", this.github);
    cpSync(join(REPO, "scripts/update-host.mjs"), join(this.folder, "update-host.mjs"));
    this.config = { repository: this.github, clone: this.clone, loginItem: this.label, port: String(port), dataDir: this.data, hosts: HOST_NAME };
    this.configure({});
    this.setHosts(HOST_NAME);
    this.env.MADE_UP_TOKEN = SECRET;
  }

  script = () => join(this.folder, "update-host.mjs");
  configure = (changes) => writeFileSync(join(this.folder, "config.json"), JSON.stringify({ ...this.config, ...changes }));
  log = () => (existsSync(join(this.folder, "update.log")) ? readFileSync(join(this.folder, "update.log"), "utf8").trimEnd().split("\n") : []);
  paused = () => (existsSync(join(this.folder, "state.json")) ? JSON.parse(readFileSync(join(this.folder, "state.json"), "utf8")).paused : undefined);
  tracking = () => this.git("rev-parse", "refs/remotes/origin/main");

  setHosts(hosts) {
    if (this.real) command(this.home, "plutil", "-replace", "EnvironmentVariables", "-json", JSON.stringify({ HORIZON_V1_HOSTS: hosts }), this.plist);
    else this.editLoginItem((item) => (item.EnvironmentVariables = { HORIZON_V1_HOSTS: hosts }));
  }

  /** Reaches GitHub through a stand-in for ssh, which runs GitHub's side on this machine after `first`. Returns its path. */
  useSSH(first) {
    const ssh = join(this.home, "ssh-with-key");
    writeFileSync(ssh, `#!/bin/sh\n${first(ssh)}\nfor last; do :; done\neval "git \${last#git-}"\n`, { mode: 0o755 });
    const repository = `ssh://git@example.invalid${this.github}`;
    this.configure({ repository });
    this.git("remote", "set-url", "origin", repository);
    this.git("config", "core.sshCommand", ssh);
    this.git("config", "ssh.variant", "ssh");
    delete this.env.GIT_SSH_COMMAND;
    return ssh;
  }

  /** Makes the stand-in for GitHub's main what the laptop has. */
  publish() {
    command(this.github, "git", "fetch", "--quiet", this.laptop, "+main:main");
    return command(this.laptop, "git", "rev-parse", "HEAD");
  }

  /** Merges on GitHub. The host's clone does not know yet. */
  merge(version) {
    this.commitVersion(version, this.laptop);
    return this.publish();
  }

  async update(...args) {
    const result = await super.update(...args);
    for (const line of this.log()) assert.ok(![...TASKS, LATE_TASK, SECRET, "made-up build error"].some((text) => line.includes(text)), line);
    return result;
  }
}

const scenario = scenarios([8801, 8802, 8803, 8804], Host);

describe("update-host", { concurrency: 4, timeout: 600_000 }, () => {
  scenario("installs a merged version at the next check, then leaves Horizon alone", async (host) => {
    const commit = host.merge("works");
    const { tail } = await host.succeeds();
    assert.match(tail, /^updated: Horizon was updated from \w{7} to \w{7}/m);
    assert.equal(host.runningCommit(), commit);
    assert.equal(host.commit(), commit);
    assert.equal(host.tracking(), commit);
    assert.equal(host.backups().length, 1);
    assert.deepEqual(await host.tasks(), TASKS);
    assert.equal(host.git("for-each-ref", "refs/horizon"), "");
    assert.equal(statSync(join(host.folder, "update.log")).mode & 0o777, 0o600);

    await untouched(host, async () => {
      assert.match((await host.succeeds()).tail, /^current:/m);
      const docs = host.merge("onlyDocsAndTests");
      assert.match((await host.succeeds()).tail, /^current:/m);
      assert.equal(host.commit(), docs);
    });
    assert.deepEqual(host.log().map((line) => line.split(" ")[1]), ["updated:", "current:", "current:"]);
  });

  scenario("reports a waiting version with --check, and changes nothing", async (host) => {
    const commit = host.merge("works");
    const facts = () => ({ folder: readdirSync(host.folder), clone: host.commit(), refs: host.git("for-each-ref"), index: statSync(join(host.clone, ".git/index")).mtimeMs });
    const earlier = facts();
    await untouched(host, async () => {
      const { tail } = await host.succeeds("--check");
      assert.ok(tail.includes(`GitHub's main is at ${commit.slice(0, 7)}`), tail);
    });
    assert.deepEqual(facts(), earlier);
    assert.ok(!existsSync(`${host.program}.update-lock`));
  });

  scenario("catches up by itself after GitHub could not be reached", async (host) => {
    const commit = host.merge("works");
    renameSync(host.github, `${host.github}.away`);
    await untouched(host, async () => {
      await host.fails(/^failed: GitHub could not be read/m);
      await host.fails(/GitHub could not be read/, "--check");
    });
    renameSync(`${host.github}.away`, host.github);
    await host.succeeds();
    assert.equal(host.runningCommit(), commit);
  });

  scenario("tries a failed build again when main has not moved", async (host) => {
    const commit = host.merge("works");
    host.flag("fail-build");
    await untouched(host, async () => assert.match((await host.fails(/^failed: The update could not be prepared/m)).tail, /left as it was/));
    assert.equal(host.commit(), commit);
    host.unflag("fail-build");
    await host.succeeds();
    assert.equal(host.runningCommit(), commit);
  });

  scenario("pauses after an update that had to put Horizon back before replacing it", async (host) => {
    const commit = host.merge("works");
    const start = host.runningCommit();
    const helper = join(host.data, "planner.db-wal");
    host.flag("leave-helper", helper);
    await host.fails(/^blocked: The last update stopped after its backup, before replacing Horizon/m);
    host.unflag("leave-helper");
    assert.equal(host.runningCommit(), start);
    assert.deepEqual(await host.tasks(), TASKS);
    await untouched(host, async () => assert.match((await host.succeeds()).tail, /^paused:.*before replacing Horizon/m));
    await host.succeeds("--resume");
    await host.succeeds();
    assert.equal(host.runningCommit(), commit);
  });

  scenario("refuses a clone that is not an unedited main of the expected repository", async (host) => {
    host.merge("works");
    const start = host.commit();
    await untouched(host, async () => {
      // An edited installer in the clone must not run.
      const installer = join(host.clone, "scripts/update-installed.mjs");
      const original = readFileSync(installer);
      writeFileSync(installer, `require("fs").writeFileSync(${JSON.stringify(join(host.home, "ran"))}, "")`);
      await host.fails(/has edits or new files/);
      await host.fails(/has edits or new files/, "--check");
      host.git("update-index", "--skip-worktree", "scripts/update-installed.mjs");
      await host.fails(/edits are hidden from Git/);
      host.git("update-index", "--no-skip-worktree", "scripts/update-installed.mjs");
      writeFileSync(installer, original);

      writeFileSync(join(host.clone, "new-file"), "");
      await host.fails(/has edits or new files/);
      assert.ok(existsSync(join(host.clone, "new-file")));
      rmSync(join(host.clone, "new-file"));

      host.git("switch", "--quiet", "--create", "other");
      await host.fails(/is not on main/);
      host.git("switch", "--quiet", "main");

      host.git("remote", "set-url", "origin", host.laptop);
      await host.fails(/does not come from the expected repository/);
      host.git("remote", "set-url", "origin", host.github);

      host.git("worktree", "add", "--quiet", "--force", join(host.home, "worktree"), "main");
      host.configure({ clone: join(host.home, "worktree") });
      await host.fails(/is a linked worktree/);
      host.configure({ clone: join(host.clone, "scripts") });
      await host.fails(/inside another repository/);
      host.configure({});
    });
    assert.equal(host.commit(), start);
    assert.ok(!existsSync(join(host.home, "ran")));
  });

  scenario("refuses commits that are only in the clone, and a rewritten main", async (host) => {
    const start = host.commit();
    host.merge("works");
    appendFileSync(join(host.clone, "README.md"), "\nOnly here.\n");
    host.git("commit", "--quiet", "--all", "--message", "Only here");
    const ahead = host.commit();
    await untouched(host, () => host.fails(/has commits that are not on GitHub's main/));
    assert.equal(host.commit(), ahead);
    host.git("reset", "--quiet", "--hard", start);
    await host.succeeds();

    const trusted = host.tracking();
    command(host.laptop, "git", "reset", "--quiet", "--hard", start);
    host.merge("wontStart");
    await untouched(host, () => host.fails(/main on GitHub was rewritten/));
    assert.equal(host.tracking(), trusted);
    assert.equal(host.commit(), trusted);
    assert.equal(host.git("for-each-ref", "refs/horizon"), "");
  });

  scenario("refuses a login item that differs from the settings, or is missing", async (host) => {
    host.merge("works");
    const original = readFileSync(host.plist);
    await untouched(host, async () => {
      host.setHosts("other.example-tailnet.ts.net");
      await host.fails(/give a different hosts/);
      writeFileSync(host.plist, original);
      const elsewhere = join(host.home, "elsewhere");
      host.editLoginItem((item) => item.ProgramArguments.push(`--data-dir=${elsewhere}`));
      await host.fails(/give a different dataDir/);
      host.editLoginItem((item) => item.ProgramArguments.push("--port=8805"));
      await host.fails(/give a different port/);
      rmSync(host.plist);
      await host.fails(/login item is missing/);
      writeFileSync(host.plist, original);
    });
  });

  scenario("refuses settings that could mix up folders or reveal a token", async (host) => {
    host.merge("works");
    await untouched(host, async () => {
      host.configure({ repository: "https://user:made-up-token@github.com/example/example.git" });
      const { output } = await host.fails(/must not hold a user name, password or token/);
      assert.ok(!output.includes("made-up-token"));
      host.configure({ dataDir: host.clone });
      await host.fails(/have to be separate/);
      host.configure({ clone: "checkout" });
      await host.fails(/has to be a full path/);
      rmSync(join(host.folder, "config.json"));
      await host.fails(/config\.json is missing/);
      host.configure({});

      const own = host.script;
      host.script = () => join(host.clone, "scripts/update-host.mjs");
      writeFileSync(join(host.clone, "scripts/config.json"), JSON.stringify(host.config));
      await host.fails(/is inside the clone/, "--check");
      host.script = own;
    });
  });

  scenario("reports a stopped Horizon even when nothing new was merged", async (host) => {
    await host.stop();
    await host.fails(/^blocked: Horizon is not running/m);
    assert.notEqual(host.launchctl("print").status, 0);
  });

  scenario("reports a Horizon that was not restarted after its private name changed", async (host) => {
    host.setHosts("new-name.example-tailnet.ts.net");
    host.configure({ hosts: "new-name.example-tailnet.ts.net" });
    await untouched(host, () => host.fails(/does not answer to its private name/));
  });

  scenario("never starts Horizon on a directory without a planner", async (host) => {
    await host.stop();
    const empty = join(host.home, "empty");
    mkdirSync(empty);
    host.editLoginItem((item) => item.ProgramArguments.push(`--data-dir=${empty}`));
    host.configure({ dataDir: empty });
    await host.fails(/There is no planner\.db/);
    assert.deepEqual(readdirSync(empty), []);
  });

  scenario("does one check at a time, and none while Horizon is updated by hand", async (host) => {
    host.merge("works");
    const first = await host.spawnHeldUpdate("build");
    await host.fails(/Another check is running/);
    first.release();
    assert.equal((await first.ended).code, 0);

    host.merge("wontStart");
    host.git("pull", "--quiet", "--ff-only", "origin", "main");
    const byHand = await byHandOn(host).spawnHeldUpdate("build");
    await host.fails(/^failed: Another update of Horizon is running/m);
    byHand.release();
    assert.equal((await byHand.ended).code, 1);
  });

  scenario("pauses after waiting for a running update, and continues when asked", async (host) => {
    const commit = host.merge("works");
    const { update, tail } = await pauseDuringUpdate(host);
    assert.match(tail, /paused, and none is running/);
    assert.equal(host.state(), null);
    assert.equal((await update.ended).code, 0);
    assert.equal(host.runningCommit(), commit);

    const later = host.merge("onlyDocsAndTests");
    await untouched(host, async () => assert.match((await host.succeeds()).tail, /^paused: Updates are paused since/m));
    assert.equal(host.commit(), commit);
    await host.succeeds("--resume");
    await host.succeeds();
    assert.equal(host.commit(), later);
  });

  scenario("says on its error output what could not reach the log", async (host) => {
    for (const file of ["update.lock", "update.log"]) {
      mkdirSync(join(host.folder, file));
      const { status, stderr } = spawnSync(process.execPath, [host.script()], { env: host.env, encoding: "utf8" });
      assert.equal(status, 1);
      assert.match(stderr, /could not be used|EISDIR/);
      rmSync(join(host.folder, file), { recursive: true });
    }
  });

  scenario("says why updates stopped when the update that --pause waited for went back", async (host) => {
    host.merge("upgradesThenFails");
    const { update, tail } = await pauseDuringUpdate(host);
    assert.match(tail, /none is running\.\nThey also wait for you: .*may hold later edits/);
    assert.equal((await update.ended).code, 1);
    assert.ok(host.paused().aside);
  });

  scenario("keeps the reason an update gives while --pause is starting", async (host) => {
    const reason = "Made-up reason that needs the owner.";
    // Makes --pause say when it finds the state in use.
    const reporter = join(host.home, "report-contention.cjs");
    writeFileSync(reporter, `
      const { DatabaseSync } = require("node:sqlite");
      const { exec } = DatabaseSync.prototype;
      DatabaseSync.prototype.exec = function (sql) {
        try {
          return exec.call(this, sql);
        } catch (error) {
          if (error.errcode === 5) require("node:fs").writeFileSync(${JSON.stringify(join(host.folder, "contended"))}, "");
          throw error;
        }
      };
    `);
    host.env.NODE_OPTIONS = `--require=${reporter}`;
    // Holds the state as an update does while it records why it stopped, until --pause
    // has found it in use. In its own process, because --pause waits only 10 seconds,
    // and this one can be blocked for longer.
    const holder = spawn(process.execPath, ["-e", `
      const fs = require("node:fs");
      const lock = new (require("node:sqlite").DatabaseSync)("state.lock");
      lock.exec("BEGIN EXCLUSIVE");
      console.log("held");
      const waiting = setInterval(() => {
        if (fs.existsSync("state.json")) process.exit(1);
        if (!fs.existsSync("contended")) return;
        clearInterval(waiting);
        fs.writeFileSync("state.json", process.argv[1]);
        lock.close();
      }, 25);
    `, JSON.stringify({ paused: { at: new Date().toISOString(), reason } })], { cwd: host.folder, stdio: ["ignore", "pipe", "ignore"] });
    const released = new Promise((resolve) => holder.on("close", resolve));
    try {
      await new Promise((resolve) => holder.stdout.once("data", resolve));
      const { tail } = await host.succeeds("--pause");
      assert.equal(await released, 0, "--pause wrote the state while it was held");
      assert.ok(tail.includes(`They also wait for you: ${reason}`), tail);
      assert.equal(host.paused().reason, reason);
    } finally {
      holder.kill();
    }
  });

  scenario("uses the SSH key that the clone is set up with",async (host) => {
    const commit = host.merge("works");
    const ssh = host.useSSH((path) => `echo "$@" >>"${path}.calls"`);
    await host.succeeds("--check");
    await host.succeeds();
    assert.equal(host.runningCommit(), commit);
    assert.match(readFileSync(`${ssh}.calls`, "utf8"), /BatchMode=yes/);
  });

  scenario("goes back when a version will not start, and installs the next one that works", async (host) => {
    const start = host.runningCommit();
    host.merge("wontStart");
    await host.fails(/^blocked: The update to \w{7} failed, and the earlier Horizon is running again/m);
    await host.restores();
    assert.equal(host.paused(), undefined);
    await untouched(host, () => host.fails(/failed earlier/));

    command(host.laptop, "git", "revert", "--no-edit", "HEAD");
    const commit = host.merge("works");
    assert.notEqual(commit, start);
    await host.succeeds();
    assert.equal(host.runningCommit(), commit);
    assert.equal(host.state(), null);
  });

  scenario("stops updating when going back set newer data aside, until the owner has compared it", async (host) => {
    host.merge("upgradesThenFails");
    host.flag("add-before-stop", JSON.stringify({ url: `${host.url}/api/actions`, body: host.adding(LATE_TASK) }));
    await host.fails(/went back to its earlier data/);
    const [aside] = host.copies("failed");
    assert.ok(host.paused().aside.endsWith(aside));
    // The edit made while the update began is in the planner that runs again.
    assert.deepEqual(await host.tasks(), [LATE_TASK, ...TASKS].sort());

    command(host.laptop, "git", "revert", "--no-edit", "HEAD");
    const commit = host.merge("works");
    await untouched(host, async () => {
      assert.match((await host.succeeds()).tail, /^paused:/m);
      // Asking for a pause as well must not hide why updates stopped.
      assert.match((await host.succeeds("--pause")).tail, /may hold later edits/);
      assert.match((await host.succeeds()).tail, /may hold later edits/);
    });
    assert.match((await host.succeeds("--resume")).tail, /may hold later edits/);
    await host.succeeds();
    assert.equal(host.runningCommit(), commit);
    assert.ok(existsSync(join(host.data, aside)));
  });

  scenario("stops when an update by hand had set newer data aside", async (host) => {
    host.merge("upgradesThenFails");
    host.git("pull", "--quiet", "--ff-only", "origin", "main");
    assert.equal((await byHandOn(host).spawnUpdate().ended).code, 1);
    await host.fails(/may hold later edits/, "--check");
    assert.equal(host.paused(), undefined);
    await host.fails(/may hold later edits/);
    assert.ok(host.paused().aside);
  });

  // Each makes the files of that update appear at its moment, by running `appear`.
  for (const [moment, arrange] of Object.entries({
    "during the download": (host, appear) => host.useSSH(() => appear),
    // Nothing looks at the program before the last check for an earlier update.
    "just before the installation": (host, appear) => {
      const bin = join(host.home, "bin");
      mkdirSync(bin);
      const go = command(host.home, "sh", "-c", "command -v go");
      writeFileSync(join(bin, "go"), `#!/bin/sh\n[ "$1 $2" = "version -m" ] && ${appear} 2>/dev/null\nexec "${go}" "$@"\n`, { mode: 0o755 });
      host.env.PATH = bin + delimiter + host.env.PATH;
    },
  })) scenario(`stops when an update by hand sets newer data aside ${moment}`, async (host) => {
    host.merge("upgradesThenFails");
    host.git("pull", "--quiet", "--ff-only", "origin", "main");
    assert.equal((await byHandOn(host).spawnUpdate().ended).code, 1);
    command(host.laptop, "git", "revert", "--no-edit", "HEAD");
    host.merge("works");
    const stateFile = `${host.program}.update-state.json`;
    renameSync(stateFile, `${stateFile}.later`);
    arrange(host, `mv "${stateFile}.later" "${stateFile}"`);
    const running = () => ({ pid: host.pid(), commit: host.runningCommit() });
    const earlier = running();
    await host.fails(/may hold later edits/);
    assert.deepEqual(running(), earlier);
    assert.ok(host.paused().aside);
  });

  scenario("says that it replaced a build with edits, even when the commit is the same", async (host) => {
    writeFileSync(join(host.clone, "new-file"), "");
    // Removed first: the program is a link to the one that every test shares.
    rmSync(host.program);
    command(host.clone, "go", "build", "-trimpath", "-o", host.program, "./cmd/horizon");
    rmSync(join(host.clone, "new-file"));
    assert.match((await host.succeeds()).tail, /^updated: Horizon was updated from \w{7} with edits to \w{7}\./m);
    assert.match((await host.succeeds()).tail, /^current:/m);
  });

  scenario("leaves an update that was cut off to the owner, even after a newer merge", async (host) => {
    host.merge("works");
    const { child, ended } = await host.spawnHeldUpdate("start");
    const installer = Number(/^\s*(\d+)/m.exec(spawnSync("pgrep", ["-f", join(host.clone, "scripts/update-installed.mjs")], { encoding: "utf8" }).stdout)?.[1]);
    process.kill(installer, "SIGKILL");
    assert.equal((await ended).code, 1);
    assert.equal(child.exitCode, 1);
    host.merge("onlyDocsAndTests");
    await host.fails(/^blocked: An update was cut off/m);
    assert.equal(host.state().status, "in progress");
  });

  scenario("finishes a swap when asked to stop", async (host) => {
    const commit = host.merge("works");
    const { child, ended, release } = await host.spawnHeldUpdate("start");
    child.kill("SIGTERM");
    release();
    assert.equal((await ended).code, 0);
    assert.match(host.log().at(-1), new RegExp(` updated: .* to ${commit.slice(0, 7)}`));
    assert.equal(host.runningCommit(), commit);
    assert.equal(host.state(), null);
    assert.deepEqual(await host.tasks(), TASKS);
  });

  scenario("says when a newer copy of itself was merged", async (host) => {
    appendFileSync(join(host.laptop, "scripts/update-host.mjs"), "\n// Newer.\n");
    command(host.laptop, "git", "commit", "--quiet", "--all", "--message", "Newer scheduler");
    host.publish();
    assert.match((await host.succeeds()).tail, /merged update-host\.mjs differs from this copy/);
  });

  scenario("runs from a real login item, which can be removed while Horizon keeps running", { real: true, skip: !REAL_LAUNCHD }, async (host) => {
    const commit = host.merge("works");
    const label = `${host.label}.scheduler`;
    const plist = join(dirname(host.plist), `${label}.plist`);
    const values = { NODE: process.execPath, FOLDER: host.folder, PATH: process.env.PATH };
    writeFileSync(plist, readFileSync(join(REPO, "scripts/local.horizon-update.plist"), "utf8")
      .replace("<string>local.horizon-update</string>", `<string>${label}</string>`)
      .replace("<dict><key>PATH</key>", `<dict><key>HOME</key><string>${host.home}</string><key>TMPDIR</key><string>${host.home}</string><key>npm_config_cache</key><string>${host.env.npm_config_cache}</string><key>GOPATH</key><string>${host.env.GOPATH}</string><key>GOCACHE</key><string>${host.env.GOCACHE}</string><key>GOMODCACHE</key><string>${host.env.GOMODCACHE}</string><key>PATH</key>`)
      .replaceAll(/@(\w+)@/g, (_, name) => values[name]));
    const domain = `gui/${process.getuid()}`;
    command(host.home, "launchctl", "bootstrap", domain, plist);
    try {
      await until("the scheduled check ends", () => host.log().length, 120_000);
    } finally {
      command(host.home, "launchctl", "bootout", `${domain}/${label}`);
    }
    assert.match(host.log()[0], / updated: /);
    assert.equal(host.runningCommit(), commit);
    await host.healthy();
    assert.deepEqual(await host.tasks(), TASKS);
  });
});

/** Asks for a pause during an update, which continues once --pause waits for it. */
async function pauseDuringUpdate(host) {
  const update = await host.spawnHeldUpdate("build");
  const pausing = host.spawnUpdate("--pause");
  await Promise.race([new Promise((resolve) => pausing.child.stdout.once("data", resolve)), pausing.ended]);
  update.release();
  const { code, tail } = await pausing.ended;
  assert.equal(code, 0, tail);
  assert.match(tail, /^Waiting for a running update to finish/);
  return { update, tail };
}

/** The same installation, updated by running the installer in the clone by hand. */
function byHandOn(host) {
  return Object.assign(Object.create(host), { script: () => join(host.clone, "scripts/update-installed.mjs") });
}
