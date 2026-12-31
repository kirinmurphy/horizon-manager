// Tests check-version.mjs in throwaway repositories, each with a base branch
// and a change to check against it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

const CHANGES = "internal/version/CHANGES.md";
const PROGRAM = "cmd/horizon/main.go";
const root = mkdtempSync(join(tmpdir(), "horizon-version-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

// Without any GIT_DIR of a hook, which would point these commands at the real repository.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com",
};

const FIRST = ["0.1.1", "Fix: the first one."];
const changesFile = (...entries) => ["Newest first.", ...entries.flatMap(([version, line]) => [`## ${version}`, line])].join("\n\n") + "\n";

class Repository {
  constructor(files) {
    this.path = mkdtempSync(join(root, "repository-"));
    for (const name of ["check-version.mjs", "program-sources.mjs"]) {
      cpSync(join(import.meta.dirname, name), join(this.path, "scripts", name));
    }
    this.git("init", "--quiet", "--initial-branch", "main");
    this.write({ [PROGRAM]: "package main\n", "README.md": "Horizon\n", ...files });
    this.commit();
    this.git("switch", "--quiet", "--create", "change");
  }

  git(...args) {
    const result = spawnSync("git", args, { cwd: this.path, env, encoding: "utf8" });
    assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
    return result.stdout.trim();
  }

  write(files) {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(this.path, name)), { recursive: true });
      writeFileSync(join(this.path, name), text);
    }
  }

  commit() {
    this.git("add", "--all");
    this.git("commit", "--quiet", "--message", "Change");
  }

  check(...args) {
    const { status, stdout, stderr } = spawnSync(process.execPath, ["scripts/check-version.mjs", ...args], { cwd: this.path, env, encoding: "utf8" });
    return { status, output: stdout + stderr };
  }

  passes(expected, base = "main") {
    const { status, output } = this.check(base);
    assert.equal(status, 0, output);
    assert.match(output, expected);
  }

  fails(expected, base = "main") {
    const { status, output } = this.check(base);
    assert.equal(status, 1, output);
    assert.match(output, expected);
  }
}

/** A repository whose base has these entries, newest first. */
const numbered = (...entries) => new Repository({ [CHANGES]: changesFile(...entries) });

/** A change to the program, with these entries in place of the base's. */
const changedTo = (base, ...entries) => {
  const repository = numbered(...base);
  repository.write({ [PROGRAM]: "package main // changed\n", [CHANGES]: changesFile(...entries) });
  return repository;
};

test("a change to anything but the program needs no version", () => {
  const repository = numbered(FIRST);
  repository.write({ "README.md": "More\n", "scripts/other.mjs": "\n", "cmd/horizon/main_test.go": "package main\n", "web/src/labels.test.ts": "\n", "web/e2e/now.spec.ts": "\n" });
  repository.passes(/did not change/);
  repository.commit();
  repository.passes(/did not change/);
});

test("correcting the wording of an entry needs no version", () => {
  const repository = numbered(FIRST);
  repository.write({ [CHANGES]: changesFile(["0.1.1", "Fix: said better."]) });
  repository.passes(/Only the wording/);
});

test("a changed program needs one, whether committed, edited, new or deleted", () => {
  const forgotten = /still 0\.1\.1.*AGENTS\.md/s;
  const edited = numbered(FIRST);
  edited.write({ [PROGRAM]: "package main // changed\n" });
  edited.fails(forgotten);
  edited.commit();
  edited.fails(forgotten);

  const added = numbered(FIRST);
  added.write({ "internal/new.go": "package internal\n" });
  added.fails(forgotten);

  const moved = numbered(FIRST);
  moved.git("mv", PROGRAM, "main.go");
  moved.fails(forgotten);
});

test("each level makes one number, below and above 1.0.0", () => {
  const release = ["1.0.0", "Release: ready."];
  for (const [base, level, version] of [
    [["0.1.1", "Fix: a."], "Fix", "0.1.2"],
    [["0.1.1", "Fix: a."], "Feature", "0.2.0"],
    [["0.1.1", "Fix: a."], "Breaking", "0.2.0"],
    [["0.9.4", "Fix: a."], "Feature", "0.10.0"],
    [release, "Fix", "1.0.1"],
    [release, "Feature", "1.1.0"],
    [release, "Breaking", "2.0.0"],
    [["1.4.2", "Fix: a."], "Breaking", "2.0.0"],
  ]) {
    changedTo([base], [version, `${level}: b.`], base).passes(new RegExp(`${version} follows ${base[0]}`));
  }
});

test("a number that does not match its level, or skips one, fails", () => {
  for (const [version, level, expected] of [
    ["0.2.0", "Fix", "0.1.2"],
    ["0.1.2", "Feature", "0.2.0"],
    ["0.1.2", "Breaking", "0.2.0"],
    ["0.1.3", "Fix", "0.1.2"],
    ["0.3.0", "Feature", "0.2.0"],
    ["0.2.1", "Feature", "0.2.0"],
    ["2.0.0", "Breaking", "0.2.0"],
  ]) {
    changedTo([FIRST], [version, `${level}: b.`], FIRST).fails(new RegExp(`makes ${expected}, not ${version}`));
  }
});

test("every version of the base stays below the new one", () => {
  const second = ["0.1.2", "Fix: b."];
  changedTo([FIRST], second).fails(/Below 0\.1\.2, .* should have 0\.1\.1,/);
  changedTo([second, FIRST], ["0.1.3", "Fix: c."], FIRST).fails(/Below 0\.1\.3, .* should have 0\.1\.2, 0\.1\.1,/);
  changedTo([second, FIRST], ["0.1.3", "Fix: c."], second).fails(/Below 0\.1\.3, .* should have 0\.1\.2, 0\.1\.1,/);
});

test("1.0.0 is a release, and nothing else is", () => {
  changedTo([["0.7.3", "Fix: a."]], ["1.0.0", "Release: ready."], ["0.7.3", "Fix: a."]).passes(/1\.0\.0 follows 0\.7\.3/);
  changedTo([FIRST], ["1.0.0", "Release: ready."]).fails(/Below 1\.0\.0, .* should have 0\.1\.1,/);
  changedTo([FIRST], ["1.0.0", "Breaking: b."], FIRST).fails(/only the owner/);
  changedTo([FIRST], ["0.2.0", "Release: b."], FIRST).fails(/only the owner/);
});

test("taking a change back keeps its number and adds another", () => {
  const second = ["0.2.0", "Feature: b."];
  changedTo([second, FIRST], FIRST).fails(/Keep every entry of the base, also when taking a change back/);
  changedTo([second, FIRST], ["0.2.1", "Fix: took back b."], second, FIRST).passes(/0\.2\.1 follows 0\.2\.0/);
});

test("the first numbered version passes once its file is well formed", () => {
  const repository = new Repository({});
  repository.write({ [PROGRAM]: "package main // changed\n" });
  repository.fails(/CHANGES\.md is missing/);
  repository.write({ [CHANGES]: changesFile(["0.1.1", "The first one."]) });
  repository.fails(/needs exactly one line/);
  repository.write({ [CHANGES]: changesFile(FIRST) });
  repository.passes(/first numbered version/);
});

test("a malformed file fails, even when the program did not change", () => {
  for (const [text, expected] of [
    ["Nothing yet.\n", /has no entries/],
    ["## 0.2\n\nFix: a.\n", /should be/],
    ["## v0.2.0\n\nFix: a.\n", /should be/],
    ["##0.2.0\n\nFix: a.\n", /should be/],
    ["## 0.02.0\n\nFix: a.\n", /should be/],
    ["## 0.2.0\n\n## 0.1.1\n\nFix: a.\n", /0\.2\.0 needs exactly one line/],
    ["## 0.2.0\n\nTweak: a.\n", /needs exactly one line/],
    ["## 0.2.0\n\nFix: a.\n\nFix: b.\n", /needs exactly one line/],
    [changesFile(FIRST, FIRST), /is not newer/],
    [changesFile(["0.9.0", "Feature: a."], ["0.10.0", "Feature: b."]), /0\.9\.0 is above 0\.10\.0/],
  ]) {
    const repository = numbered(FIRST);
    repository.write({ [CHANGES]: text });
    repository.fails(expected);
  }
});

test("a branch is compared with the base as it is now, and only for its own changes", () => {
  const repository = numbered(FIRST);
  repository.write({ "README.md": "More\n" });
  repository.commit();
  repository.git("switch", "--quiet", "main");
  repository.write({ [PROGRAM]: "package main // merged\n", [CHANGES]: changesFile(["0.1.2", "Fix: b."], FIRST) });
  repository.commit();
  repository.git("switch", "--quiet", "change");
  repository.passes(/did not change/);

  repository.write({ "internal/new.go": "package internal\n", [CHANGES]: changesFile(["0.1.2", "Fix: c."], FIRST) });
  repository.fails(/still 0\.1\.2/);
  repository.write({ [CHANGES]: changesFile(["0.1.3", "Fix: c."], ["0.1.2", "Fix: b."], FIRST) });
  repository.passes(/0\.1\.3 follows 0\.1\.2/);
});

test("the merge that GitHub checks out is compared with its first parent", () => {
  const repository = numbered(FIRST);
  repository.write({ [PROGRAM]: "package main // changed\n" });
  repository.commit();
  repository.git("switch", "--quiet", "--detach", "main");
  repository.git("merge", "--quiet", "--no-ff", "--message", "Merge", "change");
  repository.fails(/still 0\.1\.1/, "HEAD^1");
});

test("the base is origin/main unless one is given, and has to exist", () => {
  const repository = numbered(FIRST);
  const missing = repository.check();
  assert.equal(missing.status, 1);
  assert.match(missing.output, /no commit “origin\/main”/);
  repository.git("update-ref", "refs/remotes/origin/main", "main");
  assert.equal(repository.check().status, 0);
  assert.equal(repository.check("--help").status, 2);
});
