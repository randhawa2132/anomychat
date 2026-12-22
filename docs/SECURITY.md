# Security and privacy model

This document describes the shipped code and its limits. It is not an independent audit or a claim that the system cannot be hacked.

## What is encrypted

| Data | Protection | Who can still see it |
| --- | --- | --- |
| Room messages and call signalling | The Matrix JavaScript SDK initializes Rust crypto. New private rooms created by this app enable `m.megolm.v1.aes-sha2`; encrypted room events are decrypted on clients. | Room members and their trusted devices; anyone controlling one of those devices or its recovery key. |
| Reactions | Sent as encrypted room events. | Room members. |
| Room names, topics, display names | Sent as encrypted room events, and the readable copies on the server are blanked by a member allowed to change them. | Room members. Usernames, and names set by other Matrix apps, stay visible to the server. |
| Files, images, voice notes | The client generates an AES-256-CTR key for each upload, uploads ciphertext as `application/octet-stream`, and sends the decryption key plus SHA-256 ciphertext hash inside the encrypted room message. | Room members with message keys; a compromised endpoint. The server stores ciphertext but sees size, upload time, and uploader. |
| Voice/video/screen share media | WebRTC uses DTLS-SRTP media encryption between peers. A TURN relay, if configured, relays encrypted media. | Call participants and compromised endpoints. Peers may learn each other's IP addresses. Group calls also publish who joined, from which device and when, which the server can read. |
| Browser push | The gateway sends a generic "New message" or "Incoming call" alert without names or message text. | The browser push provider sees a subscription endpoint, notification timing, and generic payload. |
| Android push | The gateway sends only a signal through Firebase Cloud Messaging: message, call, missed or answered. The phone adds the chat name itself, from its own private storage. Rooms are named by a code that differs on every device. | Google sees the device registration token, notification timing, the room code, and generic payload. The server stores the registration token and a private Firebase service-account key. |
| Transport | Caddy serves public endpoints over HTTPS with HSTS and a Content-Security-Policy that forbids inline scripts, framing and third-party script sources. PostgreSQL and Synapse are on private Docker networks. | TLS endpoints, server operator, and network providers can still see connection metadata. |

The app blocks sending text and attachments to rooms that are not marked encrypted, but room membership and encryption state should be verified on each client. Other Matrix clients and malicious clients can behave differently.

## Device verification

Signing in publishes and self-signs this account's cross-signing keys the first time, so other devices can be checked. If the account already has an identity, this device does not replace it: verify this device from another one, or restore the recovery key, to sign it instead. **Your devices** can sign out any other device after checking the password: it loses access at once, and erases its keys the next time it connects. Devices their owner has not confirmed never receive new message keys, so they are listed but do not raise a warning in chats. **Your devices** lists each device as verified or unverified and can verify another one of your devices by comparing emoji (SAS). A room whose members still have unverified devices shows a warning above the timeline, and **Room details** can start verification with that member. The app encrypts only to devices their owner has signed, so a new sign-in must first be verified or given the recovery key.

**A stolen password is still serious.** With it, someone can replace the account's whole encryption identity and sign their own device. They cannot read older messages, but could receive new ones. The app notices the change, warns the other members and pauses sending until each of them accepts the new identity. If you see that warning, ask the person directly before accepting.

 Comparing emoji with *other people* remains optional. Compare emoji in person or over a channel you already trust, and do not confirm codes relayed by someone you cannot identify.

## What the server sees

The homeserver needs to route events and manage accounts. It can see user IDs, device IDs, room membership, event timing, message sizes, encrypted media blobs, IP addresses, and presence information. When a call starts, the app asks the push gateway to ring the room, so the server also learns that a call is happening, and whether it was missed or answered. Administrators may see account and room metadata. An administrator account that is *joined* to an encrypted room also receives that room's message keys like any other member: the admin portal therefore leaves the province channels it creates, and stays only in announcement rooms, where it is the designated poster. The server cannot normally decrypt correctly encrypted room bodies without device keys, but it can deny service, modify server-side metadata, add devices if account credentials are compromised, or serve malicious web code if the server is taken over. **A self-hosted web client requires trusting the web server not to replace the client JavaScript.**

## Recovery and local storage

Matrix recovery keys back up encrypted message keys. The app always generates the key or 20-character phrase; you cannot type your own, because a guessable phrase could be cracked from a copied backup. Anyone who chose their own phrase in an earlier version should replace it. Save the key outside the app. Anyone with the recovery key and sufficient account access may recover history. Losing all device keys and the recovery key can make old messages permanently unreadable. Password sign-in alone does not recover encrypted history.

If the recovery key is lost, **Settings → Make a new recovery key** on a device that is still unlocked replaces it and loses nothing. On a locked device, **Lost your recovery key? → Start over** asks for the account password, then creates a new encryption identity, backup and key. If the device still holds the identity and only the backup is locked, just the backup and key are replaced and contacts notice nothing. Messages that device cannot already read are lost for good. After a new identity, contacts are warned and must accept the new identity before they can send. Someone who knows only the password can start over too, but cannot read earlier messages, and the warning reveals it.

Signed-in members can change their password using Matrix user-interactive authentication with the current password; other devices are signed out. A signed-out member can submit a password help request from the login screen. The public endpoint always gives the same response for known and unknown usernames, limits submissions by address, and stores only a username, time, status, and random request ID. An administrator must verify identity through a trusted channel, then set a temporary password in the admin panel. Synapse signs out all devices on reset. The password is sent to Synapse and is not kept in the request file or action log. The admin must deliver it privately. **Neither password flow restores message keys**; the member needs their separate Matrix recovery key or another trusted device to recover encrypted history.

The web client stores its Matrix access token in browser local storage and crypto material in IndexedDB. A person who controls the unlocked device, browser profile, malicious extension, or injected same-origin script may read content or act as the account. The Android app is a Capacitor WebView; native secret isolation has not been independently reviewed. Android OS backup is disabled for the app, and the iPhone project excludes its web data from iCloud and computer backups.

## Calls and limitations

One-to-one and group calls (up to 6 people) use the Matrix SDK's WebRTC implementation in encrypted rooms. In a group call every participant connects directly to every other. Call signalling is room traffic; media uses WebRTC encryption. The app has not undergone an independent call privacy audit. An optional TURN relay is included but requires explicit setup; calls may fail across carrier networks or strict NAT until it is configured and tested. The TURN operator sees connection metadata and relays encrypted media. No call recording is built in, but participants can record externally. Screen sharing exposes whatever appears on the shared screen.

## Risks of hacking or decryption

1. **Account or device takeover:** phishing, reused passwords, malware, a lost unlocked phone, or a stolen recovery key can reveal messages. Matrix E2EE does not protect a compromised endpoint.
2. **Unverified devices and members:** a malicious or wrongly invited room member receives legitimate room keys. Only invite people you know, and compare emoji with them.
3. **Web server or supply-chain compromise:** an attacker who changes the served JavaScript or a dependency can steal plaintext and keys when users load the app. Pin dependencies, review updates, and protect the server and GitHub account.
4. **Metadata exposure:** E2EE does not hide who communicates, when, room sizes, IPs, or attachment sizes from the homeserver. Call peers may see each other's network addresses.
5. **Admin access:** the public admin portal currently uses a Matrix administrator password and a short-lived cookie, without built-in MFA. Repeated failed sign-ins from one address are throttled, and the caller's address is passed to Synapse so its own login limits apply per client. A compromised administrator can still manage users and metadata. Use a dedicated admin account, a strong unique password, and consider restricting admin access behind a VPN or identity-aware proxy before a high-risk deployment.
6. **Backups and availability:** stolen server backups expose metadata and ciphertext; stolen device/recovery keys can decrypt associated content. No off-device backup is configured by default. A server or disk failure can still destroy service and unrecovered history.
7. **Client-controlled privacy features:** disappearing messages are deleted from the server by the sender's app, so they can stay there, still encrypted, until that app is next open. Signing out first leaves them in place. Disappearing messages, view-once attachments, and screenshot notices cannot prevent every capture. The Android app blocks screenshots and recording; the iPhone app reports them; browsers report printing and some shortcuts only. None of this stops another camera, copies, modified clients, or offline preservation.

No encryption protocol is a substitute for patching, secure devices, identity checks, reliable backups, and operational monitoring. Security issues can be reported privately to the repository owner through GitHub's private vulnerability reporting if enabled; do not post secrets or private message contents in public issues.
