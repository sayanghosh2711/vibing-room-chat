// Report, block and closing a room. Available from every room and every message.
import { S, INFO, APP, toast, openSheet, emit } from './core.js';
import { ref, TS } from './backend.js';
import { nameOf } from './people.js';

// Closes a room for both people. The server then deletes the conversation.
export async function closeRoom(room){
  const m = S.matches[room]; if(!m) return;
  const up = { ['rooms/' + room + '/meta/closed']: true, ['matches/' + S.uid + '/' + room]: null };
  if(m.with) up['matches/' + m.with + '/' + room] = null;
  emit('room-closing', room);
  await ref().update(up);
}
export async function block(uid, name){
  if(!uid || uid === S.uid) return;
  try{
    await ref('blocks/' + S.uid + '/' + uid).set(true);
    for(const [room, m] of Object.entries(S.matches)) if(m.with === uid) await closeRoom(room);
    toast((name || 'They') + ' is blocked and can’t join your rooms.');
  }catch(e){ toast('Couldn’t block right now. Check your connection and try again.'); }
}
export async function unblock(uid){
  try{ await ref('blocks/' + S.uid + '/' + uid).remove(); toast('Unblocked.'); }catch(e){ toast('Couldn’t unblock right now.'); }
}
// kind: 'message' | 'person'
export async function report(kind, uid, profile, msg, room){
  const name = nameOf(profile);
  const body = { kind, reportedCid: uid || null, reportedName: name, room: room || 'none', messageKey: (msg && msg.key) || null,
    messageText: !msg ? null : msg.type === 'voice' ? '[voice note ' + (msg.path || msg.voiceId || '') + ']' : String(msg.text || '').slice(0, 1000),
    reporterCid: S.uid, reporterName: (S.profile && S.profile.name) || '', at: TS() };
  let sent = true;
  try{ await ref('reports').push(body); }catch(e){ sent = false; }
  const mail = INFO.supportEmail ? 'mailto:' + INFO.supportEmail + '?subject=' + encodeURIComponent('Report – ' + APP) + '&body=' + encodeURIComponent('Reported: ' + name + ' (' + uid + ')\n\nWhat happened:\n') : null;
  openSheet(sent ? 'Report sent' : 'The report didn’t send',
    sent ? 'We review reports within 24 hours and remove people who break the rules. If you feel unsafe, block ' + name + ' now. If you’re in danger, contact your local emergency services.'
         : 'Check your connection and try again.' + (mail ? ' You can also email us.' : ''),
    [ ...(uid && !S.blocks[uid] ? [{ label: 'Block ' + name, danger: true, fn: () => block(uid, name) }] : []),
      ...(mail ? [{ label: 'Email us more details', fn: () => { location.href = mail; } }] : []) ]);
}
