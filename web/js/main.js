// Start-up and navigation.
import { $, S, APP, toast, on, closeSheet } from './core.js';
import { B, initBackend, ref, TS } from './backend.js';
import { startSession, goOnline } from './session.js';
import { initProfile, openProfileEditor } from './profile.js';
import { initRooms, renderRooms, handleInviteLink } from './rooms.js';
import { initRoom, enterRoom, leaveRoom, currentRoom } from './room.js';
import { initCall, callState, getSaver, setSaver } from './call.js';
import { initWatch } from './watch.js';
import { initGifts } from './gifts.js';
import { initAccount, renderMe } from './account.js';
import { closeProfile } from './people.js';

const TABS = ['rooms', 'me'];
let started = false;

/* ---------- navigation: #rooms · #me · #room/<id>   (an invite link is ?join=<code>) ---------- */
async function route(){
  if(!started) return;
  const h = location.hash.replace(/^#/, '');
  const roomId = h.startsWith('room/') ? h.slice(5) : null;
  closeProfile(); closeSheet();
  if(roomId){
    if(!S.matchesLoaded) await new Promise(res => { const off = on('matches', () => { off(); res(); }); setTimeout(res, 4000); });
    if(!await enterRoom(roomId)){ toast('That room isn’t available.'); location.hash = '#rooms'; return; }
    show('room');
    setTimeout(() => { const c = $('chat'); c.scrollTop = c.scrollHeight; }, 0);
    return;
  }
  if(currentRoom()){ if(callState().inCall) toast('You left the call.'); leaveRoom(); }
  const tab = TABS.includes(h) ? h : 'rooms';
  show(tab);
  if(tab === 'rooms') renderRooms();
  if(tab === 'me') renderMe();
}
function show(name){
  $('viewRooms').hidden = name !== 'rooms';
  $('viewMe').hidden = name !== 'me'; $('viewRoom').hidden = name !== 'room';
  document.body.classList.toggle('inroom', name === 'room');
  document.querySelectorAll('#nav a[data-tab]').forEach(a => { const cur = a.dataset.tab === name || (name === 'room' && a.dataset.tab === 'rooms'); if(cur) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if(name !== 'room') document.title = APP;
}

function startApp(){
  $('boot').hidden = true; $('loginView').hidden = true; $('profileEdit').hidden = true; $('shell').hidden = false;
  if(started){ route(); return; }
  started = true;
  goOnline(); initRooms();
  // Wait for my rooms list before acting on an invite link, so my own invite is recognised.
  const off = on('matches', () => { S.matchesLoaded = true; off(); handleInviteLink(); });
  addEventListener('hashchange', route);
  if(!location.hash) location.hash = '#rooms';
  route();
}

/* ---------- start ---------- */
(async function(){
  document.querySelectorAll('.brand-text').forEach(n => { n.textContent = APP; });
  document.title = APP;
  try{ await initBackend(); }
  catch(e){ console.error(e); $('boot').querySelector('p').textContent = 'Couldn’t reach the server. Check your connection, switch off any script blocker for this site, and reload.'; return; }
  $('demoFlag').hidden = B.mode !== 'demo';

  initProfile(); initAccount(); initRoom(); initCall(); initWatch(); initGifts();
  $('saverChk').checked = getSaver(); $('saverChk').onchange = () => setSaver($('saverChk').checked);
  $('pvClose').onclick = closeProfile;
  $('profileView').addEventListener('click', e => { if(e.target === $('profileView')) closeProfile(); });
  $('sheetClose').onclick = closeSheet;
  $('sheet').addEventListener('click', e => { if(e.target === $('sheet')) closeSheet(); });
  document.addEventListener('keydown', e => {
    if(e.key !== 'Escape') return;
    if(!$('sheet').hidden) closeSheet(); else if(!$('profileView').hidden) closeProfile();
    else if(!$('giftView').hidden) $('giftView').hidden = true; else if(!$('plusView').hidden) $('plusView').hidden = true;
    else if(!$('matchOverlay').hidden) $('matchOverlay').hidden = true;
  });
  const net = () => { $('offline').hidden = navigator.onLine; }; addEventListener('online', net); addEventListener('offline', net); net();
  on('profile-created', () => { location.hash = '#rooms'; startApp(); });

  let state;
  try{ state = await startSession(); }
  catch(e){ console.error(e); $('boot').querySelector('p').textContent = 'Something went wrong while signing you in. Reload to try again.'; return; }
  if(state === 'setup'){ $('boot').hidden = true; openProfileEditor(true); }
  else if(state === 'ready') startApp();

  // Error reports, so the developer knows when something breaks (shown on the admin page).
  let reported = 0;
  const reportErr = msg => { if(B.mode !== 'firebase' || !S.uid || reported++ > 4) return; ref('errors').push({ msg: String(msg).slice(0, 500), at: TS(), ua: navigator.userAgent.slice(0, 200) }).catch(() => {}); };
  addEventListener('error', e => reportErr((e.message || 'error') + ' @ ' + (e.filename || '').split('/').pop() + ':' + e.lineno));
  addEventListener('unhandledrejection', e => reportErr('promise: ' + ((e.reason && (e.reason.message || e.reason.code)) || e.reason)));

  if('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
