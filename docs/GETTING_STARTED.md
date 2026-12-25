# Set up your own private messenger

This guide is for people who have never run a server. You will copy a few lines, answer three questions, and end up with your own chat app at your own web address. Allow one to two hours, mostly waiting.

**The steps:** [1. Get three things](#1-get-three-things) · [2. Point your address at the server](#2-point-your-address-at-the-server) · [3. Open your router](#3-open-your-router-only-at-home) · [4. Install](#4-install) · [5. Add people](#5-add-your-people) · [6. Phones and alerts](#6-phones-and-alerts) · [7. Keep it safe](#7-keep-it-safe) · [Something is not working](#something-is-not-working)

### Words used here

| Word | What it means |
| --- | --- |
| **Server** | A computer that stays on so people can always reach your chat |
| **VPS** | A server you rent from a hosting company for a monthly fee |
| **Domain** | A web address you buy, such as `example.com` |
| **Terminal** | A window where you type commands instead of clicking |
| **Router** | The box that connects your home to the internet |

## 1. Get three things

**A computer that stays on.** Pick one:

| | An old laptop or PC at home | A rented VPS |
| --- | --- | --- |
| Cost | Electricity | A monthly fee |
| Who holds your data | You | The hosting company's disk, with messages still encrypted |
| Extra work | You must change router settings (step 3) | None |
| Choose this if | You want everything in your own hands | You want the easiest setup |

It needs at least 2 processor cores, 2 GB of memory and 40 GB of disk. 4 cores and 8 GB are more comfortable. This project itself runs on an old MSI GF63 laptop.

**Ubuntu 24.04 on that computer.** Ubuntu is a free operating system.

- *VPS:* choose **Ubuntu 24.04** when you order it. Nothing to install.
- *Old laptop or PC:* this **erases everything on it**, so copy your files off first. Then:
  1. On another computer, download [Ubuntu Server 24.04](https://ubuntu.com/download/server) and write it to a USB stick with [balenaEtcher](https://etcher.balena.io/).
  2. Plug the stick into the old computer and switch it on while tapping the boot menu key: F11 on MSI, often F12, F2 or Esc on others. Choose the USB stick.
  3. Follow the screens. When asked, tick **Install OpenSSH server**. Write down the name and password you choose.
  4. Connect it to your router with a cable.

**A domain.** Buy one from any domain seller, for example Namecheap or Cloudflare. If you own `example.com`, your chat can live at `chat.example.com` at no extra cost.

> **Choose the chat address carefully.** It becomes part of every username and cannot be changed later without starting again.

## 2. Point your address at the server

This tells the internet where your server is.

1. Find your server's public address, which is four numbers such as `203.0.113.10`. *VPS:* it is shown in your hosting account. *At home:* open [ipify.org](https://www.ipify.org/) on a device using the same internet connection.
2. Sign in where you bought the domain and open its **DNS** settings.
3. Add these two records:

| Type | Name | Value |
| --- | --- | --- |
| A | `chat` | your server's public address |
| A | `admin.chat` | the same address |

If you use Cloudflare, click the orange cloud on both so it turns **grey** ("DNS only"). Calls do not work through the orange one.

It can take from a few minutes to a few hours before the address works.

## 3. Open your router (only at home)

Skip this on a VPS. Your router blocks visitors by default, so you must let them through to the server.

1. Open your router's settings page. Its address is usually printed on the router, often `192.168.1.1`.
2. Find **DHCP** or **Address reservation** and give the server a fixed local address.
3. Find **Port forwarding** and send these to that local address:

| Port | Type | Used for |
| --- | --- | --- |
| 80 and 443 | TCP | Opening the app |
| 3478 | TCP and UDP | Calls |
| 49160 to 49200 | UDP | Calls |

Do not open any other ports.

**Check that your provider allows this.** Your router shows an "Internet" or "WAN" address. If it differs from the one ipify.org showed, your provider shares one address between several homes and visitors cannot reach you. Ask them for a "public IPv4 address", or use a VPS.

**Does your home address change now and then?** Turn on **Dynamic DNS** in the router, or the app stops opening after a change.

## 4. Install

**Open a terminal on the server.** *At home:* sign in on the machine itself. *VPS:* on Windows open **PowerShell**, on a Mac open **Terminal**, then type `ssh root@` followed by your server's address, and enter the password from your hosting company. Nothing appears while you type a password; that is normal.

**Copy this line, paste it, and press Enter:**

```sh
curl -fsSL https://raw.githubusercontent.com/randhawa2132/anomychat/main/install.sh -o install.sh && bash install.sh
```

It checks the computer, then asks three questions:

1. **Your web address**, such as `chat.example.com`. It also tells you if step 2 is not ready yet.
2. **Whether to set up calls.** Press Enter for yes.
3. **Your administrator name**, for the account that manages members.

It then installs everything, which takes roughly 5 to 20 minutes, and asks you to choose the administrator's password. Use at least 12 characters and keep it somewhere safe.

When it says **Done**, switch your phone to **mobile data** and open your address. You should see the sign-in page. The secure padlock can take a minute or two to appear the first time.

You can read [the installer](../install.sh) before running it. Prefer to do every step yourself? See the [deployment reference](DEPLOYMENT.md).

## 5. Add your people

Nobody can sign up by themselves. You create each account.

1. Open `https://admin.` followed by your address, for example `https://admin.chat.example.com`, and sign in with the administrator account.
2. Open **People**, press **Add person** and create an account for each person, **and one for yourself**. Keep the administrator account for managing only.
3. Give each person their password face to face or by phone.
4. Ask everyone to do two things at first sign-in: **change the password** and **save the recovery key**.

> **What is the recovery key?** Messages are locked so that nobody else can read them, not even you as the owner. The recovery key is each person's spare key. If someone loses their phone and has no recovery key, their old messages are gone for good.

To start chatting, press **+** next to Rooms, give the room a name, and type a username. The other person accepts the invitation under **Alerts**.

You can also share an **invite link**: open the room's menu, choose **Invite** and press **Create link**. Whoever opens it asks to join, and you approve them under **Alerts**. They need an account on your server first.

### Good to know about names

- **Two people cannot have the same username.** The server refuses a name that is taken.
- **Two people can show the same display name**, for example two people called Sam. Each account therefore has its own **ID**, such as `7K3M-Q9XD`. It never changes. People see theirs in **Settings**, everyone's are in **Room details**, and you can search by ID in the admin panel.

### When someone lost their recovery key

If they have no unlocked device left, they press **Lost your recovery key? → Start over** in the app. The app shows a 6-digit code, and the request appears in the admin panel under **Password help**. Ask for the code in person or by phone, and press **Allow** next to that same code. They have 24 hours to press **Start over** again on that device.

Is it your own administrator account? Then allow it on the server itself, in the AnomyChat folder:

```sh
cd infra/server && docker compose exec admin node infra/local/key-resets.mjs allow CODE
```

### Removing a person or a room

In the admin panel, open **People** or **Rooms**, press the name, then **Delete**. This cannot be undone.

- **A deleted person** is signed out everywhere and leaves every room. Messages they already sent stay with the people who got them. Their username can never be used again.
- **A deleted room** disappears for everyone, and its messages are erased from the server. Copies in older backups stay until those backups are deleted.
- Not sure? **Suspend** the person instead. You can undo that.

## 6. Phones and alerts

- **Android:** install the app from the [Releases page](https://github.com/randhawa2132/anomychat/releases). Android asks permission to install it, because it does not come from the Play Store. Open it and type your address, username and password.
- **iPhone:** open your address in Safari, tap **Share**, then **Add to Home Screen**. Open it from the new icon. More in [iPhone](IPHONE.md).
- **Computer:** open your address in Chrome, Edge, Firefox or Safari.

Turn on alerts in **Settings → Notifications**.

**One limit:** the ready-made Android app can chat and call on your server, but it cannot ring while it is closed. That needs a free Google Firebase project and your own copy of the app. A technical friend can follow [Android setup](ANDROID.md#enable-android-background-alerts). Alerts from Chrome on Android work without this.

## 7. Keep it safe

**Make backups.** If the disk breaks and you have no copy, everything is lost. [Operations](OPERATIONS.md) explains how. This part is more technical, so ask for help if you need it, but do not skip it.

**Install updates.** Run the same line from step 4 again. If you installed as `root` and now use your own account, end the line with `sudo bash install.sh` instead of `bash install.sh`. It sees that AnomyChat is installed and offers to update it. Accounts and chats are kept.

**Let Ubuntu update itself:**

```sh
sudo apt install -y unattended-upgrades
```

**Lock the door (recommended, more technical).** This blocks unused ports, stops password guessing over the network, and keeps a laptop running with its lid closed. Afterwards you can only sign in remotely with a key file, so set that up first:

1. *VPS with only `root`:* make your own account with `adduser sam`, then `usermod -aG sudo sam`. Use it from now on, because `root` sign-in is turned off.
2. On your own computer run `ssh-keygen -t ed25519`, then copy the key to the server with `ssh-copy-id sam@YOUR_SERVER_ADDRESS`.
3. Open a **second** terminal window and check that you can sign in without the password. **Do not continue until this works**, or you can lock yourself out.
4. On the server, go to the AnomyChat folder: `cd ~/anomychat`, or `cd /opt/anomychat` if you installed as `root`. Then run this with your home network's range:

   ```sh
   sudo bash infra/server/harden-host.sh 192.168.1.0/24
   ```

   On a VPS, use your home's public address followed by `/32`, and check that your hosting company offers a "rescue console" in case that address changes.
5. Open the ports for calls again:

   ```sh
   sudo ufw allow 3478
   sudo ufw allow 49160:49200/udp
   ```

## Something is not working

| What you see | What to do |
| --- | --- |
| The page does not open anywhere | Check the DNS records (step 2) and, at home, ports 80 and 443 (step 3) |
| It opens on mobile data but not on home Wi-Fi | Your router cannot reach itself. Look for **NAT loopback** or **Hairpin NAT** in its settings |
| "Not secure" warning | Wait five minutes. If it stays, port 80 is closed or the DNS records are wrong |
| Calls ring but there is no sound or picture | Ports 3478 and 49160 to 49200 are closed, or your public address changed |
| The installer stopped | Read the last line, fix that, and run it again |
| The installer says another website is running | Something else uses this computer for web pages. Use a different computer |
| "Older installation that needs one manual step" | Follow [Update code](DEPLOYMENT.md#update-code-without-overwriting-branding-or-data) |

Still stuck? Open the AnomyChat folder and run `cd infra/server && docker compose ps`. Every line should say `Up`. For one that does not, `docker compose logs NAME` shows why. You can [ask for help on GitHub](https://github.com/randhawa2132/anomychat/issues). Remove your address, names and passwords from anything you paste there.

---

Made by **Sukh Randhawa** · [techydezires.com](https://techydezires.com)
