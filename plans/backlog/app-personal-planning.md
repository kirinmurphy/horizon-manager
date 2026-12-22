---
id: 6259697e
next_action: Walk through a morning on iPhone and desktop to decide what Today shows, how project tasks behave and what the assistant can change, then record the choices with /plan-write.
blocked_by: []
depends_on: []
related: []
reviewed_commit: 98fe5704b8b6c0b8a882dd5c7699f1176238a13d
worktree:
---

# Horizon v1 on phone and desktop

## Summary

Horizon helps one person decide what to do today while keeping longer plans and people in sight. Install the same progressive web app (PWA) on iPhone and desktop. Ask the built-in conversational assistant what deserves attention and why. Agree on the experience before implementation.

## Goals

- Plan by day, week, month or project on either device without copying tasks.
- Capture a task on the phone and pick it up at a desk. Use lists or conversation without depending on Telegram or WhatsApp.
- Remember birthdays and personal follow-ups while keeping personal records private.

## Current state

The Python core owns writes to SQLite and renders Markdown for readers. The command line and HTTP API expose task operations. The API in `horizon/api.py` defaults to localhost and has no built-in authentication.

| Existing behavior | Consequence for v1 |
| --- | --- |
| `horizon/rules.py` moves approaching deadlines into Today, skipping registries such as birthdays. | A dated project task can leave its project list. |
| `horizon/crud.py` records the current list on completion and keeps the task ID. | A previous move can obscure the original project. |
| `horizon/reminders.py` computes birthday and contact reminders from private records. | Reuse these rules for the daily view. |

## Proposed design

Start with a short Today screen. Keep quick capture within reach on both devices. Give desktop users room to review projects alongside the week. Let phone users finish the same actions one list at a time.

| View | What the person can do |
| --- | --- |
| Today | Check deadlines, choose tasks and see what is finished. |
| This Week | Pick work for a day without inventing a due date. |
| This Month | Set aside longer-term work and choose what to tackle this week. |
| Projects | Group tasks by outcome and see which ones remain open. |
| People | Enter a birthday or flag someone to contact. See upcoming birthdays and reach-out prompts separately from commitments. |

### A proposed morning

On Wednesday, the fictional Garden project has one important task due Friday. Horizon suggests it because the deadline is two days away. Show each task once per view, even when several rules apply.

```mermaid
flowchart LR
  A[Garden project] -->|Supplies a task due Friday| B[Today suggestion to reserve tools]
  B -->|Accept for today| C[Chosen tasks]
  B -->|Dismiss for the day| D[Keep the deadline visible]
  C -->|Complete on either device| E[Show one completion across views]
```

### Conversation inside Horizon

Proposed interaction on either device, starting from a task in Today.

| You | Horizon |
| --- | --- |
| “Why reserve tools today?” | “Due Friday. You flagged this as important.” |
| “Could I do it tomorrow?” | “Thursday is before the deadline. Plan it for Thursday and keep Friday as the deadline?” |
| “Yes.” | “Planned for Thursday.” Show the updated task after the save succeeds. |

Use the same task ID and core rules as the list controls. Ask which task the person means if several match. Leave records unchanged on cancellation. Start with local rules for these exchanges and keep the choice of a language model open. No external model calls in v1.

### Private access from phone and desktop

Start with one copy of the data on the owner's Mac. Open Horizon over [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) without a separate Horizon login. Tailscale authenticates devices and users. Limit service access to the owner's intended devices and verify the effective policy before loading personal data.

```mermaid
flowchart LR
  P[iPhone PWA] -->|Requests private HTTPS| T[Tailscale Serve]
  D[Desktop PWA] -->|Requests private HTTPS| T
  T -->|Proxies app and API on localhost| H[Horizon on Mac]
  H -->|Reads and writes| S[Private SQLite database]
```

Serve the app and API from one origin. Keep the server bound to loopback. Reject unexpected hosts and cross-origin writes. Keep public sharing and Tailscale Funnel off. Anyone with access to the service can read and change all records, including local processes that can reach the API. Use a trusted single-user host. Revisit authentication before widening access.

The phone needs Tailscale and a reachable Mac. If the Mac sleeps, show a connection warning on the next failed request. Hold unsaved text in memory while the page stays open. Keep personal API responses out of persistent browser caches.

### Scope

Keep Python provisionally. The core owns shared rules and the web interface uses the API. A future native iPhone client can reuse that API and the data model. Keep host settings and data paths configurable so the service and its private data can later move to the owner’s virtual private server (VPS). Defer that deployment and the native app. Exclude automatic messages and shared workspaces.

Keep all personal data, including any conversation history, the SQLite database, configuration, rendered lists, logs, exports and backups in private storage outside the repository. Use only fictional content in examples, tests, screenshots and plan records.

## Open questions

| Choice | Recommendation | Alternative |
| --- | --- | --- |
| Who fills Today? | Let the person choose commitments. Separate deadlines and suggestions to keep urgent items visible. | Assemble an editable day automatically to reduce morning decisions. |
| What happens to a scheduled project task? | Keep one task visible in both places so the project stays complete. | Move it into Today using the current list behavior. |
| What can the assistant change? | Preview each change and apply it after confirmation. | Offer advice and leave edits to list controls. |
| Where does conversation open? | Open it from Today in a sheet on iPhone and beside the list on desktop. | Give chat its own screen for longer planning sessions. |

## Risks

- A deadline move can lose project context. Agree on the display rule before changing how the core handles moves.
- A disconnected phone can give false confidence. For the first version, show when a save fails and preserve the draft for retry.
- A shared screen can expose names. Start with reminders inside the app and leave lock-screen notifications off.

## Implementation plan

- [ ] Walk through the fictional morning on both screen sizes and settle the open questions before coding.
- [ ] Check that all personal files use private paths outside the repository.
- [ ] Build a responsive PWA with a manifest, icons and standalone launch.
- [ ] Configure private HTTPS through Tailscale Serve and check access with fictional data before personal use.
- [ ] Add regression cases for the chosen list behavior before changing shared task rules.
- [ ] Connect capture, editing, scheduling and completion to the core across the four task views.
- [ ] Show birthday and contact reminders and add explainable suggestions with accept and dismiss actions.
- [ ] Connect the built-in conversation to the same API and enforce the agreed confirmation rules.
- [ ] Verify the full day across devices and update setup guidance.

## Validation

Use disposable private directories and fictional records. Exercise the proposed flows in a real desktop browser and on an iPhone. Adapt the expectations to the decisions above before coding. Run the existing core suite after implementation.

```sh
python -m unittest discover -s horizon/tests -t .
```

| Scenario | Expected result for the proposed experience |
| --- | --- |
| Create on phone, edit on desktop and complete on phone | After refresh, both devices show the edit and one completion. |
| Plan an undated task from This Month for This Week, then choose a day | After refresh the chosen day shows one task with no deadline. Editing its title updates every view where it appears. |
| Choose a project task for Today | Completing it clears it from both open lists. |
| Dismiss a suggestion on one device and refresh the other that day | It stays dismissed after refresh. Its due date remains visible. |
| Check in late December for an early January birthday within the reminder window | The configured window includes the next occurrence across the year boundary. |
| Flag a contact for follow-up | The daily reminder names the contact once and sends no message. |
| Disconnect while saving and retry after reconnecting | The draft survives and the task appears once. |
| Ask to plan the garden task for Thursday, cancel, then repeat and confirm | Cancellation changes nothing. After refresh both devices show Thursday and the original Friday deadline. |
| Ask to reschedule a task with two matching titles | Horizon asks which one and changes neither. |
| Install on desktop and launch from the app icon | Horizon opens standalone and shows the same tasks as the iPhone. |
| Install from Safari and reopen from the Home Screen | Horizon opens standalone over Tailscale without another login. |
| Try both the app and API from outside Tailscale and from a device denied by policy | Neither device can read or change records. |
| Submit a write from an unrelated website on an allowed device | The request fails and the original task remains unchanged. |
| Inspect browser caches after accessing tasks | No personal API response persists. |
| Inspect generated files and outbound requests during a fictional session | No session data enters the checkout or reaches an external suggestion service. |

## Documentation impact

Update `README.md` with Mac hosting, Tailscale access restrictions, installation on both devices, conversation controls, connection failures, list behavior and reminder controls. Keep `config.example.yaml` aligned with the agreed defaults using fictional examples.
