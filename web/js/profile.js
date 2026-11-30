// Your name and (optionally) a photo. First-time setup uses the same form.
import { $, el, S, SET, hasBad, toast, rid, isPlus, emit, on, icon } from './core.js';
import { ref, TS, uploadBlob, deleteBlob, setImg } from './backend.js';
import { list } from './people.js';

let editing = false, photos = [], added = [], saving = false;
const status = t => { $('pfStatus').textContent = t || ''; };

function renderPhotos(){
  const box = $('pfPhotos'); box.textContent = '';
  photos.forEach((u, i) => {
    const img = el('img', { alt: 'Your photo' }); setImg(img, u);
    box.append(el('div', { class: 'slot filled' }, img, el('button', { type: 'button', class: 'rm', 'aria-label': 'Remove photo', html: icon('x'), onclick: () => { photos.splice(i, 1); renderPhotos(); } })));
  });
  if(!photos.length) box.append(el('button', { type: 'button', class: 'slot add', 'aria-label': 'Add a photo', html: icon('camera') + '<span>Add photo</span>', onclick: () => $('pfFile').click() }));
}
// Photos are shrunk in the browser before upload: quicker to send, and it strips location data from the file.
async function shrink(file){
  const bmp = await (window.createImageBitmap ? createImageBitmap(file) : new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); }));
  const scale = Math.min(1, 800 / Math.max(bmp.width, bmp.height));
  const c = el('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('encode')), 'image/jpeg', 0.84));
}
async function addPhoto(file){
  if(!file) return;
  if(!/^image\//.test(file.type)){ status('Choose an image file.'); return; }
  status('Adding your photo…');
  try{
    const up = await uploadBlob('photos/' + S.uid + '/' + rid(12) + '.jpg', await shrink(file), 'image/jpeg');
    photos = [up.url]; added.push(up); renderPhotos(); status('');
  }catch(e){ status('That photo couldn’t be added. Try a different one.'); }
}

export function openProfileEditor(firstTime){
  editing = !firstTime;
  const p = S.profile || {};
  $('pfTitle').textContent = firstTime ? 'What should people call you?' : 'Edit your profile';
  $('pfClose').hidden = firstTime; $('pfAgreeRow').hidden = !firstTime; $('pfSignOut').hidden = !firstTime;
  $('pfSave').textContent = firstTime ? 'Continue' : 'Save changes';
  $('pfName').value = p.name || S.suggestedName || '';
  photos = list(p.photos).slice(0, 1); added = [];
  renderPhotos(); status('');
  $('profileEdit').hidden = false; if(firstTime) $('shell').hidden = true;
  setTimeout(() => $('pfName').focus(), 50);
}
const closeEditor = () => { $('profileEdit').hidden = true; };

async function save(e){
  e.preventDefault(); if(saving) return;
  const name = $('pfName').value.trim().slice(0, 30);
  if(!name){ status('Add your name.'); $('pfName').focus(); return; }
  if(hasBad(name)){ status('Please choose a different name.'); return; }
  if(SET.requirePhoto === true && !photos.length){ status('Add a photo of yourself.'); return; }
  if(!editing && !$('pfAgree').checked){ status('Please agree to the Terms to continue.'); return; }
  saving = true; $('pfSave').disabled = true; status('Saving…');
  const old = S.profile || {};
  try{
    if(!editing) await ref('users/' + S.uid).update({ agreedAt: TS() });
    await ref('profiles/' + S.uid).set({ name, photos: photos.slice(), plus: isPlus(), createdAt: old.createdAt || TS(), lastActive: TS() });
    S.profile = (await ref('profiles/' + S.uid).once('value')).val(); S.profiles.set(S.uid, S.profile);
    list(old.photos).filter(u => !photos.includes(u)).forEach(u => { const m = /photos\/[^?]+/.exec(decodeURIComponent(u)); if(m) deleteBlob(m[0]); });
    status(''); closeEditor();
    emit(editing ? 'profile' : 'profile-created');
    if(editing) toast('Profile saved.');
  }catch(err){
    status(/permission/i.test((err && err.message) || '') ? 'The server refused that. Check your name and try again.' : 'Couldn’t save. Check your connection and try again.');
  }finally{ saving = false; $('pfSave').disabled = false; }
}

export function initProfile(){
  $('profileForm').addEventListener('submit', save);
  $('pfFile').addEventListener('change', e => { addPhoto(e.target.files[0]); e.target.value = ''; });
  $('pfClose').onclick = () => { added.filter(a => !list(S.profile && S.profile.photos).includes(a.url)).forEach(a => deleteBlob(a.path)); closeEditor(); };
  on('edit-profile', () => openProfileEditor(false));
}
