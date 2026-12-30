---
id: xk8h19n5
next_action: After Horizon opens on the iPhone (plan p7r4m2qd), test disconnecting from the Mac and choose which task details to retain on the phone.
blocked_by: []
depends_on: [6259697e, p7r4m2qd]
related: []
reviewed_commit: 98fe5704b8b6c0b8a882dd5c7699f1176238a13d
worktree:
---

# Add and complete tasks offline on iPhone

## Summary

When the Mac sleeps or the private connection drops, the owner can still add tasks and check them off on the iPhone. Horizon keeps pending changes on the phone and syncs them automatically when the Mac is reachable again.

## Goals

- Open the installed app after an initial online visit and use previously loaded tasks without a connection.
- Add a task, complete an existing task or check off a new task before it syncs.
- Show what is on the phone, what the Mac has saved and what needs a decision.

## Current state

The repository contains the Python API in `horizon/api.py`. Its create and complete operations provide examples of existing task behavior. This follow-up depends on Horizon v1 on phone and desktop (6259697e), which plans a React and TypeScript progressive web app (PWA) and a Go service backed by SQLite, and on Use Horizon from your phone over a private connection (p7r4m2qd), which puts that app on the iPhone. Recheck the actual API after v1 lands.

V1 requires a connection for saves and keeps unsaved text only while the page stays open. This plan changes that storage boundary for the iPhone after v1 ships. Desktop editing stays online. Other offline actions, such as deleting tasks or changing dependencies, are outside this scope.

## Proposed design

On a train, the owner checks off “Pick up tickets” and adds “Call the hotel.” Each change shows **Pending sync** as soon as the phone stores it. Closing and reopening the app should preserve both changes.

```mermaid
flowchart TD
  A[Add or complete] -->|Save task and pending action together| B[Pending on iPhone]
  B -->|Retry when Mac responds| C[Go service]
  C -->|Accept or recognize a prior save| D[Confirm and refresh the card]
  C -->|Report a conflict| E[Show draft and current task]
  E -->|Reapply after review| B
  E -->|Discard local action| F[Use current server state]
```

### Phone storage and recovery

Cache the app shell separately from personal records. Store only the task details needed for offline use and pending actions in private device storage. Keep personal API responses out of general browser caches, logs and the public repository. If a local save fails, show the unsaved draft and offer retry. Never display a successful save before storage succeeds.

Show pending counts and the last successful sync. Explain before clearing device data that unsynced changes exist only on this phone and are absent from Mac backups. Warn about possible loss if the device or browser clears local storage.

### Reconnection and conflicts

Retry automatically while the app is active and on launch or resume. If the Mac returns while the app is closed, sync at the next opportunity when the app runs. Check actual service reachability over the private connection. Avoid relying on background execution.

| Situation | Expected behavior |
| --- | --- |
| Create then complete offline | Keep a stable task identifier. Send creation before completion even after a restart. |
| Mac saves but confirmation is lost | Retry with the same action identifier. The Go service returns the prior outcome without duplicating tasks or history. |
| Both devices completed the same task | Reconcile with the existing completion. Count it once. |
| Desktop edited, archived, deleted or newly blocked the task | Preserve the pending change, show the conflict and let the owner resolve or discard it. Never silently recreate deleted work or bypass a prerequisite. |
| One change conflicts | Continue syncing unrelated changes. Hold actions that depend on the unresolved change. |

Use the v1 service for validation, rollover, reminders and task history. Save the action receipt, change and history atomically in SQLite. Clear a pending action only after confirmation or explicit discard. Refresh the latest server state after replay.

## Open questions

| Decision for this iteration | Starting proposal | Alternative |
| --- | --- | --- |
| Offline coverage | Keep the last synced open tasks and minimal card information. | Let the owner select cards to keep. |
| Midnight during an outage | Preserve the intended date and actual completion time in the planning zone. Reconcile with any intervening rollover. | Ask the owner to place work when the intended date has passed. |
| Device privacy | Purge unneeded synced records on refresh and offer a device-clear control. | Add an explicit expiry for synced records. |

## Implementation plan

- [ ] Review the shipped v1 API, privacy controls and retry behavior. Settle offline coverage and date handling.
- [ ] Enable offline launch and durable local capture and completion, including visible errors and pending status.
- [ ] Add safe retries and conflict checks to the Go service using the existing task rules.
- [ ] Sync on reconnection and resume, reconcile pending actions and refresh cards.
- [ ] Verify on an iPhone and desktop with fictional records. Document recovery and privacy limits.

## Validation

Use disposable data, a controllable planning clock and the installed iPhone app. Inspect the desktop and task history after reconnecting.

| Scenario | Expected result |
| --- | --- |
| Disconnect after initial sync, create one task and complete another, then reopen offline | Both changes survive with pending status. Desktop records remain unchanged. |
| Complete a newly created offline task, reconnect and drop the first acknowledgement | One task, one creation and one completion appear after retry. Pending status clears. |
| Restore Wi-Fi while the Mac sleeps, then wake it | Pending actions remain until the service responds. Sync starts without a manual resend. |
| Reconnect with the app closed | Reopening automatically syncs the changes. |
| Change a pending task on desktop and sync another unrelated task | The phone preserves the conflict and syncs the unrelated task. Discarding the conflicting action leaves desktop data intact. |
| Complete on both devices or remove the task on desktop | No duplicate completion, silent resurrection or extra history event. |
| Cross midnight during an outage | The chosen date policy yields one task with consistent history on both devices. |
| Simulate a failed local write and try clearing pending data | Show the unsaved input and refuse to discard pending actions without explicit confirmation. |

## Documentation impact

Update `README.md` with offline setup, supported actions, pending indicators, recovery after reconnection, conflict resolution and the limits of local storage and backups.
