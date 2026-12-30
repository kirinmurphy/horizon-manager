---
id: p7r4m2qd
next_action: When phone access becomes a priority, run /plan-promote to recheck the README's Tailscale steps against the merged planner and prepare this plan.
blocked_by: []
depends_on: [6259697e]
related: [xk8h19n5]
reviewed_commit: 0929396acda0c3dfbf1c1b8b7658a04cf1de807b
worktree:
---

# Use Horizon from your phone over a private connection

## Summary

Horizon runs on the owner's Mac and opens only there. This plan lets the owner's iPhone, and any other device they choose, open it from anywhere through Tailscale, a private network between their own devices. Everyone else stays shut out.

The software already supports this. What remains is setting it up on the owner's accounts, proving that other devices are refused, and trying it on the real iPhone.

This work was split out of Horizon v1 on phone and desktop (6259697e) on 2026-12-29, at the owner's request, to be prioritized later.

## Goals

- Open Horizon from the iPhone Home Screen, at home or away, without a separate Horizon login.
- Let only the devices the owner chose reach it.
- Confirm on the real iPhone that daily use works with one hand.

## Out of scope

- Using Horizon while the Mac is asleep or unreachable. "Add and complete tasks offline on iPhone" (xk8h19n5) covers that and depends on this plan.
- A Horizon login, public access, hosting outside the Mac and a native iPhone app.

## Current state

On the owner's Mac, a login item (a macOS setting that starts a program when its owner logs in) already runs Horizon at `http://localhost:8790`. It holds the owner's real tasks. No extra address name and no Tailscale setting is configured for it.

Horizon v1 (6259697e) built these pieces:

| Piece | Where | State |
| --- | --- | --- |
| The service listens only on the Mac itself and has no login | `cmd/horizon/main.go` | Built |
| It refuses every address name except its own and those given with `--hosts` or `HORIZON_V1_HOSTS` | `internal/httpapi/server.go` | Built and tested. No extra name is allowed until one is given |
| It refuses changes sent from other websites | `internal/httpapi/server.go` | Built and tested |
| The app has a phone layout and can be installed | `web/` | Tested in browsers at iPhone size, never on a real iPhone |
| Setup steps for the owner | `README.md`, "Reach it from your phone" | Written, never followed on the owner's Mac |

No Tailscale setting was changed for Horizon while v1 was built. Whether the account already has HTTPS or custom access rules was not checked.

## Proposed design

Tailscale Serve gives the Mac a private HTTPS address and passes requests to Horizon.

```mermaid
flowchart LR
  P[Owner's iPhone] -->|Requests private HTTPS| T[Tailscale Serve on the Mac]
  X[Any other device] -.->|Tries to connect, refused by the access rules| T
  T -->|Proxies to localhost:8790| H[Horizon]
  H -->|Reads and writes| S[Private SQLite database]
```

| Decision | Reason |
| --- | --- |
| Tailscale's access rules are the only gate | Horizon has no login, so anyone who can reach the address can read and change everything. The rules must be limited before Serve starts |
| The owner makes every Tailscale change. An agent gives the exact commands and reads the results | They change the owner's account and who can reach private data |
| The owner checks the Mac's name before turning on HTTPS | [HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) put the Mac's name and the network's name in a public list, permanently |
| Tailscale Funnel stays off | Funnel would make Horizon public |

If the Mac sleeps or the connection drops, the app shows a warning and keeps unsaved text while the page is open. The owner retries by hand.

## Implementation plan

Follow "Reach it from your phone" in `README.md`. The order matters: limit access before starting Serve.

- [ ] Recheck the README steps against Tailscale's current documentation and correct any that changed.
- [ ] Owner: check the Mac's Tailscale name with `tailscale status --self --peers=false`, and rename the Mac first if the name reveals anything.
- [ ] Owner: turn on MagicDNS (Tailscale's names for devices) and HTTPS.
- [ ] Owner: allow only the chosen devices to reach port 443 on the Mac, and remove any broader rule, including the default one.
- [ ] Owner: give the login item the Mac's Tailscale name, using the README's commands for a Horizon that starts at login.
- [ ] Owner: start Serve with `tailscale serve --bg 8790`.
- [ ] Run the checks below. Fix anything the real iPhone reveals, with a browser test where one can show the fault.

To undo it, run `tailscale serve --https=443 off`. Horizon keeps working on the Mac.

## Validation

These checks need the owner, because they use the owner's Tailscale account and physical devices.

| Check | Expected result |
| --- | --- |
| Run `tailscale serve status` and `tailscale funnel status`, then open the address on the Mac | The first shows the address going to `http://127.0.0.1:8790`. The second never says `Funnel on`; it may repeat the address, marked `tailnet only`. The address opens Horizon. "Horizon does not answer to this address" means the name given to the login item is wrong |
| Open the address and `/api/health` from a device the rules do not allow | Neither loads |
| Open both from the iPhone with Tailscale off | Neither loads |
| On the iPhone, open the address in Safari, choose Share, then Add to Home Screen, and open it from there | It opens without browser controls or a login, and shows the same tasks as the Mac |
| Do the walkthrough below with one hand | Each step gives the result shown |
| Restart the Mac, log in, then open Horizon on the iPhone | It opens without starting anything by hand |
| Use it on the iPhone through a real day | The owner finds adding, checking off and reordering quick, and the text easy to read |

The walkthrough uses made-up tasks but runs in the owner's real planner. Removing them at the end leaves their entries in its history.

| Step | Device | Expected result |
| --- | --- | --- |
| Add "Measure the office" to Today and highlight it | iPhone | It joins the highlighted tasks at the top |
| Refresh, then add "Order a desk" as its follow-up | Mac | It waits for the measurement |
| Refresh, then complete the measurement | iPhone | "Order a desk" becomes available |
| Refresh, then undo the completion | Mac | "Order a desk" waits again. The history shows one completion and one undo |
| Refresh, then drag "Measure the office" by its handle onto the Week tab, and choose Undo | iPhone | The copy follows the finger, the tab lights up, and Undo returns the task to Today |
| Remove both tasks | Either | Both are gone from the cards |

## Risks

| Risk | Response |
| --- | --- |
| A broad access rule left in place lets another device read and change everything | Remove it before starting Serve, then test from a refused device |
| The Mac's public name reveals something private | Check it before turning on HTTPS, because it cannot be withdrawn |
| Safari on a real iPhone behaves differently from the automated browser tests | Do the walkthrough on the iPhone before relying on it |

## Documentation impact

| Document | Update |
| --- | --- |
| `README.md`, "Reach it from your phone" | Correct any step that differs from what the owner sees |
