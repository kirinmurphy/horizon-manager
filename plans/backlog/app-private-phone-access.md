---
id: p7r4m2qd
next_action: Run /plan-promote to verify the always-on Mac setup and automatic update proposal against the latest merged Horizon before implementation.
blocked_by: []
depends_on: [6259697e, 1y5gy448, t4k9w2zb]
related: [xk8h19n5, 7j678juq]
reviewed_commit: a63db129f6fc72580c4f8d7c6620a3ebbee03a38
worktree:
case_study: write
---

# Use Horizon from your phone over a private connection

## Summary

The owner wants to put the everyday Mac to sleep and still reach the same planner from a phone or another laptop. Move the existing planner to the separate always-on Mac laptop. Every device signed in as the owner on the existing Tailscale network opens one private HTTPS address.

## Goals

- Preserve tasks, topics, links, yearly dates, contacts, settings and history. Keep one live database and a recoverable copy on another disk.
- Open Horizon from the iPhone Home Screen over cellular and from laptops at home or away, with no separate Horizon login.
- Prove that other remote identities cannot reach the page or API and that the owner can work one-handed on a real iPhone.
- Resume service after login on the host Mac and install merged updates automatically with backups and rollback, even when the everyday Mac is off.

## Scope

The laptop runs the existing Go program with its built-in web app and a local SQLite database. The VPS stays unused. No database replication, public endpoint, new login, native app, offline saves, Python import or change to the planning rules, API or database format.

## Current state

The checked-out main at 5eef7e5 and the Mac's installed binary at the time of review used dated cards. Remote main at a63db12 has since replaced them with Next, Soon, Eventually and Annually. The walkthrough targets that merged code. Check the actual installation again before moving any data.

| Existing behavior | Evidence |
| --- | --- |
| Horizon listens on 127.0.0.1, normally port 8790. It accepts additional names through `--hosts` or `HORIZON_V1_HOSTS`. | `cmd/horizon/main.go`, `cmd/horizon/main_test.go` |
| An unknown Host gets 421. Browser writes from other sites are refused. API responses request no storage. These checks do not identify a person. | `internal/httpapi/server.go` and `server_test.go` |
| One process locks each data directory. A missing database can start empty. A manual backup captures committed data. Restore verifies a copy, upgrades it if needed and assigns fresh revisions in an unused directory. | `internal/store/{datadir,store,backup,imported,schema}.go` |
| The visible page refreshes every 30 seconds and on return. A failed save needs manual retry while the page stays open. A stale edit requires a choice. | `web/src/usePlanner.ts`, `web/e2e/two-devices.spec.ts` |
| Closing merged changes runs a local Mac updater. It reads that Mac's login item, builds from a clean primary checkout on current main, backs up and can roll back. With no login item it skips the update. | `.roborepo/post-merge.json`, `scripts/update-installed.mjs` and its test |

The everyday Mac has the Horizon login item and Tailscale installed. A local Tailscale status check reported “Failed to load preferences.” That leaves sign-in, connectivity and policy unknown. The laptop's readiness and iPhone behavior still need proof.

## Proposed design

```mermaid
flowchart LR
  P[Phone] -->|Opens private HTTPS| T[Tailscale Serve on laptop]
  M[Everyday Mac and other laptops] -->|Open same address| T
  T -->|Proxies to 127.0.0.1 port 8790| H[Horizon on laptop]
  H -->|Reads and writes| D[Local planner.db]
  H -->|Creates daily and manual snapshots| B[Local backups]
  B -->|Owner copies a verified snapshot to| R[Private storage on another disk]
```

### Trust and availability

Horizon grants full read and write access to every caller, including local processes on the laptop. Require a trusted single-user host. Lock the screen, keep it powered and awake with networking available in its normal lid position, and verify that no other proxy or port forward exposes Horizon.

All devices using the owner's Tailscale identity qualify, including future sign-ins. A lost or forgotten device is a reason to revoke it promptly. A device with a [tag identity](https://tailscale.com/docs/features/tags) does not inherit the owner's access. Signing into the same home Wi-Fi confers no access.

Use the README's `local.horizon` login item on the always-on Mac. Set its explicit private data directory and `HORIZON_V1_HOSTS` together, preserving other settings. The [Tailscale client](https://tailscale.com/docs/how-to/run-unattended) and Horizon run in the user's login session. After a reboot the owner must log in on the host. Test with the screen locked and the Mac awake. Do not enable automatic login.

### Private setup

The owner makes all account, network and live data changes. Give them exact commands, expected results and recovery steps. Keep real identifiers, policy files, credentials, backups and task text out of the repository, screenshots and reports.

1. Open Tailscale on the laptop and clients. Check the signed-in account, network and device list in the admin console. Identify stale or lost devices and resolve them before granting access. Check [key expiry](https://tailscale.com/docs/features/access-control/key-expiry) and reauthenticate as needed. Confirm the host and clients are online. If the CLI fails, verify the app and CLI pairing and sign-in before continuing.
2. Record the current policy privately, preserve administrative access and inspect existing Serve and Funnel routes. Stop on a conflicting listener or public route. Check the host and network names before requesting a certificate. The [certificate name enters a public log](https://tailscale.com/docs/how-to/set-up-https-certificates). Choose a neutral machine name first and confirm MagicDNS and HTTPS in DNS settings.
3. Use the owner's exact [user selector](https://tailscale.com/docs/reference/syntax/grants) as source and one host alias for the laptop's Tailscale IP as destination on TCP 443. Review [all matching grants and older ACLs](https://tailscale.com/docs/features/access-control/grants/grants-explained) together. Narrow overlapping access, including default allow-all, preserving unrelated services. Test the proposed policy before saving. If isolation would break other uses, stop with Horizon unshared.
4. Start Horizon on port 8791 with `--data-dir` pointing at a new disposable directory outside Git. Use fictional data. Allow the laptop's full Tailscale DNS name without a scheme or path in Horizon. Keep the backend on loopback. Use [Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) only after the rules pass. Never enable public Funnel for Horizon.

```sh
tailscale status --self --peers=false
tailscale serve status
tailscale funnel status
```

Run the status commands on the host before and after the change. For a free HTTPS listener, rehearse on an unused loopback port with an isolated data directory. Stop the rehearsal route before switching to the installed service.

```sh
tailscale serve --bg --https=443 http://127.0.0.1:8791
```

After the walkthrough, stop the rehearsal route and verify it is gone before stopping the trial service.

```sh
tailscale serve --bg --https=443 off
```

Verify the installed client's help and the exact off command during rehearsal. Remove only Horizon's route, never reset the laptop's other services.

### Move the planner once

1. Verify the source build and its actual data directory. Finish the priority-list upgrade and its owner checks separately. Use matching merged program versions at both ends. Pause updates and edits, resolve unsaved work and close every old client except Settings.
2. Record task and history counts privately from `/api/data`. Choose **Back up now** in Settings, note the exact completed file, close the page and stop the Mac login item. Verify the process stopped. Temporarily move its configuration outside LaunchAgents to prevent relaunch and keep the original directory intact. Repeat the snapshot if a later write occurred.
3. Transfer that file over an authenticated encrypted connection or encrypted removable drive. Compare checksums. Keep a private copy off the laptop. Never sync the live database or copy a running `planner.db`. Existing backup history stays private on the Mac. A restore transfers the planner in the selected snapshot only.
4. Set `SNAPSHOT` to the transferred file and `NEW_DIR` to an unused private local directory outside Git. Restore the snapshot on the laptop.

```sh
./bin/horizon restore --backup "$SNAPSHOT" --to "$NEW_DIR"
```

Only after a successful restore, verify that `planner.db` exists and start the service with that exact directory. Check locally before sharing. Compare counts, planning time zone, representative tasks, links, topics, annual dates and history. Investigate any discrepancy before accepting writes. A successful health response alone could be an empty planner. Recheck the access rules and then enable private access.

```sh
tailscale serve --bg --https=443 http://127.0.0.1:8790
```

Repeat the access checks, replace old localhost bookmarks and installed shortcuts with the private URL, and have the owner verify the same planner. Leave the old login item disabled and verify the local updater now skips it. Keep the old data protected and inactive. Enable updates on the laptop only.

### Failure and recovery

| Situation | Action |
| --- | --- |
| A refused client connects | Stop sharing immediately, confirm the address is unreachable, correct the rule or route and repeat the negative tests with fictional data. |
| The move fails before anyone edits on the laptop | Stop sharing and stop the new service. Restore the old login item and verify the unchanged Mac planner before reopening it. |
| A return is needed after laptop edits | Freeze edits and take a fresh laptop backup. Recover that version with a compatible build into another unused directory on the Mac. Verify it before switching back. If unavailable, preserve both copies and resolve the recovery point with the owner. Never silently fall back to stale data. |
| Laptop or network unavailable | Reconnect and retry manually. Keep drafts open. Closing loses unconfirmed changes. Never start a second planner to work around an outage. |
| Laptop disk fails | Recover the latest verified off-host snapshot to a new directory and report the gap since that snapshot. Local backups expire after 30 days. Separately retained copies can still contain deleted records. |

### Automatic updates on the always-on Mac

The owner wants merged fixes to reach the planner without having to install them. The existing post-merge command updates only the machine where it runs. Once the everyday Mac's login item is retired, closing a change there will skip the local installation.

**Proposed trigger for promotion review.** Give the host its own scheduled macOS login item, separate from Horizon. Check for changes at login and every 15 minutes while awake. This changes the timing from a local update at close to a host check after merge. The owner chose automatic updates with backups and rollback. Review the timing before promotion because a merge can reach the laptop before a change is formally closed.

```mermaid
flowchart LR
  A[Host update job] -->|Checks merged main with read-only access| G[GitHub]
  A -->|Prepares verified source in| C[Dedicated host clone]
  C -->|Supplies merged code to| U[Existing updater]
  U -->|Backs up and updates| H[Installed Horizon]
  P[Phones and laptops] -->|Reach the same host through Tailscale Serve| H
```

| Responsibility | Required behavior |
| --- | --- |
| Host setup | Use a separate primary clone on the host reserved for updates, outside the data directory. Verify the intended origin, noninteractive read access, Git, Go, Node and npm under the login item's environment. Keep credentials out of the job definition and logs. No incoming deployment port or remote shell is required. |
| Scheduled command | Add a small Node command under `scripts/` with a read-only `--check` mode. Serialize runs including source refresh. Require a clean dedicated clone on main, the expected repository and a running installation. Fetch only the intended main and advance only by fast-forward. Stop if the histories diverge, the fetch fails, the login item is missing or the path is unexpected. The read-only check compares the remote revision without advancing the clone. Never reset local changes or touch the everyday checkout. |
| Existing installer | Run `node scripts/update-installed.mjs` from that synchronized clone. Keep its lock, unchanged-program skip, clean build check, pre-update backup, stopped database copy, restart, health and record checks and recovery of the prior executable and compatible data. Keep the same host name, port and data location across updates. Leave `.roborepo/post-merge.json` usable for local installations. |
| Failures | A network or build failure leaves the running copy alone. Try again at the next check when safe. Honor recorded failures and interrupted updates. Never schedule `--retry` or `--clear-interrupted`. Give the owner a private status log and instructions for checking the installed revision, pausing the job, reviewing kept copies, recovering and resuming. |
| Recovery limits | Keep the update job paused throughout the move or a manual recovery. If an upgrade rolls back to older data, protect the failed copy and reconcile any later writes before discarding it. Refresh open pages after resolving unsaved edits. |

## Implementation plan

- [ ] Recheck the merged revision, installed source and priority-list conversion record. Confirm the host Mac's login behavior, power settings, storage, trusted users, toolchain and existing Tailscale account. Resolve connectivity before making network changes.
- [ ] Revise the README and prepare host setup and update steps. Keep the service and updater separate. Use the existing build and restore paths. Supply an owner checklist with a stop condition for each failed check.
- [ ] Add the scheduled command and an opt-in macOS login item template with install, pause and removal instructions. Keep the existing installer responsible for swaps and recovery. Add adjacent Node tests for the schedule's command using disposable clones and a test login item.
- [ ] Rehearse setup, restart, update, backup, transfer, restore and rollback in isolated directories with fictional data. Prove a failed restore cannot start an empty planner. Fix reproducible faults with a failing regression test first.
- [ ] Guide the owner through the private setup with fictional tasks. Verify access and perform the walkthrough below. Stop the trial route and service. Resolve and retest any real iPhone issues.
- [ ] Prepare the final move and recovery instructions. Keep trial files separate from real data. Record only build identifiers and sanitized results.
- [ ] Test automatic updates in an isolated installation with the everyday Mac offline. Confirm that a repeated update does nothing and a failed upgrade restores both the working program and its data.

## Validation

Use the merged priority-list interface. Rehearse the documented commands with the release build. For changes to the covered behavior, run `go test ./cmd/horizon ./internal/store ./internal/httpapi` from the root and `npm run e2e` in `web/` as applicable. Tests use throwaway data outside Git and unused ports. Agents never inspect the real planner. The owner performs account, physical-device and live-data checks.

| Check | Expected result |
| --- | --- |
| Build using the README. Exercise `cmd/horizon`, `internal/store` and `internal/httpapi` with their Go tests when relevant | Loopback only, allowed name accepted, unexpected name rejected, cross-site write refused, API responses marked no-store, second writer and used restore destination refused. |
| Restore a manual snapshot with the last saved edit into a new directory, restart, then try a damaged copy | The good copy preserves records, settings, links and history, including that edit. A bad copy fails without activating a replacement. A second restore from a private off-host copy works. |
| `web/e2e/private-app.spec.ts`, `two-devices.spec.ts` and `planning.spec.ts` with the built app | Installation metadata, no retained personal browser data, cross-device edits, conflicts and manual retry work. A lost reply followed by retry produces one change. Exercise touch drag in Chromium and on iPhone. |
| [Policy tests](https://tailscale.com/docs/reference/syntax/policy-file) before sharing | Owner can reach the laptop on TCP 443. Other users and tagged clients cannot. Include checks for unrelated access that must survive the edit. |
| Inspect Serve and Funnel, then try fresh requests for `/` and `/api/health` | Only the intended loopback target is shared privately. No public route to Horizon. Owner gets the app and a health response naming Horizon. A 421 means check the configured DNS name. |
| Repeat from a disallowed identity and over cellular with Tailscale off | Neither endpoint loads. A Horizon error response still means the network let the request through. If no second identity exists, record the missing live check separately and verify a denied source in policy tests. |
| Connect over cellular, use Safari's Add to Home Screen and launch from the icon | Opens standalone without another login. The same URL works on another laptop and on the everyday Mac as a client. Direct remote access to 8790 fails. |
| Put the everyday Mac to sleep. Restart the host, log in and lock its screen | Phone still works without the Mac. After host restart, the same private address and saved data return without starting Horizon by hand. |

### Update checks

Run the new command's Node tests. For the installer run `node --test scripts/update-installed.test.mjs`. On a Mac use `HORIZON_TEST_REAL_LAUNCHD=1 node --test scripts/update-installed.test.mjs` for the existing real login-item tests. Exercise the proposed scheduler separately with a temporary label, test origin, unused port and fictional planner. No test may target the real installation.

- A new merged program reaches the test host on its next check. Its build revision matches, a backup exists, the same address works, and tasks and history survive. A second check and a documentation-only change leave the process alone.
- A dry run changes nothing. Offline, wrong-origin, dirty, divergent, missing-install and concurrent runs leave the planner and local edits intact. Recovery from a missed check requires no action once connectivity returns.
- A failed backup prevents replacement. A broken upgrade brings back the previous program and compatible database. Later checks respect a recorded failure or interruption. Stopping the scheduler leaves the planner running.
- If adding tests to `scripts/check.sh` or changing CI orchestration, run `scripts/check.sh` once in full before delivery.

### One-handed walkthrough

Use only the rehearsal database for this exercise. Refresh the receiving device between actions.

| Device | Action and visible result |
| --- | --- |
| iPhone | Add “Measure the office” to Next and highlight it. It moves into the highlighted group. |
| Laptop browser | Add “Order a desk” as its follow-up without a delay. It waits in Soon. |
| iPhone | Complete the measurement. The order shows Ready in Soon. |
| Laptop browser | Reopen the measurement. The order waits again and history shows one completion and one reversal. |
| iPhone | Add two ordinary tasks, reorder them, then drag one by its handle onto Soon. The tab lights up. Undo returns the task to Next. Confirm the result on the laptop. |

## Post-merge checks

- [ ] Follow the move procedure using the merged setup. Verify the real planner, make an ordinary edit from the phone and see it on the laptop. Confirm the old Mac's login item stays inactive after login. Needs the merge: this switches the live installation to the merged setup. Needs a person: only the owner moves and recognizes real data and controls those devices.
- [ ] With the everyday Mac asleep, repeat the access matrix over cellular, restart the host, log in, reconnect and confirm the latest edit. Use the Home Screen app for a day. Expect quick one-handed adding, completing and reordering with readable text. Needs the merge: this exercises the permanent service and address after the live move. Needs a person: it requires a physical phone and daily-use judgment.
- [ ] Make a backup on the live host, copy it to private storage on another disk, and recover it into an isolated directory on a different port. Verify the latest edit and its history. Needs the merge: only the deployed host can produce this first live backup. Needs a person: the owner handles private data and the recovery destination.
- [ ] Enable the scheduled job on the host after verification. With the everyday Mac asleep, inspect the next scheduled result and compare the installed revision using `go version -m ~/.local/bin/horizon` with the expected program. An unchanged program should skip the restart. Verify the private address still works. Needs the merge: the permanent job runs the merged command against the live host. Needs a person: the owner controls the host session and physical devices.

## Documentation impact

`README.md` is the reader-facing guide. Keep the local-only setup usable.

| Section | Change |
| --- | --- |
| Run Horizon v1 and Start it at login | Distinguish the host from clients. Give exact startup, sleep, restart, update and retirement steps. Preserve existing settings when adding the host name. |
| Reach it from your phone and Privacy | Replace the per-device example for this setup with a fictional owner grant, tests and rollback. Cover sign-in recovery, certificate disclosure, lost devices, direct access, Funnel checks and replacing localhost shortcuts. |
| Use it every day and Back up and recover | Explain connection failures, refreshing, transfer, verification, off-host retention, recovery and switching back after edits. |
| Develop v1 | Document the host update command, dry run, schedule, prerequisites, recovery, tests and how local post-merge updates differ. |

## Related plans

| Plan | Reconciliation |
| --- | --- |
| Horizon v1 on phone and desktop (6259697e) | Landed dependency at 5621427. This extends the original Mac-only deployment while preserving one writer and the browser safeguards. |
| Update the installed Horizon automatically after a merge (1y5gy448) | Landed dependency at 5eef7e5. Its assumption that the everyday Mac will keep running the live copy ends at cutover. The local updater contract remains intact. |
| Plan by priority and topic instead of by day (t4k9w2zb) | Landed on remote main at a63db12 with the same tree as reviewed 6853a7a. Stale active story at inspection, still in review with owner conversion checks open. Its updater note predates the merged updater. Leave that plan's checks and lifecycle to its own review. Use the merged lists and restore behavior here. |
| Add and complete tasks offline on iPhone (xk8h19n5) | Unlanded downstream dependency. That plan depends on private access. Its Python, Mac and card references need refreshing against the Go host and lists when promoted. No offline work here. |
| Show which version of Horizon is running, and when it was merged (7j678juq) | Resolved plan-vs-plan conflict over the verification target. After the move, check the installed build and health on the laptop. The footer is unlanded and unnecessary for this move. Recheck its localhost instructions when promoted. |

## Decision Log

- The owner split phone access out of v1 on 2026-12-29. The original plan assumed the everyday Mac would host the app.
- The owner chose the separate always-on laptop over the VPS, moving the existing planner and retiring the old service after verification.
- The owner chose all devices signed in as them over selecting individual devices. Review the whole account before sharing, including devices that have not been used recently.
- The owner confirmed the always-on laptop is also a Mac and chose to keep automatic updates with backups and rollback. The host-side check is the proposed way to deliver those updates independently of the everyday Mac.
