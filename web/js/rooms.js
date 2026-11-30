// Rooms: start one, invite someone with a link, join with a link, and the list of rooms you're in.
// A room holds two people. Whoever starts it gets an invite link; the first person to open the link takes
// the second seat, and from then on the room is private to those two.
import { $, el, S, ago, clean, toast, emit, on, rid, openSheet, closeSheet, icon } from './core.js';
import { ref, TS, serverNow } from './backend.js';
import { getProfile, fillAvatar, nameOf, refreshOnline } from './people.js';
import { currentRoom, setPendingAnswer } from './room.js';
import { callState, joinCall } from './call.js';
import { closeRoom } from './safety.js';

let first = true, prev = {}, watching = new Map(), rings = {}, ringShown = null, ringTimer = null, tone = null, justJoined = null;
const handled = new Set();        // rings I've already answered or declined
const unread = m => !!(m.lastAt && m.lastBy && m.lastBy !== S.uid && (m.seenAt || 0) < m.lastAt);
const CODE = /^[a-z0-9]{6,16}$/;

/* ---------- starting a room and inviting ---------- */
export function inviteLink(code){ const u = new URL(location.href); u.search = ''; u.hash = ''; u.searchParams.set('join', code); return u.toString(); }
async function startRoom(){
  $('startRoomBtn').disabled = true;
  const code = rid(10);
  try{
    await ref().update({ ['rooms/' + code + '/meta']: { a: S.uid, createdAt: TS() }, ['matches/' + S.uid + '/' + code]: { at: TS() } });
    showInvite(code);
  }catch(e){ toast('Couldn’t start a room. Check your connection and try again.'); }
  $('startRoomBtn').disabled = false;
}
export function showInvite(code){
  const link = inviteLink(code);
  const box = el('input', { class: 'field', readonly: true, value: link, 'aria-label': 'Invite link', onclick: e => e.target.select() });
  const copy = async () => { try{ await navigator.clipboard.writeText(link); toast('Invite link copied. Send it to one person.'); }catch(e){ box.select(); toast('Press Ctrl+C (or ⌘C) to copy the link.'); } };
  const acts = [{ label: 'Copy invite link', primary: true, keepOpen: true, fn: copy }];
  if(navigator.share) acts.push({ label: 'Share…', keepOpen: true, fn: () => navigator.share({ title: document.title, text: 'Join my room', url: link }).catch(() => {}) });
  acts.push({ label: 'Cancel this invite', danger: true, fn: () => closeRoom(code).then(() => toast('Invite cancelled.')).catch(() => toast('Couldn’t cancel right now.')) });
  openSheet('Invite someone to your room', 'Send this link to one person. When they open it they join you, and after that nobody else can get in.', acts, { body: box });
}

/* ---------- joining with a link or code ---------- */
const codeFrom = raw => { raw = String(raw || '').trim(); try{ const j = new URL(raw).searchParams.get('join'); if(j) raw = j; }catch(e){} return raw.toLowerCase().replace(/[^a-z0-9]/g, ''); };
export async function joinRoom(raw){
  const code = codeFrom(raw);
  if(!CODE.test(code)){ toast('That doesn’t look like an invite. Paste the whole link.'); return; }
  const mine = S.matches[code];
  if(mine){ if(mine.with) location.hash = '#room/' + code; else toast('That’s your own invite. Send it to someone else.'); return; }
  let meta = null;
  try{ meta = (await ref('rooms/' + code + '/meta').once('value')).val(); }catch(e){}
  if(!meta || meta.closed){ toast('That invite isn’t valid any more. Ask for a new link.'); return; }
  if(meta.b && meta.b !== S.uid){ toast('That room already has two people in it. Ask for a new invite.'); return; }
  justJoined = code;
  try{
    await ref().update({ ['rooms/' + code + '/meta/b']: S.uid, ['matches/' + S.uid + '/' + code]: { with: meta.a, at: TS() }, ['matches/' + meta.a + '/' + code + '/with']: S.uid });
    location.hash = '#room/' + code;
  }catch(e){ justJoined = null; toast('Couldn’t join that room. Someone else may have just taken the seat, or the invite was cancelled.'); }
}
// An invite link opened in the browser: ?join=<code>
export function handleInviteLink(){
  const q = new URLSearchParams(location.search), code = q.get('join'); if(!code) return;
  q.delete('join'); try{ history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash); }catch(e){}
  joinRoom(code);
}

/* ---------- the list ---------- */
async function render(){
  const ids = Object.keys(S.matches).sort((a, b) => (S.matches[b].lastAt || S.matches[b].at || 0) - (S.matches[a].lastAt || S.matches[a].at || 0));
  const n = ids.filter(id => unread(S.matches[id])).length;
  const badge = $('roomsBadge'); badge.hidden = !n; badge.textContent = n > 9 ? '9+' : String(n);
  $('roomsEmpty').hidden = !!ids.length;
  const items = [];
  for(const id of ids){
    const m = S.matches[id];
    if(!m.with){          // an invite nobody has used yet
      items.push(el('li', {}, el('button', { class: 'row waiting', onclick: () => showInvite(id) }, el('span', { class: 'av plus', html: icon('plus') }),
        el('span', { class: 'r-text' }, el('b', { text: 'Waiting for someone to join' }), el('small', { text: 'Tap to get the invite link again' })),
        el('span', { class: 'r-meta' }, el('small', { text: ago(m.at || serverNow(), serverNow()) })))));
      continue;
    }
    const p = S.profiles.get(m.with) || await getProfile(m.with) || {};
    const av = el('span', { class: 'av' }); fillAvatar(av, m.with, p);
    items.push(el('li', {}, el('a', { href: '#room/' + id, class: 'row' + (unread(m) ? ' unread' : '') }, av,
      el('span', { class: 'r-text' }, el('b', { text: nameOf(p) }), el('small', { text: m.last ? (m.lastBy === S.uid ? 'You: ' : '') + clean(m.last) : 'You’re both in. Say hello.' })),
      el('span', { class: 'r-meta' }, el('small', { text: ago(m.lastAt || m.at || serverNow(), serverNow()) }), unread(m) ? el('i', { class: 'udot', 'aria-label': 'Unread' }) : null))));
  }
  const list = $('roomsList'); list.textContent = ''; list.append(...items);
}
function showJoined(uid, p, room){
  closeSheet();
  fillAvatar($('matchAvMe'), S.uid, S.profile); fillAvatar($('matchAvThem'), uid, p);
  $('matchTitle').textContent = nameOf(p) + ' joined your room';
  $('matchOpen').onclick = () => { $('matchOverlay').hidden = true; location.hash = '#room/' + room; };
  $('matchOverlay').hidden = false; setTimeout(() => $('matchOpen').focus(), 50);
}
function onMatches(val){
  S.matches = val || {};
  const ids = Object.keys(S.matches);
  for(const id of ids){
    const uid = S.matches[id].with; if(!uid) continue;
    if(!watching.has(uid)){          // their avatar gets the green "here now" dot
      const r = ref('online/' + uid), fn = s => { if(s.exists()) S.online[uid] = true; else delete S.online[uid]; refreshOnline(uid); emit('online', uid); };
      r.on('value', fn, () => {}); watching.set(uid, () => r.off('value', fn));
    }
    // Someone used my invite while I was here.
    if(!first && !(prev[id] && prev[id].with) && id !== justJoined) getProfile(uid, true).then(p => { if(p && S.matches[id]) showJoined(uid, p, id); });
  }
  prev = S.matches; first = false;
  const cur = currentRoom();
  if(cur && !S.matches[cur]){ toast('This room was closed.'); location.hash = '#rooms'; }
  emit('matches'); render();
}

/* ---------- incoming calls ---------- */
function ringTone(start){
  try{
    if(!start){ if(tone){ clearInterval(tone.t); tone.ac.close(); tone = null; } return; }
    if(tone) return;
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const beep = () => [0, 0.22].forEach((d, i) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = i ? 660 : 520; g.gain.setValueAtTime(0.0001, ac.currentTime + d); g.gain.exponentialRampToValueAtTime(0.08, ac.currentTime + d + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + d + 0.2); o.connect(g).connect(ac.destination); o.start(ac.currentTime + d); o.stop(ac.currentTime + d + 0.22); });
    beep(); tone = { ac, t: setInterval(beep, 1800) };
  }catch(e){}
}
function hideRing(){ $('ringOverlay').hidden = true; ringShown = null; clearTimeout(ringTimer); ringTone(false); }
async function showRings(){
  const now = serverNow();
  const live = Object.entries(rings).filter(([room, r]) => r && S.matches[room] && !handled.has(room + ':' + r.at) && now - (r.at || 0) < 45000 && !(callState().inCall && callState().room === room)).sort((a, b) => b[1].at - a[1].at)[0];
  if(!live){ if(ringShown) hideRing(); return; }
  const [room, r] = live; if(ringShown === room) return;
  if(callState().inCall){ return; }                       // already on another call: let it ring out
  ringShown = room;
  const uid = S.matches[room].with, p = await getProfile(uid) || {};
  if(ringShown !== room) return;
  fillAvatar($('ringAv'), uid, p);
  $('ringName').textContent = nameOf(p);
  $('ringText').textContent = r.kind === 'share' ? 'wants to share their screen with you' : r.kind === 'video' ? 'is video calling you' : 'is calling you';
  const drop = () => ref('rings/' + S.uid + '/' + room).remove().catch(() => {});
  const key = room + ':' + r.at;
  const answer = kind => { hideRing(); handled.add(key); if(currentRoom() === room) joinCall(kind); else { setPendingAnswer(room, kind); location.hash = '#room/' + room; } };
  $('ringVoice').textContent = r.kind === 'share' ? 'Join with voice' : 'Answer with voice';
  $('ringVideo').hidden = r.kind === 'share';
  $('ringVoice').onclick = () => answer('voice'); $('ringVideo').onclick = () => answer('video');
  $('ringDecline').onclick = () => { hideRing(); handled.add(key); drop(); };
  $('ringOverlay').hidden = false; ringTone(true);
  clearTimeout(ringTimer); ringTimer = setTimeout(() => { if(ringShown === room){ hideRing(); drop(); } }, Math.max(1000, 45000 - (now - r.at)));
}

export function initRooms(){
  ref('matches/' + S.uid).on('value', s => onMatches(s.val()), e => console.warn('rooms', e && e.message));
  ref('rings/' + S.uid).on('value', s => { rings = s.val() || {}; showRings(); }, () => {});
  $('startRoomBtn').onclick = startRoom;
  $('joinBtn').onclick = () => { joinRoom($('joinIn').value); $('joinIn').value = ''; };
  $('joinIn').addEventListener('keydown', e => { if(e.key === 'Enter') $('joinBtn').click(); });
  $('matchLater').onclick = () => { $('matchOverlay').hidden = true; };
  on('profile', render);
  setInterval(() => { if(!$('viewRooms').hidden) render(); }, 60000);
}
export const renderRooms = render;
