# Working on Horizon

`README.md` explains what is here and how to develop and check it.

## Versions

Every change to the program gets a new version, in the same pull request. The page shows it in its footer.

**What counts as the program:** `cmd/`, `internal/`, `web/`, `go.mod` and `go.sum`, without tests. The exact list is in
`scripts/program-sources.mjs`. A change that touches none of it, such as one to documents or scripts, gets no entry.

**What to do:** add an entry at the top of `internal/version/CHANGES.md`, above the others:

```markdown
## 0.2.0

Feature: tasks can repeat every week.
```

Choose the number yourself. Never ask the owner for one.

| Level | Number | Use it when |
| --- | --- | --- |
| Breaking | Below 1.0.0: second number up, third to 0. From 1.0.0: first number up, others to 0 | Something the owner relies on is removed or works differently enough that they must relearn it, or a setting, command or address they use must change |
| Feature | Second number up, third to 0 | The owner can do or see something considerable that they could not before |
| Fix | Third number up | Anything else that changes the program: fixes, tweaks, small additions, tidying, dependencies |

- When several levels apply, the highest one wins.
- What the owner notices decides the level. A database upgrade is not breaking by itself, because Horizon converts the
  data.
- The entry is one line: the level, then what changed, in words the owner would use. Repeat that line in the pull
  request description. The owner can overrule the level there before merging; then change the entry.
- **1.0.0 is the owner's decision alone.** Below it, Horizon is in beta. Never choose it, and never ask for it because of
  a breaking change. When the owner decides it, the entry's line starts with “Release:”.
- Numbers never go down and are never used twice. To take a merged change back, keep its entry and add a new one above
  it.
- When another pull request merged first, `CHANGES.md` conflicts. Keep both entries, with yours on top and raised by one
  step from the other.

**Check it:** `node scripts/check-version.mjs` compares your work with `origin/main`, so fetch first. GitHub runs it on
every pull request. It cannot tell whether the level is right.
