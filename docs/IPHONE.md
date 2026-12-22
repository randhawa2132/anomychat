# AnomyChat on iPhone

There are three ways to use AnomyChat on an iPhone. You do not need a Mac for any of them.

| | Cost | Lasts | Alerts when closed | Rings when locked |
| --- | --- | --- | --- | --- |
| **Website on the Home Screen** | Free | Yes | Yes, message and call alerts | No, a normal alert only |
| **App installed by yourself** | Free | 7 days, then install again | No | No |
| **App with an Apple developer account** | $99 a year | Yes | Needs extra work, see below | Needs extra work, see below |

**For most people the website is the best choice today.**

## Website on the Home Screen

1. Open your address in **Safari**.
2. Tap **Share**, then **Add to Home Screen**.
3. Open AnomyChat from the new icon and sign in.
4. Turn on alerts in **Settings → Notifications**.

## Why not just download the app, as on Android?

Apple does not let an iPhone install an app from a website. Every app has to be signed by an Apple account:

- A **free** Apple account can sign an app for your own phone, using a tool such as Sideloadly or AltStore on a computer. It stops opening after 7 days until you sign it again.
- A **paid** account can share the app with your group through Apple's TestFlight, or add it to registered phones.

## Getting the app file

GitHub builds the iPhone app on its own Mac computers each time the code changes, and starts it on a simulated iPhone to check that it opens. In your copy of the repository, open **Actions**, choose the newest **CI** run, and download **iphone**. It contains `AnomyChat-unsigned.ipa`, which is not signed yet.

## What is missing in the app

Alerts and ringing while the app is closed go through Apple and need a paid account, plus code that is not written yet. The app has been started on a simulated iPhone only, not tested on a real one.
