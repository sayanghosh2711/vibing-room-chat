// Watch YouTube together. Both browsers play the same video and keep correcting themselves against a shared
// "what should be playing, and where" record in the database. The sync engine comes from the original listen-together app.
import { $, el, S, fmt, toast, store, clean, on, icon, loadScript } from './core.js';
import { serverNow, TS } from './backend.js';
import { ctx, listen, sysMsg, setStage, stage, myName } from './roomctx.js';

let queue = [], st = null;                 // queue: [{qid, vid, title, author, by}]   st: {qid, playing, pos, at, by}
let player = null, ytReady = false, ytLoading = null, loadedQid = null, stuckSince = 0, timer = null;
let lead = +(store.get('vd-lead') || 0.3), pendingSeek = null, rateMode = 1, fineRates = null;
let ducked = false;

const W = () => ctx.R.child('watch');
const curIndex = () => st ? queue.findIndex(q => q.qid === st.qid) : -1;
const curItem = () => queue[curIndex()] || null;
const expected = () => !st ? 0 : (st.playing ? st.pos + (serverNow() - st.at) / 1000 : st.pos);

/* ---------- links ---------- */
export function parseLink(raw){
  let s = (raw || '').trim(); if(!s) return null;
  if(/^[\w-]{11}$/.test(s)) return s;
  if(!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u; try{ u = new URL(s); }catch(e){ return null; }
  const h = u.hostname.replace(/^(www|m|music)\./, '');
  let vid = null;
  if(h === 'youtu.be') vid = u.pathname.slice(1, 12) || null;
  else if(h === 'youtube.com' || h === 'youtube-nocookie.com'){
    vid = u.searchParams.get('v');
    const m = u.pathname.match(/^\/(shorts|live|embed)\/([\w-]{11})/); if(m) vid = m[2];
  }
  return vid && /^[\w-]{11}$/.test(vid) ? vid : null;
}
async function fetchTitle(vid){
  const page = encodeURIComponent('https://www.youtube.com/watch?v=' + vid);
  for(const ep of ['https://www.youtube.com/oembed?format=json&url=', 'https://noembed.com/embed?url=']){
    try{
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
      const r = await fetch(ep + page, { signal: ctl.signal }); clearTimeout(t);
      if(!r.ok) continue; const j = await r.json();
      if(j && j.title) return { title: String(j.title).slice(0, 150), author: String(j.author_name || '').slice(0, 80) };
    }catch(e){}
  }
  return null;
}

/* ---------- shared controls (either person can use them) ---------- */
function setState(qid, playing, pos){
  if(!ctx.id) return Promise.resolve();
  return W().child('state').set({ qid: qid || null, playing: !!playing, pos: Math.max(0, pos || 0), at: TS(), by: S.uid })
    .catch(() => toast('That didn’t go through. Check your connection.'));
}
const play = () => { if(!queue.length) return; const c = curItem(); setState(c ? c.qid : queue[0].qid, true, c ? expected() : 0); };
const pause = () => { const c = curItem(); if(c) setState(c.qid, false, expected()); };
function next(){ const i = curIndex(); const n = queue[i + 1]; if(n) setState(n.qid, true, 0); else if(queue[i]) setState(queue[i].qid, false, 0); }
// When a video ends both browsers notice; the transaction makes sure the room only advances one step.
function ended(qid){
  if(!ctx.id) return;
  W().child('state').transaction(cur => {
    if(!cur || cur.qid !== qid || !cur.playing) return;
    const i = queue.findIndex(q => q.qid === qid); const n = queue[i + 1];
    return n ? { qid: n.qid, playing: true, pos: 0, at: serverNow(), by: 'auto' } : { qid, playing: false, pos: 0, at: serverNow(), by: 'auto' };
  }).catch(() => {});
}
async function removeItem(q){
  if(st && st.qid === q.qid){ const n = queue[curIndex() + 1] || null; await setState(n ? n.qid : null, !!(n && st.playing), 0); }
  W().child('queue/' + q.qid).remove().catch(() => toast('Couldn’t remove that video.'));
}
async function addFromInput(){
  const vid = parseLink($('linkIn').value);
  if(!vid){ toast('That doesn’t look like a YouTube link. Copy it from YouTube’s Share button.'); return; }
  $('linkIn').value = ''; $('addBtn').disabled = true;
  try{
    const t = (await fetchTitle(vid)) || { title: 'YouTube video', author: '' };
    const wasIdle = !curItem();
    const r = W().child('queue').push();
    await r.set({ vid, title: t.title, author: t.author, by: S.uid });
    if(wasIdle){ await setState(r.key, true, 0); $('watchAdd').hidden = true; }      // give the picture the whole stage; the list button brings this back
    sysMsg(myName() + ' added “' + t.title.slice(0, 80) + '”');
  }catch(e){ toast('Couldn’t add that video. Check your connection.'); }
  $('addBtn').disabled = false;
}

/* ---------- the player ---------- */
function loadPlayer(){
  if(ytLoading) return ytLoading;
  ytLoading = new Promise(res => {
    window.onYouTubeIframeAPIReady = () => {
      player = new YT.Player('player', {
        width: '100%', height: '100%',
        playerVars: { playsinline: 1, rel: 0, controls: 0, disablekb: 1, modestbranding: 1, iv_load_policy: 3 },
        events: {
          onReady: () => { ytReady = true; applyVolume(); res(); sync(); },
          onStateChange: e => {
            const q = curItem(); if(!q) return;
            if(e.data === 0) ended(q.qid);
            if(e.data === 1 && q.title === 'YouTube video'){ const d = player.getVideoData && player.getVideoData(); if(d && d.title && ctx.id) W().child('queue/' + q.qid).update({ title: String(d.title).slice(0, 150), author: String(d.author || '').slice(0, 80) }).catch(() => {}); }
          },
          onError: () => { const q = curItem(); if(!q) return; toast('“' + q.title + '” can’t be played outside YouTube, so the room skipped it.'); setTimeout(() => ended(q.qid), 800); }
        }
      });
    };
    loadScript('https://www.youtube.com/iframe_api').catch(() => { ytLoading = null; toast('Couldn’t reach YouTube. Check your connection, or switch off any blocker for this site.'); });
  });
  return ytLoading;
}
function setRate(r){ if(rateMode === r) return; try{ player.setPlaybackRate(r); }catch(e){} rateMode = r; }
function supportsFineRates(){
  if(fineRates !== null) return fineRates;
  try{ player.setPlaybackRate(1.05); fineRates = Math.abs(player.getPlaybackRate() - 1.05) < 0.01; player.setPlaybackRate(1); }catch(e){ fineRates = false; }
  rateMode = 1; return fineRates;
}
function applyVolume(){ if(ytReady) try{ player.setVolume(Math.round(+$('vol').value * (ducked ? 0.2 : 1))); }catch(e){} }
// Voice notes and recording turn the video down for a moment.
export function duck(on_){ ducked = !!on_; applyVolume(); if(!on_) stuckSince = 0; }

// lead: how far ahead to seek so we land on time after buffering (learned per device).
function sync(){
  if(!ytReady || !ctx.id || !stage.watchOpen) return;
  const q = curItem();
  $('watchBlank').hidden = !!q;
  if(!q){ if(loadedQid){ try{ player.stopVideo(); }catch(e){} loadedQid = null; } $('tapSync').hidden = true; showDrift(null); return; }
  const target = expected();
  if(loadedQid !== q.qid){
    loadedQid = q.qid; pendingSeek = null; rateMode = 1; stuckSince = 0;
    if(st.playing) player.loadVideoById({ videoId: q.vid, startSeconds: target + lead }); else player.cueVideoById({ videoId: q.vid, startSeconds: target });
    return;
  }
  const ps = player.getPlayerState(), now = player.getCurrentTime() || 0;
  if(st.playing){
    if(ps === 1){
      stuckSince = 0; $('tapSync').hidden = true;
      const drift = now - target, ad = Math.abs(drift);
      if(pendingSeek && Date.now() - pendingSeek > 400){ lead = Math.min(2.5, Math.max(0, lead - drift * 0.8)); store.set('vd-lead', lead.toFixed(2)); pendingSeek = null; }
      showDrift(drift);
      if(ad > 1.2 || (ad > 0.35 && !supportsFineRates())){ setRate(1); player.seekTo(target + (drift < 0 ? lead : 0), true); pendingSeek = Date.now(); }
      else if(ad > 0.08) setRate(drift < 0 ? (ad > 0.4 ? 1.1 : 1.05) : (ad > 0.4 ? 0.9 : 0.95));
      else setRate(1);
    } else if(ps !== 3 && ps !== 0){
      if(ducked) return;                 // phones may pause the video for the microphone or a voice note
      player.playVideo();
      if(!stuckSince) stuckSince = Date.now();
      if(Date.now() - stuckSince > 2500) $('tapSync').hidden = false;      // the browser wants a tap before it plays sound
    }
  } else {
    $('tapSync').hidden = true; setRate(1); showDrift(null);
    if(ps === 1 || ps === 3) player.pauseVideo();
    if(ps !== 5 && Math.abs(now - st.pos) > 1) player.seekTo(st.pos, true);
  }
}
function showDrift(d){
  const n = $('syncInfo');
  if(d === null){ n.textContent = queue.length ? '' : 'Whatever you add plays for both of you at the same moment.'; n.className = 'syncinfo'; return; }
  const ad = Math.abs(d);
  n.textContent = ad < 0.12 ? 'In sync' : (d < 0 ? 'Catching up, ' + ad.toFixed(1) + 's behind' : 'Easing back, ' + ad.toFixed(1) + 's ahead');
  n.className = 'syncinfo' + (ad < 0.12 ? ' ok' : '');
}

/* ---------- rendering ---------- */
let seeking = false;
function tick(){
  if(!seeking && stage.view === 'watch'){
    if(ytReady && curItem()){ const d = player.getDuration() || 0, c = expected(); $('tCur').textContent = fmt(d ? Math.min(c, d) : c); $('tDur').textContent = fmt(d); $('seek').value = d ? Math.min(1000, c / d * 1000) : 0; }
    else { $('tCur').textContent = '0:00'; $('tDur').textContent = '0:00'; $('seek').value = 0; }
  }
}
function render(){
  const playing = !!(st && st.playing && curItem());
  $('playBtn').innerHTML = icon(playing ? 'pause' : 'play'); $('playBtn').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  $('playBtn').disabled = !queue.length; $('nextBtn').disabled = curIndex() < 0 || curIndex() >= queue.length - 1;
  const box = $('queue'); box.textContent = '';
  queue.forEach(q => {
    const cur = st && st.qid === q.qid;
    box.append(el('li', { class: cur ? 'cur' : '' },
      el('button', { class: 'qplay', 'aria-label': 'Play ' + q.title, onclick: () => setState(q.qid, true, 0) }, el('b', { text: clean(q.title) }), q.author ? el('small', { text: clean(q.author) }) : null),
      el('button', { class: 'iconbtn', 'aria-label': 'Remove ' + q.title, html: icon('x'), onclick: () => removeItem(q) })));
  });
  showDrift(null); renderNowPlaying();
}
// A compact card for when something is on but my player is closed (for example during a call).
let npVid = null;
function renderNowPlaying(){
  const q = ctx.id ? curItem() : null, show = !!q && !stage.watchOpen;
  $('nowPlaying').hidden = !show; if(!show){ npVid = null; return; }
  $('npTitle').textContent = clean(q.title); $('npSub').textContent = (st && st.playing ? 'Playing now' : 'Paused') + (q.author ? ', ' + clean(q.author) : '');
  $('nowPlaying').setAttribute('aria-label', 'Open the player: ' + q.title);
  if(npVid !== q.vid){ npVid = q.vid; const art = $('npArt'); art.textContent = ''; const img = el('img', { alt: '', src: 'https://i.ytimg.com/vi/' + q.vid + '/mqdefault.jpg' }); img.onerror = () => img.remove(); art.append(img); }
}

export async function openWatch(){
  setStage({ watchOpen: true, view: 'watch' });
  $('watchAdd').hidden = !!curItem();
  if(!curItem()) setTimeout(() => $('linkIn').focus(), 50);
  await loadPlayer();
  sync();
}
function closeWatch(){
  // Closing only hides it for me. The video keeps its place for the other person.
  setStage({ watchOpen: false });
  if(ytReady){ try{ player.stopVideo(); }catch(e){} } loadedQid = null;
}

export function initWatch(){
  $('inviteWatch').onclick = openWatch;
  $('nowPlaying').onclick = openWatch;
  on('stage', renderNowPlaying);
  on('open-watch', openWatch);
  $('addBtn').onclick = addFromInput;
  $('linkIn').addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); addFromInput(); } });
  $('linkIn').addEventListener('paste', () => setTimeout(() => { if(parseLink($('linkIn').value)) addFromInput(); }, 0));
  $('playBtn').onclick = () => (st && st.playing && curItem()) ? pause() : play();
  $('nextBtn').onclick = next;
  $('queueBtn').onclick = () => { $('watchAdd').hidden = !$('watchAdd').hidden; };
  $('watchClose').onclick = closeWatch;
  $('tabWatch').onclick = () => setStage({ view: 'watch' });
  $('tabScreen').onclick = () => setStage({ view: 'screen' });
  $('tapBtn').onclick = () => { if(player){ player.seekTo(expected() + lead, true); player.playVideo(); pendingSeek = Date.now(); } stuckSince = Date.now(); $('tapSync').hidden = true; };
  $('vol').addEventListener('input', applyVolume);
  const seek = $('seek');
  seek.addEventListener('input', () => { seeking = true; const d = ytReady ? player.getDuration() : 0; $('tCur').textContent = fmt(seek.value / 1000 * d); });
  seek.addEventListener('change', () => { seeking = false; const d = ytReady ? player.getDuration() : 0; const q = curItem(); if(d && q) setState(q.qid, st.playing, seek.value / 1000 * d); });
  setInterval(tick, 250);
}
// Called when a room opens.
export function enterWatch(){
  queue = []; st = null; loadedQid = null;
  let first = true;
  listen(W().child('queue'), 'value', s => { queue = []; s.forEach(ch => { queue.push({ qid: ch.key, ...ch.val() }); }); render(); });
  listen(W().child('state'), 'value', s => {
    const was = st; st = s.val(); render();
    // If the other person starts something, bring the player up for me too.
    const started = st && st.qid && st.playing && (!was || was.qid !== st.qid || !was.playing);
    if(started && !stage.watchOpen && (first ? serverNow() - st.at < 6 * 3600 * 1000 : st.by !== S.uid)) openWatch();
    first = false;
  });
  clearInterval(timer); timer = setInterval(sync, 400);
}
export function exitWatch(){
  clearInterval(timer); timer = null;
  if(ytReady){ try{ player.stopVideo(); }catch(e){} }
  loadedQid = null; queue = []; st = null;
  setStage({ watchOpen: false }); renderNowPlaying();
}
