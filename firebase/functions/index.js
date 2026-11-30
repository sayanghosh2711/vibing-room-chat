// Vibing Room – server functions (Firebase Cloud Functions, 2nd gen).
// Settings come from functions/.env (see .env.example). Deploy with: firebase deploy
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { onValueCreated, onValueWritten } = require('firebase-functions/v2/database');
const { setGlobalOptions } = require('firebase-functions/v2');
const admin = require('firebase-admin');
const crypto = require('crypto');
const CATALOG = require('./gift-catalog');

admin.initializeApp();
const REGION = 'asia-southeast1';            // same region as the database (Singapore)
setGlobalOptions({ region: REGION, maxInstances: 10 });
const db = () => admin.database();
const env = k => (process.env[k] || '').trim();

const DAY = 24 * 3600 * 1000;
const GRACE = DAY;                              // keep Plus for a day if a renewal is late
const ROOM_RE = /^[a-z0-9]{6,16}$/;           // a room's invite code

function requireUser(req) {
  const a = req.auth;
  if (!a || !a.uid || (a.token && a.token.firebase && a.token.firebase.sign_in_provider === 'anonymous')) {
    throw new HttpsError('unauthenticated', 'Please sign in first.');
  }
  return a.uid;
}
const safeEqual = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
async function roomFor(uid, room) {
  if (!ROOM_RE.test(room)) throw new HttpsError('invalid-argument', 'Unknown room.');
  const meta = (await db().ref('rooms/' + room + '/meta').once('value')).val();
  if (!meta || meta.closed || (meta.a !== uid && meta.b !== uid)) throw new HttpsError('permission-denied', 'That room isn’t available.');
  return { meta, other: meta.a === uid ? meta.b : meta.a };
}

// ---------------------------------------------------------------------------
// Plan status. Payments write here; the app and the database rules read the result.
//   entitlements/<uid> = { plusUntil, plus, sources: { web_<subId>: {...} } }
//   and a custom sign-in claim plusUntil, which the database & storage rules check.
// ---------------------------------------------------------------------------
async function applyEntitlement(uid, source, until, extra = {}) {
  const ref = db().ref('entitlements/' + uid);
  const cur = (await ref.once('value')).val() || {};
  const sources = { ...(cur.sources || {}) };
  sources[source] = { until: until || 0, at: Date.now(), ...extra };
  const latest = Math.max(0, ...Object.values(sources).map(s => s.until || 0));
  const plusUntil = latest > 0 ? latest + GRACE : 0;
  // The claim is set first: the app refreshes its sign-in token as soon as it sees the entitlement change.
  try {
    const user = await admin.auth().getUser(uid);
    await admin.auth().setCustomUserClaims(uid, { ...(user.customClaims || {}), plusUntil });
  } catch (e) { console.warn('claims', uid, e.message); }
  await ref.set({ sources, plusUntil, plus: plusUntil > Date.now() });
  return plusUntil;
}

// ---------------------------------------------------------------------------
// Razorpay
// ---------------------------------------------------------------------------
async function rzp(path, method = 'GET', body) {
  const id = env('RAZORPAY_KEY_ID'), secret = env('RAZORPAY_KEY_SECRET');
  if (!id || !secret) throw new HttpsError('failed-precondition', 'Payments are not set up yet.');
  const r = await fetch('https://api.razorpay.com/v1/' + path, {
    method,
    headers: { Authorization: 'Basic ' + Buffer.from(id + ':' + secret).toString('base64'), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpsError('unavailable', (j.error && j.error.description) || ('Razorpay answered ' + r.status));
  return j;
}

// ----- Plus subscriptions -----
async function syncRazorpaySubscription(sub) {
  const uid = sub && sub.notes && sub.notes.uid;
  if (!uid) return;
  let until;
  if (sub.status === 'active') until = (sub.current_end || 0) * 1000;
  else if (sub.status === 'authenticated') until = Date.now() + DAY;      // mandate set up, first charge on its way
  else if (sub.status === 'pending') return;                              // payment retrying: keep current access
  else until = 0;                                                         // halted, cancelled, completed, expired
  await db().ref('billing/' + uid + '/razorpay/' + sub.id).update({ status: sub.status, current_end: sub.current_end || null, at: Date.now() });
  await applyEntitlement(uid, 'web_' + sub.id, until, { subscriptionId: sub.id });
}

exports.createWebSubscription = onCall(async req => {
  const uid = requireUser(req);
  const plan = req.data && req.data.plan === 'monthly' ? 'monthly' : 'yearly';
  const planId = plan === 'monthly' ? env('RAZORPAY_PLAN_MONTHLY') : env('RAZORPAY_PLAN_YEARLY');
  if (!planId) throw new HttpsError('failed-precondition', 'Payments are not set up yet.');
  const sub = await rzp('subscriptions', 'POST', {
    plan_id: planId,
    total_count: plan === 'monthly' ? 120 : 10,     // up to 10 years of renewals
    customer_notify: 1,
    notes: { uid, plan }
  });
  await db().ref('billing/' + uid + '/razorpay/' + sub.id).set({ status: sub.status, plan, at: Date.now() });
  return { subscriptionId: sub.id, keyId: env('RAZORPAY_KEY_ID') };
});

// Called by the checkout right after payment; checks Razorpay's signature, then switches Plus on.
exports.verifyWebSubscription = onCall(async req => {
  const uid = requireUser(req);
  const d = req.data || {};
  const payId = String(d.razorpay_payment_id || ''), subId = String(d.razorpay_subscription_id || ''), sig = String(d.razorpay_signature || '');
  const good = crypto.createHmac('sha256', env('RAZORPAY_KEY_SECRET')).update(payId + '|' + subId).digest('hex');
  if (!payId || !subId || !safeEqual(sig, good)) throw new HttpsError('permission-denied', 'Payment could not be verified.');
  const sub = await rzp('subscriptions/' + encodeURIComponent(subId));
  if (!sub.notes || sub.notes.uid !== uid) throw new HttpsError('permission-denied', 'This subscription belongs to another account.');
  await syncRazorpaySubscription(sub);
  return { ok: true };
});

// Cancel at the end of the paid period (the person keeps Plus until then).
exports.cancelWebSubscription = onCall(async req => {
  const uid = requireUser(req);
  const subs = (await db().ref('billing/' + uid + '/razorpay').once('value')).val() || {};
  let n = 0;
  for (const [id, s] of Object.entries(subs)) {
    if (['active', 'authenticated', 'pending'].includes(s.status)) {
      const sub = await rzp('subscriptions/' + encodeURIComponent(id) + '/cancel', 'POST', { cancel_at_cycle_end: 1 });
      await db().ref('billing/' + uid + '/razorpay/' + id).update({ cancelRequested: Date.now(), status: sub.status });
      n++;
    }
  }
  return { cancelled: n };
});

// ---------------------------------------------------------------------------
// Gifts: a one-off payment for a voucher, sent inside a private room.
//   gifts/<id>      the record (sender and recipient can read it)
//   giftCodes/<id>  the voucher code (only the recipient can read it)
//   giftLog/<uid>   when each of a person's gifts was paid, for the daily limit
// ---------------------------------------------------------------------------
exports.getGiftCatalog = onCall(async req => {
  requireUser(req);
  const on = !!(env('RAZORPAY_KEY_ID') && env('RAZORPAY_KEY_SECRET'));
  return { items: on ? CATALOG.items : [], currency: CATALOG.currency, symbol: CATALOG.symbol, maxPerDay: CATALOG.maxPerDay };
});

exports.createGiftOrder = onCall(async req => {
  const uid = requireUser(req);
  const d = req.data || {};
  const room = String(d.room || '');
  const item = CATALOG.items.find(i => i.id === d.itemId);
  if (!item) throw new HttpsError('invalid-argument', 'That gift isn’t available.');
  const { other } = await roomFor(uid, room);
  if ((await db().ref('banned/' + uid).once('value')).val() === true) throw new HttpsError('permission-denied', 'This account can’t send gifts.');
  const log = (await db().ref('giftLog/' + uid).once('value')).val() || {};
  if (Object.values(log).filter(t => t > Date.now() - DAY).length >= CATALOG.maxPerDay) {
    throw new HttpsError('resource-exhausted', 'You’ve reached today’s limit of ' + CATALOG.maxPerDay + ' gifts. Try again tomorrow.');
  }
  const giftId = db().ref('gifts').push().key;
  const amountMinor = item.amount * 100;
  const order = await rzp('orders', 'POST', { amount: amountMinor, currency: CATALOG.currency, receipt: giftId, notes: { kind: 'gift', giftId, uid, to: other, room } });
  await db().ref('gifts/' + giftId).set({
    from: uid, to: other, room, itemId: item.id, title: item.title, emoji: item.emoji, amount: item.amount, currency: CATALOG.currency,
    note: String(d.note || '').slice(0, 120) || null, status: 'created', orderId: order.id, at: Date.now()
  });
  return { giftId, orderId: order.id, keyId: env('RAZORPAY_KEY_ID'), amountMinor, currency: CATALOG.currency };
});

// Voucher delivery.
// As shipped, a paid gift waits on the admin page until you paste a voucher code there.
// To deliver automatically, call your voucher provider's API here and return { code, pin, note }.
async function issueVoucher(gift) {     // eslint-disable-line no-unused-vars
  return null;
}

// Runs once per gift, whether the app or Razorpay's webhook reports the payment first.
async function markGiftPaid(giftId, paymentId) {
  const ref = db().ref('gifts/' + giftId);
  const tx = await ref.child('status').transaction(s => (s === 'created' ? 'paid' : undefined));
  if (!tx.committed) return;
  const g = (await ref.once('value')).val();
  const now = Date.now(), text = '🎁 ' + g.title;
  const up = {
    ['gifts/' + giftId + '/paidAt']: now, ['gifts/' + giftId + '/paymentId']: paymentId,
    ['giftLog/' + g.from + '/' + giftId]: now
  };
  const meta = (await db().ref('rooms/' + g.room + '/meta').once('value')).val();
  if (meta && !meta.closed) {
    up['rooms/' + g.room + '/chat/' + db().ref().push().key] = { type: 'gift', giftId, title: g.title, emoji: g.emoji, amount: g.amount, note: g.note || null, cid: g.from, to: g.to, at: now };
    for (const u of [g.from, g.to]) {
      up['matches/' + u + '/' + g.room + '/last'] = text; up['matches/' + u + '/' + g.room + '/lastAt'] = now; up['matches/' + u + '/' + g.room + '/lastBy'] = g.from;
    }
  } else {
    up['gifts/' + giftId + '/roomClosed'] = true;      // the room closed before payment finished: refund this one from the admin page
  }
  await db().ref().update(up);
  try {
    const v = await issueVoucher(g);
    if (v && v.code) {
      await db().ref().update({
        ['giftCodes/' + giftId]: { to: g.to, code: String(v.code).slice(0, 120), pin: v.pin || null, note: v.note || null, at: Date.now() },
        ['gifts/' + giftId + '/status']: 'delivered', ['gifts/' + giftId + '/deliveredAt']: Date.now()
      });
    }
  } catch (e) { console.error('issueVoucher', giftId, e); }
}

// Called by the checkout right after payment; checks Razorpay's signature and the amount actually paid.
exports.verifyGiftPayment = onCall(async req => {
  const uid = requireUser(req);
  const d = req.data || {};
  const giftId = String(d.giftId || ''), orderId = String(d.razorpay_order_id || ''), payId = String(d.razorpay_payment_id || ''), sig = String(d.razorpay_signature || '');
  if (!/^[\w-]{10,40}$/.test(giftId)) throw new HttpsError('invalid-argument', 'Unknown gift.');
  const g = (await db().ref('gifts/' + giftId).once('value')).val();
  if (!g || g.from !== uid || g.orderId !== orderId) throw new HttpsError('permission-denied', 'Payment could not be verified.');
  const good = crypto.createHmac('sha256', env('RAZORPAY_KEY_SECRET')).update(orderId + '|' + payId).digest('hex');
  if (!payId || !safeEqual(sig, good)) throw new HttpsError('permission-denied', 'Payment could not be verified.');
  let pay = await rzp('payments/' + encodeURIComponent(payId));
  if (pay.order_id !== g.orderId || pay.amount !== g.amount * 100) throw new HttpsError('permission-denied', 'Payment could not be verified.');
  if (pay.status === 'authorized') pay = await rzp('payments/' + encodeURIComponent(payId) + '/capture', 'POST', { amount: pay.amount, currency: pay.currency });
  if (pay.status !== 'captured') throw new HttpsError('failed-precondition', 'The payment hasn’t completed yet.');
  await markGiftPaid(giftId, payId);
  return { ok: true };
});

// Razorpay → this webhook for subscription changes (renewals, failures, cancellations) and paid gift orders.
exports.razorpayWebhook = onRequest(async (req, res) => {
  if (req.method !== 'POST') return res.status(405).send('POST only');
  const secret = env('RAZORPAY_WEBHOOK_SECRET');
  const sig = req.get('x-razorpay-signature') || '';
  const good = secret ? crypto.createHmac('sha256', secret).update(req.rawBody).digest('hex') : '';
  if (!secret || !safeEqual(sig, good)) return res.status(401).send('bad signature');
  try {
    const p = (req.body && req.body.payload) || {};
    const sub = p.subscription && p.subscription.entity;
    if (sub && sub.id) await syncRazorpaySubscription(await rzp('subscriptions/' + encodeURIComponent(sub.id)));
    const order = p.order && p.order.entity, pay = p.payment && p.payment.entity;
    if (req.body.event === 'order.paid' && order && order.notes && order.notes.kind === 'gift' && pay) {
      const g = (await db().ref('gifts/' + order.notes.giftId).once('value')).val();
      if (g && g.orderId === order.id && order.amount_paid >= g.amount * 100) await markGiftPaid(order.notes.giftId, pay.id);
    }
    res.status(200).send('ok');
  } catch (e) { console.error('razorpayWebhook', e); res.status(500).send('retry'); }
});

// ---------------------------------------------------------------------------
// Call relay: the relay password stays on the server instead of in the website files.
// ---------------------------------------------------------------------------
exports.getIceServers = onCall(async req => {
  requireUser(req);
  const u = env('METERED_USERNAME'), c = env('METERED_CREDENTIAL');
  if (!u || !c) return { iceServers: [] };
  const host = env('METERED_HOST') || 'global.relay.metered.ca';
  return { iceServers: [
    { urls: 'stun:stun.relay.metered.ca:80' },
    { urls: ['turn:' + host + ':80', 'turn:' + host + ':80?transport=tcp', 'turn:' + host + ':443', 'turns:' + host + ':443?transport=tcp'], username: u, credential: c }
  ] };
});

// ---------------------------------------------------------------------------
// Cleaning up
// ---------------------------------------------------------------------------
const deleteFiles = prefix => admin.storage().bucket().deleteFiles({ prefix }).catch(() => {});

// When either person unmatches or blocks, the room is marked closed. This deletes the conversation for both.
exports.onRoomClosed = onValueCreated({ ref: '/rooms/{room}/meta/closed', region: REGION }, async event => {
  const { room } = event.params;
  if (!ROOM_RE.test(room)) return;
  await deleteFiles('voice/' + room + '/');
  await db().ref('rooms/' + room).remove();
});

exports.deleteMyMessages = onCall(async req => {
  const uid = requireUser(req);
  const room = String((req.data && req.data.room) || '');
  await roomFor(uid, room);
  const snap = await db().ref('rooms/' + room + '/chat').orderByChild('cid').equalTo(uid).once('value');
  const upd = {}; let n = 0;
  snap.forEach(ch => { if (ch.val().type !== 'gift') { upd['rooms/' + room + '/chat/' + ch.key] = null; n++; } });
  if (n) await db().ref().update(upd);
  await deleteFiles('voice/' + room + '/' + uid + '/');
  return { deleted: n };
});

// Removes every trace of a person that others could see: profile, photos and rooms.
async function wipePerson(uid) {
  const matches = (await db().ref('matches/' + uid).once('value')).val() || {};
  const up = {};
  for (const [room, m] of Object.entries(matches)) {
    up['rooms/' + room] = null; up['matches/' + uid + '/' + room] = null;
    if (m && m.with) { up['matches/' + m.with + '/' + room] = null; up['rings/' + m.with + '/' + room] = null; }
    await deleteFiles('voice/' + room + '/');
  }
  for (const p of ['profiles/', 'blocks/', 'online/', 'rings/']) up[p + uid] = null;
  await db().ref().update(up);
  await deleteFiles('photos/' + uid + '/');
}

// A banned account disappears from everyone's rooms straight away.
exports.onBanned = onValueWritten({ ref: '/banned/{uid}', region: REGION }, async event => {
  if (event.data.after.val() === true) await wipePerson(event.params.uid);
});

// People can delete their account from inside the app.
exports.deleteAccount = onCall(async req => {
  const uid = requireUser(req);
  await wipePerson(uid);
  // Stop Plus straight away.
  const subs = (await db().ref('billing/' + uid + '/razorpay').once('value')).val() || {};
  for (const [id, s] of Object.entries(subs)) {
    if (['active', 'authenticated', 'pending'].includes(s.status)) await rzp('subscriptions/' + encodeURIComponent(id) + '/cancel', 'POST', { cancel_at_cycle_end: 0 }).catch(() => {});
  }
  await db().ref().update({ ['users/' + uid]: null, ['entitlements/' + uid]: null, ['billing/' + uid]: null, ['giftLog/' + uid]: null });
  await admin.auth().deleteUser(uid);
  return {};
});
