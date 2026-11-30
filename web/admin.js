// Moderation and gift delivery. Only accounts listed under "admins" in the database can use this page.
(async function(){
  const $ = id => document.getElementById(id);
  const when = t => t ? new Date(t).toLocaleString() : '';
  const el = (tag, props, ...kids) => { const n = document.createElement(tag); for(const [k, v] of Object.entries(props || {})){ if(k === 'text') n.textContent = v; else if(k === 'class') n.className = v; else if(k.startsWith('on')) n[k] = v; else n.setAttribute(k, v); } n.append(...kids.filter(x => x != null)); return n; };
  const cfg = window.FIREBASE_CONFIG || {};
  if(!cfg.apiKey){ $('who').textContent = 'The admin page needs a Firebase project. Fill in config.js first (SETUP.md, Part 1).'; return; }
  firebase.initializeApp(cfg);
  const db = firebase.database(), auth = firebase.auth();
  const user = await new Promise(res => { const un = auth.onAuthStateChanged(u => { un(); res(u); }); });
  if(!user || user.isAnonymous){
    $('who').textContent = 'Sign in as an admin';
    const em = el('input', { type: 'email', placeholder: 'Email' }), pw = el('input', { type: 'password', placeholder: 'Password' }), err = el('p', { class: 'muted' });
    const box = $('setup'); box.hidden = false;
    box.append(el('div', { class: 'row' }, el('button', { class: 'primary', text: 'Sign in with Google', onclick: () => auth.signInWithPopup(new firebase.auth.GoogleAuthProvider()).then(() => location.reload()).catch(e => { err.textContent = e.message; }) })),
      el('p', { class: 'muted', text: 'or with email' }), el('div', { class: 'row' }, em, pw, el('button', { text: 'Sign in', onclick: () => auth.signInWithEmailAndPassword(em.value.trim(), pw.value).then(() => location.reload()).catch(e => { err.textContent = e.message; }) })), err);
    return;
  }
  const uid = user.uid;
  $('who').textContent = 'Signed in as ' + (user.email || user.displayName || '') + ' · admin ID ';
  $('who').append(el('code', { text: uid }), ' ',
    el('button', { text: 'Copy', onclick: e => navigator.clipboard.writeText(uid).then(() => { e.target.textContent = 'Copied'; }) }), ' ',
    el('button', { text: 'Sign out', onclick: () => auth.signOut().then(() => location.reload()) }));

  const isAdmin = await db.ref('admins/' + uid).once('value').catch(() => null);
  if(!isAdmin || isAdmin.val() !== true){
    const box = $('setup'); box.hidden = false;
    box.append(el('b', { text: 'Make this account an admin (one time):' }), el('ol', {},
      el('li', { text: 'Copy your admin ID above.' }),
      el('li', { text: 'Firebase console → Realtime Database → Data.' }),
      el('li', { text: 'Hover the top line (your database link) and click +. Name: admins. Then click + next to admins to add a child: name = your admin ID, value = true. Click Add.' }),
      el('li', { text: 'Reload this page.' })));
    return;
  }
  $('panel').hidden = false;
  const act = (label, cls, fn) => { const b = el('button', { text: label, class: cls || '' }); b.onclick = async () => { b.disabled = true; try{ await fn(b); }catch(e){ alert('That didn’t work: ' + e.message); b.disabled = false; } }; return b; };
  const names = {};
  const nameOf = async id => { if(!(id in names)) names[id] = ((await db.ref('profiles/' + id + '/name').once('value').catch(() => null)) || { val: () => null }).val() || id; return names[id]; };
  // Banning removes the profile from Discover as well as blocking the account.
  const ban = id => db.ref().update({ ['banned/' + id]: true, ['profiles/' + id]: null, ['online/' + id]: null });

  db.ref('entitlements').on('value', snap => { let n = 0; const now = Date.now(); snap.forEach(c => { if((c.val() || {}).plusUntil > now) n++; }); $('plusCount').textContent = n; });
  db.ref('profiles').on('value', snap => { $('memberCount').textContent = snap.numChildren(); });

  // ----- reports -----
  db.ref('reports').orderByChild('at').limitToLast(200).on('value', snap => {
    const list = []; snap.forEach(c => { list.push({ id: c.key, ...c.val() }); }); list.reverse();
    $('rCount').textContent = list.length;
    const box = $('reports'); box.textContent = ''; if(!list.length) box.append(el('p', { class: 'muted', text: 'No reports.' }));
    list.forEach(r => {
      const row = el('div', { class: 'row' });
      const d = el('div', { class: 'card' },
        el('b', { text: ({ message: 'Message', profile: 'Profile', person: 'Person' }[r.kind] || 'Person') + ' reported: ' }), r.reportedName || 'unknown',
        el('small', { text: ' · ' + when(r.at) + ' · by ' + (r.reporterName || '?') + (r.room && r.room !== 'none' ? ' · room ' + r.room : '') }),
        r.messageText ? el('div', { class: 'msg', text: r.messageText }) : null, row);
      if(r.reportedCid) row.append(act('See their profile', '', async () => {
        const p = (await db.ref('profiles/' + r.reportedCid).once('value')).val();
        d.append(el('div', { class: 'msg', text: p ? [p.name + ', ' + p.age, p.city, p.bio, (p.photos ? Object.values(p.photos).join('\n') : 'no photos')].filter(Boolean).join('\n') : 'No profile (deleted or banned).' }));
      }));
      if(r.messageKey && r.room && r.room !== 'none') row.append(act('Delete message', 'danger', async () => { await db.ref('rooms/' + r.room + '/chat/' + r.messageKey).remove(); row.append(el('small', { text: 'Deleted ✓' })); }));
      if(r.reportedCid) row.append(act('Ban ' + (r.reportedName || 'person'), 'danger', async () => { await ban(r.reportedCid); row.append(el('small', { text: 'Banned ✓' })); }));
      row.append(act('Done – remove report', 'primary', () => db.ref('reports/' + r.id).remove()));
      box.append(d);
    });
  }, e => { $('reports').textContent = 'Couldn’t load reports: ' + e.message; });

  // ----- gifts waiting for a code -----
  db.ref('gifts').orderByChild('status').equalTo('paid').on('value', snap => {
    const list = []; snap.forEach(c => { list.push({ id: c.key, ...c.val() }); });
    $('gCount').textContent = list.length;
    const box = $('gifts'); box.textContent = ''; if(!list.length) box.append(el('p', { class: 'muted', text: 'Nothing waiting.' }));
    list.forEach(async g => {
      const code = el('input', { placeholder: 'Voucher code' }), pin = el('input', { placeholder: 'PIN (optional)', size: '10' }), note = el('input', { placeholder: 'How to redeem (optional)' });
      const d = el('div', { class: 'card' }, el('b', { text: (g.emoji || '🎁') + ' ' + g.title + ' · ' + (g.currency || 'INR') + ' ' + g.amount }),
        el('small', { text: ' · paid ' + when(g.paidAt || g.at) + ' · payment ' + (g.paymentId || '?') }),
        el('div', { class: 'muted', text: 'From ' + await nameOf(g.from) + ' to ' + await nameOf(g.to) + (g.note ? ' · “' + g.note + '”' : '') }),
        el('div', { class: 'row' }, code, pin, note,
          act('Deliver', 'primary', async () => {
            if(!code.value.trim()) throw new Error('Paste the voucher code first.');
            await db.ref().update({ ['giftCodes/' + g.id]: { to: g.to, code: code.value.trim().slice(0, 120), pin: pin.value.trim().slice(0, 40) || null, note: note.value.trim().slice(0, 300) || null, at: firebase.database.ServerValue.TIMESTAMP },
              ['gifts/' + g.id + '/status']: 'delivered', ['gifts/' + g.id + '/deliveredAt']: firebase.database.ServerValue.TIMESTAMP });
          }),
          act('Mark refunded', 'danger', async () => { if(confirm('Only do this after refunding the payment in Razorpay. Continue?')) await db.ref('gifts/' + g.id + '/status').set('refunded'); else throw new Error('Cancelled.'); })));
      box.append(d);
    });
  }, e => { $('gifts').textContent = 'Couldn’t load gifts: ' + e.message; });

  // ----- banned -----
  db.ref('banned').on('value', snap => {
    const ids = Object.keys(snap.val() || {});
    const box = $('banned'); box.textContent = ''; if(!ids.length) box.append(el('p', { class: 'muted', text: 'Nobody is banned.' }));
    ids.forEach(id => box.append(el('div', { class: 'card' }, el('code', { text: id }), el('div', { class: 'row' }, act('Unban', '', () => db.ref('banned/' + id).remove())))));
  });

  // ----- errors -----
  db.ref('errors').orderByChild('at').limitToLast(100).on('value', snap => {
    const list = []; snap.forEach(c => { list.push(c.val()); }); list.reverse();
    const box = $('errors'); box.textContent = ''; if(!list.length) box.append(el('p', { class: 'muted', text: 'No errors reported.' }));
    list.forEach(e => box.append(el('div', { class: 'card' }, el('code', { text: e.msg || '' }), el('div', {}, el('small', { text: when(e.at) + ' · ' + (e.ua || '') })))));
  });
  $('clearErrors').onclick = () => { if(confirm('Clear all error reports?')) db.ref('errors').remove(); };
})();
