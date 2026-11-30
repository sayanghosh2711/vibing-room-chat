# Architecture

## What this is

A two-person room app built from Vibing Room Plus. The stack is unchanged (static site, Firebase Realtime Database / Auth / Storage / Functions, WebRTC, Razorpay), so everything you learned deploying the last one still applies. The single 1,400-line script was split into small modules, and open code-based rooms were replaced by invite links that admit exactly one guest.

Carried over and adapted: the YouTube sync engine, voice notes, the WebRTC handshake, the word filter, report/block, the admin page, Plus entitlements and Razorpay subscriptions.
New: invite-link rooms enforced by database rules, ringing, screen sharing with sound, reactions, waveform voice notes, the velvet dark look, and a demo backend.
Built but switched off: gift vouchers, the Plus plan.
Dropped: group rooms and group calls, playlists, room themes, the Capacitor app wrapper, RevenueCat, Apple sign-in.

## Modules (`web/js/`)

| File | Job |
|---|---|
| `main.js` | Start-up and navigation (`#rooms`, `#me`, `#room/<code>`; an invite is `?join=<code>`) |
| `backend.js` | The only file that talks to Firebase. Picks real Firebase or the demo backend |
| `demo-backend.js` | In-browser stand-in for database, sign-in, storage and functions; syncs across tabs |
| `session.js` | Sign-in, blocks, bans, online status |
| `rooms.js` | Start a room, invite link, join, the rooms list, incoming-call screen |
| `room.js`, `roomctx.js` | Chat, voice notes, reactions, typing, seen, room menu; shared room state and the stage |
| `call.js` | Voice/video calls, ringing, screen sharing, camera flip, pop-out |
| `watch.js` | YouTube in sync, the now-playing card |
| `safety.js` | Report, block, close a room |
| `profile.js`, `people.js`, `account.js`, `core.js` | Name and photo, avatars, the You tab, shared helpers |
| `gifts.js` | Gift picker and gift cards (hidden unless `gifts: true`) |

There is no build step. The browser loads the modules directly, so deploying is still “drag the folder onto Netlify”.

## Data model (Realtime Database)

```
profiles/<uid>            name, photo
users/<uid>               private: agreedAt
matches/<uid>/<code>      my rooms: { with, at, last, lastAt, lastBy, seenAt }   ("with" is empty until someone joins)
blocks/<uid>/<other>      people I blocked (they can't take a seat in my rooms)
online/<uid>              set while the site is open
rings/<uid>/<code>        an incoming call
rooms/<code>/             <code> is a random 10-character invite code
    meta                  { a: host, b: guest, createdAt, closed }
    chat/<id>             { type: text|voice|sys|gift, cid, at, … }
    reactions/<emoji>     shared tally (can only rise by one per write)
    rate, seen, typing    send-rate limiter, read receipts, typing
    watch/state, queue    what's playing and where
    call/members, signals who's in the call; WebRTC handshake
entitlements, billing, gifts, giftCodes, giftLog, banned, admins, reports, errors
```

### How an invite works

Starting a room writes `rooms/<code>/meta = { a: me }` and adds the room to my list. The invite link is the site address plus `?join=<code>`.

Opening the link writes one atomic update: `meta/b = me`, the room in my list, and my id into the host's list entry. The rules allow `meta/b` to be written only if it is empty, the writer is not the host, the room is not closed, and the host has not blocked the writer. Firebase applies writes one at a time, so if two people open the same link at once, exactly one succeeds and the other is told the room is full.

Everything inside a room is readable and writable only by `meta.a` and `meta.b`. `rooms` itself can't be listed, so codes can't be discovered. Privacy therefore does not depend on the app behaving; a modified client is refused by the database.

Closing a room (or blocking) marks it closed and removes it from both lists in one write; a server function then deletes the conversation and its voice notes.

## Calls and screen sharing

Audio and video go browser to browser. The database carries only the handshake, and a TURN relay (configured on the server so its password isn't in the site) covers networks that block direct connections.

Each connection is created with four fixed lanes: microphone, camera, shared screen, the screen's sound. Turning the camera on, or starting and stopping a share, swaps a track into an existing lane, so nothing is renegotiated mid-call. The screen lane is allowed about five times the camera's bitrate and told to protect frame rate, because the use case is watching something together. The share picker is given tab-friendly hints (exclude this app's own tab, include sound, allow switching tabs), with a plain request as the fallback.

Ringing is a record at `rings/<callee>/<code>`. The callee's app listens to its own `rings` list on every screen. Decline removes the record, which the caller sees; no answer in 40 seconds leaves a “Missed call” line in the chat. Sharing a screen outside a call starts a voice call and rings the other person.

**Limits that are properties of the web, not of this code:** phone browsers can't capture their screen; whole-screen and window capture usually have no sound (tab capture does); Netflix, Prime Video and similar services block capture with DRM, so the viewer sees black. The app explains all three before sharing starts.

**Why two people.** The call code holds one connection with fixed lanes. A group room needs a connection per pair (or a media server), a different layout, and seat rules for N people. It is a rebuild of `call.js` and the room rules, not a setting.

## Demo backend

`demo-backend.js` implements the slice of the Firebase API the app uses, keeps data in `localStorage` and IndexedDB, and syncs tabs with `BroadcastChannel`. Each tab holds its own sign-in, so two tabs are two people. It lets you try the product before any setup, and lets QA drive real two-person scenarios with real peer connections. With `?rules=1` (QA only) it enforces `firebase/database.rules.json` through `tests/rules-sim.js`. It has no central server, so it cannot referee two writes made at the same instant in different tabs; real Firebase does.

It is ignored completely once `config.js` is filled in.

## Trade-offs worth knowing

- **Peer-to-peer calls.** Free and private for two people, but relay traffic is billed by the gigabyte, and if you later charge for video the server can't enforce it.
- **Leaving the room ends the call.** Keeping a call alive across screens needs a persistent call layer; not built.
- **No notifications when the site is closed.** Web push is the natural next feature.
