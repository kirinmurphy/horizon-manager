# Use your Mac's pages from your other devices with Tailscale

A page that runs on your Mac, at an address like `http://localhost:8790`, opens only on that Mac.
[Tailscale](https://tailscale.com) connects your own devices in a private network, so that your phone can open the page
too, from anywhere, without putting it on the public internet.

This guide shows how to do that by hand. It works for any page, and uses [Horizon](../README.md), this repository's
planner, as its example.

- [Share a page privately](#share-a-page-privately)

| Word | Meaning |
| --- | --- |
| Host | The Mac where the page runs |
| Tailnet | Your private Tailscale network: the devices signed in to it |
| Serve | The part of Tailscale that gives a page on the host a private `https://` address |
| Funnel | The part of Tailscale that makes a page **public**. This guide never uses it |
| Admin console | Tailscale's website for managing your tailnet: <https://console.tailscale.com> |

Names such as `my-mac.example-tailnet.ts.net` are examples. Use your own in the commands, and keep them out of this
repository.

## Share a page privately

At the end of this section, your phone opens a page that runs on your Mac, over Wi-Fi or mobile data.

```mermaid
flowchart LR
  phone["Phone<br/>signed in to Tailscale"] -- "opens https://my-mac.example-tailnet.ts.net" --> serve["Tailscale Serve<br/>on the host"]
  serve -- "passes the request to http://127.0.0.1:8791" --> page["Your page<br/>on the host"]
```

The page itself stays closed to the network. Only Serve listens for your other devices, and passes their requests on.

**Who can open it:** every device that your tailnet's access rules let through to the host. Unless you have changed
them, those rules let every device in the tailnet through, including those of anyone you invited. Serve adds no password
of its own, so if the page has no login, as with Horizon, anyone who can open it can use all of it. **Use a page with made-up content** until you have limited who can
connect.

### Before you start

- Tailscale is installed on the Mac and the phone, and both are signed in to the same tailnet.
- You can sign in to the admin console as its owner or an admin.
- The `tailscale` command works in Terminal:

  ```bash
  tailscale status
  ```

  If it says “command not found”, run this in each Terminal window you use, then try again:

  ```bash
  alias tailscale="/Applications/Tailscale.app/Contents/MacOS/Tailscale"
  ```

### Set it up

Run every command on the host.

1. **Check the Mac's name.** With HTTPS on, the names of the Mac and of your tailnet go into a public list of certificates,
   and cannot be taken out of it. The page's content does not. This shows the Mac's name. The tailnet's name is on the
   admin console's [DNS page](https://console.tailscale.com/admin/dns). If either reveals anything, change it in the admin
   console first:

   ```bash
   tailscale status --self --peers=false
   ```

2. **Turn on HTTPS.** On the same DNS page, enable MagicDNS if it is off, then choose Enable HTTPS. You do this once for the whole tailnet.

3. **Find the Mac's full name.** Open the Mac on the admin console's
   [Machines page](https://console.tailscale.com/admin/machines). The full name ends in `.ts.net`.

4. **Start the page** on a free port, here 8791. Either command will do. Leave its Terminal window open, because the page stops
   when you close it.

   For a test page, put it in a new folder of its own, because everything in that folder is shared:

   ```bash
   mkdir ~/shared-page && echo "Hello from my Mac" > ~/shared-page/index.html
   ```

   ```bash
   python3 -m http.server 8791 --bind 127.0.0.1 --directory ~/shared-page
   ```

   For Horizon, run only the first two lines of [Run Horizon v1](../README.md#run-horizon-v1), which build it. **Leave out the
   last one, `./bin/horizon`: on its own it opens your real planner.** Then run this in the repository's folder. It starts an empty
   planner, as long as the folder `~/horizon-rehearsal` does not exist yet. Horizon refuses addresses it does not know, so
   give it the full name from step 3. Other apps may have a similar setting, often called “allowed hosts”.

   ```bash
   HORIZON_V1_HOSTS=my-mac.example-tailnet.ts.net ./bin/horizon --port 8791 --data-dir ~/horizon-rehearsal
   ```

   Open <http://localhost:8791> on the Mac. Go on once it loads.

5. **Check that nothing is shared yet.** In a second Terminal window, run both:

   ```bash
   tailscale serve status
   ```

   ```bash
   tailscale funnel status
   ```

   The address is taken if you see something like this, with no port number after `.ts.net`:

   ```text
   https://my-mac.example-tailnet.ts.net (tailnet only)
   |-- / proxy http://127.0.0.1:3000
   ```

   Stop here in that case, because the next step would replace that page. Go on only if you know what it is and no longer need
   it: [stop sharing](#stop-sharing) it, then check again. If it says `Funnel on`, that page is public. Find out why before you
   share anything.

6. **Share the page:**

   ```bash
   tailscale serve --bg --https=443 http://127.0.0.1:8791
   ```

   `--bg` keeps it shared after you close Terminal, and after a restart. It does not start the page itself again: you do
   that, or a login item does.

   **This shares the port, not one page.** Until you [stop sharing](#stop-sharing), anything you start on port 8791 later is
   shared at the same address.

7. **Check what is shared.** Run the two commands of step 5 again. The first has to show your address going to
   `http://127.0.0.1:8791`. The second may repeat it, marked `tailnet only`. Neither may say `Funnel on`.

### Check it from the phone

| Tailscale on the phone | Connection | Open `https://` and the full name | Has to happen |
| --- | --- | --- | --- |
| On | Mobile data, with Wi-Fi off | In a new tab | The page loads |
| On | Wi-Fi | In a new tab | The page loads |
| Off | Mobile data, with Wi-Fi off | In a new tab | The page **does not** load |

If the page loads with Tailscale off, [stop sharing](#stop-sharing) at once: it is public.

These checks do not show that other devices are refused, or what else the phone can reach. Access rules decide that.
Before you share anything real, set them as in [Horizon's README](../README.md#reach-it-from-your-phone).

### Keep the Mac awake

The page loads only while the Mac is awake, logged in and online. To keep it awake for a while, plug it in and run this in
Terminal:

```bash
caffeinate -s
```

The screen can still turn off. The Mac can sleep again when you press Ctrl-C, close that window or unplug it. Leave the lid open,
because closing it normally puts a MacBook to sleep anyway. Lock the screen when you walk away; the page keeps working.

### When it does not load

Start at the top, and stop at the first one that is wrong.

| Look at | How | If it is wrong |
| --- | --- | --- |
| The page | Open <http://localhost:8791> on the Mac | Start it again, as in step 4 |
| Serve | `tailscale serve status` on the Mac | Share the page again, as in step 6 |
| The phone | The Tailscale app says Connected, in the same tailnet as the Mac | Turn it on, or sign in |
| The address | It starts with `https://` and is the full name, ending in `.ts.net` | Correct it. “Horizon does not answer to this address” means that the name in step 4 is wrong |
| The connection | `tailscale ping my-phone` on the Mac, with the phone's name from `tailscale status` | If there is no `pong`, turn Tailscale off and on on the phone, and check the access rules. If there is one, the phone may not be finding the name: check that Tailscale's DNS setting is on in its app |

**The address can fail on the host itself and still work on the phone.** This was seen on one Mac, and the cause is not
known. On the host, use the `localhost` address, and judge the private one from another device.

### Stop sharing

This stops the page shared in step 6, and nothing else:

```bash
tailscale serve --https=443 off
```

Then open the address on the phone in a new tab. It must not load. Stop the page with Ctrl-C in its Terminal window, and
`caffeinate` too if you started it.
