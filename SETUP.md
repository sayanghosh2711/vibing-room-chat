# Vibing Room: setup guide

This is a separate app from your existing listen-together sites (the free one at vibing-room.netlify.app and Vibing Room Plus). It needs its own Firebase project and its own Netlify site, so those two keep running untouched. Because the address `vibing-room` is already taken by your free site, the guide uses `vibing-room-app`; pick any address you like, or attach your own domain.

**Everything is free.** Gift vouchers and a paid Plus plan are built in but switched off; “Extras you can switch on later” near the end covers both.

```
vibing-room-app/
  web/        → the website (upload to a NEW Netlify site)
  firebase/   → database rules, storage rules and server functions (deploy with the Firebase CLI)
  tests/      → the QA suites (optional; see docs/03-qa-report.md)
  docs/       → architecture and QA report
```

**Try it before you set anything up.** With `web/config.js` left empty the app runs in demo mode: no server, everything stays in your browser.

- Easiest: Netlify → **Add new project** → deploy manually → drag the **web** folder. Open the address it gives you.
- Or on your computer: `npx serve web` (or `python3 -m http.server -d web 8080`) and open the address it prints. Opening `index.html` by double-clicking will not work; browsers only load the app's files from a web address.

Sign in with any name and press **Start a room**. Copy the invite link, open it in a **second tab**, and sign in there as someone else. Now try chat, calls and screen sharing between the two tabs.

Do the parts below in order. Parts 1–4 get the real site working with sign-in. Part 5 adds calls on difficult networks. That's everything you need.

---

## Part 1 · A new Firebase project (15 min)

1. console.firebase.google.com → **Create a project** → name it `vibing-room-app`.
2. **Upgrade to Blaze:** bottom-left **Upgrade** → Blaze → add a card. The server functions need it. Small apps stay at or near ₹0, because the free amounts still apply.
3. **Set a budget alert now:** console.cloud.google.com → Billing → **Budgets & alerts** → Create budget, e.g. ₹500 a month, with alerts at 50/90/100 %.
4. **Realtime Database:** Databases & Storage → Realtime Database → Create → **Singapore** → Start in **locked mode**.
5. **Storage:** Databases & Storage → Storage → Get started → **asia-southeast1 (Singapore)** → production mode.
   Then console.cloud.google.com → Cloud Storage → your bucket → **Lifecycle** → Add rule → *Delete object* → conditions: *Age 400 days* **and** *Object name matches prefix* `voice/`.
   ⚠️ The prefix matters. Profile photos live in the same bucket under `photos/`; without the prefix the rule would delete them too.
6. **Web app config:** Project Overview → **+ Add app** → Web `</>` → Register. Copy the values into `web/config.js`.

## Part 2 · Sign-in methods (10 min)

Firebase → **Security → Authentication** → Get started → **Sign-in method**:

1. **Email/Password** → Enable → Save.
2. **Google** → Enable → choose a support email → Save.
3. **Authorized domains:** Authentication → **Settings** → Authorized domains → **Add domain** → your Netlify address (for example `vibing-room-app.netlify.app`).

## Part 3 · Deploy the server (20 min)

1. Install **Node.js LTS** (nodejs.org). Then, in a terminal:
   ```bash
   npm install -g firebase-tools
   firebase login
   ```
2. Open `firebase/.firebaserc` and replace `PASTE-YOUR-PROJECT-ID` with your project ID (Project settings → General).
3. In `firebase/functions/`, copy `.env.example` to `.env`. You can leave every value empty for now.
4. Deploy everything (rules + functions):
   ```bash
   cd firebase/functions && npm install && cd ..
   firebase deploy
   ```
   The first deploy takes a few minutes and lists your function URLs. **Keep the one ending in `razorpayWebhook`**; you'll need it in Part 6.

Whenever you change `.env`, the rules or `gift-catalog.js`, run `firebase deploy` again.

## Part 4 · The website (10 min)

1. Fill in `web/config.js` (Part 1, step 6). In `web/app-info.js` set the app name, your support email and your name.
2. Netlify → **Add new project** → deploy manually → drag the **web** folder. Then Project configuration → **Change project name**.
3. Open the site → create an account → type your name → **Start a room**. Open the invite link in a private window with a second account to test the room.
4. **Make yourself admin:** open `/admin.html`, sign in with the same account, copy your admin ID, and add it under `admins` in the database (the page explains how).
5. **Check privacy:** open the same invite link with a third account and confirm it says the room already has two people.

`web/settings.js` holds the switches for the extras (gifts, Plus) and whether a photo is required.

## Part 5 · The call relay (10 min, strongly recommended)

Calls and screen shares travel directly between the two browsers. On many mobile and office networks a direct connection is blocked, and the call needs a relay (TURN).

1. Sign up at **metered.ca** → create an app → copy the TURN **username** and **credential**.
2. Put them in `firebase/functions/.env` (`METERED_USERNAME`, `METERED_CREDENTIAL`) → `firebase deploy --only functions`.

**Watch the data.** A relayed screen share uses about 1 GB an hour at full quality. Metered's free tier is 500 MB a month, which is roughly half an hour of relayed sharing in total. Direct connections cost nothing, but you can't choose which calls need the relay. Budget for a paid relay plan before you promote the app.

---

# Extras you can switch on later

None of this is needed to run the app.

## Extra A · Razorpay (needed for gifts or Plus)

1. Sign up at **razorpay.com** and complete the business verification (KYC). Payments only go live after that; until then, use **Test mode**.
2. Dashboard → **Account & Settings → API keys** → generate → copy the **Key ID** and **Key Secret**.
3. Dashboard → **Webhooks → Add new webhook**:
   - URL: your `razorpayWebhook` function URL (Part 3)
   - Secret: make up a long random password
   - Events: tick **order.paid**. Tick all **subscription.*** events as well, so the webhook is ready when you start charging.
4. Put `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` in `firebase/functions/.env` → `firebase deploy --only functions`. Leave the two plan lines empty.
5. In Razorpay, check **Payment capture** is set to automatic (Account & Settings → Payment capture). The server also captures gift payments itself as a backstop.

## Extra B · Gift vouchers

Set `gifts: true` in `web/settings.js` to show the gift button in rooms.

**How it works:** in a room, one person picks a gift and pays. The server checks the payment with Razorpay, posts a gift card in the chat, and the gift appears on your **admin page** under “Gifts waiting for a voucher code”. You buy the voucher, paste the code there, and only the recipient can open it.

1. **Edit the gifts and prices** in `firebase/functions/gift-catalog.js`, then `firebase deploy --only functions`. Offer only vouchers you can actually buy. The server charges exactly these amounts; the app can't change them.
2. **Test:** in Razorpay Test mode, send a gift between two test accounts, deliver a made-up code from the admin page, and open it as the recipient.
3. **Refunds:** if you can't deliver a gift, refund the payment in Razorpay, then press **Mark refunded** on the admin page.
4. **Automating delivery (later):** when you have an account with a voucher provider that offers an API, fill in the `issueVoucher()` function in `firebase/functions/index.js`. Whatever it returns as `{ code, pin, note }` is delivered instantly and the gift never reaches the admin queue. I haven't written this for any particular provider because I couldn't check their APIs from where I built this.

Each account can send 3 gifts a day (`maxPerDay` in the catalogue), as a brake on misuse and stolen cards.

## Extra C · Charging with Plus

Plus is fully built: plans screen, Razorpay subscriptions, cancel, and the “if either of you has Plus it works for both in that room” rule. It was tested with the gates switched on. To start charging:

1. **Choose what's paid** in `web/settings.js` → `plusGates`. Set a feature (video calls, screen sharing, long voice notes) to `true` to make it need Plus.
2. **Create the plans** in Razorpay: Dashboard → **Subscriptions → Plans** → *Plus Monthly* (period monthly, interval 1) and *Plus Yearly* (period yearly, interval 1). Copy each **plan ID** (`plan_...`) into `firebase/functions/.env` as `RAZORPAY_PLAN_MONTHLY` and `RAZORPAY_PLAN_YEARLY`. Make sure the webhook has the **subscription.*** events ticked (Extra A).
3. **Set the prices people see** in `web/settings.js` → `webPrices`, matching the plans.
4. **Only if you turn on `longVoiceNotes`:** in `firebase/storage.rules`, replace the line `&& request.resource.size < 1000 * 1024;` with:
   ```
   && (request.resource.size < 200 * 1024
       || (request.resource.size < 1000 * 1024 && request.auth.token.get('plusUntil', 0) > request.time.toMillis()));
   ```
5. `firebase deploy`, then upload the `web` folder to Netlify again.
6. **Test** in Razorpay Test mode: subscribe with the test card; within seconds the You tab should show Plus as active and the paid features unlock.
7. Update `web/terms.html` section 5 with your prices and refund position, and tell existing users before features they've been using become paid.

---

## What the server enforces, and what only the app enforces

| Rule | Enforced by |
|---|---|
| Must be signed in; banned accounts can't read or write | Database rules ✅ |
| A room has two seats. The second seat can be taken once, by someone other than the host, and not by anyone the host has blocked | Database rules ✅ |
| Only the two people in a room can read its chat, calls or video queue, or ring each other | Database rules ✅ |
| Nobody can list rooms or invite codes; you need the link | Database rules ✅ |
| Nobody can edit someone else's profile or rooms list | Database rules ✅ |
| Voice notes: up to 1 MB (about 3 minutes) | Storage rules ✅ |
| Voice-note files | Readable by any signed-in user **who has the file's address** ⚠️ |
| *If Plus is switched on:* video calls, screen sharing | App only ⚠️ |

About the ⚠️ rows. A voice note's address contains the room's private code and a random id, and is only ever shown inside that room, so it isn't guessable; but the storage rules can't check room membership, so someone who was sent the address could open it. Paid gates only matter once you charge: calls go straight between browsers, so enforcing paid video on the server needs a calling service such as LiveKit.

## Costs at a glance

| Item | Cost |
|---|---|
| Firebase Blaze | Free amounts first, then pay per use (budget alert set in Part 1). Voice notes are the main storage cost. |
| Netlify | Free |
| Razorpay (only if you switch on gifts or Plus) | About 2–3% per payment |
| Metered relay | Free 500 MB/month, then a paid plan (see Part 5) |

## Honest limits

- I built and tested this without access to real Firebase, YouTube or Metered. The database rules were tested with my own rules evaluator, not Google's. **Run through Parts 1–5 with two real devices before you invite people**, and send me the exact message if any step errors.
- **A room is for two people.** Group rooms would need the calling code rebuilt for several connections at once; say if you want that.
- **Netflix, Prime Video and most paid streaming block screen capture.** The other person will usually see a black picture. The app says so before sharing. It does not and should not try to get around that. YouTube uses the synced player instead.
- **Screen sharing needs a computer.** Phone browsers can't share their screen; they can watch a share and use everything else.
- **No notifications when the site is closed.** A call or message only reaches someone who has the site open. A missed call leaves a note in the chat.
- `web/terms.html`, `privacy.html` and `safety.html` are templates. Have a lawyer review them before a public launch.
