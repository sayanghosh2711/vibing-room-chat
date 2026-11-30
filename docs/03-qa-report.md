# QA report (tester)

**192 of 192 checks pass** across three suites. Nothing is left failing. The “Not tested, and why” section lists what could not be tested from here; read it before you rely on this.

## How it was tested

| Suite | What it does | Result |
|---|---|---|
| `tests/qa.mjs` | Asha starts a room and invites Ben; Cy is the outsider. Three tabs of a real Chromium plus two phone-sized sessions. Fake camera and microphone, **real** screen capture, **real** peer-to-peer connections between tabs. Every read and write is checked against the actual `database.rules.json` by the evaluator in `tests/rules-sim.js`. Runs with gifts and the Plus gates **switched on**, so those dormant features stay tested. | 130 of 130 |
| `tests/qa-edge.mjs` | Cancelled invites, a tab closing mid-call, an unanswered call, renaming, deleting messages, signing back in. Then the app **exactly as shipped**: two people start a room by invite, make a video call, share a screen with sound, send a voice note longer than 30 seconds, and nothing from the dating version or any paid plan appears on screen. | 33 of 33 |
| `tests/functions.test.mjs` | The server functions (cleanup, deletion, and the dormant gifts and Plus) against stand-ins for Firebase Admin and Razorpay. | 29 of 29 |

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

**1. Signing up**

| Check | Result |
|---|---|
| Demo sign-in screen appears with no Firebase config | Pass |
| Empty name is refused | Pass |
| Name is carried into the profile form | Pass |
| An offensive name is refused | Pass |
| Agreeing to the Terms is required | Pass |
| A photo can be added (optional) | Pass |
| A name is all it takes: the app opens on Rooms | Pass |
| The profile holds a name and photo, nothing else personal | Pass |

**2. Starting a room and inviting**

| Check | Result |
|---|---|
| “Start a room” gives an invite link with a private code | Pass |
| The room waits in the list until someone joins | Pass |
| Tapping the waiting room brings the invite link back | Pass |
| Opening your own invite tells you to send it to someone else | Pass |
| A made-up or old invite is refused politely | Pass |
| No rule refusals so far | Pass |

**3. Joining with the link**

| Check | Result |
|---|---|
| A new person who opens the link signs up and lands straight in the room | Pass |
| Asha is told “Ben joined your room” | Pass |
| Each sees the other’s name | Pass |
| Each sees the other as “Here now” | Pass |
| The room records exactly these two people | Pass |
| A third person using the same link is told the room is full | Pass |
| No rule refusals during inviting and joining | Pass |

**4. Chat, typing, seen, unread**

| Check | Result |
|---|---|
| Ben sees “Asha is typing…” | Pass |
| Ben receives the message | Pass |
| Asha sees “Seen” under it | Pass |
| HTML in a message is shown as text, not run | Pass |
| Messages sent too fast are refused and the text is kept | Pass |
| …and it sends on the next try | Pass |
| A reaction shows on both sides, and floats up for the other person | Pass |
| Reactions add up into a shared tally | Pass |
| The tally can only go up one at a time (no jumping it to 500) | Pass |
| Asha’s Rooms list shows the new message as unread | Pass |
| The Rooms tab shows an unread badge | Pass |
| Opening the room clears the unread mark | Pass |
| Deleting a message removes it for both people | Pass |
| No unexpected rule refusals in chat | Pass |

**5. Voice notes**

| Check | Result |
|---|---|
| Recording starts and shows a timer | Pass |
| The voice note arrives for Ben | Pass |
| Ben can play it, and the waveform fills as it plays | Pass |
| The recording’s real waveform travels with the message | Pass |
| The speed button steps through 1×, 1.5× and 2× | Pass |
| Cancelling a recording sends nothing | Pass |
| No rule refusals for voice notes | Pass |

**6. Voice calls and ringing**

| Check | Result |
|---|---|
| Asha sees “Calling Ben…” and Ben’s picture ringing | Pass |
| Ben’s phone rings | Pass |
| Declining ends the call for Asha with an explanation | Pass |
| Answering connects the two of them | Pass |
| Sound is flowing both ways | Pass |
| Muting shows a muted badge on the other side | Pass |
| Ben has Plus, so he can turn his camera on mid-call | Pass |
| Asha is free, but video works for her too because her match has Plus | Pass |

**7. Screen sharing**

| Check | Result |
|---|---|
| Before the picker opens, a guide says to choose the browser tab, and is honest about Netflix and Prime | Pass |
| Asha sees “You’re sharing your screen” | Pass |
| The picker is asked for tab-friendly sharing: this app’s own tab excluded, sound included, tab switching allowed | Pass |
| Ben sees Asha’s screen as moving picture | Pass |
| The shared screen’s sound reaches Ben | Pass |
| Ben still sees Asha’s camera in a small tile | Pass |
| A “Pop out” (picture-in-picture) button is offered while there is video | Pass |
| Ben can’t start a second share while Asha is sharing | Pass |
| Stopping the share returns Ben to the call view | Pass |
| When Asha hangs up, Ben’s call ends too | Pass |
| Camera and microphone are released after the call | Pass |
| Sharing with no call running rings the other person | Pass |
| Joining shows the shared screen | Pass |
| No rule refusals during calls and sharing | Pass |

**8. If you switch charging on later: what a free account can and can’t do**

| Check | Result |
|---|---|
| Ben’s public “has Plus” flag is cleared | Pass |
| Video call on the free plan shows the Plus prompt | Pass |
| Screen share on the free plan shows the Plus prompt | Pass |
| A free account can’t fake the Plus flag on its profile | Pass |
| Voice calls work on the free plan | Pass |

**9. Watch YouTube together (simulated player: the sandbox has no internet)**

| Check | Result |
|---|---|
| A non-YouTube link is refused | Pass |
| Adding a link starts it for Asha | Pass |
| The player opens by itself for Ben and plays the same video | Pass |
| Both players are within half a second of each other (0.00s) | Pass |
| Ben pausing pauses it for Asha | Pass |
| Asha seeking to the middle moves Ben there too (301s, 0.00s apart) | Pass |
| A second video queues instead of interrupting | Pass |
| “Next” moves both people to the second video | Pass |
| With her player closed, Asha gets a “now playing” card that reopens it | Pass |
| No rule refusals while watching | Pass |

**10. Gift vouchers (demo payment)**

| Check | Result |
|---|---|
| The gift list loads from the server | Pass |
| “Pay” is disabled until a gift is chosen | Pass |
| A gift card appears in Ben’s chat with the note | Pass |
| Ben can open it once the voucher is delivered | Pass |
| The sender’s tracker moves on to “Opened by Ben” | Pass |
| The sender cannot read the voucher code | Pass |
| Only the recipient can mark a gift opened, and only once | Pass |
| A member cannot forge a gift card in the chat | Pass |
| A member cannot mark their own gift as delivered or write a code | Pass |
| The fourth gift in a day is refused | Pass |

**11. A third person tries to get in**

| Check | Result |
|---|---|
| Cannot read the room’s chat | Pass |
| Cannot read the call handshake | Pass |
| Cannot read what they are watching | Pass |
| Cannot post into the room | Pass |
| Cannot add reactions to their room | Pass |
| Cannot take a seat that is already taken, or push someone out | Pass |
| Cannot add the room to his own list | Pass |
| Cannot ring either of them | Pass |
| Cannot inject a call signal | Pass |
| Cannot read Asha’s list of rooms | Pass |
| Cannot read Asha’s private details | Pass |
| Cannot edit Asha’s profile | Pass |
| Cannot start a room with someone already seated in it | Pass |
| Cannot write a room into Asha’s list | Pass |
| Cannot give himself Plus | Pass |
| Cannot make himself an admin or ban someone | Pass |
| Cannot read reports or other people’s gifts | Pass |
| Cannot list all rooms or all invite codes | Pass |

**12. Report, close a room, block**

| Check | Result |
|---|---|
| Reporting a message confirms and offers to block | Pass |
| The report is stored with the message and both people | Pass |
| Closing the room sends Ben back to Rooms with it gone | Pass |
| Asha is moved out and told it closed | Pass |
| The conversation is deleted | Pass |
| Nobody can write into the closed room, and the old link no longer works | Pass |
| They can start again with a fresh room and a fresh link | Pass |
| Blocking closes the room for both | Pass |
| Ben is listed under blocked people | Pass |
| A blocked person can’t join a new invite | Pass |

**13. Bans and deleting an account**

| Check | Result |
|---|---|
| A banned person is signed out | Pass |
| …and told why when they sign back in | Pass |
| A banned account can’t read anything | Pass |
| Deleting needs the word DELETE typed | Pass |
| The account is deleted and signed out | Pass |
| Profile, private details and rooms are gone | Pass |

**14. Phone-sized screens**

| Check | Result |
|---|---|
| Rooms fits a phone with nothing scrolling sideways | Pass |
| The invite sheet shows the link and Copy button on screen | Pass |
| The bare code works as well as the full link | Pass |
| The room fits a phone: composer visible, no sideways scroll | Pass |
| A call connects between two phones | Pass |
| The call controls fit on screen | Pass |

**15. Browser console**

| Check | Result |
|---|---|
| No JavaScript errors across all five sessions | Pass |


### Edge cases

**A. Cancelling an invite**

| Check | Result |
|---|---|
| A cancelled invite disappears from the list | Pass |
| …and its link no longer lets anyone in | Pass |

**B. A call when one person’s tab closes or reloads**

| Check | Result |
|---|---|
| Asha is told they left, and her call ends cleanly | Pass |
| No stale “in a call” record is left behind | Pass |
| After reloading, the other person is back in the same room with the history | Pass |

**C. A call nobody answers (40-second ring)**

| Check | Result |
|---|---|
| The phone rings even when they aren’t in the room | Pass |
| After 40 seconds Asha is told there was no answer | Pass |
| The ringing stops on the other side | Pass |
| A “Missed call” note is left in the chat | Pass |
| Nothing left ringing in the database | Pass |

**D. Editing your name, deleting your messages, signing out and back in**

| Check | Result |
|---|---|
| A new name shows on the You tab | Pass |
| …and in the other person’s open room without reloading | Pass |
| “Delete my messages” clears them for both people | Pass |
| Signing out shows Asha as offline | Pass |
| Signing back in returns to the app with the room still there | Pass |
| No rule refusals in any of the above | Pass |
| No JavaScript errors | Pass |

**E. Exactly as shipped: everything free, no test hooks**

| Check | Result |
|---|---|
| Start a room, invite, join and chat all work | Pass |
| A video call starts with no upgrade prompt | Pass |
| Both see each other on video, side by side | Pass |
| Screen sharing opens the sharing guide, not an upgrade prompt | Pass |
| The shared screen arrives with its sound | Pass |
| A voice note keeps recording past 30 seconds | Pass |
| …and arrives | Pass |
| The gift button is hidden (gifts are switched off as shipped) | Pass |
| No plan, prices or upgrade button anywhere | Pass |
| Nothing left over from the dating version on screen | Pass |
| The app is called Vibing Room | Pass |
| The admin page explains it needs Firebase instead of breaking | Pass |
| terms.html loads and has no dating wording | Pass |
| privacy.html loads and has no dating wording | Pass |
| safety.html loads and has no dating wording | Pass |
| No JavaScript errors as shipped | Pass |


### Server functions

**Gifts**

| Check | Result |
|---|---|
| Signed-out callers are refused | Pass |
| Someone outside the room can’t send a gift into it | Pass |
| An unknown gift id is refused | Pass |
| The server sets the price (₹250), not the app | Pass |
| The gift is addressed to the other person in the room and the note is trimmed | Pass |
| A forged payment signature is refused | Pass |
| Another person can’t confirm Alice’s gift | Pass |
| A payment for the wrong amount is refused | Pass |
| …and nothing was posted to the chat by those attempts | Pass |
| A valid payment is captured and the gift marked paid | Pass |
| A gift card is posted in the room and both Rooms lists updated | Pass |
| Confirming twice (app + webhook) still posts only one card | Pass |
| A webhook with a bad signature is refused | Pass |
| If the tab closes after paying, the webhook alone delivers the gift card | Pass |
| After three paid gifts in a day, a fourth is refused | Pass |
| Bob (who has sent none) can still send one | Pass |
| No voucher code exists until someone delivers it | Pass |
| The catalogue is served from the server | Pass |

**Plus**

| Check | Result |
|---|---|
| A forged subscription signature is refused | Pass |
| Bob can’t claim Alice’s subscription | Pass |
| A verified subscription turns Plus on, in the database and in the sign-in claim | Pass |
| Cancelling is passed on to Razorpay | Pass |

**Calls, cleanup, deletion**

| Check | Result |
|---|---|
| With no relay configured the app is told so (empty list), not an error | Pass |
| “Delete my messages” is refused for someone outside the room | Pass |
| It removes only my own messages and leaves gift cards | Pass |
| Closing a room deletes its conversation and voice notes | Pass |
| Banning removes the person’s profile and closes their rooms for the other person too | Pass |
| Deleting an account removes profile, private details, plan and the sign-in itself | Pass |
| Gift payment records are kept for accounting | Pass |

