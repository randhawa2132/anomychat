# AnomyChat

A private messenger that a family, team or community runs on its own computer. Chats, files and calls are end-to-end encrypted, accounts need no phone number, and only people you add can join. It is built on [Matrix](https://matrix.org/), an open standard, and works in the browser and as an Android app.

**Status:** suitable for testing and small groups. It has not been independently audited, so do not rely on it where lives or legal safety are at stake. No software can be guaranteed free of vulnerabilities.

**Made by Sukh Randhawa** · [techydezires.com](https://techydezires.com)

## Quick install

On a computer or VPS with **Ubuntu 24.04**, once your web address points to it:

```sh
curl -fsSL https://raw.githubusercontent.com/randhawa2132/anomychat/main/install.sh -o install.sh && bash install.sh
```

It asks for your web address, whether to set up calls, and an administrator name, then installs everything. Run it again later to update. New to servers? The [setup guide](docs/GETTING_STARTED.md) explains each step in plain words.

## Documentation

| I want to… | Read |
| --- | --- |
| Set up my own server, with no technical knowledge | **[Setup guide](docs/GETTING_STARTED.md)** |
| Decide whether self-hosting suits my group, and compare it with Signal, WhatsApp, Telegram and Slack | [Why run your own messenger?](docs/WHY_SELF_HOST.md) |
| Know what is protected and what is not | [Security and privacy](docs/SECURITY.md) |
| Check hardware and software needs | [Requirements](docs/REQUIREMENTS.md) |
| Look up deployment details and update steps | [Deployment reference](docs/DEPLOYMENT.md) |
| Back up, restore and maintain it | [Operations](docs/OPERATIONS.md) |
| Install or build the Android app | [Android](docs/ANDROID.md) |

## Features

- **Chat:** direct and group rooms, replies, reactions, @mentions, forwarding, editing, typing indicators, search, disappearing messages, voice notes, view-once media, several photos at once with a caption, and files up to 100 MB.
- **Calls:** one-to-one voice, video and screen sharing, and group calls for up to 6 people, also picked from different rooms. Hold and resume, a second call while in a call, call back from the chat, and who is in a group call before you join.
- **Alerts:** message, incoming call and missed call alerts that never contain message text. Android rings full-screen with Answer and Decline.
- **App updates:** the Android app can tell you about a new version and download it from your own server.
- **Your devices:** see every signed-in device and sign any of them out from another one.
- **Privacy:** encrypted messages, files, room names and display names; recovery keys; emoji device verification; screenshots blocked in the Android app, and an optional fingerprint or PIN lock there. Photos lose their location before they are sent.
- **Administration:** a web panel for accounts, rooms, password help, branding and server health.

## Who it is for

- **Personal:** families, friends, clubs and sports teams who want photos, plans and calls in one private place, without phone numbers.
- **Business:** sales and field teams, shops, trades, agencies and small offices who want staff chat on their own hardware, with accounts they control.

See [examples for each](docs/WHY_SELF_HOST.md#who-uses-it-and-for-what), including where it does not fit.

## What you need

A 64-bit computer or VPS with 2 CPU cores, 2 GB of memory and a 40 GB SSD at minimum (4 cores and 8 GB recommended), Ubuntu 24.04, and a domain name. The project itself runs on an old MSI GF63 laptop. Docker installs everything else.

## Develop on any desktop

Requires Node.js 22.12+ and npm. Clone this repository, then:

```sh
npm ci
npm run build
npm run dev
```

The local web client opens at `http://127.0.0.1:5173/`. Follow [local development setup](infra/local/README.md) for an isolated Synapse test server. Build the native projects with `npm run mobile:sync`. Never commit `.env`, local databases, server `data/`, signing keys, or test passwords; `.gitignore` excludes them. Copy secrets through a separate secure backup when moving machines.

Run `npm ci`, then `npm ci --prefix infra/local/push`, then `npm test` for the test suite.

## Current limits

- The server's operator can see who talks to whom and when, but not normally what is said. See [Security](docs/SECURITY.md).
- Lose both your devices and your recovery key, and old messages cannot be recovered by anyone.
- Android background alerts need your own Firebase project. The iPhone app builds on GitHub, but Apple needs a paid account for lasting installs and background alerts. See [iPhone](docs/IPHONE.md).
- Browsers cannot detect every screenshot or screen recording, and nothing stops a photo taken with another camera.
- The admin panel has no second sign-in factor. Use a strong, unique password.
- Each installation serves one group on one machine, with no automatic failover. Backups are your responsibility.

## License

Apache-2.0. See [LICENSE](LICENSE). Third-party Matrix, Synapse, Capacitor, Caddy, PostgreSQL, and Android components keep their own licenses.
