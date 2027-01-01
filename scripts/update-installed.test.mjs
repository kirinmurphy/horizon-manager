// Tests update-installed.mjs against real Horizon programs, each a disposable
// installation. On a Mac, HORIZON_TEST_REAL_LAUNCHD=1 adds two runs against the
// real launchctl, plutil and npm.
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe } from "node:test";
import { LATE_TASK, REAL_LAUNCHD, TASKS, scenarios, until, untouched } from "./installed-horizon.fixture.mjs";

const scenario = scenarios([8796, 8797, 8798, 8799]);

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
