# Why run your own messenger?

AnomyChat gives a closed group, such as a family, team, club, clinic or community, a messenger that runs on its own computer. This page explains what you gain, what you take on, and how it compares with well-known apps.

## What you gain

- **You hold the data.** Accounts, encrypted messages and files sit on your disk, not in a company's cloud.
- **Messages stay encrypted on the server.** Even the person running it sees scrambled data, not conversations.
- **No phone number.** Accounts are a username and password that you issue. Nobody uploads a contact list.
- **Closed by default.** There is no public sign-up, and the server does not connect to other Matrix servers.
- **No adverts and no per-user fee.** You pay for the machine, internet and domain.
- **Open source and open standard.** You can read the code, change it, and use the [Matrix protocol](https://spec.matrix.org/) without being tied to one company.

## What you take on

- **You are the support team.** Updates, backups and outages are your job.
- **Your uptime depends on your machine**, power and internet connection.
- **The operator must be trusted.** They cannot normally read messages, but they can see who talks to whom and when, and a dishonest operator could serve a tampered web app.
- **It has not had an independent audit.** Large messengers have more engineers and outside reviewers.

## How it compares

| | AnomyChat | Signal | WhatsApp | Telegram | Slack |
| --- | --- | --- | --- | --- | --- |
| End-to-end encrypted messages | Yes, in every room the app creates | [Yes, always](https://signal.org/legal/) | [Yes, personal messages](https://www.whatsapp.com/legal/privacy-policy) | [Only secret chats; normal and group chats are not](https://telegram.org/faq) | [Encrypted in transit and at rest](https://slack.com/trust/security), which is not the same thing |
| Encrypted room names | Yes | Yes | [No](https://www.whatsapp.com/privacyquestions) | No | No |
| Phone number needed | No | [Yes, to register](https://signal.org/blog/phone-number-privacy-usernames/) | Yes | Yes | No |
| Runs on your own server | Yes | Not officially | No | No | No |
| Who sees who-talks-to-whom | Your server's operator | Signal is designed to keep very little | WhatsApp | Telegram | Slack and your workspace |
| Group calls | Up to 6 people | Larger | Larger | Larger | Larger |
| Independent review | Encryption library [audited in 2022](https://matrix.org/blog/2022/05/16/independent-public-audit-of-vodozemac-a-native-rust-reference-implementation-of-matrix-end-to-end-encryption/); this app has not been | Extensively studied | Uses the Signal protocol; app is closed source | Own protocol | Commercial certifications |

Checked in December 2026. Products change, so follow the links for current details.

### What feels familiar

Replies, emoji reactions, editing, typing indicators, search, voice notes, files up to 100 MB, disappearing messages, view-once media, voice and video calls, and emoji device verification all work much as they do elsewhere.

### Compared with Element

[Element](https://element.io/) is the best-known Matrix app and uses the same kind of server. AnomyChat is a smaller package aimed at one closed group: app, server, admin panel and alerts are set up together. Element is more mature and better for large organisations or for talking to other Matrix servers.

## Is it right for you?

**A good fit:** a group of people who know each other, someone willing to look after a server, and a wish to keep data in-house.

**Choose something else if:**

- lives or legal safety depend on it: use **Signal**, which is far more widely reviewed;
- nobody can look after updates and backups;
- you need certified compliance, guaranteed uptime or hundreds of users.

Ready? [Set up a server from zero](GETTING_STARTED.md), or read [how the security works](SECURITY.md).
