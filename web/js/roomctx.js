// What every room feature (chat, YouTube, calls, gifts) needs to know about the room that's open.
import { $, S, isPlus, emit } from './core.js';
import { ref, TS } from './backend.js';

export const ctx = { id: null, R: null, other: null, otherProfile: null, offs: [] };

// A database listener that is removed automatically when the room is left.
export function listen(r, ev, fn){
  r.on(ev, fn, err => console.warn('Lost access to ' + ev, err && err.message));
  const id = ctx.id; ctx.offs.push(() => r.off(ev, fn));
  return id;
}
export const myName = () => (S.profile && S.profile.name) || 'Someone';

// Every message also updates rate/<me> (the rules refuse messages sent faster than ~3 a second)
// and the one-line preview both people see in their Rooms list.
export function postChat(msg){
  if(!ctx.id) return Promise.reject(new Error('no room'));
  const id = ctx.id, key = ctx.R.child('chat').push().key;
  const up = { ['rooms/' + id + '/chat/' + key]: { ...msg, cid: S.uid, at: TS() }, ['rooms/' + id + '/rate/' + S.uid]: TS() };
  const preview = msg.type === 'voice' ? '🎤 Voice note' : msg.type === 'sys' ? null : String(msg.text || '').slice(0, 80);
  if(preview) for(const u of [S.uid, ctx.other]){
    up['matches/' + u + '/' + id + '/last'] = preview; up['matches/' + u + '/' + id + '/lastAt'] = TS(); up['matches/' + u + '/' + id + '/lastBy'] = S.uid;
  }
  return ref().update(up).then(() => key);
}
export function sysMsg(text){ if(ctx.id) postChat({ type: 'sys', text: String(text).slice(0, 200) }).catch(() => {}); }

// If either person has Plus, the paid features work for both of them in this room.
export const roomHasPlus = () => isPlus() || !!(ctx.otherProfile && ctx.otherProfile.plus === true);

/* ---------- the stage: YouTube, a shared screen, or the "do something together" invitation ---------- */
export const stage = { watchOpen: false, screenOn: false, inCall: false, view: 'empty' };
export function setStage(change){
  Object.assign(stage, change || {});
  if(change && change.view === undefined){
    if(change.screenOn === true) stage.view = 'screen';
    else if(change.watchOpen === true) stage.view = 'watch';
  }
  if(stage.view === 'screen' && !stage.screenOn) stage.view = stage.watchOpen ? 'watch' : 'empty';
  if(stage.view === 'watch' && !stage.watchOpen) stage.view = stage.screenOn ? 'screen' : 'empty';
  if(stage.view === 'empty') stage.view = stage.screenOn ? 'screen' : stage.watchOpen ? 'watch' : 'empty';
  const s = $('stage'); s.dataset.view = stage.view; s.classList.toggle('incall', stage.inCall);
  $('stageEmpty').hidden = stage.view !== 'empty' || stage.inCall;
  $('watchPane').hidden = stage.view !== 'watch';
  $('screenPane').hidden = stage.view !== 'screen';
  $('watchBar').hidden = stage.view !== 'watch';
  if(stage.view !== 'watch') $('watchAdd').hidden = true;
  $('stageTabs').hidden = !(stage.watchOpen && stage.screenOn);
  $('tabWatch').setAttribute('aria-pressed', String(stage.view === 'watch'));
  $('tabScreen').setAttribute('aria-pressed', String(stage.view === 'screen'));
  emit('stage', stage);
}
