# Vibing Room

Start a room, send the invite link, and the two of you are in: video or voice call, YouTube playing in sync, screen sharing, chat, voice notes and reactions. Everything is free to use.

## Try it in two minutes

No accounts or setup needed. With `web/config.js` empty, the app runs in **demo mode** and keeps everything in your browser.

1. Put the `web` folder online: drag it onto Netlify (**Add new project → Deploy manually**), or run `npx serve web` on your computer and open the address it prints. Double-clicking `index.html` won't work.
2. Type a name and press Continue. Press **Start a room**, then **Copy invite link**.
3. Open a **second tab**, paste the link into the address bar, and sign in with a different name. You're both in the room.
4. Try a message, a voice note, a reaction, a video call, a screen share, and **Watch YouTube**.

## How rooms work

- A room is for **two people**. Whoever starts it gets an invite link.
- The **first person to open the link** takes the second seat. After that the link stops working and nobody else can get in.
- Either person can close the room from its menu; that deletes the conversation for both.

## What's in the box

| Folder | What it is |
|---|---|
| `web/` | The site. Upload this folder to Netlify. |
| `firebase/` | Database rules, storage rules and server functions. |
| `SETUP.md` | Step-by-step: Firebase, sign-in, deploying, the call relay, and the optional extras. |
| `docs/01-architecture.md` | How it's built and why. |
| `docs/03-qa-report.md` | What was tested, what was found and fixed, and what could not be tested. |
| `tests/` | The test suites and screenshots from the last run. |

## Where it stands

- **Works in the demo and passes 192 automated checks**, including real calls and real screen sharing between browser tabs, and a third person trying, and failing, to get into someone else's room.
- **Not yet run against real Firebase or real YouTube.** Follow `SETUP.md` in test mode first.
- **Things to know:**
  - Netflix and Prime Video black out when screen-shared. That's those services' protection; the app says so before sharing and offers the synced YouTube player instead.
  - Screen sharing needs a laptop or desktop. Phones can watch a share and do everything else.
  - Your free listen-together site already uses vibing-room.netlify.app, so this one needs a different address (the guide uses `vibing-room-app`) or your own domain.
- **Built in but switched off** (one line each in `web/settings.js`): gift vouchers, and a paid Plus plan. `SETUP.md` explains how to turn each on.

## How it was built

You asked for four roles: two developers, a product manager and a tester. One assistant did all four in sequence; nothing here was produced by a second model. The app started as a dating app because the first brief asked for one. That layer (profiles, likes, matching) has since been removed at your request, and the test suites were rewritten for the invite flow.
