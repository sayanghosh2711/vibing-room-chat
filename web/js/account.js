// The "You" tab, Plus plans, and the prompts shown when someone taps a Plus feature.
import { $, el, S, SET, INFO, APP, gates, isPlus, toast, openSheet, closeSheet, confirmSheet, loadScript, sleep, on, emit } from './core.js';
import { ref, callFn, auth, B } from './backend.js';
import { getProfile, nameOf, photoStrip } from './people.js';
import { unblock } from './safety.js';

let selectedPlan = 'yearly';
const PERKS = () => [
  gates.video && 'Video calls',
  gates.screenShare && 'Screen sharing, with sound',
  gates.longVoiceNotes && '3-minute voice notes (free: 30 seconds)'
].filter(Boolean);

/* ---------- upgrade prompts (only when someone taps a Plus feature) ---------- */
export function upsell(kind){
  const T = {
    video: ['See each other', 'Video calls are part of Plus. If either of you has Plus, video works for both of you in that room. Voice calls are free.'],
    screenShare: ['Share your screen with Plus', 'Screen sharing is part of Plus. If either of you has Plus, it works for both of you in that room. Watching YouTube together is free.'],
    voice: ['Longer voice notes with Plus', 'Free voice notes are up to 30 seconds. Plus gives you 3 minutes.'],
  }[kind] || [APP + ' Plus', ''];
  openSheet(T[0], T[1], [{ label: 'See Plus plans', primary: true, fn: openPlus }]);
}

/* ---------- Plus plans ---------- */
export function openPlus(){
  closeSheet();
  $('plusTitle').textContent = APP + ' Plus';
  const ul = $('plusList'); ul.textContent = ''; PERKS().forEach(t => ul.append(el('li', { text: t })));
  const W = SET.webPrices || {};
  $('priceMonthly').textContent = W.monthly || ''; $('priceYearly').textContent = W.yearly || ''; $('yearlyNote').textContent = W.yearlyNote || 'Billed yearly';
  $('plusStatus').textContent = B.mode === 'demo' ? 'Demo mode: payments are off. Use “Turn on Plus (demo)” on the You tab.' : '';
  $('plusCta').disabled = B.mode === 'demo';
  $('plusFine').textContent = 'Paid securely with Razorpay. Renews automatically until you cancel, which you can do any time on the You tab.';
  pickPlan(selectedPlan); $('plusView').hidden = false;
}
function pickPlan(p){ selectedPlan = p; $('planYearly').setAttribute('aria-pressed', String(p === 'yearly')); $('planMonthly').setAttribute('aria-pressed', String(p === 'monthly')); }
async function afterPurchase(){
  $('plusStatus').textContent = 'Turning on Plus…';
  for(let i = 0; i < 20 && !isPlus(); i++) await sleep(1000);
  $('plusStatus').textContent = isPlus() ? 'Plus is on. Enjoy!' : 'Payment received. Plus will switch on within a minute; you can close this screen.';
  if(isPlus()) setTimeout(() => { $('plusView').hidden = true; }, 1500);
}
async function buyPlus(){
  $('plusCta').disabled = true;
  try{
    $('plusStatus').textContent = 'Opening secure checkout…';
    const r = await callFn('createWebSubscription', { plan: selectedPlan });
    if(!window.Razorpay) await loadScript('https://checkout.razorpay.com/v1/checkout.js');
    const rz = new window.Razorpay({
      key: r.keyId, subscription_id: r.subscriptionId, name: APP + ' Plus', description: selectedPlan === 'yearly' ? 'Yearly plan' : 'Monthly plan',
      prefill: { email: S.email || '', name: (S.profile && S.profile.name) || '' }, theme: { color: '#D23A62' },
      handler: async resp => { try{ await callFn('verifyWebSubscription', resp); }catch(e){} afterPurchase(); },
      modal: { ondismiss: () => { $('plusStatus').textContent = ''; } }
    });
    rz.open(); $('plusStatus').textContent = '';
  }catch(e){
    const msg = (e && (e.message || e.code)) || '';
    $('plusStatus').textContent = /cancel/i.test(msg) ? '' : 'That didn’t go through: ' + msg;
  }finally{ $('plusCta').disabled = B.mode === 'demo'; }
}

/* ---------- the You tab ---------- */
export function renderMe(){
  const p = S.profile; if(!p) return;
  const card = $('meCard'); card.textContent = '';
  card.append(photoStrip(S.uid, p),
    el('div', { class: 'me-info' },
      el('h3', {}, nameOf(p), isPlus() ? el('span', { class: 'tag plus', text: 'Plus' }) : null),
      el('button', { class: 'btn', text: 'Edit profile', onclick: () => emit('edit-profile') })));
  $('acctEmail').textContent = B.mode === 'demo' ? 'Demo account (' + nameOf(p) + ')' : S.email;
  renderPlan(); renderBlocked();
}
function renderPlan(){
  const plus = isPlus(), ent = S.entitlement || {}, perks = PERKS();
  $('planPanel').hidden = !plus && !perks.length;          // nothing is paid for right now, so there is no plan to show
  $('planName').textContent = plus ? APP + ' Plus' : 'Free plan';
  $('planDetail').textContent = plus ? 'Active until ' + new Date(ent.plusUntil).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) + '.'
    : perks.length ? 'Rooms, chat, voice notes, voice calls and watching YouTube together are free. Plus adds: ' + perks.join(', ').toLowerCase() + '.' : 'Everything is free right now.';
  const sources = ent.sources || {};
  const hasWeb = Object.keys(sources).some(k => k.startsWith('web_') && sources[k].until > Date.now());
  $('getPlusBtn').hidden = plus || !perks.length || B.mode === 'demo';
  $('cancelWebBtn').hidden = !(plus && hasWeb);
  $('demoPlusBtn').hidden = B.mode !== 'demo' || !perks.length;
  $('demoPlusBtn').textContent = plus ? 'Turn off Plus (demo)' : 'Turn on Plus (demo)';
}
async function renderBlocked(){
  const ids = Object.keys(S.blocks || {}); $('blockedBlock').hidden = !ids.length;
  const box = $('blockedList'); box.textContent = '';
  for(const uid of ids){
    const p = await getProfile(uid);
    box.append(el('div', { class: 'blockedrow' }, el('span', { text: nameOf(p) }), el('button', { class: 'btn small', text: 'Unblock', onclick: () => unblock(uid) })));
  }
}
async function signOut(){ emit('signing-out'); await auth.signOut(); location.hash = ''; location.reload(); }
function deleteAccount(){
  const input = el('input', { class: 'field', placeholder: 'Type DELETE', 'aria-label': 'Type DELETE to confirm', autocomplete: 'off' });
  openSheet('Delete your account?', 'This permanently deletes your profile, photo, rooms, messages and voice notes. It can’t be undone.', [
    { label: 'Delete my account', danger: true, keepOpen: true, fn: async () => {
        if(input.value.trim() !== 'DELETE'){ toast('Type DELETE in capital letters to confirm.'); return; }
        closeSheet(); $('acctStatus').textContent = 'Deleting your account…';
        try{ await callFn('deleteAccount'); await signOut(); }
        catch(e){ $('acctStatus').textContent = 'Couldn’t delete your account right now: ' + ((e && e.message) || 'try again'); } } },
    { label: 'Keep my account', fn: () => {} }
  ], { body: input });
}

export function initAccount(){
  $('planYearly').onclick = () => pickPlan('yearly'); $('planMonthly').onclick = () => pickPlan('monthly');
  $('plusClose').onclick = () => { $('plusView').hidden = true; };
  $('plusCta').onclick = buyPlus; $('getPlusBtn').onclick = openPlus;
  $('cancelWebBtn').onclick = async () => {
    if(!await confirmSheet('Cancel Plus?', 'You keep Plus until the end of the period you’ve paid for.', 'Cancel Plus', true)) return;
    try{ await callFn('cancelWebSubscription'); $('acctStatus').textContent = 'Cancelled. Plus stays on until the end of your current period.'; }
    catch(e){ $('acctStatus').textContent = 'Couldn’t cancel right now: ' + ((e && e.message) || 'try again'); }
  };
  $('demoPlusBtn').onclick = async () => { try{ await callFn('demoSetPlus', { on: !isPlus() }); }catch(e){ toast(e.message); } };
  $('demoResetBtn').hidden = B.mode !== 'demo';
  $('demoResetBtn').onclick = async () => {
    if(!await confirmSheet('Reset the demo?', 'This clears every demo account, match and message stored in this browser.', 'Reset demo data', true)) return;
    B.demo.reset(); location.hash = ''; location.reload();
  };
  $('signOutBtn').onclick = signOut; $('pfSignOut').onclick = signOut;
  $('deleteAcctBtn').onclick = deleteAccount;
  if(INFO.supportEmail){ $('contactLink').href = 'mailto:' + INFO.supportEmail; $('contactLink').hidden = false; }
  on('plus', () => { renderPlan(); if(S.profile && !$('viewMe').hidden) renderMe(); });
  on('blocks', renderBlocked);
  on('profile', () => { if(!$('viewMe').hidden) renderMe(); });
}
// Keeps the public "has Plus" flag on my profile true to my plan (the database rules refuse a false claim).
export function syncPlusFlag(){
  if(!S.profile) return;
  const want = isPlus();
  if(!!S.profile.plus !== want) ref('profiles/' + S.uid + '/plus').set(want).then(() => { S.profile.plus = want; }).catch(() => {});
}
