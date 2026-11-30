// The private room: chat, voice notes, typing, "seen", and the room menu.
import { $, el, S, fmt, clock, dayLabel, clean, toast, openSheet, confirmSheet, onLongPress, gates, isPlus, icon, ago, on, emit, store, haptic } from './core.js';
import { ref, TS, serverNow, callFn, uploadBlob, mediaUrl, deleteBlob } from './backend.js';
import { ctx, listen, postChat, setStage } from './roomctx.js';
import { fillAvatar, nameOf, showProfile } from './people.js';
import { enterCall, exitCall, joinCall } from './call.js';
import { enterWatch, exitWatch, duck } from './watch.js';
import { renderGift, openGifts } from './gifts.js';
import { report, block, closeRoom } from './safety.js';
import { upsell } from './account.js';

let chat = [], lastDay = null, otherSeen = 0, pending = null, seenT = null, typingT = null, amTyping = false;
export const currentRoom = () => ctx.id;
export function setPendingAnswer(room, kind){ pending = { room, kind }; }

/* ---------- entering and leaving ---------- */
function header(){
  const p = ctx.otherProfile || {};
  fillAvatar($('roomAv'), ctx.other, p);
  $('roomName').textContent = nameOf(p) + (p.age ? ', ' + p.age : '');
  const idle = p.lastActive ? serverNow() - p.lastActive : null;
  $('roomSub').textContent = S.online[ctx.other] ? 'Here now' : idle === null ? '' : idle < 60000 ? 'Active just now' : idle < 7 * 86400000 ? 'Active ' + ago(p.lastActive, serverNow()) + ' ago' : 'Active a while ago';
  $('msgIn').placeholder = 'Message ' + nameOf(p);
  document.title = nameOf(p) + ' – ' + (window.APP_INFO && window.APP_INFO.appName || 'Vibing Room');
}
export async function enterRoom(id){
  if(ctx.id === id) return true;
  if(ctx.id) leaveRoom();
  const m = S.matches[id]; if(!m || !m.with) return false;
  ctx.id = id; ctx.other = m.with; ctx.R = ref('rooms/' + id); ctx.offs = [];
  ctx.otherProfile = S.profiles.get(m.with) || {};
  header();
  // Their profile is watched live while the room is open, so a change of name, photo or plan shows straight away.
  listen(ref('profiles/' + m.with), 'value', s => { const p = s.val(); if(ctx.id !== id || !p) return; ctx.otherProfile = p; S.profiles.set(m.with, p); header(); emit('plus'); });
  $('chat').textContent = ''; chat = []; lastDay = null; otherSeen = 0;
  $('composer').hidden = false; $('closedNote').hidden = true; $('recBar').hidden = true; $('typing').textContent = '';
  setStage({ watchOpen: false, screenOn: false, inCall: false, view: 'empty' });

  let initial = true;
  const q = ctx.R.child('chat').limitToLast(200);
  listen(q, 'child_added', s => { const msg = s.val(); if(!msg) return; msg.key = s.key; chat.push(msg); append(msg, initial); });
  listen(q, 'child_removed', s => { chat = chat.filter(x => x.key !== s.key); const n = $('chat').querySelector('.m[data-key="' + CSS.escape(s.key) + '"]'); if(n) n.remove(); renderSeen(); });
  q.once('value').then(() => { if(ctx.id !== id) return; initial = false; if(!chat.length) emptyNote(); scrollChat(true); markSeen(); })
    .catch(() => toast('Couldn’t load the chat. Check your connection.'));
  listen(ctx.R.child('typing/' + ctx.other), 'value', s => { const v = s.val(); $('typing').textContent = v && serverNow() - (v.at || 0) < 8000 ? nameOf(ctx.otherProfile) + ' is typing…' : ''; });
  listen(ctx.R.child('seen/' + ctx.other), 'value', s => { otherSeen = s.val() || 0; renderSeen(); });
  ctx.R.child('typing/' + S.uid).onDisconnect().remove();
  enterReactions();
  enterWatch(); enterCall();
  if(pending && pending.room === id){ const k = pending.kind; pending = null; joinCall(k); }
  return true;
}
export function leaveRoom(){
  if(!ctx.id) return;
  if(rec) stopRecording(true);
  vAudio.pause(); setTyping(false);
  exitCall(); exitWatch();
  ctx.offs.forEach(f => { try{ f(); }catch(e){} }); ctx.offs = [];
  try{ ctx.R.child('typing/' + S.uid).onDisconnect().cancel(); }catch(e){}
  ctx.id = null; ctx.R = null; ctx.other = null; ctx.otherProfile = null;
  document.title = (window.APP_INFO && window.APP_INFO.appName) || 'Vibing Room';
}

/* ---------- chat ---------- */
const nearBottom = () => { const c = $('chat'); return c.scrollHeight - c.scrollTop - c.clientHeight < 140; };
function scrollChat(force){ const c = $('chat'); if(force || nearBottom()) c.scrollTop = c.scrollHeight; }
function emptyNote(){
  if($('chat').querySelector('.hello')) return;
  $('chat').append(el('div', { class: 'hello' },
    el('p', {}, el('b', { text: 'You and ' + nameOf(ctx.otherProfile) + ' are both in.' }), ' Say hello, start a call, or put something on.'),
    el('p', { class: 'fine', text: 'Only the two of you can see this room. You can close it, report or block from the menu at the top.' })));
}
function append(m, initial){
  const box = $('chat'); const stick = initial || nearBottom() || m.cid === S.uid;
  const hello = box.querySelector('.hello'); if(hello && m.type !== 'sys') hello.remove();
  const at = typeof m.at === 'number' ? m.at : serverNow();
  const day = dayLabel(at);
  if(day !== lastDay){ lastDay = day; box.append(el('p', { class: 'daysep', text: day })); }
  if(m.type === 'sys'){ box.append(el('p', { class: 'sys m', 'data-key': m.key, text: clean(m.text) })); if(stick) scrollChat(true); return; }
  const mine = m.cid === S.uid;
  const bub = el('div', { class: 'bub' });
  if(m.type === 'voice') buildVoice(bub, m);
  else if(m.type === 'gift') renderGift(bub, m, mine);
  else bub.textContent = clean(m.text);
  const row = el('div', { class: 'm ' + (mine ? 'mine' : 'theirs'), 'data-key': m.key, 'data-at': at }, bub, el('small', { class: 'time', text: clock(at) }));
  if(m.type !== 'gift') onLongPress(bub, () => messageMenu(m, mine));
  box.append(row);
  if(stick) scrollChat(true);
  if(!initial){ renderSeen(); if(!mine) markSeen(); }
}
function renderSeen(){
  const box = $('chat'); const old = box.querySelector('.seen'); if(old) old.remove();
  const mine = box.querySelectorAll('.m.mine'); const last = mine[mine.length - 1];
  if(last && otherSeen >= +last.dataset.at) last.append(el('small', { class: 'seen', text: 'Seen' }));
}
// Tells the other person I've read up to now, and clears the unread dot in my Rooms list.
function markSeen(){
  if(!ctx.id || document.visibilityState !== 'visible' || $('viewRoom').hidden) return;
  clearTimeout(seenT);
  seenT = setTimeout(() => {
    if(!ctx.id || !S.matches[ctx.id]) return;
    ref().update({ ['rooms/' + ctx.id + '/seen/' + S.uid]: TS(), ['matches/' + S.uid + '/' + ctx.id + '/seenAt']: TS() }).catch(() => {});
  }, 400);
}
function messageMenu(m, mine){
  const acts = [];
  if(mine) acts.push({ label: 'Delete this message', danger: true, fn: async () => {
    try{ await ctx.R.child('chat/' + m.key).remove(); if(m.type === 'voice' && m.path) deleteBlob(m.path); }catch(e){ toast('Couldn’t delete that message.'); } } });
  else acts.push({ label: 'Report this message', danger: true, fn: () => report('message', ctx.other, ctx.otherProfile, m, ctx.id) });
  if(m.type !== 'voice' && navigator.clipboard) acts.push({ label: 'Copy text', fn: () => navigator.clipboard.writeText(String(m.text || '')).catch(() => {}) });
  openSheet(mine ? 'Your message' : 'Message from ' + nameOf(ctx.otherProfile), null, acts);
}

/* ---------- sending ---------- */
function autosize(){ const t = $('msgIn'); t.style.height = 'auto'; t.style.height = Math.min(140, t.scrollHeight) + 'px'; const has = !!t.value.trim(); $('sendBtn').hidden = !has; $('micBtn').hidden = has; }
function setTyping(v){
  if(!ctx.id || v === amTyping && !v) return;
  clearTimeout(typingT);
  if(v){
    if(!amTyping){ amTyping = true; ctx.R.child('typing/' + S.uid).set({ at: TS() }).catch(() => {}); }
    typingT = setTimeout(() => setTyping(false), 3500);
  } else if(amTyping){ amTyping = false; ctx.R.child('typing/' + S.uid).remove().catch(() => {}); }
}
async function send(){
  const t = $('msgIn'); const text = t.value.trim(); if(!text || !ctx.id) return;
  t.value = ''; autosize(); setTyping(false);
  try{ await postChat({ type: 'text', text: text.slice(0, 1000) }); }
  catch(e){
    if(!t.value){ t.value = text; autosize(); }
    toast(/permission/i.test((e && e.message) || '') ? 'That message didn’t send. Wait a second and try again.' : 'That message didn’t send. Check your connection.');
  }
}

/* ---------- voice notes ---------- */
const maxSec = () => (!gates.longVoiceNotes || isPlus()) ? 180 : 30;
let rec = null;            // { mr, stream, chunks, start, timer, ctx, raf, cancelled, room }
function pickMime(){
  const opts = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  return window.MediaRecorder ? (opts.find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '') : null;
}
async function startRecording(){
  if(rec || !ctx.id) return;
  const mime = pickMime();
  if(mime === null || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){ toast('Voice notes aren’t supported in this browser. Try the latest Chrome, Edge, Firefox or Safari.'); return; }
  let stream;
  try{ stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch(e){ toast(e && e.name === 'NotAllowedError' ? 'Microphone access is off. Allow it in your browser’s site settings to send voice notes.' : 'Couldn’t start the microphone.'); return; }
  if(!ctx.id){ stream.getTracks().forEach(t => t.stop()); return; }
  duck(true);
  const mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : { audioBitsPerSecond: 32000 });
  rec = { mr, stream, chunks: [], peaks: [], start: Date.now(), cancelled: false, room: ctx.id };
  mr.ondataavailable = e => { if(e.data && e.data.size && rec) rec.chunks.push(e.data); };
  mr.onstop = finishRecording;
  mr.start(250);
  $('composer').hidden = true; $('recBar').hidden = false;
  const level = $('level'); if(!level.children.length) for(let i = 0; i < 40; i++) level.append(el('i'));
  rec.timer = setInterval(() => { if(!rec) return; const s = (Date.now() - rec.start) / 1000; $('recTime').textContent = fmt(s); if(s >= maxSec()){ const free = maxSec() === 30; stopRecording(false); if(free) setTimeout(() => upsell('voice'), 600); } }, 200);
  try{
    const ac = new (window.AudioContext || window.webkitAudioContext)(); const an = ac.createAnalyser(); an.fftSize = 256; ac.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.frequencyBinCount); rec.ctx = ac;
    const draw = () => { if(!rec) return; an.getByteTimeDomainData(buf); let peak = 0; for(const v of buf) peak = Math.max(peak, Math.abs(v - 128)); rec.peaks.push(peak / 128);
      level.firstChild.remove(); level.append(el('i', { style: 'height:' + Math.max(10, Math.min(100, peak / 128 * 260)) + '%' })); rec.raf = setTimeout(draw, 70); };
    draw();
  }catch(e){}
}
function stopRecording(cancel){ if(!rec) return; rec.cancelled = cancel; clearInterval(rec.timer); clearTimeout(rec.raf); try{ rec.mr.stop(); }catch(e){ finishRecording(); } }
async function finishRecording(){
  const r = rec; rec = null; if(!r) return;
  r.stream.getTracks().forEach(t => t.stop()); try{ r.ctx && r.ctx.close(); }catch(e){}
  $('recBar').hidden = true; $('composer').hidden = false; $('recTime').textContent = '0:00';
  $('level').querySelectorAll('i').forEach(i => i.style.height = '10%');
  duck(false);
  const dur = (Date.now() - r.start) / 1000;
  if(r.cancelled || ctx.id !== r.room) return;
  if(dur < 0.8){ toast('That voice note was too short.'); return; }
  const type = (r.mr.mimeType || (r.chunks[0] && r.chunks[0].type) || 'audio/mp4').split(';')[0];
  const blob = new Blob(r.chunks, { type });
  if(blob.size > (maxSec() === 180 ? 950000 : 190000)){ toast('That voice note is too big to send.'); return; }
  toast('Sending voice note…');
  try{
    const ext = type.includes('webm') ? 'webm' : type.includes('ogg') ? 'ogg' : 'm4a';
    const id = ctx.R.child('chat').push().key;
    const up = await uploadBlob('voice/' + r.room + '/' + S.uid + '/' + id + '.' + ext, blob, type);
    voiceCache.set(id, URL.createObjectURL(blob));
    await postChat({ type: 'voice', voiceId: id, url: up.url, path: up.path, mime: type, dur: Math.round(dur * 10) / 10, wave: waveOf(r.peaks) });
    toast('');
  }catch(e){ toast('The voice note didn’t send. Check your connection and try again.'); }
}
// The shape of the recording, squeezed into 32 bars and stored as 32 digits so it travels with the message.
const BARS = 32;
function waveOf(peaks){
  if(!peaks || !peaks.length) return null;
  const top = Math.max(0.05, ...peaks); let out = '';
  for(let i = 0; i < BARS; i++){ const a = Math.floor(i * peaks.length / BARS), b = Math.max(a + 1, Math.floor((i + 1) * peaks.length / BARS)); out += Math.min(9, Math.round(Math.max(...peaks.slice(a, b)) / top * 9)); }
  return out;
}
// Playback: one shared audio element; the sound downloads only when someone taps play.
const vAudio = new Audio(); vAudio.preload = 'auto';
const voiceCache = new Map();
const SPEEDS = [1, 1.5, 2];
let vActive = null, speed = SPEEDS.includes(+store.get('vd-speed')) ? +store.get('vd-speed') : 1;
const speedLabel = () => (speed === 1 ? '1' : String(speed)) + '×';
function buildVoice(bub, m){
  bub.classList.add('voice');
  const btn = el('button', { class: 'vplay', html: icon('play'), 'aria-label': 'Play voice note' });
  const d = el('span', { class: 'vdur', text: fmt(m.dur || 0) });
  const wave = /^[0-9]{32}$/.test(m.wave || '') ? m.wave : '3456543234565432345654323456543234'.slice(0, BARS);
  const bars = [...wave].map(c => el('i', { style: 'height:' + (14 + +c * 9.5) + '%' }));
  const sp = el('button', { class: 'vspeed', text: speedLabel(), 'aria-label': 'Playback speed' });
  sp.onclick = () => { speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; store.set('vd-speed', String(speed)); vAudio.playbackRate = speed; document.querySelectorAll('.vspeed').forEach(n => { n.textContent = speedLabel(); }); };
  bub.append(btn, el('div', { class: 'vwave', 'aria-hidden': 'true' }, bars), d, sp);
  const prog = f => bars.forEach((n, i) => n.classList.toggle('done', i < Math.round(f * BARS)));
  btn.onclick = () => toggleVoice({ m, btn, d, prog });
}
async function toggleVoice(v){
  if(vActive && vActive.btn === v.btn && !vAudio.paused){ vAudio.pause(); return; }
  if(vActive && vActive.btn !== v.btn) resetVoiceUI();
  vActive = v; v.btn.innerHTML = icon('pause'); v.btn.setAttribute('aria-label', 'Pause voice note');
  let url = voiceCache.get(v.m.voiceId);
  if(!url){
    v.d.textContent = '…';
    try{ url = await mediaUrl(v.m.url); voiceCache.set(v.m.voiceId, url); }
    catch(e){ resetVoiceUI(); v.d.textContent = 'Unavailable'; vActive = null; return; }
    v.d.textContent = fmt(v.m.dur);
  }
  if(vActive !== v) return;
  if(v.m.mime && vAudio.canPlayType(v.m.mime) === ''){ toast('This voice note was recorded in a format this browser can’t play.'); resetVoiceUI(); vActive = null; return; }
  if(vAudio.src !== url) vAudio.src = url;
  vAudio.playbackRate = speed;
  duck(true);
  vAudio.play().then(() => { vAudio.playbackRate = speed; }).catch(() => { resetVoiceUI(); duck(false); });
}
function resetVoiceUI(){ if(!vActive) return; vActive.btn.innerHTML = icon('play'); vActive.btn.setAttribute('aria-label', 'Play voice note'); vActive.prog(0); vActive.d.textContent = fmt(vActive.m.dur); }
vAudio.addEventListener('timeupdate', () => { if(!vActive) return; const d = vAudio.duration && isFinite(vAudio.duration) ? vAudio.duration : (vActive.m.dur || 1); vActive.prog(Math.min(1, vAudio.currentTime / d)); vActive.d.textContent = fmt(Math.max(0, d - vAudio.currentTime)); });
vAudio.addEventListener('ended', () => { resetVoiceUI(); duck(false); vActive = null; });
vAudio.addEventListener('pause', () => { if(!vAudio.ended){ resetVoiceUI(); duck(false); } });

/* ---------- reactions: a shared tally either person can add to ---------- */
const REACTS = [['heart', '❤️'], ['fire', '🔥'], ['spark', '✨'], ['love', '💜']];
function enterReactions(){
  const bar = $('reactBar'); bar.textContent = ''; const nodes = {}; let seen = null;
  REACTS.forEach(([key, emoji]) => {
    const n = el('b', { text: '0' });
    nodes[key] = el('button', { type: 'button', 'aria-label': 'React with ' + emoji, onclick: () => { haptic(); ctx.R.child('reactions/' + key).transaction(c => (c || 0) + 1).catch(() => {}); } }, emoji, n);
    nodes[key].count = n; bar.append(nodes[key]);
  });
  listen(ctx.R.child('reactions'), 'value', s => {
    const v = s.val() || {};
    REACTS.forEach(([key, emoji]) => {
      const c = v[key] || 0; nodes[key].count.textContent = c > 999 ? '999+' : String(c);
      if(seen && c > (seen[key] || 0)) floatUp(emoji, nodes[key]);         // someone just reacted: let it rise
    });
    seen = v;
  });
}
function floatUp(emoji, from){
  if($('viewRoom').hidden || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  const r = from.getBoundingClientRect();
  const n = el('span', { class: 'floaty', text: emoji, style: 'left:' + (r.left + r.width / 2 - 14 + (Math.random() * 30 - 15)) + 'px;top:' + (r.top - 10) + 'px' });
  document.body.append(n); setTimeout(() => n.remove(), 1500);
}

/* ---------- room menu ---------- */
function roomMenu(){
  const o = ctx.other, p = ctx.otherProfile || {}, name = nameOf(p), room = ctx.id;
  openSheet(name, null, [
    { label: 'View ' + name + '’s profile', fn: viewOther },
    { label: 'Delete my messages in this room', fn: async () => {
        if(!await confirmSheet('Delete your messages?', 'This removes every message and voice note you’ve sent in this room, for both of you. Gifts you’ve sent stay.', 'Delete my messages', true)) return;
        try{ const r = await callFn('deleteMyMessages', { room }); toast(r && r.deleted ? 'Your messages are deleted.' : 'You have no messages here.'); }catch(e){ toast('Couldn’t delete right now: ' + ((e && e.message) || 'try again')); } } },
    { label: 'Close this room', danger: true, fn: async () => {
        if(!await confirmSheet('Close this room?', 'This closes the room for both of you and deletes the conversation. To talk again, start a new room and send a new invite.', 'Close room', true)) return;
        try{ await closeRoom(room); toast('Room closed.'); }catch(e){ toast('Couldn’t close the room right now. Check your connection.'); } } },
    { label: 'Block ' + name, danger: true, fn: async () => {
        if(await confirmSheet('Block ' + name + '?', 'This closes your rooms with ' + name + ', deletes the conversations and stops them joining your invites.', 'Block', true)) block(o, name); } },
    { label: 'Report ' + name, danger: true, fn: () => report('person', o, p, null, room) }
  ]);
}
function viewOther(){ if(ctx.other) showProfile(ctx.other, ctx.otherProfile || {}, []); }

export function initRoom(){
  $('composer').addEventListener('submit', e => { e.preventDefault(); send(); });
  const t = $('msgIn');
  t.addEventListener('input', () => { autosize(); setTyping(!!t.value.trim()); });
  t.addEventListener('keydown', e => { if(e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer:coarse)').matches){ e.preventDefault(); send(); } });
  $('micBtn').onclick = startRecording;
  $('recCancel').onclick = () => stopRecording(true);
  $('recSend').onclick = () => stopRecording(false);
  $('giftBtn').onclick = () => openGifts();
  $('roomMenu').onclick = roomMenu;
  $('roomWho').onclick = viewOther;
  document.addEventListener('visibilitychange', markSeen);
  on('online', uid => { if(uid === ctx.other) header(); });
}
