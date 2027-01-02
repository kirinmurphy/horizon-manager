---
id: p7r4m2qd
next_action: Review the finished updater and guide with /plan-review, with the always-on Mac and iPhone at hand for the checks only the owner can make.
blocked_by: []
depends_on: [6259697e, 1y5gy448, t4k9w2zb]
related: [xk8h19n5, 7j678juq, 994084a8]
reviewed_commit: 7258a602ee060205e6cdcc5636ee1f0c1f9881f1
worktree: app-private-phone-access
case_study: write
---

# Use Horizon from your phone over a private connection

## Summary

In iteration 1, the owner can put the everyday Mac to sleep and still use the same planner from the public iPhone and approved laptops. The separate always-on Mac serves one private HTTPS address. The phone can reach only Horizon through Tailscale.

## Goals

- Preserve tasks, topics, links, yearly dates, contacts, settings and history. Keep one live database and a recoverable copy on another disk.
- Open Horizon from the iPhone Home Screen over cellular and from laptops at home or away, with no separate Horizon login.
- Prove that unapproved devices cannot reach the page or API, that the phone cannot reach other private services through Tailscale and that the owner can work one-handed.
- Resume service after login on the host Mac and install merged updates automatically with backups and rollback, even when the everyday Mac is off.

## Scope

The laptop runs the existing Go program with its built-in web app and a local SQLite database. The VPS stays unused. No database replication, public endpoint, new Horizon login, native app, offline saves, Python import or change to the planning rules, API or database format.

Keep Tailscale configuration at the network boundary and Host checks in the HTTP layer. Keep the existing single-user store and planning rules. Defer guest access, account tables, identity mapping and data isolation to iteration 2.

## Current state

Local and remote main matched at 7258a60, including the version footer. The priority lists landed in a63db12 and the owner confirmed conversion on December 30. Verify the installed build separately before moving data.

| Existing behavior | Evidence |
| --- | --- |
| Horizon listens on 127.0.0.1, normally port 8790. It accepts additional names through `--hosts` or `HORIZON_V1_HOSTS`. | `cmd/horizon/main.go`, `cmd/horizon/main_test.go` |
| An unknown Host gets 421. Browser writes from other sites are refused. API responses request no storage. These checks do not identify a person. | `internal/httpapi/server.go` and `server_test.go` |
| One process locks each data directory. A missing database can start empty. A manual backup captures committed data. Restore verifies a copy, upgrades it if needed and assigns fresh revisions in an unused directory. | `internal/store/{datadir,store,backup,imported,schema}.go` |
| The visible page refreshes every 30 seconds and on return. A failed save needs manual retry while the page stays open. A stale edit requires a choice. | `web/src/usePlanner.ts`, `web/e2e/two-devices.spec.ts` |
| Closing merged changes runs a local Mac updater. It reads that Mac's login item, builds from a clean primary checkout on current main, backs up and can roll back. With no login item it skips the update. | `.roborepo/post-merge.json`, `scripts/update-installed.mjs` and its test |

An earlier check found that the everyday Mac had the Horizon login item and Tailscale installed. A local Tailscale status check reported “Failed to load preferences.” That leaves sign-in, connectivity and policy unknown. The laptop's readiness and iPhone behavior still need proof.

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

Approve devices individually. The private network that Tailscale connects is the tailnet. Use a separate non-administrative Tailscale login on the phone and keep administrative credentials, recovery methods and sessions on trusted devices. A new device signed into either account must not inherit Horizon access.

| Source | Allowed through Tailscale | Verify before moving data |
| --- | --- | --- |
| Public iPhone | Only the host's dedicated Horizon listener on TCP 443 | Deny other hosts, other host ports, remote shell, screen sharing, storage, routed home subnets and exit-node use. |
| Approved owner laptops | The same listener plus independently authorized services | Preserve necessary administration from a trusted laptop. |
| Other clients, including new sign-ins and tagged devices | No Horizon access | Neither the page nor API responds. |
| Host Mac | No new access to other private machines | Review outbound grants and remove unnecessary access with the owner. |

A stolen unlocked phone may read, change, export or restore the planner. From a trusted device, revoke a lost device immediately, remove its policy entry and verify denial before assigning a replacement. Review device addresses after re-enrollment or reassignment. Tailscale rules cannot restrict ordinary Wi-Fi traffic or protect accounts whose credentials are on the phone. Check local network exposure separately.

Use the README's `local.horizon` login item on the always-on Mac. Set its explicit private data directory and `HORIZON_V1_HOSTS` together, preserving other settings. The [Tailscale client](https://tailscale.com/docs/how-to/run-unattended) and Horizon run in the user's login session. After a reboot the owner must log in on the host. Test with the screen locked and the Mac awake. Do not enable automatic login.

### Private setup

The owner makes all account, network and live data changes. Give them exact commands, expected results and recovery steps. Keep real identifiers, policy files, credentials, backups and task text out of the repository, screenshots and reports.

1. Keep the public phone disconnected. On a trusted laptop, check the Tailscale account, network and device list in the admin console. Resolve stale or lost devices. Check [key expiry](https://tailscale.com/docs/features/access-control/key-expiry), verify host and trusted laptop connectivity and resolve CLI pairing or sign-in errors before proceeding.
2. Record the current policy privately, preserve administrative access and inspect existing Serve and Funnel routes. Stop on a conflicting listener or public route. Check the host and network names before requesting a certificate. The [certificate name enters a public log](https://tailscale.com/docs/how-to/set-up-https-certificates). Choose a neutral machine name first and confirm MagicDNS and HTTPS in DNS settings.
3. Use [device aliases](https://tailscale.com/docs/reference/syntax/grants) for the approved source addresses and host. Prepare the phone grant separately until step 4. Allow only TCP 443 for Horizon. Check both address families where available. [Grants add together](https://tailscale.com/docs/features/access-control/grants/grants-explained). Review broad user, group, wildcard, shared-device and legacy ACL permissions, including default allow-all. Narrow overlaps before adding the phone. Test the full policy before saving and verify it afterward. Preserve trusted administration. If isolation conflicts with required access, leave Horizon unshared. Remove and verify the route is gone before restoring a broader policy.
4. Before signing the phone in, verify the restricted account has no existing access, including via groups and default rules. Enroll it only after that policy is effective. If already enrolled, verify its existing addresses have no access first. Confirm the device and its assigned addresses from the trusted laptop, add only the narrow phone grant and repeat policy tests. Stop if the account could administer the network or reach anything else.
5. Start Horizon on port 8791 with `--data-dir` pointing at a new disposable directory outside Git. Use fictional data. Allow the laptop's full Tailscale DNS name without a scheme or path in Horizon. Keep the backend on loopback. Use [Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) only after the rules pass. Never enable public Funnel for Horizon.

```sh
tailscale status --self --peers=false
tailscale serve status
tailscale funnel status
```

Run the status commands on the host before and after the change. Reserve an unused HTTPS listener on 443 for Horizon alone. Confirm the local port belongs to the expected process before each Serve change. Stop the rehearsal route before switching to the installed service.

```sh
tailscale serve --bg --https=443 http://127.0.0.1:8791
```

After the walkthrough, stop the rehearsal route and verify it is gone before stopping the trial service.

```sh
tailscale serve --bg --https=443 off
```

Verify the installed client's help and the exact off command during rehearsal. Remove only Horizon's route, never reset the laptop's other services.

### Move the planner once

1. Verify the source build and its actual data directory. Check the loaded login item, flags and environment to exclude old trial directories. Compare clean build stamps with `go version -m` on both Macs and use the same merged revision. Wait for any update to finish, suspend scheduled runs and local merge closures, pause edits, resolve unsaved work and close every old client except Settings.
2. Record task and history counts privately from `/api/data`. Choose **Back up now** in Settings, note the exact completed file, close the page and stop the Mac login item. Verify the process stopped. Temporarily move its configuration outside LaunchAgents to prevent relaunch and keep the original directory intact. If the last save is uncertain or another write occurred, resume only the source and repeat. Keep this shutdown reversible until acceptance.
3. Transfer that file over an authenticated encrypted connection or encrypted removable drive. Compare checksums. Keep a private copy off the laptop. Never sync the live database or copy a running `planner.db`. Existing backup history stays private on the Mac. A restore transfers the planner in the selected snapshot only.
4. Set `SNAPSHOT` to the transferred file and `NEW_DIR` to an unused private local directory outside Git. Restore the snapshot on the laptop.

```sh
./bin/horizon restore --backup "$SNAPSHOT" --to "$NEW_DIR"
```

Keep the new login item unloaded until restore succeeds and `$NEW_DIR/planner.db` exists. Check the effective flags and environment against that directory before loading it. On failure leave the destination offline and retry in a fresh directory. Check locally before sharing. Compare task and event counts, the last saved change, planning time zone, contacts, representative tasks, links, topics, annual dates and history. Compare checksums only before restore because restore changes record revisions. Investigate any discrepancy before accepting writes. A successful health response alone could be an empty planner. Recheck the access rules and then enable private access.

```sh
tailscale serve --bg --https=443 http://127.0.0.1:8790
```

With edits paused, repeat the access checks and verify the same planner on the phone and another client. Close trial pages and reopen from the private URL. Once accepted, save one change and verify it on the other client. From the first attempted write onward, treat the host as authoritative even if the reply was lost. Then retire the old service, keep its data inactive, replace localhost shortcuts and confirm `node scripts/update-installed.mjs --check` on the everyday Mac reports no login item. Enable updates on the host only after the recovery drill.

### Failure and recovery

| Situation | Action |
| --- | --- |
| A refused client connects | Stop sharing immediately, confirm the address is unreachable, correct the rule or route and repeat the negative tests with fictional data. |
| The move fails before any attempted edit on the laptop | Stop sharing and stop the new service. Restore the old login item and verify the unchanged Mac planner before reopening it. |
| A return is needed after a possible laptop edit | Freeze edits and take a fresh laptop backup. Recover that version with a compatible build into another unused directory on the Mac. Verify it before switching back. If unavailable, preserve both copies and resolve the recovery point with the owner. Never silently fall back to stale data. |
| Laptop or network unavailable | Reconnect and retry manually. Keep drafts open. Closing loses unconfirmed changes. Never start a second planner to work around an outage. |
| Laptop disk fails | Recover the latest verified off-host snapshot to a new directory and report the gap since that snapshot. Local backups expire after 30 days. Separately retained copies can still contain deleted records. |

### Automatic updates on the always-on Mac

The owner wants merged fixes to reach the planner without having to install them. The existing post-merge command updates only the machine where it runs. Once the everyday Mac's login item is retired, closing a change there will skip the local installation.

Use a separate, opt-in macOS LaunchAgent with RunAtLoad and a 900-second StartInterval. Check at login and every 15 minutes while awake, with no promise of an exact delivery time. A merge to the trusted repository's main branch authorizes installation, even before formal closure. Pause before merging a change that requires coordinated maintenance.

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
| Host setup | Use a separate primary clone on the host reserved for updates, outside the data directory. Verify the intended origin, noninteractive read access, Git, Go 1.27, Node 26 with `node:sqlite` and npm under the login item's environment. Use absolute paths and an explicit PATH. Pin the expected repository outside the clone. Use repository-only read access without prompts. Keep credentials out of URLs, job definitions and logs. Merged scripts and package build steps run with the host user’s privileges. Confirm trust in who can merge before enabling the job. No incoming deployment port or remote shell is required. |
| Scheduled command | Add `scripts/update-host.mjs` with a read-only `--check` mode. Serialize runs including source refresh. Require a clean dedicated clone on main, the expected repository and a running installation. Fetch only the intended main and advance only by fast-forward. Stop if the histories diverge, the fetch fails, the login item is missing or the path is unexpected. The read-only check compares the remote revision without advancing the clone. Never reset local changes or touch the everyday checkout. |
| Existing installer | Run `node scripts/update-installed.mjs` from that synchronized clone on every eligible check, even when the remote has not moved. A prior build may have failed after fetching. Keep its lock, unchanged-program skip, clean build check, pre-update backup, stopped database copy, restart, health and record checks and recovery of the prior executable and compatible data. Keep the same host name, port and data location across updates. Leave `.roborepo/post-merge.json` usable for local installations. |
| Failures | A network or build failure leaves the running copy alone. Try again at the next check when safe. Honor recorded failures and interrupted updates. Never schedule `--retry` or `--clear-interrupted`. Give the owner a private status log and instructions for checking the installed revision, pausing the job, reviewing kept copies, recovering and resuming. |
| Recovery limits | Keep the update job paused throughout the move or a manual recovery. If an upgrade rolls back to older data, protect the failed copy and reconcile any later writes before discarding it. Refresh open pages after resolving unsaved edits. |

### What the scheduled command must verify

1. Install the trusted scheduler outside the clone so a dirty checkout cannot run its own validation code. Document how to refresh it while paused. Hold one host lock from preflight through installer exit. Reject linked worktrees, tracked or untracked changes, unexpected paths, the wrong branch or origin, and unexpected service configuration. Confirm the expected login item, process, database and loopback health separately. The installer skips an absent item and may skip unchanged code before checking health.
2. Bound network waits. In check mode read the remote main tip with `git ls-remote`, report differences and leave Git, installation and scheduler state untouched. A different commit alone need not change the program.
3. For a real run fetch main into a temporary ref and validate it before advancing `refs/remotes/origin/main`. Require the previous tracking tip and local main to be ancestors of the fetched commit. Reject rewrites before replacing the trusted tracking tip. Advance by fast-forward only and recheck clean HEAD, tracking ref and fetched revision for equality before installation. The existing installer checks local refs only. Leave program comparison to it.
4. Record the installed revision and outcome without raw command output. Distinguish preparation failures from recorded rollbacks. The installer blocks an unchanged failed program even across documentation merges, and blocks every interrupted swap until reviewed. If rollback sets aside a database that may contain acknowledged writes, suspend scheduled installs and flag the need to reconcile it before resuming. Preserve both copies. Pause by preventing new checks and waiting for an active swap to finish.

## Implementation plan

- [x] Recheck the merged revision and the installed source by build stamp only.
- [x] Revise the README with host checks, device permissions, denial and revocation, rehearsal, the move, going back, recovery and updates, each with a stop condition.
- [x] Add the scheduled command `scripts/update-host.mjs`, its login item template and its tests, and include them in `scripts/check.sh`. The existing installer still owns swaps and recovery.
- [x] Rehearse backup, transfer, restore, restart and the updater's setup commands with fictional data. A damaged backup leaves no planner to start.
- [x] Prove updates, repeated updates and rollback in isolated installations that depend on no other machine, including a real macOS login item.

Work that needs the owner's accounts, the always-on Mac or the iPhone is under Not tested, or under Post-merge checks when it needs the merged setup.

## Validation

Use the merged priority-list interface. Rehearse the documented commands with the release build. For changes to the covered behavior, run `go test ./cmd/horizon ./internal/store ./internal/httpapi` from the root and `npm run e2e` in `web/` as applicable. Tests use throwaway data outside Git and unused ports. Agents never inspect the real planner. The owner performs account, physical-device and live-data checks.

| Check | Expected result |
| --- | --- |
| Build using the README. Exercise `cmd/horizon`, `internal/store` and `internal/httpapi` with their Go tests when relevant | Loopback only, allowed name accepted, unexpected name rejected, cross-site write refused, API responses marked no-store, second writer and used restore destination refused. |
| Restore a manual snapshot with the last saved edit into a new directory, restart, then try a damaged copy | The good copy preserves records, settings, links and history, including that edit. A bad copy fails without activating a replacement. A second restore from a private off-host copy works. |
| `web/e2e/private-app.spec.ts`, `two-devices.spec.ts` and `planning.spec.ts` with the built app | Installation metadata, no retained personal browser data, cross-device edits, conflicts and manual retry work. A lost reply followed by retry produces one change. Exercise touch drag in Chromium and on iPhone. |
| [Policy tests](https://tailscale.com/docs/reference/syntax/policy-file) before sharing | Assert every row of the device table, including an unapproved device under the same login. Verify unrelated trusted access survives. |
| On cellular with Tailscale on, use the phone to open Horizon and known owner-controlled test services on another host, a different host port and a routed subnet where configured | Only Horizon loads. Confirm test services respond from an authorized client. A stopped service proves nothing about the rule. Verify no admin privileges. |
| Temporarily withdraw the phone grant during rehearsal and retry fresh requests | Both page and API become unreachable from the phone while an approved laptop still works. Restore the narrow grant and verify access returns. |
| Check the host by Tailscale IP for connectivity and full DNS name for HTTPS. Inspect Serve and Funnel, then try fresh requests for `/` and `/api/health` | Only the intended loopback target is shared privately. No public route to Horizon. Owner gets the app and a health response naming Horizon. For name-only failure inspect MagicDNS and client DNS. If both fail check approval, expiry, connectivity and policy. A 421 means check the configured DNS name. |
| Repeat from a disallowed identity and over cellular with Tailscale off | Neither endpoint loads. A Horizon error response still means the network let the request through. Use an unapproved device or identity. If none is available, record the missing live check separately and verify denied sources in policy tests. |
| Connect over cellular, use Safari's Add to Home Screen and launch from the icon | Opens standalone without another login. The same URL works on another laptop and on the everyday Mac as a client. Direct remote access to 8790 fails. |
| Put the everyday Mac to sleep. Restart the host, log in and lock its screen | Phone still works without the Mac. After host restart, the same private address and saved data return without starting Horizon by hand. |

### Update checks

Run `node --test scripts/update-host.test.mjs` for the new command. For the installer run `node --test scripts/update-installed.test.mjs`. On a Mac use `HORIZON_TEST_REAL_LAUNCHD=1 node --test scripts/update-installed.test.mjs` for the existing real login-item tests. Exercise the proposed scheduler separately with a temporary label, test origin, unused port and fictional planner. No test may target the real installation.

- A new merged program reaches the test host on its next check. Its build revision matches, a backup exists, the same address works, and tasks and history survive. A second check and a documentation-only change leave the process alone.
- A dry run changes nothing. Offline, wrong-origin, dirty, divergent, missing-install and concurrent runs leave the planner and local edits intact. Recovery from a missed check requires no action once connectivity returns.
- A failed backup prevents replacement. A broken upgrade brings back the previous program and compatible database. Later checks respect a recorded failure or interruption. Stopping the scheduler leaves the planner running.
- Run `scripts/check.sh` once in full before delivery.

- Simulate a fetch followed by a failed build, then recover with the same remote tip. A stopped service on an unchanged commit must be reported. Reject a rewritten remote, local commits ahead of main and a modified scheduler in the clone before running it. Check logs for fictional secrets.
- Simulate a write during a failed upgrade. Verify that the edit survives or its recoverable copy is identified and further automatic installs stop pending reconciliation. Exercise an interrupted swap and a newer merge while blocked.

### One-handed walkthrough

Use only the rehearsal database for this exercise. Refresh the receiving device between actions.

| Device | Action and visible result |
| --- | --- |
| iPhone | Add “Measure the office” to Next, open it and choose Priority. It is marked as Priority and comes before tasks without a level. |
| Laptop browser | Add “Order a desk” as its follow-up without a delay. It waits in Soon. |
| iPhone | Complete the measurement. The order shows Ready in Soon. |
| Laptop browser | Reopen the measurement. The order waits again and history shows one completion and one reversal. |
| iPhone | Add two ordinary tasks, reorder them, then drag one by its handle onto Soon. The tab lights up. Undo returns the task to Next. Confirm the result on the laptop. |

## Not tested

- [ ] The always-on Mac is ready. Steps: do each row of the table that opens “Run it on an always-on Mac” in the README. Expected: no row reaches its “Stop if”. Needs a person: it is a physical device the agent cannot reach.
- [ ] Access rules hold before any device is added. Steps: README “Reach it from your phone”, steps 1 to 6: steps 1 and 3 on the host, the rest on a trusted laptop. Expected: Tailscale saves the rules with their tests passing, the phone's user cannot open admin settings, and the phone reaches nothing before its grant. Needs a person: it uses the owner's Tailscale account, which an agent must not change.
- [ ] Only allowed devices reach Horizon. Steps: share the rehearsal copy on port 8791 as in “Rehearse with made-up tasks”, then do every row of the check table in “Reach it from your phone”, including mobile data, the refused device and the withdrawn grant. Expected: the last column of each row. Needs a person: it takes physical devices and the owner's account.
- [ ] The planner works with one hand on the iPhone, opened from the Home Screen. Steps: the five-row table in “Rehearse with made-up tasks”. Expected: the See column, with readable text and a drag that lights up the tab. Needs a person: it needs a physical iPhone and judgment of feel.
- [ ] A task's panel works with the iPhone's keyboard. It comes from the plan “Two urgency levels, topics in Next, and one compact task panel” (`6becwqjo`), so use a version that has it (0.2.0 or later), with made-up tasks. Steps: open a task, press Move and check that the places show without the keyboard. Type a name for a new topic and press the keyboard's button to create it. In a note, press Return. In a task's name, press Return. In “Add a follow up task”, tap the info icon beside the wait. Expected: the topic is created, Return adds a line in the note and saves from the name, the explanation shows, and no keyboard covers what is being chosen. Needs a person: it needs a physical iPhone.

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
| Reach it from your phone and Privacy | Give fictional per-device grants, denial tests and rollback. Cover separate phone credentials, revocation, certificate disclosure, direct access, Funnel checks and replacing localhost shortcuts. |
| Use it every day and Back up and recover | Explain connection failures, refreshing, transfer, verification, off-host retention, recovery and switching back after edits. |
| Develop v1 | Document the host update command, dry run, schedule, prerequisites, recovery, tests and how local post-merge updates differ. |

## Related plans

| Plan | Reconciliation |
| --- | --- |
| Horizon v1 on phone and desktop (6259697e) | Landed dependency at 5621427. This extends the original Mac-only deployment while preserving one writer and the browser safeguards. |
| Update the installed Horizon automatically after a merge (1y5gy448) | Landed dependency at 5eef7e5. Its assumption that the everyday Mac will keep running the live copy ends at cutover. The local updater contract remains intact. |
| Plan by priority and topic instead of by day (t4k9w2zb) | Landed dependency at a63db12, now completed. The owner confirmed conversion. Use the converted planner and the merged restore behavior. |
| Add and complete tasks offline on iPhone (xk8h19n5) | Unlanded downstream dependency. That plan depends on private access. Its Python, Mac and card references need refreshing against the Go host and lists when promoted. No offline work here. |
| Show which version of Horizon is running, and when it was merged (7j678juq) | Completed at 7258a60. Use the footer on the source and host. Preserve `scripts/program-sources.mjs` and the version checks. |
| Give each person a private planner in Horizon (994084a8) | Iteration 2 depends on this deployment. Only that plan admits guests and scopes data in shared SQLite. |

## Decision Log

- The owner split phone access out of v1 on 2026-12-29. The original plan assumed the everyday Mac would host the app.
- The owner chose the separate always-on laptop over the VPS, moving the existing planner and retiring the old service after verification.
- The owner replaced the original all-devices policy with explicit device limits for personal access. The phone must reach only Horizon over Tailscale.
- The owner confirmed the always-on laptop is also a Mac and chose to keep automatic updates with backups and rollback. The host checks merged main independently of the everyday Mac.
- The 15-minute check separates installation from closure. It uses the existing installer so local and scheduled updates share backup, failure and rollback behavior.
- The owner chose daily personal use first. Combine account support and shared SQLite in iteration 2 when invitations are useful.
- The updater is a single file with its own copy of the login-item reading, because it runs outside the clone and must not import code from it. Alternative: import from the clone, which would let an edited clone change its own checks.
- Its settings pin the port, data folder and private name, and a difference from the login item stops updates. Alternative: trust the login item, which would accept one that points at an old trial folder.
- A stop request goes through `--pause`, which waits for a running swap. Alternative: only unloading the login item, which could cut a swap off.
- After a rollback that set newer data aside, updates pause until the owner runs `--resume`. A rollback that kept current data does not pause them: the installer already refuses that version and a fix can still arrive.
- The guide names devices by both their IPv4 and IPv6 addresses, because the Tailscale documentation does not say that one covers the other.
- Checks that need the owner's account or devices moved from the task list to Not tested. The agent cannot do them, and the review walks the owner through them before approval.
- No new version number: nothing that ends up in the program changed.
- An update that fails after its backup but before replacing Horizon pauses updates. Alternative: trying again at every check, which would interrupt Horizon and add a backup every 15 minutes.

## Review

### Findings
- [x] A swap that failed before replacing anything was logged as harmless and repeated every 15 minutes — updates now pause, with a test
- [x] The guide's advice for a lasting GitHub failure could not show its cause — it now shows Git's own message
- [x] A stop request during a successful swap was logged as a failure — the result is now recorded, with a test
- [x] Going back after the move left a gap for lost edits and an older program — rewritten as ordered steps
- [x] Going back before the first change left a second planner that would start at login — its login item is now moved away
- [x] Errors that could not reach the updater's log were lost under the login item — they now go to `errors.log`, with a test
- [x] The steps for going back after the move never put the login item back — added, with a warning not to start it too early
- [x] The example access rules failed their own test when the optional grant was left out — the guide says what to remove with it
- [x] Withdrawing a grant could not be saved while its tests remained — the guide now removes both together
- [x] The move compared builds before one was installed — reordered
- [x] Pausing and resuming did not repeat why updates had stopped, so a warning about later edits could be cleared unseen — both now print it, with a test
- [x] The updater ignored an SSH key set up for its own clone — it now uses that key, with a test
- [x] Pausing during an update that then went back did not say so — it now reads the reason after waiting, with a test
- [x] The move required identical build commits, which two identical programs need not have — it now requires the same or a newer one, with a command that checks it
- [x] The guide named a backup file name, counts and contacts that the app does not show — it now uses the two pages that show them
- [x] The phone shared its access rule with the laptop, so it could not be withdrawn alone — it has its own
- [x] Two passages disagreed on what turning on HTTPS makes public — corrected
- [x] The guide named the SSH key only after the clone that needs it — one clone command now carries the key and keeps it
- [x] Comparing after a second failed update could show the first one's data, because an old copy was reused — the command now refuses an old copy, and the guide says to delete it
- [x] The guide assumed the `tailscale` command, which the Mac apps do not set up by themselves — it now says how to get it for each app
- [x] The README's rehearsal told the owner to highlight a task, which version 0.2.0 replaced with Priority — fixed in review (cfb8798)
- [x] The one-handed walkthrough in this plan had the same outdated step — fixed in review

### Verification
- Validation: ended at the soft limit of 8 passes (fresh-context subagents). Pass 8, at bcac59d, reported nothing blocking and one guide fix. That fix and two smaller guide corrections were made afterwards and not validated again; they touch only `README.md`
- Updater tests at f78508d, the last commit that changed code: 23 passed. Real `launchctl` tests at e1122da: 3 passed
- Guide rehearsal with made-up tasks at f78508d: 24 checks passed. The SSH clone and compare commands, changed later, were run separately with stand-in programs and passed
- CI at 6817a86, the last commit before this review: `scripts/check.sh` and the WebKit browser tests passed
- Review: main at 3af87e0 merged in at 15b5b7e. One conflict, in the updater's test helpers, was resolved by hand: they stay in their shared file, with main's edit
- All updater tests passed on the code of cfb8798, including the three with the real `launchctl`
- Review validation: clean on pass 2 at cfb8798 (fresh-context subagents)
- CI at cfb8798: `scripts/check.sh` and the WebKit browser tests passed

### Result
- Status: pending
- Reviewed implementation commit: cfb8798001aa08161ec931f1b4dea5737ee194a2
- Base commit: 3af87e0969db701f3bfbe3faf492d9545a341987
