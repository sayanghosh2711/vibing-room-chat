// Voice calls, video calls and screen sharing between the two people in a room.
// Sound and picture travel directly between the two browsers (WebRTC); the database only carries the
// handshake. The relay (TURN) on the server steps in when a network blocks direct connections.
//
// Each connection has four fixed lanes, set up once so nothing has to be renegotiated mid-call:
//   0 microphone · 1 camera · 2 shared screen · 3 the shared screen's sound
import { $, el, S, toast, openSheet, store, gates, emit, on, icon } from './core.js';
import { ref, TS, callFn } from './backend.js';
import { ctx, listen, sysMsg, roomHasPlus, setStage, myName } from './roomctx.js';
import { fillAvatar, nameOf } from './people.js';
import { upsell } from './account.js';

const LANES = ['audio', 'video', 'video', 'audio'];
const RING_MS = 40000;
let inCall = false, local = null, screen = null, camOn = false, micOn = true, facing = 'user';
let members = {}, sigRef = null, sigChain = Promise.resolve(), iceP = null, relayOk = false;
let peer = null;            // { pc, cam, scr, pending, at, state }
let ringing = false, ringT = null, ringRef = null, ringFn = null, hadOther = false;
let dataSaver = store.get('vd-saver') ? store.get('vd-saver') === '1' : !!((navigator.connection || {}).saveData);

export const callState = () => ({ inCall, room: inCall ? ctx.id : null, sharing: !!screen });
export const getSaver = () => dataSaver;
export function setSaver(v){ dataSaver = !!v; store.set('vd-saver', dataSaver ? '1' : '0'); if(peer) capBitrate(); }

const other = () => ctx.other;
const otherName = () => nameOf(ctx.otherProfile);
const otherIn = () => !!members[other()];
const theirScreen = () => !!(members[other()] && members[other()].screen);

function loadIce(){
  if(iceP) return iceP;
  iceP = (async () => {
    const list = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
    try{ const r = await callFn('getIceServers'); if(r && Array.isArray(r.iceServers) && r.iceServers.length){ list.push(...r.iceServers); relayOk = true; } }
    catch(e){ console.warn('Relay details unavailable', e); }
    return list;
  })();
  return iceP;
}
const sendSig = (to, msg) => ctx.R.child('call/signals/' + to).push({ ...msg, from: S.uid }).catch(() => {});
const localTrack = i => {
  if(i === 0) return (local && local.getAudioTracks()[0]) || null;
  if(i === 1) return (local && local.getVideoTracks()[0]) || null;
  if(i === 2) return (screen && screen.getVideoTracks()[0]) || null;
  return (screen && screen.getAudioTracks()[0]) || null;
};
const sender = i => { const t = peer && peer.pc.getTransceivers()[i]; return t ? t.sender : null; };
const swap = (i, track) => { const s = sender(i); if(s) s.replaceTrack(track || null).catch(() => {}); };

function capBitrate(){
  const set = (i, max, scale) => {
    const s = sender(i); if(!s || !s.getParameters) return;
    try{
      const prm = s.getParameters(); if(!prm.encodings || !prm.encodings.length) prm.encodings = [{}];
      prm.encodings[0].maxBitrate = max; if(scale) prm.encodings[0].scaleResolutionDownBy = scale;
      if(i === 2) prm.degradationPreference = 'maintain-framerate';
      s.setParameters(prm).catch(() => {});
    }catch(e){}
  };
  set(1, dataSaver ? 150000 : 500000, dataSaver ? 2 : 1);
  set(2, dataSaver ? 700000 : 2500000);          // a shared film needs far more than a face does
}

/* ---------- the connection ---------- */
async function createPeer(initiator){
  const ice = await loadIce();
  if(!inCall) return null;
  const pc = new RTCPeerConnection({ iceServers: ice });
  const p = peer = { pc, cam: new MediaStream(), scr: new MediaStream(), pending: [], at: members[other()] && members[other()].at, state: 'new' };
  pc.onicecandidate = e => { if(e.candidate) sendSig(other(), { type: 'ice', c: e.candidate.toJSON() }); };
  pc.ontrack = e => {
    const i = pc.getTransceivers().indexOf(e.transceiver);
    (i >= 2 ? p.scr : p.cam).addTrack(e.track);
    e.track.onunmute = render; e.track.onmute = render;
    attachRemote(); render();
  };
  pc.onconnectionstatechange = () => {
    p.state = pc.connectionState;
    if(p.state === 'connected') capBitrate();
    if(p.state === 'failed'){
      if(!relayOk) toast('The call couldn’t connect on this network. A call relay isn’t set up on the server yet (see SETUP.md, “Call relay”).', 9000);
      if(S.uid < other()) setTimeout(() => { if(inCall && peer === p && otherIn()){ closePeer(); createPeer(true).catch(console.warn); } }, 2000);
    }
    render();
  };
  if(initiator){
    for(let i = 0; i < LANES.length; i++){
      const tr = pc.addTransceiver(LANES[i], { direction: 'sendrecv' });
      const t = localTrack(i); if(t) await tr.sender.replaceTrack(t);
    }
    const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
    sendSig(other(), { type: 'offer', sdp: pc.localDescription.sdp });
  }
  render();
  return p;
}
function closePeer(){
  if(!peer) return;
  try{ peer.pc.ontrack = peer.pc.onicecandidate = peer.pc.onconnectionstatechange = null; peer.pc.close(); }catch(e){}
  peer = null;
  $('screenVideo').srcObject = null;
}
async function flushIce(p){ for(const c of p.pending.splice(0)){ try{ await p.pc.addIceCandidate(c); }catch(e){} } }

async function handleSignal(m){
  if(!m || !inCall || m.from !== other()) return;
  let p = peer;
  if(m.type === 'offer'){
    if(p) closePeer();                                  // a fresh offer means a fresh connection
    p = await createPeer(false); if(!p) return;
    await p.pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
    const trs = p.pc.getTransceivers();
    for(let i = 0; i < trs.length; i++){ trs[i].direction = 'sendrecv'; await trs[i].sender.replaceTrack(localTrack(i)); }
    await flushIce(p);
    const ans = await p.pc.createAnswer(); await p.pc.setLocalDescription(ans);
    sendSig(other(), { type: 'answer', sdp: p.pc.localDescription.sdp });
  } else if(m.type === 'answer'){
    if(p && p.pc.signalingState === 'have-local-offer'){ await p.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }); await flushIce(p); }
  } else if(m.type === 'ice' && p){
    if(p.pc.remoteDescription){ try{ await p.pc.addIceCandidate(m.c); }catch(e){} } else p.pending.push(m.c);
  }
}

function reconcile(){
  if(!inCall) return;
  const o = other(), there = otherIn();
  if(there){ hadOther = true; stopRinging(); }
  if(!there){
    if(peer) closePeer();
    if(hadOther){ toast(otherName() + ' left the call.'); leaveCall(); }
    return;
  }
  if(peer && members[o].at && peer.at && members[o].at !== peer.at) closePeer();       // they rejoined
  // Only one side starts the connection: the person whose id sorts first. The other nudges if nothing arrives.
  if(!peer){
    if(S.uid < o) createPeer(true).catch(console.warn);
    else setTimeout(() => { if(inCall && !peer && otherIn()) sendSig(o, { type: 'hello' }); }, 4000);
  }
}

/* ---------- joining and leaving ---------- */
function getMedia(video){
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: video ? { facingMode: facing, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } } : false
  });
}
const videoAllowed = () => !gates.video || roomHasPlus();
const shareAllowed = () => !gates.screenShare || roomHasPlus();

export async function joinCall(kind){
  if(inCall || !ctx.id) return;
  let withVideo = kind === 'video';
  if(withVideo && !videoAllowed()){ upsell('video'); return; }
  if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.RTCPeerConnection){ toast('Calls aren’t supported in this browser. Try the latest Chrome, Edge, Firefox or Safari.'); return; }
  const room = ctx.id;
  try{ local = await getMedia(withVideo); }
  catch(e){
    if(withVideo){ try{ local = await getMedia(false); withVideo = false; toast('Your camera isn’t available, so you joined with voice only.'); }catch(_){ } }
    if(!local){
      if(screen){ local = new MediaStream(); toast('Your microphone isn’t available, so you’re sharing without your voice.'); }
      else { toast(e && e.name === 'NotAllowedError' ? 'Microphone access is off. Allow it in your browser’s site settings, then try again.' : 'Couldn’t start your microphone.'); return; }
    }
  }
  if(ctx.id !== room){ local.getTracks().forEach(t => t.stop()); local = null; return; }     // they left the room while the browser was asking
  camOn = withVideo; micOn = local.getAudioTracks().length > 0; inCall = true; hadOther = false;
  setStage({ inCall: true }); render();
  await loadIce();
  const wasEmpty = !otherIn();
  const mine = ctx.R.child('call/members/' + S.uid);
  mine.onDisconnect().remove();
  await ctx.R.child('call/signals/' + S.uid).remove().catch(() => {});
  try{ await mine.set({ name: myName(), at: Date.now(), cam: camOn, mic: micOn, screen: !!screen }); }
  catch(e){ toast('Couldn’t start the call. Check your connection.'); leaveCall(); return; }
  sigRef = ctx.R.child('call/signals/' + S.uid);
  sigRef.on('child_added', snap => {
    const m = snap.val(); snap.ref.remove().catch(() => {});
    if(m && m.type === 'hello'){ if(!peer && m.from === other() && S.uid < m.from) createPeer(true).catch(console.warn); return; }
    sigChain = sigChain.then(() => handleSignal(m)).catch(console.warn);
  });
  ref('rings/' + S.uid + '/' + room).remove().catch(() => {});                 // I've answered
  if(wasEmpty) startRinging(screen ? 'share' : camOn ? 'video' : 'voice');
  render(); reconcile();
}

function startRinging(kind){
  const room = ctx.id; ringing = true;
  ringRef = ref('rings/' + other() + '/' + room);
  ringRef.set({ from: S.uid, name: myName(), kind, at: TS() }).catch(() => {});
  sysMsg(myName() + (kind === 'share' ? ' started sharing their screen' : ' started a ' + kind + ' call'));
  // If they decline, their ring disappears while I'm still alone.
  let seen = false;
  ringFn = ringRef.on('value', s => {
    if(s.exists()){ seen = true; return; }
    if(seen && ringing) setTimeout(() => { if(ringing && inCall && !otherIn()){ toast(otherName() + ' can’t talk right now.'); leaveCall(); } }, 1500);
  }, () => {});
  ringT = setTimeout(() => { if(ringing && inCall && !otherIn()){ sysMsg('Missed call from ' + myName()); toast('No answer. ' + otherName() + ' will see a missed call.'); leaveCall(); } }, RING_MS);
  render();
}
function stopRinging(){
  if(!ringing) return;
  ringing = false; clearTimeout(ringT);
  if(ringRef){ if(ringFn) ringRef.off('value', ringFn); ringRef.remove().catch(() => {}); ringRef = null; ringFn = null; }
}

export function leaveCall(){
  if(!inCall && !screen) return;
  const was = inCall; inCall = false;
  stopRinging(); closePeer();
  if(sigRef){ sigRef.off(); sigRef = null; }
  if(was && ctx.R){ const mine = ctx.R.child('call/members/' + S.uid); mine.remove().catch(() => {}); mine.onDisconnect().cancel().catch(() => {}); }
  if(local){ local.getTracks().forEach(t => t.stop()); local = null; }
  if(screen){ screen.getTracks().forEach(t => { t.onended = null; t.stop(); }); screen = null; }
  camOn = false; micOn = true; hadOther = false; facing = 'user';
  if(document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
  $('tiles').textContent = '';
  stageScreen = null; setStage({ inCall: false, screenOn: false });
  render();
}
const updateMine = () => { if(inCall && ctx.R) ctx.R.child('call/members/' + S.uid).update({ cam: camOn, mic: micOn, screen: !!screen }).catch(() => {}); };

/* ---------- microphone, camera ---------- */
function toggleMic(){
  if(!local) return;
  if(!local.getAudioTracks().length){ toast('Your microphone isn’t available in this call.'); return; }
  micOn = !micOn; local.getAudioTracks().forEach(t => t.enabled = micOn); updateMine(); render();
}
async function toggleCam(){
  if(!local) return;
  if(!camOn && !videoAllowed()){ upsell('video'); return; }
  if(camOn){
    local.getVideoTracks().forEach(t => { t.stop(); local.removeTrack(t); }); swap(1, null); camOn = false;
  } else {
    try{
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } } });
      if(!inCall){ s.getTracks().forEach(t => t.stop()); return; }
      const track = s.getVideoTracks()[0]; local.addTrack(track); swap(1, track); camOn = true; capBitrate();
    }catch(e){ toast(e && e.name === 'NotAllowedError' ? 'Camera access is off. Allow it in your browser’s site settings.' : 'Couldn’t turn on your camera.'); }
  }
  updateMine(); render();
}

async function flipCam(){
  if(!local || !camOn) return;
  const next = facing === 'user' ? 'environment' : 'user';
  try{
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: next }, width: { ideal: 640 }, height: { ideal: 480 } } });
    if(!inCall || !camOn){ s.getTracks().forEach(t => t.stop()); return; }
    local.getVideoTracks().forEach(t => { t.stop(); local.removeTrack(t); });
    const track = s.getVideoTracks()[0]; local.addTrack(track); swap(1, track); facing = next; capBitrate();
  }catch(e){ toast('This device has only one camera.'); }
  render();
}
// Pop the other person (or their shared screen) out into a small always-on-top window.
function popOut(){
  if(document.pictureInPictureElement){ document.exitPictureInPicture().catch(() => {}); return; }
  const rt = $('tiles').querySelector('.tile.remote video');
  const v = (inCall && theirScreen()) ? $('screenVideo') : rt;
  if(v && v.requestPictureInPicture) v.requestPictureInPicture().catch(() => toast('Couldn’t pop the video out. It needs moving picture: ask ' + otherName() + ' to turn their camera on or share a screen.'));
}

/* ---------- screen sharing ---------- */
const canShare = () => !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
export function shareFlow(){
  if(screen){ stopShare(); return; }
  if(!shareAllowed()){ upsell('screenShare'); return; }
  if(!canShare()){
    openSheet('Screen sharing needs a computer', 'Phones and tablets can’t share their screen from a browser. Open this room on a laptop or desktop in Chrome, Edge, Firefox or Safari. You can still watch what ' + otherName() + ' shares, and “Watch YouTube” works everywhere.', [{ label: 'Watch YouTube instead', primary: true, fn: () => emit('open-watch') }]);
    return;
  }
  if(theirScreen()){ toast(otherName() + ' is sharing right now. Ask them to stop first.'); return; }
  if(store.get('vd-share-tips') === 'off'){ startShare(); return; }
  const skip = el('input', { type: 'checkbox', id: 'shareSkip' });
  const body = el('div', { class: 'tips' },
    el('p', { class: 'sharetip' }, el('span', {}, 'Pick the ', el('b', { text: 'browser tab' }), ' that’s playing, not “Entire screen”, and leave “Also share tab audio” on. A tab gives the smoothest picture, and it’s the only choice that reliably carries sound.')),
    el('p', {}, el('b', { text: 'YouTube: ' }), '“Watch YouTube” plays it in sync for both of you at full quality, which looks better than sharing the tab.'),
    el('p', {}, el('b', { text: 'Netflix, Prime Video and other paid streaming: ' }), 'these services block screen capture, so ' + otherName() + ' will usually see a black picture even from a tab. That protection is built into the service and the browser, and this app can’t switch it off.'),
    el('label', { class: 'check' }, skip, el('span', { text: 'Don’t show these tips again' })));
  openSheet('Share your screen', null, [
    { label: 'Choose what to share', primary: true, fn: () => { if(skip.checked) store.set('vd-share-tips', 'off'); startShare(); } },
    { label: 'Watch YouTube instead', fn: () => emit('open-watch') }
  ], { body });
}
async function startShare(){
  if(screen) return;
  const room = ctx.id; let s;
  // Hints for the browser's picker (Chrome and Edge honour them; others ignore them):
  //   selfBrowserSurface 'exclude'  don't offer this very tab, so nobody mirrors the app into itself
  //   systemAudio 'include'         offer sound along with the picture
  //   surfaceSwitching 'include'    let the sharer hop to another tab without stopping
  const base = { video: { frameRate: { ideal: 30, max: 30 } }, audio: true };
  const hints = { preferCurrentTab: false, selfBrowserSurface: 'exclude', systemAudio: 'include', surfaceSwitching: 'include' };
  try{
    try{ s = await navigator.mediaDevices.getDisplayMedia({ ...base, ...hints }); }
    catch(e){ if(e && e.name === 'TypeError') s = await navigator.mediaDevices.getDisplayMedia(base); else throw e; }     // a browser that rejects the hints
  }catch(e){ if(e && e.name !== 'NotAllowedError' && e.name !== 'AbortError') toast('Couldn’t start screen sharing: ' + (e.message || e.name)); return; }
  if(ctx.id !== room){ s.getTracks().forEach(t => t.stop()); return; }
  screen = s;
  const vt = s.getVideoTracks()[0];
  try{ vt.contentHint = 'motion'; }catch(e){}
  vt.onended = () => stopShare();                         // the browser's own "Stop sharing" button
  setStage({ screenOn: true });
  if(!inCall){
    await joinCall('voice');
    if(!inCall){ stopShare(); return; }
  } else {
    swap(2, vt); swap(3, s.getAudioTracks()[0]); capBitrate(); updateMine();
    sysMsg(myName() + ' started sharing their screen');
  }
  if(!s.getAudioTracks().length) toast('You’re sharing without sound. To include sound, stop, then share a browser tab and tick “Also share tab audio”.', 8000);
  render();
}
function stopShare(){
  if(!screen) return;
  screen.getTracks().forEach(t => { t.onended = null; t.stop(); }); screen = null;
  swap(2, null); swap(3, null); updateMine();
  setStage({ screenOn: theirScreen() });
  render();
}

/* ---------- what's on screen ---------- */
function tile(cls, uid, p, label){
  let t = $('tiles').querySelector('.tile.' + cls);
  if(!t){
    const v = el('video', { playsinline: true, autoplay: true }); v.playsInline = true; if(cls === 'self') v.muted = true;
    const av = el('span', { class: 'av big' });
    t = el('div', { class: 'tile ' + cls }, v, av, el('span', { class: 'lbl', text: label }), el('span', { class: 'badge-mute', html: icon('micoff'), hidden: true }), el('span', { class: 'conn', hidden: true }));
    fillAvatar(av, uid, p);
    $('tiles').append(t);
  }
  return t;
}
function attachRemote(){
  if(!peer) return;
  const t = tile('remote', other(), ctx.otherProfile, otherName());
  const v = t.querySelector('video');
  if(v.srcObject !== peer.cam) v.srcObject = peer.cam;
  // Only a real autoplay block needs a tap; a play() interrupted by the call ending is not an error.
  v.play().catch(e => { if(inCall && peer && e && e.name === 'NotAllowedError') toast('Tap the call to hear ' + otherName() + '.'); });
  const sv = $('screenVideo');
  if(theirScreen()){ if(sv.srcObject !== peer.scr) sv.srcObject = peer.scr; sv.muted = false; sv.play().catch(() => {}); }
}
const live = (stream, kind) => !!stream && stream.getTracks().some(t => t.kind === kind && t.readyState === 'live' && !t.muted);

function render(){
  if(!ctx.id) return;
  const o = other(), m = members[o] || {}, name = otherName();
  // header buttons
  const joinable = !inCall && otherIn();
  $('voiceBtn').hidden = inCall; $('videoBtn').hidden = inCall;
  $('voiceBtn').classList.toggle('pulse', joinable); $('videoBtn').classList.toggle('pulse', joinable);
  $('voiceBtn').setAttribute('aria-label', joinable ? 'Join the call with voice' : 'Start a voice call');
  $('videoBtn').setAttribute('aria-label', joinable ? 'Join the call with video' : 'Start a video call');
  $('shareBtn').classList.toggle('active', !!screen);
  $('shareBtn').setAttribute('aria-label', screen ? 'Stop sharing your screen' : 'Share your screen');
  $('inviteTitle').textContent = !joinable ? 'Do something together' : theirScreen() ? name + ' is sharing their screen. Join the call to watch.' : name + ' is on a call. Join to talk.';

  // call bar
  $('callBar').hidden = !inCall;
  if(inCall){
    const st = peer ? peer.state : 'new';
    $('callInfo').textContent = !otherIn() ? (ringing ? 'Calling ' + name + '…' : 'Waiting for ' + name + '…')
      : st === 'connected' ? 'On a call with ' + name
      : st === 'failed' ? 'Can’t connect' : st === 'disconnected' ? 'Reconnecting…' : 'Connecting…';
    $('micToggle').classList.toggle('off', !micOn); $('micToggle').innerHTML = icon(micOn ? 'mic' : 'micoff');
    $('micToggle').setAttribute('aria-label', micOn ? 'Mute microphone' : 'Unmute microphone');
    $('camToggle').classList.toggle('off', !camOn); $('camToggle').innerHTML = icon(camOn ? 'video' : 'camoff');
    $('camToggle').setAttribute('aria-label', camOn ? 'Turn camera off' : 'Turn camera on');
    $('shareToggle').classList.toggle('active', !!screen);
    $('shareToggle').setAttribute('aria-label', screen ? 'Stop sharing your screen' : 'Share your screen');
    $('flipWrap').hidden = !(camOn && matchMedia('(pointer:coarse)').matches);
    $('pipWrap').hidden = !(document.pictureInPictureEnabled && otherIn() && peer && (theirScreen() || (m.cam && live(peer.cam, 'video'))));
    st2Mirror();

    // tiles
    const st2 = tile('self', S.uid, S.profile, 'You');
    const sv = st2.querySelector('video'); if(sv.srcObject !== local) sv.srcObject = local; sv.play().catch(() => {});
    st2.classList.toggle('novideo', !camOn); st2.querySelector('.badge-mute').hidden = micOn;
    const rt = tile('remote', o, ctx.otherProfile, name), there = otherIn();
    rt.classList.toggle('novideo', !(there && m.cam && peer && live(peer.cam, 'video')));
    rt.classList.toggle('waiting', !there);
    rt.querySelector('.badge-mute').hidden = !there || m.mic !== false;
    const c = rt.querySelector('.conn');
    const txt = !there ? (ringing ? 'Ringing…' : 'Waiting…') : peer && peer.state === 'connected' ? '' : (peer && peer.state === 'failed') ? 'Can’t connect' : 'Connecting…';
    c.hidden = !txt; c.textContent = txt;
  }

  // shared screen
  const mineOn = !!screen, theirsOn = inCall && theirScreen();
  if(mineOn !== (stageScreen === 'mine') || theirsOn !== (stageScreen === 'theirs')){
    stageScreen = mineOn ? 'mine' : theirsOn ? 'theirs' : null;
    setStage({ screenOn: !!stageScreen });
  }
  $('screenMine').hidden = !mineOn; $('screenVideo').hidden = mineOn; $('screenFs').hidden = mineOn;
  if(mineOn) $('screenMineSub').textContent = otherIn() ? name + ' can see it now.' : name + ' will see it when they join.';
  if(theirsOn) attachRemote();
}
let stageScreen = null;
function st2Mirror(){ const t = $('tiles').querySelector('.tile.self'); if(t) t.classList.toggle('rear', facing === 'environment'); }

/* ---------- wiring ---------- */
export function initCall(){
  $('voiceBtn').onclick = () => joinCall('voice');
  $('videoBtn').onclick = () => joinCall('video');
  $('inviteCall').onclick = () => joinCall('voice');
  $('shareBtn').onclick = shareFlow; $('inviteShare').onclick = shareFlow; $('shareToggle').onclick = shareFlow;
  $('stopShareBtn').onclick = stopShare;
  $('leaveCall').onclick = leaveCall;
  $('micToggle').onclick = toggleMic;
  $('camToggle').onclick = toggleCam;
  $('flipCam').onclick = flipCam;
  $('pipBtn').onclick = popOut;
  $('screenFs').onclick = () => { const v = $('screenVideo'); (v.requestFullscreen || v.webkitRequestFullscreen || v.webkitEnterFullscreen || (() => {})).call(v); };
  $('tiles').addEventListener('click', e => { const t = e.target.closest('.tile'); if(t){ const v = t.querySelector('video'); v && v.play().catch(() => {}); if(t.classList.contains('remote')) $('tiles').classList.toggle('swap'); } });
  addEventListener('pagehide', leaveCall);
  on('plus', () => { if(ctx.id) render(); });
}
// Called when a room opens.
export function enterCall(){
  members = {}; stageScreen = null;
  listen(ctx.R.child('call/members'), 'value', s => { members = s.val() || {}; render(); reconcile(); });
  render();
}
export function exitCall(){ leaveCall(); members = {}; }
