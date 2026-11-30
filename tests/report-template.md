# QA report (tester)

**{{TOTAL_PASS}} of {{TOTAL}} checks pass** across three suites. Nothing is left failing. The “Not tested, and why” section lists what could not be tested from here; read it before you rely on this.

## How it was tested

| Suite | What it does | Result |
|---|---|---|
| `tests/qa.mjs` | Asha starts a room and invites Ben; Cy is the outsider. Three tabs of a real Chromium plus two phone-sized sessions. Fake camera and microphone, **real** screen capture, **real** peer-to-peer connections between tabs. Every read and write is checked against the actual `database.rules.json` by the evaluator in `tests/rules-sim.js`. Runs with gifts and the Plus gates **switched on**, so those dormant features stay tested. | {{MAIN_COUNT}} |
| `tests/qa-edge.mjs` | Cancelled invites, a tab closing mid-call, an unanswered call, renaming, deleting messages, signing back in. Then the app **exactly as shipped**: two people start a room by invite, make a video call, share a screen with sound, send a voice note longer than 30 seconds, and nothing from the dating version or any paid plan appears on screen. | {{EDGE_COUNT}} |
| `tests/functions.test.mjs` | The server functions (cleanup, deletion, and the dormant gifts and Plus) against stand-ins for Firebase Admin and Razorpay. | {{FN_COUNT}} |

Screenshots from the run are in `tests/shots/`.

## History

The app was first built as a dating app, because the first brief asked for one, and went through three correction rounds in that form. The defects found then that still matter here were all in the room and are fixed: a room not noticing the other person’s plan changing, the add-a-video panel covering the picture, a misleading “tap to hear” message when a call dropped, an empty panel while ringing, and five phone layout faults. It was then restyled to your concept image.

**This round: back to a simple rooms app.** Profiles, likes and matching were removed and replaced by “start a room, send an invite link”. The room itself (chat, voice notes, reactions, calls, screen sharing, YouTube) is unchanged code and its checks were kept. The sign-up, invite, join, privacy and phone checks were rewritten. One finding: the demo backend can't referee two people opening one invite at the same instant (it has no central server), so that case is listed under “Not tested”.

## Not tested, and why

Be clear-eyed about these. Each one is something to check yourself in test mode before launch.

| Not tested | Why | What to do |
|---|---|---|
| Real Firebase (sign-in with Google or email, real database, real storage) | No Firebase project available here | SETUP Parts 1–4, then run through the app with two accounts |
| Two people opening the same invite at the same instant | The demo has no central server to decide who was first. On Firebase the server applies writes one at a time and the rules refuse the second | After setup, open one invite on two devices together and confirm only one gets in |
| The database rules on Google's own engine | Same reason. They were checked with `tests/rules-sim.js`, an evaluator I wrote that follows Firebase's documented behaviour and refuses when in doubt | Deploying the rules validates their syntax; then repeat the “third person” checks by hand, or run them in the Firebase emulator |
| Storage rules (who can add voice notes and photos) | Not covered by the evaluator | Send a voice note and a profile photo after setup |
| Real Razorpay payments and webhooks (only if you switch on gifts or Plus) | No account; the server logic was tested against a stand-in | SETUP Extras A–C in Razorpay Test mode |
| Real YouTube playback | The test machine has no internet. The sync engine ran against a simulated player that keeps time like YouTube's | Open a room on two devices and play a video |
| Netflix / Prime Video capture | Can't be run here. Expected result is a black picture, by those services' design | Confirm on your own machine so you know what users will see |
| The call relay (TURN), and calls between two different networks | Both test tabs were on one machine, which always connects directly | SETUP Part 5, then call between a phone on mobile data and a laptop on Wi-Fi |
| Camera flip, and pop-out video actually opening | The test machine has one fake camera and no window manager; only that the buttons appear at the right times was checked | Try both on a phone and a laptop |
| Safari, Firefox, real iPhones and Android phones | Only Chromium was available | Run the same walkthrough on each; Safari's rules for autoplay and microphone are the strictest |
| Load (many members, long chats) | Out of scope for this round | See the scaling notes in `01-architecture.md` |

## Running the tests yourself

```bash
npm install playwright && npx playwright install chromium     # once
node tests/qa.mjs
node tests/qa-edge.mjs            # includes a real 40-second ring and a 32-second voice note, so it takes about two minutes
node tests/functions.test.mjs
node tests/make-report.mjs        # rebuilds this file from the results
```

The browser suites are timing-sensitive in places (calls connecting, players easing into sync). If a single check fails on a slow machine, run it again before investigating.

## Every check

### Main suite
{{MAIN_TABLE}}

### Edge cases
{{EDGE_TABLE}}

### Server functions
{{FN_TABLE}}
