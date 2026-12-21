---
id: 6259697e
next_action: Discuss what belongs in Today and how project tasks appear there, then record the choices with /plan-write.
blocked_by: []
depends_on: []
related: []
reviewed_commit: 98fe5704b8b6c0b8a882dd5c7699f1176238a13d
worktree:
---

# Horizon v1 on phone and desktop

## Summary

Horizon helps one person decide what to do today while keeping longer plans and people in sight. Capture an idea on the phone and return to the same task at a desk. Agree on the experience before implementation.

## Goals

- Plan by day, week, month or project on either device without copying tasks.
- See why something needs attention and decide whether to act.
- Remember birthdays and personal follow-ups while keeping personal records private.

## Current state

The Python core owns writes to SQLite and renders Markdown for readers. The command line and HTTP API expose task operations. The API in `horizon/api.py` assumes private access and has no built-in authentication.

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

A fictional garden project contains “Reserve tools” due Friday. On Wednesday, Horizon can explain a suggestion with “Due Friday. You flagged this as important.” A local rule can use the deadline and priority already on the task. Show each task once per view, even when several rules apply.

```mermaid
flowchart LR
  A[Garden project] -->|Offers Reserve tools for review| B[Today suggestion]
  B -->|Accept for today| C[Chosen tasks]
  B -->|Dismiss for the day| D[Keep the deadline visible]
  C -->|Complete on either device| E[Show one completion across views]
```

### Privacy and scope

Keep Python provisionally. Use the existing core for shared rules and the API for app operations. Require authenticated private access before connecting another device. Keep suggestions local and exclude external model calls, automatic messages and shared workspaces from this proposal.

Keep the database, configuration, rendered lists, logs, exports and backups outside the public checkout in private storage. Use only fictional content in examples, tests, screenshots and plan records.

## Open questions

| Choice | Recommendation | Alternative |
| --- | --- | --- |
| Who fills Today? | Let the person choose commitments. Separate deadlines and suggestions to keep urgent items visible. | Assemble an editable day automatically to reduce morning decisions. |
| What happens to a scheduled project task? | Keep one task visible in both places so the project stays complete. | Move it into Today using the current list behavior. |

## Risks

- A deadline move can lose project context. Agree on the display rule before changing how the core handles moves.
- A disconnected phone can give false confidence. For the first version, show when a save fails and preserve the draft for retry.
- A shared screen can expose names. Start with reminders inside the app and leave lock-screen notifications off.

## Implementation plan

- [ ] Walk through the fictional morning on both screen sizes and settle the open questions before coding.
- [ ] Define private device access and verify that an unauthorized device cannot read or change tasks.
- [ ] Add regression cases for the chosen list behavior before changing shared task rules.
- [ ] Connect capture, editing, scheduling and completion to the core across the four task views.
- [ ] Show birthday and contact reminders and add explainable suggestions with accept and dismiss actions.
- [ ] Verify the full day across devices and update setup guidance.

## Validation

Use disposable private directories and fictional records. Run the existing core suite after implementation.

```sh
python -m unittest discover -s horizon/tests -t .
```

| Scenario | Expected result for the proposed experience |
| --- | --- |
| Create on phone, edit on desktop and complete on phone | After refresh, both devices show the edit and one completion. |
| Choose a project task for Today | Completing it clears it from both open lists. |
| Dismiss a suggestion on one device and refresh the other that day | It stays dismissed after refresh. Its due date remains visible. |
| Check in late December for an early January birthday within the reminder window | The configured window includes the next occurrence across the year boundary. |
| Flag a contact for follow-up | The daily reminder names the contact once and sends no message. |
| Disconnect while saving and retry after reconnecting | The draft survives and the task appears once. |
| Attempt access from an unauthorized device | Reads and writes fail without revealing any personal record. |
| Inspect generated files and outbound requests during a fictional session | No session data enters the checkout or reaches an external suggestion service. |

## Documentation impact

Update `README.md` with private device setup, list behavior and reminder controls. Keep `config.example.yaml` aligned with the agreed defaults using fictional examples.
