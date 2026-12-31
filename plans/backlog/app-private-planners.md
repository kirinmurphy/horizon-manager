---
id: 994084a8
next_action: After private phone access is working and the owner wants to invite someone, run /plan-promote to check the deployed service and rehearse the migration design against the current schema.
blocked_by: [p7r4m2qd]
depends_on: [p7r4m2qd]
related: [xk8h19n5, 6becwqjo]
reviewed_commit: 7258a602ee060205e6cdcc5636ee1f0c1f9881f1
worktree:
---

# Give each person a private planner in Horizon

## Summary

In iteration 2, the owner can invite a trusted person to the same private Horizon address. The owner keeps their existing planner. The invitee starts with an empty one. Both use Tailscale to sign in and share one SQLite database on the host Mac.

## Goals

- Give each approved person one private planner across their devices. Preserve the phone's network restrictions.
- Let each person export and recover their own planner without exposing or changing anyone else's records.
- Keep the existing planner rules independent of the sign-in provider. Preserve local-only installations.

Public sign-up, passwords, shared planners, collaboration, a database per user and a move to PostgreSQL are outside this iteration.

## Current state

Iteration 1, Use Horizon from your phone over a private connection (p7r4m2qd), must finish first. Its network rules protect one planner. **Do not invite anyone to that installation until isolation passes.**

| At 7258a60 | Why it matters |
| --- | --- |
| `internal/httpapi/server.go` gives all handlers one store. Host and origin checks protect requests. | Every permitted caller can use the same data, export and restore routes. |
| `internal/store/state.go` loads whole tables and can clear all events. `store.go` checks action receipts by action ID. | Reads, history changes and retries can cross accounts unless scoped together. |
| `internal/store/backup.go` copies and replaces the database. `scripts/update-installed.mjs` calls health, data and backup endpoints. | A whole-file restore would rewind everyone. The updater still needs a private way to protect everyone. |

Recheck any changes from the urgency and task panel plan (6becwqjo) before defining the migration. Coordinate with offline tasks (xk8h19n5) if it lands first. Any local copies and pending edits must belong to one account and must never replay under another.

## Proposed design

### Invite and use

1. On the host, the operator explicitly pairs both verified Tailscale logins (trusted laptop and restricted phone) with one owner account and the existing planner during migration. Verify both on an isolated rehearsal before reopening access.
2. The operator creates a second account with an empty planner, binds the invitee's verified login and grants access only to Horizon's private HTTPS endpoint.
3. Each person opens the same URL. Horizon shows who is signed in and opens only that person's planner. Removing a binding denies the next request while preserving the data.

### Identity and ownership

An account represents a person. A binding connects an approved external login to that account. A planner owns all planning data. Use stable internal IDs so a login change does not change record ownership.

```mermaid
erDiagram
    ACCOUNT ||--o{ LOGIN_BINDING : authorizes
    ACCOUNT ||--|| PLANNER : owns
    PLANNER ||--o{ TASK : contains
    PLANNER ||--o{ TOPIC : groups
    PLANNER ||--o{ CONTACT : stores
    PLANNER ||--o{ EVENT : records
    PLANNER ||--o{ RECEIPT : tracks
```

Each provider and login pair can belong to only one account. Revoke stale bindings before a login is reassigned. Never infer ownership from a name, first visit or email domain. Keep account administration local to the host.

| Boundary | Required behavior |
| --- | --- |
| Network | Retain iteration 1's device limits. For an outside guest, restrict [machine sharing](https://tailscale.com/docs/features/sharing) to the host's dedicated TCP 443 listener. Verify unrelated resources stay unreachable. |
| HTTP | In shared mode, accept [Serve's identity header](https://tailscale.com/docs/features/tailscale-serve#identity-headers) only through the trusted proxy path to the loopback backend. Require exactly one valid `Tailscale-User-Login`. Reject missing, duplicate, tagged sources without an identity, unknown and revoked logins. Retain Host, origin and no-store checks. |
| Host | Local processes can forge loopback headers and the host operator can read the database. Require a trusted host and disclose that limit before invitation. If local callers cannot be trusted, stop deployment until the proxy connection is authenticated. |
| Request | Resolve the account and planner on every request before serving private content. Deny access if resolution fails. Never accept a client-selected owner. Keep public identifiers, error messages, counts, logs and diagnostics free of other users' data. |
| Browser | Bind open pages and actions to the resolved account. On a change or revocation, clear old data and drafts, discard late responses and refuse stale writes before loading the new account. Avoid persistent private caches. |
| Storage | Pass the resolved planner into store operations. Scope reads, inserts, updates, deletes, joins, history, settings, time zones, revisions, annual dates, links, legacy data and retry receipts. Enforce ownership with keys and same-planner foreign keys. Keep schema metadata global. |
| Maintenance | Separate operator-only database snapshots and restore from planner recovery. Give the installer and scheduled updater a host-only maintenance path with no remote bypass. A missing login must never select local-only mode in a shared installation. |

### Move existing data safely

```mermaid
flowchart TD
    A[Owner pauses writes and updates] -->|Stops sharing and verifies backup| B[Offline copy]
    B -->|Binds both owner logins and migrates atomically| C[Shared database]
    C -->|Checks ownership, history and recovery| D{All checks pass?}
    D -->|Yes, opens owner access first| E[Owner verifies planner]
    E -->|Approves invitation after isolation tests| F[Guest opens empty planner]
    D -->|No, leaves service offline| G[Operator checks original and compatible build]
```

Pause scheduled and local updates **before merging** the migration. Require explicit opt-in for conversion. Ordinary automatic updates must leave existing single-user deployments usable. Refuse an absent database, ambiguous owner, invalid references or partial migration. Preserve original IDs, links, settings, history order and retry behavior. Verify counts per record type and representative relationships. Reopening must never duplicate or reassign records.

| Recovery case | Procedure |
| --- | --- |
| Failure before any new writes | Keep the failed copy. Verify the untouched original with its compatible program before restoring owner-only access. |
| Writes may have occurred | Freeze all edits. Preserve both versions, reconcile later writes and verify each planner before resuming. Never silently roll back another person's work. |
| One person restores | Validate a planner-specific snapshot against the authorized planner, restore it in a transaction and invalidate stale edits. Preserve other planners, account bindings and revocations. |
| Host loss | Restore an operator backup offline. Recheck current permissions and revocations independently before reconnecting. Keep old single-user backups restricted to owner recovery. |

## Implementation plan

- [ ] Inventory current routes, data types, background jobs, browser state and update checks. Add failing isolation tests with two fictional planners before changing behavior.
- [ ] Add the account and ownership constraints, explicit migration and local provisioning, revocation and recovery commands. Verify repeat runs and failures against disposable copies.
- [ ] Resolve identity at the HTTP boundary and scope every store operation. Keep Tailscale details outside planning rules.
- [ ] Separate personal exports, snapshots and restores from operator maintenance. Adapt installation checks, automatic updates and rollback for both modes.
- [ ] Show the active identity and protect open tabs, retries and pending changes across account switches.
- [ ] Rehearse invitation, revocation, upgrade and recovery on isolated data. Update the guide and version entry before enabling shared access.

## Validation

Use disposable databases, two browser contexts and distinct fictional records. Exercise both directions. Compare the other planner's records and history before and after each mutation.

| Exercise | Passing result |
| --- | --- |
| Migrate populated and empty fixtures twice. Interrupt conversion and supply an unconfirmed owner or damaged backup. | Confirmed owner retains all data once. Unconfirmed mappings and damaged input leave the source intact. No empty replacement starts. |
| Before reopening access, use the two owner logins on the isolated migration. Edit a task on the phone and reopen it on the laptop, then reverse direction. | Both see the same existing planner and history. The guest sees neither edit. The phone retains its narrower network access. |
| Try unapproved, revoked, missing and conflicting identities. Send a forged header through Serve. | Only the verified, approved identity gets its own planner. No fallback to owner or creation on first visit. |
| Request another planner's IDs in details, links, actions, search where available, exports and restore. Clear history in one planner. | No data or existence leak. Cross-planner references fail even at the database boundary. Only the intended history changes. |
| Retry the same action ID in both planners, race edits and switch identities with stale tabs and delayed replies. | One result per planner. No mixed views, duplicate changes or writes under the new identity. |
| Restore one planner, then test a full update, failed upgrade and disaster recovery. | Personal restore leaves the other planner unchanged. Host recovery preserves both, blocks stale access and keeps maintenance unreachable from clients. |
| Rehearse actual Serve access with two controlled identities before enabling invitations. Revoke one. | Each sees only its own fictional records. The revoked client loses access. The restricted phone still reaches only Horizon over Tailscale. |

Run from the root with web dependencies installed. Build the embedded client before focused Go checks. Run the full gate once for authentication and migration changes.

```sh
(cd web && npm run build)
go test ./internal/store ./internal/httpapi ./cmd/horizon
node --test scripts/update-installed.test.mjs
node scripts/check-version.mjs
scripts/check.sh
```

Include the host scheduler tests from iteration 1 and browser isolation scenarios in the full gate. The owner handles real identities, policy and live data. Record only sanitized results.

## Post-merge checks

- [ ] With sharing and automatic updates paused, use the merged migration on the verified owner installation. Compare the latest edit, task and event counts, settings and links. Verify a fresh off-host backup in isolation before resuming updates. Needs the merge: the live host uses the merged build. Needs a person: only the owner may move and verify private data.
- [ ] Verify the same latest edit through both owner logins and recheck phone restrictions on the deployed address. Run a controlled second-account check with fictional data, revoke it and verify denial before inviting anyone else. Needs the merge: this checks the permanent proxy and deployed account rules. Needs a person: the owner controls the identities and devices.

## Documentation impact

Update `README.md` with local and shared setup, the host trust boundary, migration and rollback, invitations, revocation, personal recovery and operator backups. Add the user-visible change to `internal/version/CHANGES.md` under the repository's version rules.
