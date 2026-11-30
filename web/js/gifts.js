// Gift vouchers inside a private room.
// The price list and the payment live on the server (functions/index.js); this file is only the screen.
// Flow: choose a gift → pay (Razorpay) → the server posts a gift card into the chat → the voucher code is
// delivered to the recipient only (giftCodes/<id> can be read by nobody else).
import { $, el, S, SET, APP, toast, openSheet, loadScript, clean } from './core.js';
import { ref, callFn, TS } from './backend.js';
import { ctx } from './roomctx.js';
import { nameOf } from './people.js';

let catalog = null, picked = null, busy = false;
const money = n => (catalog && catalog.symbol || '₹') + Number(n).toLocaleString('en-IN');
const status = t => { $('giftStatus').textContent = t || ''; };

function pick(item){
  picked = item;
  [...$('giftGrid').children].forEach(b => b.setAttribute('aria-checked', String(b.dataset.id === item.id)));
  $('giftSend').disabled = false;
  $('giftSend').textContent = 'Pay ' + money(item.amount) + ' and send';
}
export async function openGifts(){
  if(!ctx.id) return;
  picked = null; $('giftSend').disabled = true; $('giftSend').textContent = 'Choose a gift'; $('giftNote').value = ''; status('');
  $('giftSub').textContent = 'A voucher for ' + nameOf(ctx.otherProfile) + '. They get the code here in your room.';
  $('giftGrid').textContent = ''; $('giftView').hidden = false;
  try{
    if(!catalog) catalog = await callFn('getGiftCatalog');
    if(!catalog.items || !catalog.items.length){ status('Gifts aren’t switched on yet.'); return; }
    catalog.items.forEach(it => $('giftGrid').append(el('button', { type: 'button', role: 'radio', 'aria-checked': 'false', 'data-id': it.id, onclick: () => pick(it) },
      el('span', { class: 'g-emoji', text: it.emoji }), el('b', { text: it.title }), el('small', { text: it.blurb || '' }), el('span', { class: 'g-price', text: money(it.amount) }))));
    if(catalog.demo) status('Demo mode: no real money moves and the voucher code is made up.');
  }catch(e){ status('Couldn’t load the gifts: ' + ((e && e.message) || 'try again')); }
}
const close = () => { $('giftView').hidden = true; };

async function sendGift(){
  if(!picked || busy || !ctx.id) return;
  busy = true; $('giftSend').disabled = true; status('Getting things ready…');
  const item = picked, room = ctx.id, note = $('giftNote').value.trim().slice(0, 120);
  try{
    const o = await callFn('createGiftOrder', { room, itemId: item.id, note });
    if(o.demo){
      await callFn('verifyGiftPayment', { giftId: o.giftId });
      done(item);
    } else {
      if(!window.Razorpay) await loadScript('https://checkout.razorpay.com/v1/checkout.js');
      status('');
      await new Promise((res, rej) => {
        const rz = new window.Razorpay({
          key: o.keyId, order_id: o.orderId, amount: o.amountMinor, currency: o.currency, name: APP, description: item.title + ' for ' + nameOf(ctx.otherProfile),
          prefill: { email: S.email || '', name: (S.profile && S.profile.name) || '' }, theme: { color: '#D23A62' },
          handler: async resp => { status('Confirming your payment…'); try{ await callFn('verifyGiftPayment', { giftId: o.giftId, ...resp }); res(); }catch(e){ rej(e); } },
          modal: { ondismiss: () => rej(Object.assign(new Error('cancelled'), { cancelled: true })) }
        });
        rz.open();
      });
      done(item);
    }
  }catch(e){
    status(e && e.cancelled ? '' : 'The gift didn’t go through: ' + ((e && e.message) || 'please try again') + (e && e.cancelled ? '' : ' If you were charged, it will be refunded automatically or delivered within a few minutes.'));
  }finally{ busy = false; $('giftSend').disabled = !picked; }
}
function done(item){ close(); toast(item.emoji + ' Sent. ' + nameOf(ctx.otherProfile) + ' will see it in the chat.'); }

/* ---------- the gift card in the chat ---------- */
export function renderGift(bub, m, mine){
  bub.classList.add('gift');
  const line = el('p', { class: 'g-status', text: '…' });
  const btn = el('button', { class: 'btn small', text: 'Open gift', hidden: true });
  bub.append(el('span', { class: 'g-emoji', text: m.emoji || '🎁' }),
    el('div', { class: 'g-body' },
      el('b', { text: clean(m.title || 'A gift') + (m.amount ? ' · ' + money(m.amount) : '') }),
      m.note ? el('p', { class: 'g-note', text: '“' + clean(m.note) + '”' }) : null, line, btn));
  const other = nameOf(ctx.otherProfile), room = ctx.id;
  // The gift record says whether the voucher has been delivered yet.
  const r = ref('gifts/' + m.giftId), fn = s => {
    const g = s.val() || {};
    if(mine) line.textContent = g.status === 'delivered' ? (g.openedAt ? 'Opened by ' + other + '.' : 'Delivered to ' + other + '. Not opened yet.') : g.status === 'refunded' ? 'This gift was refunded.' : 'Paid. The voucher is on its way to ' + other + '.';
    else { btn.textContent = g.openedAt ? 'Show code' : 'Open gift'; line.textContent = g.status === 'delivered' ? (g.openedAt ? 'You opened this gift.' : 'Your voucher is ready.') : g.status === 'refunded' ? 'This gift was cancelled.' : 'From ' + other + '. The voucher code is being prepared and usually arrives within a day.'; btn.hidden = g.status !== 'delivered'; }
  };
  r.on('value', fn, () => { line.textContent = mine ? 'Sent.' : 'From ' + other + '.'; });
  ctx.offs.push(() => r.off('value', fn));
  btn.onclick = async () => {
    try{
      const c = (await ref('giftCodes/' + m.giftId).once('value')).val();
      if(!c){ toast('The code isn’t ready yet. Try again in a little while.'); return; }
      ref('gifts/' + m.giftId + '/openedAt').once('value').then(s => { if(!s.exists()) return ref('gifts/' + m.giftId + '/openedAt').set(TS()); }).catch(() => {});   // lets the sender see it was opened
      const code = el('p', { class: 'g-code', text: c.code });
      const body = el('div', {}, code, c.pin ? el('p', { class: 'muted', text: 'PIN: ' + c.pin }) : null, c.note ? el('p', { class: 'muted', text: clean(c.note) }) : null);
      openSheet(clean(m.title || 'Your gift'), 'Only you can see this code.', [{ label: 'Copy code', primary: true, keepOpen: true, fn: () => navigator.clipboard && navigator.clipboard.writeText(c.code).then(() => toast('Copied.')).catch(() => {}) }], { body });
    }catch(e){ toast('Couldn’t open the gift right now.'); }
  };
  if(!room) btn.hidden = true;
}

export function initGifts(){
  $('giftBtn').hidden = SET.gifts !== true;          // gifts are switched on in settings.js
  $('giftClose').onclick = close;
  $('giftSend').onclick = sendGift;
  $('giftView').addEventListener('click', e => { if(e.target === $('giftView')) close(); });
}
