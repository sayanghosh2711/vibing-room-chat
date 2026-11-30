// Server functions, run against an in-memory database with Razorpay and Firebase Admin replaced by stand-ins.
// This checks the logic (who may do what, signatures, amounts, idempotency). It does not talk to real Razorpay.
//   Run:  node tests/functions.test.mjs
import { createRequire } from 'node:module';
import Module from 'node:module';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));

// --- stand-ins for the browser things the demo database expects ---
const mem = new Map();
globalThis.localStorage = { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
globalThis.sessionStorage = globalThis.localStorage; globalThis.self = globalThis; globalThis.addEventListener = () => {};
const { createDemoBackend } = await import(path.join(here, '..', 'web', 'js', 'demo-backend.js'));
const db = createDemoBackend().db;

// --- stand-ins for Firebase and Razorpay ---
class HttpsError extends Error { constructor(code, msg){ super(msg); this.code = code; } }
const claims = {}, deletedUsers = [], deletedFiles = [];
const mocks = {
  'firebase-functions/v2/https': { onCall: fn => fn, onRequest: fn => fn, HttpsError },
  'firebase-functions/v2/database': { onValueCreated: (o, fn) => fn, onValueWritten: (o, fn) => fn },
  'firebase-functions/v2': { setGlobalOptions(){} },
  'firebase-admin': { initializeApp(){}, database: () => db,
    auth: () => ({ getUser: async uid => ({ customClaims: claims[uid] || {} }), setCustomUserClaims: async (uid, c) => { claims[uid] = c; }, deleteUser: async uid => { deletedUsers.push(uid); } }),
    storage: () => ({ bucket: () => ({ deleteFiles: async o => { deletedFiles.push(o.prefix); } }) }) }
};
const origLoad = Module._load;
Module._load = function(req, ...rest){ return mocks[req] || origLoad.call(this, req, ...rest); };
Object.assign(process.env, { RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 'secret', RAZORPAY_WEBHOOK_SECRET: 'whsec', RAZORPAY_PLAN_MONTHLY: 'plan_m', RAZORPAY_PLAN_YEARLY: 'plan_y' });
const rz = { orders: {}, payments: {}, subs: {}, n: 0, calls: [] };
globalThis.fetch = async (url, opt = {}) => {
  const p = url.replace('https://api.razorpay.com/v1/', ''), body = opt.body ? JSON.parse(opt.body) : null; rz.calls.push((opt.method || 'GET') + ' ' + p);
  const ok = j => ({ ok: true, status: 200, json: async () => j });
  if(p === 'orders'){ const id = 'order_' + (++rz.n); rz.orders[id] = { id, ...body }; return ok(rz.orders[id]); }
  if(p === 'subscriptions'){ const id = 'sub_' + (++rz.n); rz.subs[id] = { id, status: 'created', notes: body.notes }; return ok(rz.subs[id]); }
  let m;
  if((m = /^payments\/([^/]+)\/capture$/.exec(p))){ rz.payments[m[1]].status = 'captured'; return ok(rz.payments[m[1]]); }
  if((m = /^payments\/([^/]+)$/.exec(p))) return rz.payments[m[1]] ? ok(rz.payments[m[1]]) : { ok: false, status: 404, json: async () => ({ error: { description: 'no such payment' } }) };
  if((m = /^subscriptions\/([^/]+)\/cancel$/.exec(p))){ rz.subs[m[1]].status = 'cancelled'; return ok(rz.subs[m[1]]); }
  if((m = /^subscriptions\/([^/]+)$/.exec(p))) return ok(rz.subs[m[1]]);
  return { ok: false, status: 404, json: async () => ({}) };
};
const F = createRequire(import.meta.url)(path.join(here, '..', 'firebase', 'functions', 'index.js'));

// --- helpers ---
let pass = 0, fail = 0;
const ok = (name, cond, detail) => { cond ? pass++ : fail++; console.log((cond ? '  PASS ' : '  FAIL ') + name + (!cond && detail ? '  → ' + detail : '')); };
const as = (uid, data) => ({ auth: uid ? { uid, token: { firebase: { sign_in_provider: 'password' } } } : null, data });
const refuses = async (fn, code) => { try{ await fn(); return false; }catch(e){ return !code || e.code === code; } };
const sign = (a, b, key = 'secret') => crypto.createHmac('sha256', key).update(a + '|' + b).digest('hex');
const chatOf = room => Object.values(db.get('rooms/' + room + '/chat') || {});
const http = (body, sig) => { const raw = Buffer.from(JSON.stringify(body)); const res = { code: 0, status(c){ this.code = c; return this; }, send(){ return this; } };
  return [{ method: 'POST', body, rawBody: raw, get: h => h === 'x-razorpay-signature' ? (sig === undefined ? crypto.createHmac('sha256', 'whsec').update(raw).digest('hex') : sig) : '' }, res]; };

const ROOM = 'roomalice1';
await db.admin({ ['rooms/' + ROOM + '/meta']: { a: 'alice', b: 'bob', createdAt: 1 }, 'matches/alice/roomalice1': { with: 'bob', at: 1 }, 'matches/bob/roomalice1': { with: 'alice', at: 1 },
  'profiles/alice': { name: 'Alice' }, 'profiles/bob': { name: 'Bob' }, 'users/alice': { agreedAt: 1 } });

console.log('\n## Gifts');
ok('Signed-out callers are refused', await refuses(() => F.createGiftOrder(as(null, { room: ROOM, itemId: 'coffee' })), 'unauthenticated'));
ok('Someone outside the room can’t send a gift into it', await refuses(() => F.createGiftOrder(as('mallory', { room: ROOM, itemId: 'coffee' })), 'permission-denied'));
ok('An unknown gift id is refused', await refuses(() => F.createGiftOrder(as('alice', { room: ROOM, itemId: 'yacht' })), 'invalid-argument'));
const o = await F.createGiftOrder(as('alice', { room: ROOM, itemId: 'coffee', note: 'x'.repeat(500), amount: 1 }));
const g0 = db.get('gifts/' + o.giftId);
ok('The server sets the price (₹250), not the app', o.amountMinor === 25000 && rz.orders[o.orderId].amount === 25000 && g0.amount === 250);
ok('The gift is addressed to the other person in the room and the note is trimmed', g0.to === 'bob' && g0.from === 'alice' && g0.note.length === 120 && g0.status === 'created');
rz.payments.pay_1 = { id: 'pay_1', order_id: o.orderId, amount: 25000, currency: 'INR', status: 'authorized' };
ok('A forged payment signature is refused', await refuses(() => F.verifyGiftPayment(as('alice', { giftId: o.giftId, razorpay_order_id: o.orderId, razorpay_payment_id: 'pay_1', razorpay_signature: sign(o.orderId, 'pay_1', 'wrong') })), 'permission-denied'));
ok('Another person can’t confirm Alice’s gift', await refuses(() => F.verifyGiftPayment(as('bob', { giftId: o.giftId, razorpay_order_id: o.orderId, razorpay_payment_id: 'pay_1', razorpay_signature: sign(o.orderId, 'pay_1') })), 'permission-denied'));
rz.payments.pay_low = { id: 'pay_low', order_id: o.orderId, amount: 100, currency: 'INR', status: 'captured' };
ok('A payment for the wrong amount is refused', await refuses(() => F.verifyGiftPayment(as('alice', { giftId: o.giftId, razorpay_order_id: o.orderId, razorpay_payment_id: 'pay_low', razorpay_signature: sign(o.orderId, 'pay_low') })), 'permission-denied'));
ok('…and nothing was posted to the chat by those attempts', chatOf(ROOM).length === 0 && db.get('gifts/' + o.giftId + '/status') === 'created');
const good = { giftId: o.giftId, razorpay_order_id: o.orderId, razorpay_payment_id: 'pay_1', razorpay_signature: sign(o.orderId, 'pay_1') };
await F.verifyGiftPayment(as('alice', good));
ok('A valid payment is captured and the gift marked paid', rz.payments.pay_1.status === 'captured' && db.get('gifts/' + o.giftId + '/status') === 'paid');
ok('A gift card is posted in the room and both Rooms lists updated', chatOf(ROOM).length === 1 && chatOf(ROOM)[0].type === 'gift' && chatOf(ROOM)[0].cid === 'alice' && /Coffee/.test(db.get('matches/bob/' + ROOM + '/last')));
await F.verifyGiftPayment(as('alice', good));
const [rq, rs] = http({ event: 'order.paid', payload: { order: { entity: { id: o.orderId, amount_paid: 25000, notes: { kind: 'gift', giftId: o.giftId } } }, payment: { entity: { id: 'pay_1' } } } });
await F.razorpayWebhook(rq, rs);
ok('Confirming twice (app + webhook) still posts only one card', rs.code === 200 && chatOf(ROOM).length === 1);
const [bq, bs] = http({ event: 'order.paid' }, 'bad'); await F.razorpayWebhook(bq, bs);
ok('A webhook with a bad signature is refused', bs.code === 401);
// webhook-only path (the person closed the tab before the app could confirm)
const o2 = await F.createGiftOrder(as('alice', { room: ROOM, itemId: 'movie' }));
const [wq, ws] = http({ event: 'order.paid', payload: { order: { entity: { id: o2.orderId, amount_paid: 50000, notes: { kind: 'gift', giftId: o2.giftId } } }, payment: { entity: { id: 'pay_2' } } } });
await F.razorpayWebhook(wq, ws);
ok('If the tab closes after paying, the webhook alone delivers the gift card', db.get('gifts/' + o2.giftId + '/status') === 'paid' && chatOf(ROOM).length === 2);
const o3 = await F.createGiftOrder(as('alice', { room: ROOM, itemId: 'dessert' }));
rz.payments.pay_3 = { id: 'pay_3', order_id: o3.orderId, amount: 40000, currency: 'INR', status: 'captured' };
await F.verifyGiftPayment(as('alice', { giftId: o3.giftId, razorpay_order_id: o3.orderId, razorpay_payment_id: 'pay_3', razorpay_signature: sign(o3.orderId, 'pay_3') }));
ok('After three paid gifts in a day, a fourth is refused', await refuses(() => F.createGiftOrder(as('alice', { room: ROOM, itemId: 'coffee' })), 'resource-exhausted'));
ok('Bob (who has sent none) can still send one', !!(await F.createGiftOrder(as('bob', { room: ROOM, itemId: 'coffee' })).catch(() => null)));
ok('No voucher code exists until someone delivers it', !db.get('giftCodes'));
const cat = await F.getGiftCatalog(as('alice'));
ok('The catalogue is served from the server', cat.items.length === 6 && cat.symbol === '₹');

console.log('\n## Plus');
const sub = await F.createWebSubscription(as('alice', { plan: 'monthly' }));
ok('A forged subscription signature is refused', await refuses(() => F.verifyWebSubscription(as('alice', { razorpay_payment_id: 'p', razorpay_subscription_id: sub.subscriptionId, razorpay_signature: 'nope' })), 'permission-denied'));
rz.subs[sub.subscriptionId].status = 'active'; rz.subs[sub.subscriptionId].current_end = Math.floor(Date.now() / 1000) + 30 * 86400;
ok('Bob can’t claim Alice’s subscription', await refuses(() => F.verifyWebSubscription(as('bob', { razorpay_payment_id: 'p', razorpay_subscription_id: sub.subscriptionId, razorpay_signature: sign('p', sub.subscriptionId) })), 'permission-denied'));
await F.verifyWebSubscription(as('alice', { razorpay_payment_id: 'p', razorpay_subscription_id: sub.subscriptionId, razorpay_signature: sign('p', sub.subscriptionId) }));
ok('A verified subscription turns Plus on, in the database and in the sign-in claim', db.get('entitlements/alice/plusUntil') > Date.now() && claims.alice.plusUntil === db.get('entitlements/alice/plusUntil'));
await F.cancelWebSubscription(as('alice'));
ok('Cancelling is passed on to Razorpay', rz.calls.includes('POST subscriptions/' + sub.subscriptionId + '/cancel'));

console.log('\n## Calls, cleanup, deletion');
ok('With no relay configured the app is told so (empty list), not an error', (await F.getIceServers(as('alice'))).iceServers.length === 0);
await db.admin({ ['rooms/' + ROOM + '/chat/m1']: { type: 'text', text: 'hi', cid: 'alice', at: 5 }, ['rooms/' + ROOM + '/chat/m2']: { type: 'text', text: 'yo', cid: 'bob', at: 6 } });
ok('“Delete my messages” is refused for someone outside the room', await refuses(() => F.deleteMyMessages(as('mallory', { room: ROOM })), 'permission-denied'));
const del = await F.deleteMyMessages(as('alice', { room: ROOM }));
ok('It removes only my own messages and leaves gift cards', del.deleted === 1 && chatOf(ROOM).some(m => m.cid === 'bob' && m.text === 'yo') && chatOf(ROOM).filter(m => m.type === 'gift').length >= 3 && deletedFiles.includes('voice/' + ROOM + '/alice/'));
await db.admin({ 'rooms/roomcarol1/meta': { a: 'carol', b: 'dave', createdAt: 1, closed: true }, 'rooms/roomcarol1/chat/x': { text: 'secret', cid: 'carol', at: 1 } });
await F.onRoomClosed({ params: { room: 'roomcarol1' } });
ok('Closing a room deletes its conversation and voice notes', !db.get('rooms/roomcarol1') && deletedFiles.includes('voice/roomcarol1/'));
await db.admin({ 'banned/bob': true }); await F.onBanned({ params: { uid: 'bob' }, data: { after: { val: () => true } } });
ok('Banning removes the person’s profile and closes their rooms for the other person too', !db.get('profiles/bob') && !db.get('rooms/' + ROOM) && !db.get('matches/alice/' + ROOM));
await F.deleteAccount(as('alice'));
ok('Deleting an account removes profile, private details, plan and the sign-in itself', !db.get('profiles/alice') && !db.get('users/alice') && !db.get('entitlements/alice') && deletedUsers.includes('alice') && deletedFiles.includes('photos/alice/'));
ok('Gift payment records are kept for accounting', !!db.get('gifts/' + o.giftId));

console.log('\n' + pass + ' of ' + (pass + fail) + ' checks passed.');
process.exit(fail ? 1 : 0);
