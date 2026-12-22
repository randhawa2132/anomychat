# From zero to a working server

This guide takes you from an empty computer to a private messenger your group can use. Allow an afternoon. You do not need to be a programmer, but you will copy commands into a terminal.

**In this guide:** [1. Pick a machine](#1-pick-a-machine) · [2. Install Ubuntu](#2-install-ubuntu) · [3. Connect a domain](#3-connect-a-domain) · [4. Open your router](#4-open-your-router-home-servers-only) · [5. Install Docker](#5-install-docker) · [6. Install AnomyChat](#6-install-anomychat) · [7. Create accounts](#7-create-accounts) · [8. Calls](#8-make-calls-reliable) · [9. Notifications](#9-notifications) · [10. Lock it down](#10-lock-down-the-machine) · [11. Back up](#11-back-up) · [Problems](#when-something-does-not-work)

## 1. Pick a machine

You can use an old laptop or desktop at home, or rent a small server (a VPS). Both run the same software.

| | Old laptop or PC at home | Rented VPS |
| --- | --- | --- |
| Cost | Electricity only | Monthly fee |
| Who holds the disk | You | The hosting company |
| Setup | Router ports must be opened | No router; public address included |
| Power or internet cut | Server goes offline (a laptop battery covers short power cuts) | Rare |
| Best for | Keeping data physically in your hands | Poor home internet, or a provider that blocks incoming connections |

### Hardware

| | Minimum | Recommended |
| --- | --- | --- |
| Processor | 2 cores, 64-bit | 4 cores |
| Memory | 2 GB (4 GB if you also build on it) | 8 GB |
| Disk | 40 GB SSD | 250 GB SSD or more; photos and files use most of it |
| Internet | 10 Mbit/s upload | 20 Mbit/s upload or more, by cable |
| Graphics card | Not needed | Not needed |

These are planning figures, not load-tested limits.

**A real example.** This project runs on an old MSI GF63 gaming laptop: Intel i5-11400H, 8 GB memory, 512 GB SSD, Ubuntu 24.04. With a small group and nobody active, all six containers together use about 250 MB of memory and almost no processor time. The laptop also runs several other services.

## 2. Install Ubuntu

1. Download **Ubuntu Server 24.04 LTS** from [ubuntu.com/download/server](https://ubuntu.com/download/server). The desktop edition of 24.04 works too.
2. Write it to a USB stick with [balenaEtcher](https://etcher.balena.io/) or Rufus. **Installing erases the computer's disk**, so copy off anything you need first.
3. Start the computer from the USB stick. On MSI laptops press **F11** at power-on for the boot menu; other brands often use F12, F2 or Esc.
4. During installation, tick **Install OpenSSH server**. Consider turning on **disk encryption (LUKS)**: it protects the data if the machine is stolen, but someone must type the passphrase after every restart.
5. Connect the machine by network cable, sign in, and update it:

```sh
sudo apt update && sudo apt upgrade -y
sudo apt install -y git openssl
```

For a VPS, choose the Ubuntu 24.04 image in your provider's control panel and start at step 5.

## 3. Connect a domain

You need a domain name, such as `example.com`, from any registrar. People will open `https://chat.example.com`.

> **Choose carefully.** The address becomes part of every username (`@sam:chat.example.com`) and cannot be changed later without starting again.

Find your public address by running `curl -4 ifconfig.me` on the server. Then add two records at your DNS provider:

| Type | Name | Value |
| --- | --- | --- |
| A | `chat` | your public IPv4 address |
| CNAME | `admin.chat` | `chat.example.com` |

- **Using Cloudflare?** Set both records to **DNS only** (grey cloud). The orange-cloud proxy does not carry calls and can block large files.
- **Does your home address change?** Many home connections get a new address now and then. Use your router's Dynamic DNS feature or a small updater such as `ddclient`, or the site will stop loading after a change.

Check it with `getent hosts chat.example.com`. New records can take from minutes to a few hours.

## 4. Open your router (home servers only)

First, in your router's settings, reserve a fixed local address for the server. `ip -4 addr` on the server shows its current one, for example `192.168.1.50`. Then forward these ports to it:

| Port | Type | Purpose |
| --- | --- | --- |
| 80 | TCP | Getting the HTTPS certificate |
| 443 | TCP | The app |
| 3478 | TCP and UDP | Calls |
| 49160–49200 | UDP | Calls |

Do **not** forward 22, 5174, 5432 or 8008.

> **Calls ring but have no sound or picture between different networks?** Port 3478 or 49160–49200 is closed, either in the router or in the server's firewall (see step 10).

**Check for carrier-grade NAT.** Compare the internet (WAN) address in your router with the one from `curl -4 ifconfig.me`. If they differ, your provider shares one address between customers and incoming connections cannot reach you. Ask the provider for a public IPv4 address, or use a VPS.

## 5. Install Docker

Docker runs every part of the server, so you do not install databases or web servers by hand.

```sh
git clone https://github.com/randhawa2132/anomychat.git
cd anomychat
sudo bash infra/server/bootstrap-host.sh
```

Log out and back in, then check that `docker run --rm hello-world` prints a welcome message. The script supports Ubuntu 24.04; for other systems follow [Docker's instructions](https://docs.docker.com/engine/install/).

## 6. Install AnomyChat

Run these from the `anomychat` folder. Replace `chat.example.com` with your own address.

```sh
# Build the app (uses Docker, so Node.js is not needed on the server)
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD":/app -w /app node:22 \
  sh -c "npm ci && npm run build"

# Create the server's keys and settings, then publish the app
bash infra/server/setup.sh chat.example.com
bash infra/server/deploy-web.sh

# Start everything
cd infra/server
docker compose up -d --build
docker compose ps
```

Every line in the last command's output should say `Up`. The HTTPS certificate is obtained automatically within a minute or two.

Using **mobile data, not your home Wi-Fi**, open `https://chat.example.com`. You should see the sign-in page.

`setup.sh` creates secret keys in `infra/server/.env` and `infra/server/data/`. Never share them or upload them to GitHub.

### What was installed

| Part | Job |
| --- | --- |
| [Caddy](https://caddyserver.com/) | HTTPS and automatic certificates |
| [Synapse](https://github.com/element-hq/synapse) | The Matrix server: accounts, rooms, message delivery |
| PostgreSQL | Database |
| Push gateway | Sends "New message" and "Incoming call" alerts without message content |
| Admin panel | Accounts, rooms and branding |
| [coturn](https://github.com/coturn/coturn) (step 8) | Helps calls connect between different networks |

## 7. Create accounts

Strangers cannot register: only you create accounts. Make the first administrator from `infra/server`:

```sh
docker compose exec synapse register_new_matrix_user -c /data/homeserver.yaml http://localhost:8008
```

Use a long password and answer **yes** to "Make admin". Then:

1. Open `https://admin.chat.example.com`, sign in, and add your members.
2. Give each person their temporary password face to face or by phone.
3. Ask each person to sign in, **change the password**, and **save their recovery key**.

> **The recovery key matters.** Messages are encrypted, so nobody, including you, can restore someone's old messages without it. A device that is still signed in and unlocked can make a new key in Settings. Otherwise, **Lost your recovery key?** starts over without the old messages.

Use the administrator account only for administration, and a normal account for chatting.

## 8. Make calls reliable

Calls between home Wi-Fi and mobile networks usually need a relay. From `infra/server`:

```sh
bash setup-turn.sh YOUR_PUBLIC_IPV4 YOUR_SERVER_LOCAL_IPV4
docker compose --profile turn up -d turn
docker compose restart synapse
```

At home the second address is the local one, such as `192.168.1.50`. On a VPS without a private address, enter the public address twice. Test a call with one person on Wi-Fi and the other on mobile data. Group calls support up to 6 people.

## 9. Notifications

- **Browsers:** each person turns alerts on in **Settings → Notifications**. On iPhone, first use **Share → Add to Home Screen** and open the app from there.
- **Android app:** background alerts need a free Firebase project. Follow [Android setup](ANDROID.md#enable-android-background-alerts).

## 10. Lock down the machine

**On a VPS that only has `root`:** create your own account first with `adduser you` and `usermod -aG sudo you`, and use it below. The script turns off `root` sign-in.

1. From your own computer, set up key sign-in: `ssh-keygen -t ed25519`, then `ssh-copy-id you@192.168.1.50`. Open a second terminal and confirm it works **before continuing**, or you may lock yourself out.
2. For a home server, run this with your own network range. It turns off SSH passwords, allows SSH only from your network, blocks unused ports, and keeps a laptop running with its lid closed:

   ```sh
   sudo bash infra/server/harden-host.sh 192.168.1.0/24
   ```

   On a VPS, use your own home address followed by `/32` instead, and make sure the provider offers a rescue console in case that address changes.
3. If you set up calls, open their ports:

   ```sh
   sudo ufw allow 3478
   sudo ufw allow 49160:49200/udp
   ```

4. Install security updates automatically: `sudo apt install -y unattended-upgrades`.

## 11. Back up

Set up [encrypted backups](OPERATIONS.md) to a different disk or location, and practise restoring one. A server without a tested backup is one disk failure away from losing everything.

To update later, follow [Update code](DEPLOYMENT.md#update-code-without-overwriting-branding-or-data).

## When something does not work

| Problem | Likely cause |
| --- | --- |
| Site works on mobile data but not home Wi-Fi | Your router cannot loop back to itself. Add a local DNS entry pointing the domain at the server's local address |
| Site does not load anywhere | Check DNS, ports 80 and 443, and carrier-grade NAT (step 4) |
| Certificate warning | Port 80 or DNS is not ready. See `docker compose logs caddy` |
| `permission denied` from Docker | Log out and back in after step 5 |
| `Pool overlaps` when starting | Another Docker network uses the same range. Change `EDGE_SUBNET` in `.env` and the matching `ip_range_whitelist` in `data/synapse/homeserver.yaml` |
| Calls connect without sound | TURN ports are not open (steps 4, 8 and 10), or your public address changed |
| A part keeps restarting | `docker compose ps`, then `docker compose logs NAME` |
