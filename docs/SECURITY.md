# Your privacy and security

Your chats belong to you and the people you talk to. AnomyChat locks every message on your device before it leaves, and only the people in the chat can open it.

## What we keep private

- **Your messages, photos, files and voice notes.** Only people in the chat can open them.
- **Your calls.** Voice, video and screen sharing are encrypted from one device to the other.
- **Your room names and your own name.** The server stores them locked too.
- **Where your photos were taken.** The app removes the location before sending, unless you choose to send the original.
- **Your alerts.** They tell you there is a new message, but never show what it says.

You don't give a phone number or an email. There are no adverts, and nobody tracks you. Only people the administrator adds can join.

## Five easy ways to stay safe

1. **Pick a password you don't use anywhere else.** If you think someone knows it, change it in Settings. Your other devices are signed out right away.
2. **Save your recovery key.** Keep it in a password manager or on paper at home. It brings your older chats back when you get a new phone.
3. **Check your devices.** Your other devices tell you when a new one signs in, and you can sign it out right there. Settings → Your devices shows where you are signed in. You can sign out any of them from there.
4. **Compare emoji with people you know.** If you both see the same ones, you know it's really them.
5. **Ask when something changes.** If the app says someone's security identity changed, they probably made a new recovery key. Check with them before you accept.

## Common questions

**Can the person who runs the server read my chats?**
No. The server only holds locked messages. To deliver them, it does need to know usernames, who is in which room, and when messages and calls happen.

**What if I lose my phone?**
Sign in on another device and sign the lost one out under Your devices. Your recovery key brings back your older chats.

**What if I lose my recovery key?**
If you are still signed in and unlocked somewhere, make a new key there and you lose nothing. If not, ask your administrator to let you start again with a new key. Older messages stay locked.

**What if I forget my password?**
Ask for help on the sign-in page. Your administrator checks that it's you and gives you a temporary one.

**Can someone take a screenshot?**
The Android app blocks screenshots. In a browser, some can be noticed but not all. Anyone can still take a photo of a screen, so share private things with people you trust.

**Do disappearing messages really disappear?**
Yes, from the chat and from the server, when the sender's app is open. Someone may have saved a copy before that.

**Who can join through an invite link?**
Only people a room administrator approves. The link just lets them ask.

**Has anyone checked the encryption?**
Yes. AnomyChat uses the Matrix encryption library, which was [checked by independent experts in 2022](https://matrix.org/blog/2022/05/16/independent-public-audit-of-vodozemac-a-native-rust-reference-implementation-of-matrix-end-to-end-encryption/). AnomyChat itself is in beta and hasn't had its own outside review yet.

## If you run the server

- Use a long password for the administrator account, and keep it only for that.
- Install updates when they come out.
- Keep a backup in a second place. [Operations](OPERATIONS.md) shows how.
- Keep the Android signing key somewhere other than the server.

## Found a problem?

[Tell us](https://github.com/randhawa2132/anomychat/issues) which part of the app it's in, and say you'd like to share the details privately. Please leave out passwords and real messages.

<details>
<summary><strong>For technical readers</strong></summary>

- **Messages:** Matrix Rust crypto with `m.megolm.v1.aes-sha2`. The app refuses to send to rooms that are not encrypted. Keys go only to devices their owner has cross-signed. Message keys change daily or every 50 messages.
- **Names:** room names, topics and display names travel as encrypted events, and readable copies on the server are blanked. Usernames, and names set in other Matrix apps, stay visible to the server. Each account keeps a list of the message IDs that hold names and pictures, so the server can tell which messages those are, but not what they say. A group carries one readable mark that says it is a group, so no device shows it as a person while its name is still locked; the server already sees the member list. Your devices also share the names and pictures they have read with each other, as one account-data entry encrypted with a key made from your backup key, so a later sign-in is not left without a name whose message key missed the backup.
- **Files:** AES-256-CTR with a new key for each file, plus a SHA-256 check. The key travels inside the encrypted message. The server sees size, time and uploader. A file you save from a chat is an ordinary file.
- **Calls:** WebRTC with DTLS-SRTP. Group calls, up to 6 people, connect everyone to everyone. The server can see who joined, from which device, and when. The name on a group call invitation comes from the server.
- **Ringing:** rooms of up to 6 people can ring. An invitation to a call rings only when both people already share such a room.
- **Alerts:** browser alerts are encrypted for that browser and include the caller's username. Android alerts go through Firebase as a signal with codes in place of names. Google sees the device token, the timing and those codes.
- **Recovery:** the app creates the recovery key or 20-character phrase, so it is long and random. Anyone who chose their own phrase in an early version should make a new key.
- **On the device:** sign-in tokens are kept in browser storage and keys in IndexedDB, so protect your device and browser profile. Android system backup is off. About 50 recent messages for each room are saved, still encrypted. Members and times are not. The app lock on Android hides the chats but adds no encryption.
- **Web:** HTTPS with HSTS, and a Content-Security-Policy that blocks inline and third-party scripts and framing. The database and chat server are on private Docker networks.
- **Password help:** the public form gives the same answer for every username, is rate limited, and stores the username, time, status and a request ID.
- **Administrators** who are members of an encrypted room can read it like any other member. The admin panel leaves the region channels it creates and stays only in announcement rooms.
- **App updates:** the Android app downloads new versions from your own server, and only when you agree. It checks that each one is newer and signed with the same key, and Android checks the signature again.
- **Password only:** someone who has just the password cannot open older chats. They can see the room list. They cannot replace the account's keys or its saved message backup: the server allows that only from a device the account has signed, or once, within 24 hours, from the one device an administrator has allowed. Every sign-in gets a new device ID, so a trusted one cannot be reused.
- **Server trust:** whoever runs the server also delivers the web app, so its users rely on them to keep it unmodified.
- **Admin panel:** it has no second sign-in step yet. Opening it only through a VPN is a good extra.

</details>
