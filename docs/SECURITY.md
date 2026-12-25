# Security and privacy

AnomyChat keeps conversations between the people in them. This page explains how, and what you can do to keep your account safe.

**In short**

- Messages, files, room names, display names and calls are end-to-end encrypted. They are locked on your device and opened only on the devices of the people in the chat.
- The server stores scrambled data. The person who runs it cannot read your chats.
- Accounts need no phone number or email, and only people the administrator adds can join.
- There are no adverts and no tracking.

AnomyChat is in **beta** and has not had an outside security review yet. The encryption inside it comes from the Matrix project, whose encryption library was [independently audited in 2022](https://matrix.org/blog/2022/05/16/independent-public-audit-of-vodozemac-a-native-rust-reference-implementation-of-matrix-end-to-end-encryption/).

## What is protected

| | How | Who can open it |
| --- | --- | --- |
| Messages and reactions | End-to-end encrypted | People in the room |
| Photos, files and voice notes | Each one is locked with its own key. Photos lose their location and camera details first, unless you choose to send the original. | People in the room |
| Room names, topics and display names | End-to-end encrypted | People in the room |
| Voice, video and screen sharing | Encrypted between the people in the call | People in the call |
| Alerts on your phone or browser | They never contain message text | Only you see names, which your own device adds on Android |
| Chats saved on your device | Kept encrypted, and erased when you sign out | You |

## Keep your account safe

1. **Use a password you use nowhere else.** If you think someone knows it, change it in Settings. That signs out your other devices.
2. **Save your recovery key** outside the app, for example in a password manager. It opens your older chats on a new device. Nobody else can look it up or replace it for you.
3. **Look at Settings → Your devices** now and then, and sign out any device you don't recognise.
4. **Compare emoji** with the people you talk to, in person or on a call. It confirms you are really talking to them.
5. **If the app says someone's security identity changed,** ask them directly before you accept. It usually means they made a new recovery key. It can also mean someone else has their password.

## Good to know

- **A password alone does not open older chats.** Someone who has it can sign in, see your list of rooms and start over with a new key. That replaces your saved message backup. Your contacts are warned, and sending to that account pauses until they accept.
- **Lost your recovery key?** A device that is still unlocked can make a new one, and you lose nothing. If every device and the key are gone, older messages cannot be opened again.
- **Forgot your password?** Ask from the sign-in page. The administrator checks it is you and gives you a temporary one. Your older chats still need your recovery key.
- **Screenshots:** the Android app blocks them. The iPhone app tells the room. A browser can notice printing and some shortcuts, but not every screenshot.
- **Disappearing and view-once messages** keep chats tidy, but anyone can still photograph a screen. Your app deletes disappearing messages from the server when it is open.
- **Calls** connect people directly when possible, so the other person's device can see your network address. Otherwise the call passes through your server, still encrypted.
- **Blocking** hides someone's messages, calls and invitations from you. They can still read what you write in rooms you share.
- **Invite links** only let someone ask to join. A room administrator approves each person.

## What the server can see

Like any messenger, the server needs some information to deliver messages. Its operator can see usernames, who is in which room, when messages and calls happen, their size, network addresses, and your blocked and muted lists. The operator cannot see what you write, send or say.

You also rely on the operator to run an unmodified copy of the web app. With AnomyChat, that is someone in your own group instead of a company.

## For server owners

- Use a long, unique administrator password. The admin panel does not have a second sign-in step yet, so you may want to open it only through a VPN.
- Install updates for the server and AnomyChat, and keep the Android signing key off the server.
- Keep a backup on another machine, and treat it as private. See [Operations](OPERATIONS.md).
- Give SSH, Docker and your domain account the same care as the server itself.

## Report a problem

Found something that looks wrong? [Open an issue](https://github.com/randhawa2132/anomychat/issues) saying which part it concerns and that you would like to share the details privately. Leave out the details, real messages and passwords.

<details>
<summary><strong>Technical details</strong></summary>

- **Messages:** Matrix Rust crypto with `m.megolm.v1.aes-sha2`. The app refuses to send to rooms that are not encrypted. Keys go only to devices their owner has cross-signed. Message keys change daily or every 50 messages.
- **Names:** room names, topics and display names travel as encrypted events, and readable copies on the server are blanked. Usernames, and names set in other Matrix apps, stay visible to the server. Each account keeps a list of the message IDs that hold names and pictures, so the server can tell which messages those are, but not what they say.
- **Files:** AES-256-CTR with a new key for each file, plus a SHA-256 check. The key travels inside the encrypted message. The server sees size, time and uploader. A file you save from a chat is an ordinary file.
- **Calls:** WebRTC with DTLS-SRTP. Group calls, up to 6 people, connect everyone to everyone. The server can see who joined, from which device, and when. The name on a group call invitation comes from the server.
- **Ringing:** rooms of up to 6 people can ring. An invitation to a call rings only when both people already share such a room.
- **Alerts:** browser alerts are encrypted for that browser and include the caller's username. Android alerts go through Firebase as a signal with codes in place of names. Google sees the device token, the timing and those codes.
- **Recovery:** the app creates the recovery key or 20-character phrase, so it is long and random. Anyone who chose their own phrase in an early version should make a new key.
- **On the device:** sign-in tokens are kept in browser storage and keys in IndexedDB, so protect your device and browser profile. Android system backup is off, and the iPhone app asks iOS to leave its data out of backups. About 50 recent messages for each room are saved, still encrypted. Members and times are not. The app lock on Android hides the chats but adds no encryption.
- **Web:** HTTPS with HSTS, and a Content-Security-Policy that blocks inline and third-party scripts and framing. The database and chat server are on private Docker networks.
- **Password help:** the public form gives the same answer for every username, is rate limited, and stores the username, time, status and a request ID.
- **Administrators** who are members of an encrypted room can read it like any other member. The admin panel leaves the region channels it creates and stays only in announcement rooms.
- **App updates:** the Android app downloads new versions from your own server, and only when you agree. It checks that each one is newer and signed with the same key, and Android checks the signature again.

</details>
