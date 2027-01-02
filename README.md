# Horizon Manager

A private planner. This repository holds two of them, which do not share data:

| | Horizon v1 | Original Python planner |
| --- | --- | --- |
| What it is | A web app for phone and desktop | A command line, HTTP API and rendered Markdown lists |
| Code | `cmd/`, `internal/`, `web/` | `horizon/` |
| Data | `~/Library/Application Support/Horizon` on a Mac | `~/.horizon`, or `HORIZON_DATA_DIR` |
| Address | `http://localhost:8790` | `http://localhost:8765` |
| Status | The planner to use | Replaced by v1. Kept, unchanged, until it is removed |

To open a page on your Mac from your phone, whether Horizon or another, see the [Tailscale guide](docs/tailscale-guide.md).

Each data directory has one writer. V1 refuses to start on a directory that holds the Python planner's
database, and never writes to it. Importing makes a copy; it does not switch anything over.

- [Run Horizon v1](#run-horizon-v1)
- [Use it every day](#use-it-every-day)
- [Reach it from your phone](#reach-it-from-your-phone)
- [Run it on an always-on Mac](#run-it-on-an-always-on-mac)
- [Privacy](#privacy)
- [Back up and recover](#back-up-and-recover)
- [Move from the Python planner](#move-from-the-python-planner)
- [Develop v1](#develop-v1)
- [The original Python planner](#the-original-python-planner)

## Run Horizon v1

You need Go 1.27 and Node (tested with version 26) to build it. The result is one program with the web app inside, and running it
needs neither.

```bash
cd web && npm ci && npm run build && cd ..
go build -o bin/ ./cmd/horizon
./bin/horizon
```

One Mac runs Horizon and holds its data: the **host**. Every other device is a client that opens the host's page in a
browser and needs nothing installed. The host can be the Mac you work on. To use Horizon while that Mac sleeps, make
[an always-on Mac](#run-it-on-an-always-on-mac) the host instead. Never run two hosts on copies of the same planner.

Open <http://localhost:8790>. To try it without touching your real directory, add `--data-dir` with a new
folder outside this repository.

| Option | Environment variable | Default |
| --- | --- | --- |
| `--data-dir` | `HORIZON_V1_DATA_DIR` | The private folder above |
| `--port` | `HORIZON_V1_PORT` | `8790` |
| `--hosts` | `HORIZON_V1_HOSTS` | None. Extra names to answer to, such as the Mac's Tailscale name |
| `--timezone` | `HORIZON_V1_TIMEZONE` | The Mac's zone. Used only when creating a new store; change it later in Settings |

### Start it at login

On a Mac, a login item keeps Horizon running and starts it again after a restart. It runs a copy of the program,
so moving or rebuilding this folder does not affect it. Stop any Horizon you started by hand first: only one can
use a data directory.

```bash
mkdir -p ~/.local/bin ~/Library/LaunchAgents && install -m 755 bin/horizon ~/.local/bin/horizon
```

```bash
cat > ~/Library/LaunchAgents/local.horizon.plist <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>local.horizon</string>
	<key>ProgramArguments</key>
	<array><string>$HOME/.local/bin/horizon</string><string>serve</string></array>
	<key>RunAtLoad</key><true/>
	<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
	<key>StandardOutPath</key><string>$HOME/Library/Logs/Horizon.log</string>
	<key>StandardErrorPath</key><string>$HOME/Library/Logs/Horizon.log</string>
</dict>
</plist>
EOF
```

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.horizon.plist
```

| To | Do this |
| --- | --- |
| Use a new build | Nothing, after a merge: closing a merged change on this Mac runs `node scripts/update-installed.mjs`, which updates this copy. An always-on Mac [updates by itself](#update-the-always-on-mac-by-itself). You can also run it yourself, in this folder on an up-to-date `main`. Add `--check` to see what it would do without changing anything |
| Stop it, until the next login | `launchctl bootout gui/$(id -u)/local.horizon` |
| Stop starting it at login | Stop it, then delete `~/Library/LaunchAgents/local.horizon.plist` |
| See why it did not start | Read `~/Library/Logs/Horizon.log` |

The end of the page shows which version is running, such as “Version 0.1.1 · December 30”. The date is the day of
the newest merge on GitHub that it was built from, not the day this copy was updated. A page that was open during an update shows the version
now running and offers to reload. Versions below 1.0.0 are a beta.

## Use it every day

**Lists.** Work lives in one of three lists, named for how soon you want it done: **Next**, **Soon** and **Eventually**.
A fourth, **Annually**, holds yearly dates. One list shows at a time, and the tabs switch between them. A task stays
where you put it until you move it.

| To | Phone | Desktop |
| --- | --- | --- |
| Add | Type at the bottom of the list | Type at the bottom of the list |
| Complete | Tap the checkbox | Click it, or press Space on it |
| Open a task, for everything about it and all it can do | Tap it | Click it, or press Enter on its name |
| Reorder | Drag the dotted handle, or use the arrows in the task's panel | Drag the row, use the arrows in its panel, or press Alt+↑ and Alt+↓ on it |
| Make it Priority or Urgent | The task's panel | The task's panel, or press `c` on the task to step through none, Priority and Urgent |
| Move | **Move** in the task's panel, or drag the handle to a tab or a topic | Press `m` on the task, use **Move** in its panel, or drag the row to a tab or a topic |
| Make one task wait for another | **Link to a task to do first** in its panel | **Link to a task to do first** in its panel, or drop it on the middle of the other task |
| Add a task that comes after, or has to be done first | **Add a follow up task** or **Add a task to do first** in the task's panel | The same |
| Unlink two tasks | **Unlink** in the panel of either one | The same |

**A task's panel** has its most used actions at the top, then the tasks it is linked to, then its name, deadline and
note. Linked tasks are rows like those of any list: check one off, or press it to open it. **Move** lists every place
the task can go: type to narrow them, or to name a new topic. A badge on a row, such as “Soon” or the name of a topic,
leads there. History and Delete permanently are folded below.
**Delete Task**, at the end, puts the task in the Archive, where you can restore it. Moving or deleting a task closes
its panel, unless you typed something that is not saved yet. Completing, moving and deleting all offer Undo.

**Levels.** A task can be **Priority** or **Urgent**. You set that, and its date can too: a deadline tomorrow makes it
Priority, and one that is today or overdue makes it Urgent. The higher of the two counts. Urgent tasks go first, then
Priority, then the rest. Dragging a task among others of a level gives it that level, but never one below what its
deadline calls for.

**Keys.** Enter submits any form, and Escape closes whatever opened last, one thing at a time. In a note, Shift+Enter
adds a line; on a touch screen, Enter does. When Horizon asks before deleting, Cancel has the focus.

Each list is one flat list: Urgent tasks, Priority tasks, the rest, each in your order, and what you completed there
today. The Archive, behind the file cabinet at the top, holds everything completed earlier, by date, and the tasks you
deleted, which you can restore.

**Topics** gather the tasks of one goal, such as a trip. A topic is a row among the tasks of Next, Soon or Eventually,
in the same order, and has no level of its own, so you can put it before or after any task, also above Urgent ones. One
that you put first stays first until you put something above it. **Add topic**, beside the box that adds tasks, makes one. Where a task has its checkbox, a topic has a ring that turns green as its tasks are done, and closes
when all of them are. An empty topic has a plus there instead: press it to add the first task.

Press a topic to open its tasks in a popup. The tabs are behind it, so move its tasks to a list from their panels. You
can also put one of them in Next: it is still one task, shown in both places, even when the topic is in Next too. When
everything in a topic is done, it offers to archive itself. Drag a topic to put it in order or in another list, or use
its ⋯ menu. Archiving a topic with open tasks asks whether to keep or remove them. Kept tasks of a topic in Next stay in
Next, except that those that have to wait go to Soon. The Archive lists archived topics, to restore or delete.

When you link two tasks and one is in a topic, the other joins it. When neither is, they stay where they are, unless you
choose to make a topic for them and name it. Tasks in different topics stay where they are too, and so does a task in
Next that can start. A task that has to wait can change lists, as **Waiting** below says.

**Deadlines** do not move a task. From seven days ahead, a task you can start also shows in Next, with the list or topic
it lives in. It comes after Next's own tasks of the same level, by date, and cannot be reordered there. Tasks show the
time that is left, such as “Due in 6h” or “Due Friday”. Point at the text, or open the task, for the exact deadline.

**Waiting.** A task can wait for other tasks. For something you need from someone else, add it as a task to do first,
such as “Get the estimate”, with a deadline if you like. A waiting task cannot be in Next until its turn comes, and
**Move** in its panel says what is in the way. If a task in Next starts to wait, it leaves Next and stays in its topic,
or goes to Soon when it has none. A task in Next or Soon that you link to wait for one in Eventually goes there too. The
form says so before you link them. A task without a topic that others wait for shows how many after its date, such as “2
waiting”. Press that to see all the tasks it is linked to in one popup, from whatever lists they are in. For a task in a
topic, press the topic's badge.

Waiting tasks are rows like any other, after everything that can start and in the order they can be done. Each says what
it waits for, such as “Waits for Measure the hallway”. Its checkbox is dashed and off, and it cannot be dragged, but its
panel can still move it. A waiting task can itself have others waiting for it, to any depth.

- **Time in between.** A link can include a wait, such as two weeks for a visa. One day means the next calendar day,
  while 24 hours means exactly that. When the time is up, Next asks whether it came through, in one line that opens to
  show the answers. **Yes** frees the next task, and **More time** asks again on a day you choose. Nothing is freed
  until you say so. A link with no wait frees the next task at once, and it shows **Ready**.
- **Worked-out dates.** When a waiting task has a deadline, Horizon works out when each task before it is needed, leaving
  three days, or the wait if that is longer, between one and the next. It shows as “Due Friday”. When a wait you set
  decides the date, the topic says so: “Due Jan 7, 2 weeks before Book flights”. It brings a task into Next like a
  deadline.
- **Held up.** When a task's date is close and it still waits for a set time, Next shows it as a folded line. Open the
  line to say that what it waits for has come.
- **At risk** means that the waits still ahead of a task end after its date. A wait in hours counts as whole days
  here and for worked-out dates, so an hour counts as a day until it starts.

**Notes.** Each task can hold a note. Web addresses in it become links, each with an icon for Google Maps, Apple Maps,
YouTube, Instagram or any other page. A small icon beside the task's name says that there are links, or a note without
any.

**Annually** lists yearly dates by name, such as “Sam Birthday”, next one first. A date within a week stands out. In
Next, each one is a row among the tasks from two days before, or the notice you give it, until you check it off or the
day ends. It is Priority the day before and Urgent on the day. It starts after your own tasks, and you can reorder it
like one. Press its name to change it; only the checkbox completes it. February 29 shows on February 28 in other years.

Reminders appear only inside Horizon. Settings has how many days ahead a deadline shows in Next, the days between
waiting tasks, and the notice for yearly dates.

**Days** start at midnight in the planning time zone, on every device, even when your phone is elsewhere.

**When something is not saved:**

| You see | What happened | What to do |
| --- | --- | --- |
| “Horizon can’t be reached” | Horizon is not running. On another device, the host may also be asleep, off, restarted without anyone logging in, or not on Tailscale; or this device is not | Check that Tailscale is on here. [Start Horizon](#run-horizon-v1), or wake the host and log in, then choose Reconnect. Keep the page open. Never start a second Horizon to get around it |
| “Saving…” | The service has not answered yet | Wait. After 15 seconds the change is listed as not saved |
| “Not saved yet” | A change was never confirmed | Keep the page open and choose Retry. It is never saved twice, and never retried for you. If Horizon refuses it, it stays listed with the reason until you discard it |
| “Changed on another device” | Someone saved a newer version first | Compare the two, then apply yours or keep the latest |
| “You changed this since” | You retried a change, but saved a newer one to the same thing after making it | Compare the two, then apply the older one or keep the latest |

Closing the page loses unsaved changes. Working offline is not supported yet.

## Reach it from your phone

[Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) gives your own devices a private HTTPS
address for the host. Horizon has no login: **anyone who can reach the address can read and change everything.**
Do these steps yourself, in this order, and use [made-up tasks](#rehearse-with-made-up-tasks) until every check passes.
Keep your real addresses, names and rules out of this repository.

1. **Check the host's name**, on the host. Turning on HTTPS publishes the machine name and your network's name in a public
   certificate ledger, permanently. Your tasks stay private. Look at the name, and rename the Mac in the
   Tailscale admin console first if it reveals anything:

   ```bash
   tailscale status --self --peers=false
   ```

   “Command not found” means that Terminal does not know Tailscale's command yet. With the app from Tailscale's own site, open
   its Settings, find CLI integration, choose Show me how, then Install Now. With the one from the App Store, run this in each
   Terminal window you use, or add it to `~/.zshrc`:

   ```bash
   alias tailscale="/Applications/Tailscale.app/Contents/MacOS/Tailscale"
   ```

   If the command fails in another way, open the Tailscale app and sign in. Do not go on until it works: it is also what stops
   sharing.

2. **Turn on HTTPS.** In the admin console's [DNS page](https://console.tailscale.com/admin/dns), enable
   MagicDNS, then choose Enable HTTPS.

3. **Look for an address already in use**, on the host. Neither command may show port 443 in use, or `Funnel on`:

   ```bash
   tailscale serve status
   ```

   ```bash
   tailscale funnel status
   ```

4. **Give the phone a login of its own.** Create a separate Tailscale user that is not an admin, and do not sign the
   phone in yet. Keep your admin login, its password and its recovery codes off the phone: a stolen phone could
   otherwise change the rules below.

5. **Limit who can connect.** Save a private copy of the current access controls first. Rules only add access, so a
   narrow rule does nothing while a broader one remains: remove the default one that allows everything, and any that names
   all users, a user, a group or `*` where that would include the phone or give another device Horizon. A rule for a user
   covers every device signed in as that user, including new ones, so name devices by address instead. List both
   addresses of each device, the `100.x` one and the `fd7a:` one:

   ```json
   {
     "hosts": {
       "host-mac": "100.64.0.1", "host-mac-6": "fd7a:115c:a1e0::1",
       "laptop": "100.64.0.2", "laptop-6": "fd7a:115c:a1e0::2",
       "phone": "100.64.0.3", "phone-6": "fd7a:115c:a1e0::3"
     },
     "grants": [
       { "src": ["phone", "phone-6"], "dst": ["host-mac", "host-mac-6"], "ip": ["tcp:443"] },
       { "src": ["laptop", "laptop-6"], "dst": ["host-mac", "host-mac-6"], "ip": ["tcp:443"] },
       { "src": ["laptop", "laptop-6"], "dst": ["host-mac", "host-mac-6"], "ip": ["tcp:22", "tcp:5900"] }
     ],
     "tests": [
       { "src": "phone", "proto": "tcp", "accept": ["host-mac:443"], "deny": ["host-mac:22", "host-mac:445", "host-mac:5900", "host-mac:8790", "laptop:22", "laptop:443"] },
       { "src": "phone-6", "proto": "tcp", "accept": ["host-mac-6:443"], "deny": ["host-mac-6:22", "laptop-6:22"] },
       { "src": "laptop", "proto": "tcp", "accept": ["host-mac:443", "host-mac:22"], "deny": ["host-mac:8790"] },
       { "src": "host-mac", "proto": "tcp", "deny": ["laptop:22", "laptop:443"] },
       { "src": "phone-user@example.com", "proto": "tcp", "deny": ["host-mac:443", "laptop:22"] }
     ]
   }
   ```

   The first grant is the phone's alone, so that you can take it away without touching the laptop's. The third is only an
   example of what a laptop may need to look after the host. If you use neither remote shell nor screen sharing, leave it
   out, and take `host-mac:22` out of the laptop's `accept` list too. Tailscale refuses to save rules whose tests fail. Add a
   test for every other machine, home network or exit node you have. The last test stands for a new device under the phone's login.

   Leave the phone's names, its grant and its tests out until step 6 gives you its addresses. Review the `ssh` section
   too: the phone's user must not appear in it, directly or through `autogroup:member`.

6. **Sign the phone in** with its own login, once the rules without it are saved. Check that it reaches nothing yet. On the
   laptop, read its two addresses in the admin console, then add its names, grant and tests. **Stop if** the phone's user
   can open the admin console's settings, or the phone reaches anything else.

7. **Start Horizon with its Tailscale name.** Without it, Horizon rejects the address. Use the full name, ending in
   `.ts.net`, that the host's page in the admin console shows:

   ```bash
   HORIZON_V1_HOSTS=my-mac.example-tailnet.ts.net ./bin/horizon
   ```

   If Horizon [starts at login](#start-it-at-login), give the name to the login item instead. This replaces every
   variable the item has, so look first, and include the ones it shows:

   ```bash
   plutil -p ~/Library/LaunchAgents/local.horizon.plist
   ```

   ```bash
   plutil -replace EnvironmentVariables -json '{"HORIZON_V1_HOSTS":"my-mac.example-tailnet.ts.net"}' ~/Library/LaunchAgents/local.horizon.plist
   ```

   ```bash
   launchctl bootout gui/$(id -u)/local.horizon
   ```

   ```bash
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.horizon.plist
   ```

   Horizon can take a few seconds to stop. If the last command answers with error 5, wait and run it again.

8. **Start Serve.** It keeps running after a restart. Horizon does too only if it starts at login.

   ```bash
   tailscale serve --bg --https=443 http://127.0.0.1:8790
   ```

   Look again with the two commands of step 3. The first should show the address going to `http://127.0.0.1:8790`. The
   second may repeat that address, marked `tailnet only`. It must never say `Funnel on`: Funnel would make Horizon public,
   so never use it.

9. **Do every check below.** If any fails, stop sharing at once, correct the rule, and start the checks again.

| From | Try | Has to happen |
| --- | --- | --- |
| The phone, on mobile data with Tailscale on | The address, and the address with `/api/health` | The page loads, and the second one names `horizon` |
| The phone, the same way | Something that answers your laptop on another machine, on another port of the host, and on your home network | Nothing loads. First see it answer the laptop: a service that is off proves nothing |
| The phone, on mobile data with Tailscale off | The address, and `/api/health` | Neither loads |
| A device you have not allowed | The address, and `/api/health` | Neither loads. An error message from Horizon is a failure too: it means that the network let the device through |
| A laptop | The address, and `http://<the host's 100.x address>:8790` | The first loads. The second does not. In a rehearsal, try port 8791 instead, where Horizon then runs |
| The phone, after you take its grant and its two tests out of the rules for a moment | The address, in a new tab | It does not load, while the laptop still works. Put the grant and the tests back together, and it loads again |

If the address does not load where it should, try the host's `100.x` address with `tailscale ping`. If that works,
the fault is in MagicDNS or the device's DNS. If it does not, look at the rules, at whether the device is signed in, and
at whether its key has expired. Keys expire after 180 days by default. “Horizon does not answer to this address” means that the name
in step 7 is wrong.

**Install it.** On the iPhone, open the address in Safari, then choose Share and Add to Home Screen. On a
desktop, use the browser's install option: Install in Chrome's address bar, or Add to Dock in Safari's File menu.

**If you lose a device,** remove it in the admin console at once, from another device. Then take its names, its grant and every test that names it out of the
rules, and check that it is refused before you give its replacement access. A replacement has new addresses. An unlocked
phone can read, change and export the planner until you do this.

To stop sharing, run this, then check that the address no longer loads. It leaves anything else you serve alone:

```bash
tailscale serve --https=443 off
```

These rules cover Tailscale only. They do not limit what the phone reaches over your home Wi-Fi.

## Run it on an always-on Mac

The host has to be a Mac that only you use: every program on it can reach Horizon. Your everyday Mac then becomes a
client like the phone. Do the parts below in order, and go on only when each check passes.

| Check on the always-on Mac | How | Stop if |
| --- | --- | --- |
| It stays awake with its lid as you will leave it | System Settings, Battery or Energy: prevent sleeping on power. Leave it for an hour, then `tailscale ping` it | It does not answer |
| It is locked when you leave it, and FileVault is on | System Settings, Lock Screen, and Privacy & Security | Either is off |
| Tailscale starts at login and is signed in | `tailscale status --self --peers=false`. For “command not found”, see step 1 of [Reach it from your phone](#reach-it-from-your-phone) | It reports an error |
| Its tools are new enough | `go version` (1.27), `node --version` (26), `npm --version`, `git --version` | One is missing or older |
| There is room, and a private folder that no cloud service syncs | `df -h ~` | Less than 5 GB is free |
| Nothing else makes its ports public | Your router's port forwards, and any other proxy on the Mac | One leads to this Mac |

After a restart, **you have to log in on that Mac** before Horizon and Tailscale run. Locking the screen afterwards is
fine. Do not turn on automatic login.

### Rehearse with made-up tasks

Do steps 1 and 2 of [Reach it from your phone](#reach-it-from-your-phone) first, because step 1 can change the Mac's name.
Build Horizon there as in [Run Horizon v1](#run-horizon-v1). Start it on another port with a new folder, under the full name
that step 7 describes:

```bash
HORIZON_V1_HOSTS=my-mac.example-tailnet.ts.net ./bin/horizon --port 8791 --data-dir ~/horizon-rehearsal
```

Go on with step 3 there, but skip step 7, which the command above replaces. In step 8, share the rehearsal:

```bash
tailscale serve --bg --https=443 http://127.0.0.1:8791
```

After its checks, use it with one hand. Refresh the other device after each action:

| On | Do | See |
| --- | --- | --- |
| iPhone | Add “Measure the office” to Next. Tap it, and choose Priority in its panel | It is marked as Priority, and comes before tasks without a level |
| Laptop | Add “Order a desk”, to follow it with no wait | It waits in Soon |
| iPhone | Complete “Measure the office” | “Order a desk” shows Ready in Soon |
| Laptop | Reopen “Measure the office” | “Order a desk” waits again. The history shows one completion and one reversal |
| iPhone | Add two more tasks to Next, reorder them, then drag one by its handle onto the Soon tab, and choose Undo | The tab lights up, and Undo brings the task back. The laptop shows the same |

Then close every rehearsal page on every device, and the Home Screen app. The real planner will use the same address, and a
page left open could send it a made-up change. Stop sharing, check that the address no longer loads, stop Horizon with
Ctrl-C and delete `~/horizon-rehearsal`.

### Move the planner

Only one Mac may run the planner at any moment. Until the last step, the everyday Mac still holds everything, and going back is easy.

1. On the always-on Mac, put the program and the login item in place as in [Start it at login](#start-it-at-login), but
   **do not run its `launchctl bootstrap` command yet**, and do not restart that Mac or log out before step 7: the login
   item would start an empty planner. If it did, run the `launchctl bootout` command of step 4 there first.

   Then compare the programs. Run this on both Macs. Both have to say `vcs.modified=false`, and `vcs.revision` has to be a
   commit of `main`:

   ```bash
   go version -m ~/.local/bin/horizon
   ```

   The commits can differ, because an update that changes only documents leaves an installed program alone. The always-on
   Mac's must be the same or newer. This, in an up-to-date checkout, answers `OK` if it is:

   ```bash
   git merge-base --is-ancestor <everyday Mac's commit> <always-on Mac's commit> && echo OK
   ```

2. On the everyday Mac, see where the planner is. Look for `--data-dir` or `HORIZON_V1_DATA_DIR`; without either it is
   `~/Library/Application Support/Horizon`:

   ```bash
   plutil -p ~/Library/LaunchAgents/local.horizon.plist
   ```

3. Close no merged change until you have finished. Save or discard anything “Not saved yet”, and close every
   Horizon page but one. In Settings, choose **Back up now**. Then open <http://localhost:8790/api/data> and note three
   things: the numbers after `tasks` and `events`, and the newest file name that ends in `-manual.db`. Names hold the time in
   UTC. Open <http://localhost:8790/api/people> too, and note the names of your contacts, which the app itself does not list.
   Close all pages.

4. Stop the everyday Mac's Horizon, and keep it from starting again:

   ```bash
   launchctl bootout gui/$(id -u)/local.horizon
   ```

   ```bash
   mv ~/Library/LaunchAgents/local.horizon.plist ~/horizon-login-item-before-move.plist
   ```

   <http://localhost:8790> must not load any more. If you changed something after the backup, undo this step and return to step 3.

5. Copy that one file out of `backups/` to the always-on Mac, with AirDrop or an encrypted drive. Never copy
   `planner.db`. Keep another private copy on a third disk. Run this on both Macs. The two results must match:

   ```bash
   shasum -a 256 <backup file>
   ```

6. On the always-on Mac, restore it into a folder that does not exist yet. The second half proves that a planner is
   there: Horizon started on an empty folder would show an empty planner.

   ```bash
   ./bin/horizon restore --backup <backup file> --to ~/horizon-data && test -s ~/horizon-data/planner.db && echo READY
   ```

   **Stop unless it says `READY`.** Delete the folder you just made, and try again with the backup, or go back.

7. Give the login item the folder and the private name together, then start it. Use full paths:

   ```bash
   plutil -replace EnvironmentVariables -json "{\"HORIZON_V1_DATA_DIR\":\"$HOME/horizon-data\",\"HORIZON_V1_HOSTS\":\"my-mac.example-tailnet.ts.net\"}" ~/Library/LaunchAgents/local.horizon.plist
   ```

   ```bash
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.horizon.plist
   ```

8. Open <http://localhost:8790> there, and change nothing. Compare the counts and the contacts on the two pages of step 3,
   then the last thing you changed, a few tasks with links and notes, topics, yearly dates, history, and the time zone in
   Settings.
   **Stop if anything differs.**

9. Share it with step 8 of [Reach it from your phone](#reach-it-from-your-phone), and repeat that section's checks. Then
   make one change on the phone and see it on a laptop. **From this first change on, only the always-on Mac is right**, even
   if saving seemed to fail.

10. On the everyday Mac, replace shortcuts to `localhost:8790` with the private address. Keep the old folder, unused,
    until you are sure. This must say that Horizon is not installed as a login item:

    ```bash
    node scripts/update-installed.mjs --check
    ```

**To go back before step 9's change:** stop sharing. On the always-on Mac, stop Horizon and move its login item away with the
two commands of step 4, or it starts again at the next login. Then move the login item back on the everyday Mac:

```bash
mv ~/horizon-login-item-before-move.plist ~/Library/LaunchAgents/local.horizon.plist
```

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.horizon.plist
```

**To go back after it,** the old folder on the everyday Mac is out of date, so move the planner again in the other direction:

1. [Pause updates](#update-the-always-on-mac-by-itself) on the always-on Mac, if you turned them on.
2. Save or discard anything “Not saved yet” on every device, and close every page but one on the always-on Mac.
3. Stop sharing, and check that the address no longer loads. No device can make a change now.
4. On the always-on Mac, make a backup and note the counts, its file name and the contacts, as in step 3 above. Then stop Horizon and move its login
   item away, with the two commands of step 4 above.
5. On the everyday Mac, install the commit that the always-on Mac runs, or a newer one: on an up-to-date `main`, build it as
   in [Run Horizon v1](#run-horizon-v1), then use the `install` command of [Start it at login](#start-it-at-login). An older
   program refuses a backup from a newer one.
6. Restore the backup there into another new folder, as in steps 5 and 6 above. Stop unless it says `READY`.
7. Move the everyday Mac's login item back with the `mv` command above, but **do not start it yet**: it still names the old
   folder. Point it at the new one with the `plutil` command of step 7 above, with the new folder's name and without
   `HORIZON_V1_HOSTS`. That command replaces every variable, so include any other that `plutil -p` shows. If it shows a `--data-dir` in it, change that instead, because it wins.
8. Start it with the `launchctl bootstrap` command, and compare everything as in step 8 above.

If you cannot make a backup, keep both copies and change nothing until you know which edits each has.

**Then practice recovery.** Make a backup on the always-on Mac, copy it to another disk, and restore it into a new
folder. Start that one on port 8791, and look for your latest change and its history. Delete the folder afterwards.

### Update the always-on Mac by itself

Closing a merged change updates only the Mac you do it on. A second login item keeps the always-on Mac current: at login, and
every 15 minutes while it is awake, it installs what was merged to `main` on GitHub. It uses
`scripts/update-installed.mjs`, so it backs up first and goes back if the new version does not work. Merged code runs
on that Mac as you, so turn this on only if you trust everyone who can merge. Turn it on after the recovery practice above.

1. Make a clone that only updates use. Never work in it:

   ```bash
   git clone https://github.com/kirinmurphy/horizon-manager.git ~/horizon-host
   ```

   If the repository needs a login, use a key or token that can only read this repository. Never put it in the address, and
   it has to work without a question. Keep a token in Git's keychain helper. For an SSH key, clone with this command instead,
   which also makes the clone remember the key, and use the same address in step 3:

   ```bash
   git clone -c core.sshCommand="ssh -i ~/.ssh/<key> -o IdentitiesOnly=yes" git@github.com:kirinmurphy/horizon-manager.git ~/horizon-host
   ```

2. Put the updater in its own folder. It runs from there, so that a changed clone cannot change the checks made on it:

   ```bash
   mkdir -p -m 700 ~/.local/share/horizon-update && install -m 600 ~/horizon-host/scripts/update-host.mjs ~/.local/share/horizon-update/
   ```

3. Write down what it should find. The address has to be the one you cloned from, and the port, data directory and hosts
   those of Horizon's login item. If you ever change that item, restart Horizon before you change this file:

   ```bash
   cat > ~/.local/share/horizon-update/config.json <<EOF
   {
     "repository": "https://github.com/kirinmurphy/horizon-manager.git",
     "clone": "$HOME/horizon-host",
     "loginItem": "local.horizon",
     "port": "8790",
     "dataDir": "$HOME/horizon-data",
     "hosts": "my-mac.example-tailnet.ts.net"
   }
   EOF
   ```

4. Fill in the login item's template:

   ```bash
   sed -e "s|@NODE@|$(which node)|" -e "s|@FOLDER@|$HOME/.local/share/horizon-update|" -e "s|@PATH@|$(dirname "$(which node)"):$(dirname "$(which go)"):$(dirname "$(which git)"):/usr/bin:/bin:/usr/sbin:/sbin|" ~/horizon-host/scripts/local.horizon-update.plist > ~/Library/LaunchAgents/local.horizon-update.plist
   ```

5. Check it. This changes nothing. **Stop unless it says that Horizon is running and the clone is ready:**

   ```bash
   node ~/.local/share/horizon-update/update-host.mjs --check
   ```

6. Turn it on. The first check starts at once:

   ```bash
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.horizon-update.plist
   ```

7. Look at its first result. It can take a few minutes if there is something to install:

   ```bash
   tail ~/.local/share/horizon-update/update.log
   ```

   After the time, the newest line has to say `current` or `updated`. If it says another word there, see the second table below. If
   there is none after 15 minutes, look at the paths in `~/Library/LaunchAgents/local.horizon-update.plist`: the login item
   may not find Node, Go or Git there.

| To | Do this |
| --- | --- |
| See what the last checks did | `tail ~/.local/share/horizon-update/update.log` |
| See which commit is installed | `go version -m ~/.local/bin/horizon` |
| Pause, before moving or repairing anything, or merging a change that needs care | `node ~/.local/share/horizon-update/update-host.mjs --pause`. It returns once no update is running |
| Continue | The same with `--resume` |
| Replace the updater when the log says that a newer one was merged | Pause, run the command of step 2 again, `--check`, then `--resume` |
| Turn it off for good | Pause, `launchctl bootout gui/$(id -u)/local.horizon-update`, then delete `~/Library/LaunchAgents/local.horizon-update.plist` and `~/.local/share/horizon-update`. Horizon keeps running |

The word after the time says how a check ended. The log never holds tasks.

| Word | Meaning | Do |
| --- | --- | --- |
| `current`, `updated` | All is well | Nothing. Reload open pages after an update |
| `failed` | GitHub did not answer, or the new version could not be built. Horizon was left alone | Nothing at first: every check tries again. If it lasts a day, see below. A version that “failed earlier” is not tried again, but the next one merged is |
| `paused` | You paused updates, or one failed in a way that needs you | Read the reason in the line. If it names a folder, compare that [as described below](#after-an-update-that-failed). If Horizon could not be replaced, check that it works and make a backup. Then `--resume` |
| `blocked` | Something is not as expected, such as a stopped Horizon, a changed clone, a rewritten `main` or an update that was cut off | Nothing if it is one line just after a restart, and the next says `current`: Horizon was still starting. Otherwise read the reason. Nothing is repaired for you. If the clone is at fault, [make it again](#make-the-clone-again). If `main` was rewritten, first find out who did that and why: a new clone accepts it |

When `failed` lasts, the reason in the line says where to look:

- **GitHub could not be read.** This shows Git's own message, such as a sign-in that has expired. If it prints a commit
  instead, [make the clone again](#make-the-clone-again).

  ```bash
  git -C ~/horizon-host ls-remote origin main
  ```

- **Anything else.** This tries the update while you watch:

  ```bash
  node ~/horizon-host/scripts/update-installed.mjs
  ```

If the log has no new line for an hour while the Mac is awake, look in `errors.log` beside it.

#### Make the clone again

Pause, delete `~/horizon-host`, and repeat step 1, with the same address as before. Run the updater with `--check`, and when
that says that the clone is ready, with `--resume`.

## Privacy

- Horizon listens only on its host. It rejects unknown addresses and changes started by other websites. It cannot tell
  people apart: Tailscale's rules alone decide which devices reach it.
- Turning on Tailscale's HTTPS publishes the host's name and your network's name in a public ledger, permanently. It
  publishes none of your tasks.
- It contacts no outside service and uses no AI. Opening a link from a note does contact that site; showing the
  link does not.
- The browser is told not to keep any of your data. The app's own code may be cached.
- Everything personal is in the data directory, which only your account can read. Keep it out of this
  repository. The ignore rules are a second safeguard.
- Notes are stored like task text: in the data directory, its backups and your exports.
- History records what changed and when. It does not copy the text of tasks or notes, or the names of topics. It is
  kept until you clear it, for one task or for everything; clearing leaves tasks as they are.
- **Delete permanently**, folded in a task's panel with its history, erases the task and its history. Deleting an archived topic erases its
  name and keeps its finished tasks. Copies can remain in backups for up to 30 days, in files you exported, and in
  `before-update-<time>/` and `failed-update-<time>/` after [an update that failed](#after-an-update-that-failed).
  After an import, they can also remain in `import-source/`, `import-report.json`, the original records that Horizon
  keeps and exports, and the Python planner. Horizon deletes only the backups for you.

## Back up and recover

Horizon backs up daily, before any database upgrade, and when you choose Back up now in Settings. Each backup is
kept for 30 days in `backups/` inside the data directory. They are on the same disk, so also keep a private copy
elsewhere, such as an encrypted drive, and renew it regularly: if the host's disk fails, you lose what changed since that
copy. Copies you keep elsewhere do not expire, and still hold what you deleted since. Copy files from `backups/`, not
`planner.db`: a running planner's file can be incomplete on its own.

To go back, choose Restore in Settings. It replaces later changes and brings back anything you deleted permanently
since then. Horizon backs up the current state first.

If the app will not start, recover a backup into a new directory and check it before relying on it:

```bash
./bin/horizon restore --backup <backup file> --to <new directory>
```

```bash
./bin/horizon serve --data-dir <new directory> --port 8791
```

### After an update that failed

`scripts/update-installed.mjs` makes a backup, then keeps copies while it replaces the program. If the new program
does not work, it puts the previous one back and says so. Reload any Horizon page that was open. These can remain:

| Left behind | What it is |
| --- | --- |
| `failed-update-<time>/` in the data directory | The database as the new program left it, set aside because it was upgraded, damaged or missing records |
| `before-update-<time>/` in the data directory | The database from just before the update. It stays only if the update was cut off, or could not go back |
| `horizon.previous` beside the installed program | The program from before the last update |

Both folders hold your tasks. Horizon never removes them: delete them once Horizon looks right.

A `failed-update-<time>/` folder can hold changes made in the moments after the update, which the planner that runs
now does not have. To compare, wait for a version that works, or use the commit that failed, and start it on a copy
of the folder:

```bash
test ! -e ~/horizon-compare && cp -R <the failed-update folder> ~/horizon-compare && ./bin/horizon serve --data-dir ~/horizon-compare --port 8791
```

If it does nothing, `~/horizon-compare` is left from an earlier comparison: delete it, and run the command again. Otherwise
you would see the earlier data.

Add what is missing to the planner by hand. Then stop the copy with Control-C and delete `~/horizon-compare`. On an always-on Mac, updates stay paused until you have done this and run
`--resume`.

An update that was cut off, by a power loss for example, blocks later ones until you have looked at it. The script
then lists the files it kept.

Horizon can take a few seconds to stop. Each time a step below says to stop it, wait until this command answers that
it could not find the service:

```bash
launchctl print gui/$(id -u)/local.horizon
```

1. If Horizon does not run, start it with the `launchctl bootstrap` command under
   [Start it at login](#start-it-at-login).
2. If it still does not run, or tasks are missing, put the previous program back first. Stop Horizon with the
   `launchctl bootout` command there, run the command below, and start it again. Use `install`, not `cp`: macOS can
   refuse to run a program that was overwritten in place.

   ```bash
   install -m 755 ~/.local/bin/horizon.previous ~/.local/bin/horizon
   ```

3. If it still does not run, or tasks are still missing, put the data back too. The new program may have upgraded
   the database, and the previous one refuses an upgraded one. Stop Horizon, move `planner.db`, `planner.db-wal` and
   `planner.db-shm` out of the data directory, copy `planner.db` from `before-update-<time>/` into it, and start
   Horizon again. If that folder is not there, use the backup the script lists: put its file in place as
   `planner.db` in the same way.
4. Once Horizon looks right, allow updates again:

   ```bash
   node scripts/update-installed.mjs --clear-interrupted
   ```

That deletes none of the copies above. It keeps the earlier program as `horizon.interrupted-<time>`.

## Move from the Python planner

You can rehearse this safely at any time: the import copies the Python database first and never changes it.
SQLite may leave two helper files, `horizon.db-wal` and `horizon.db-shm`, next to the original.

```bash
./bin/horizon import --from <Python data directory> --to <new directory>
```

If anything is unclear, the import stops, activates nothing, and explains why in `import-report.json` in the new
directory. That file contains your tasks, so keep it private.

| The report says | Add to the command |
| --- | --- |
| A project list has active tasks but no place | `--place my-list=soon` or `--place my-list=eventually` |
| A record can only be imported with the fallback it describes | `--accept <record ID>` |

| In the Python planner | In v1 |
| --- | --- |
| `today`, `this-week` | Next |
| `this-month` | Soon |
| A project list | A topic, where `--place` puts it |
| Birthdays | Annually |

Tasks keep their IDs, order, marks, deadlines and completion dates. The Python configuration is read for its
lists and reminder windows. History starts at the import. Importing again into a directory in use is refused.

**Before switching for real**, decide what replaces each program that reads or writes the Python planner. V1
does not produce the Markdown lists, so these would go stale:

| Reads or writes | Uses | Known state |
| --- | --- | --- |
| A generated dashboard and its live refresh script | `today`, `this-week`, `this-month`, `contacts`, `birthdays` and project `.md` files | No longer used |
| Scheduled morning and evening briefings | The same files, plus the command line for changes | No longer used |
| Anything else that calls the command line or port 8765 | Commands or HTTP | None found; check your own scripts |

Then stop everything that writes to the Python planner, import into a new directory, compare the result with
the report, and only then start using v1. To go back, stop v1 and start the Python planner again: its data is as
you left it. Export from v1 first, because changes made there do not travel back. Never use both
as your real planner at once.

## Develop v1

Install the browser used by the tests once, or set `HORIZON_E2E_CHROMIUM` to a Chromium you have:

```bash
cd web && npx playwright install chromium
```

| Check | Command |
| --- | --- |
| Everything | `scripts/check.sh` |
| Go rules, storage, import and HTTP | `go test ./...` |
| Client types | `npm run typecheck` in `web/` |
| Client labels, deadlines, links and order | `npm test` in `web/` |
| The built app in two browser sessions, one phone-sized | `npm run e2e` in `web/` |
| Updating an installed copy, with stand-ins for `launchctl` | `node --test scripts/update-installed.test.mjs` |
| Keeping an always-on Mac current, with a stand-in for GitHub too | `node --test scripts/update-host.test.mjs` |
| Whether your change has the new version it needs | `node scripts/check-version.mjs`, after `git fetch` |
| That check itself | `node --test scripts/check-version.test.mjs` |

Every change to the program needs a new version: see “Versions” in [AGENTS.md](AGENTS.md).

`scripts/check.sh` also runs the Python tests; set `PYTHON` to an interpreter that has `requirements.txt`.
Several tests open local ports. All use disposable directories and made-up tasks. On a Mac, set
`HORIZON_TEST_REAL_LAUNCHD=1` to also test updating through the real `launchctl`, with throwaway login items.

Two scripts update an installed Horizon. `scripts/update-installed.mjs` replaces the program on the Mac it runs on, and
owns the backup, the swap and going back. `.roborepo/post-merge.json` runs it when a merged change is closed.
`scripts/update-host.mjs` only decides whether an always-on Mac may run the first one: it checks the clone, the login
item and GitHub's `main`. It is installed outside the clone, so it can import nothing from this repository.
It names the set-aside database you have compared in `HORIZON_UPDATE_COMPARED`, and the first one then refuses to install
over any other. An update by hand does not set it.

GitHub runs `scripts/check.sh` on every pull request and on `main`, and `scripts/check-version.mjs` beside it on pull
requests. It also runs the browser tests in WebKit, the
engine Safari is built on. To do that here, run `npx playwright install webkit` once in `web/`, then:

```bash
cd web && HORIZON_E2E_BROWSER=webkit npm run e2e
```

That is still not Safari on an iPhone, which needs checking by hand.

For live reloading, run `./bin/horizon` on a disposable directory, then `npm run dev` in `web/`.

A program built with uncommitted edits or new files, or run with `go run`, shows “Development build of” its version and
no date. A build of a commit that is not merged looks like a release, dated by that commit.

| Folder | Owns |
| --- | --- |
| `internal/planner` | Every planning rule, with the time passed in. No storage or HTTP |
| `internal/store` | The database, one transaction per action, history, backups |
| `internal/legacy` | Importing the Python planner's data |
| `internal/version` | The version and build that is running, and the list of versions |
| `internal/httpapi` | The API, its access checks and the web files |
| `web/src` | The React client. It shows what the service decided and makes no planning decisions |

## The original Python planner

Deterministic todo CRUD for the Horizon planning system. A portable,
harness-agnostic Python 3.11 core that is the ONLY writer of its own planning data.
The task engine uses the standard library; YAML configuration uses PyYAML.

### Architecture — three layers, one contract

```
┌─ LAYER 3 · SURFACES ───────────────────────────────┐
│  Dashboard · Telegram · Hermes agent · cron · ...  │
├─ THE SEAM · the contract every surface speaks ─────┤
│  A. `horizon` CLI   B. REST API (horizon-api)      │
│  → the ONLY ways to read/write horizon data        │
├─ LAYER 1 · CORE (this repo) ───────────────────────┤
│  CRUD · rules/hooks · render · validate            │
│  ZERO Hermes, ZERO Telegram, ZERO HTTP             │
└────────────────────────────────────────────────────┘
```

**The seam rule:** *No surface writes data directly. Every mutation goes
through the CLI or REST API.*

### Storage model

- **Canonical store:** SQLite (`horizon.db`) — stable item ids that survive
  edits and state transitions, typed fields, WAL concurrency.
- **Markdown files are DERIVED renders** — regenerated after every mutation so
  existing consumers (dashboard, briefings, reminders) keep working. They are
  never parsed back in.
- **Config:** `horizon.config.yaml` in the data dir is the behavior/registry
  source of truth (see `config.example.yaml`).

### State transitions (the "done" answer)

An item is ONE row with a stable `id`. `done` flips the SAME row:
`status='done'`, `completed_at=<date>`, `list_id='today'`,
`section='completed'`, and `source_list` records where it came from. A
completed record is provably the same todo that was added — no orphan records,
fully traceable.

### Usage

```bash
python3.11 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt

# Keep your personal configuration and data outside the code checkout.
export HORIZON_DATA_DIR=$HOME/.horizon
mkdir -p "$HORIZON_DATA_DIR"
# First setup only: do not overwrite an existing personal configuration.
cp -n config.example.yaml "$HORIZON_DATA_DIR/horizon.config.yaml"
python -m horizon add this-week "Example task" --high
python -m horizon list this-week --json
python -m horizon validate
```

Complete or move an item using its ID from the list output:

```bash
python -m horizon done this-week <id>
python -m horizon move this-week <id> today
```

The public repository contains the platform, a generic configuration template,
and fictional test fixtures. Your SQLite database, personal configuration,
rendered lists, logs, exports, and backups belong in a private data directory
outside this repository. Keep backup destinations private too. The ignore rules
provide an additional safeguard for common local data and backup paths.

### Development

```bash
# With the virtual environment above activated:
python -m unittest discover -s horizon/tests -t .
```

Tests create disposable data directories from entirely fictional fixtures.
They never load a user's existing planning files.
