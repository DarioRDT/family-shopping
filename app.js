import { CATS, norm, guess, suggest } from './categories.js';
import { demoStore, firebaseStore } from './store.js';
import { startRecording, buildPrompt } from './voice.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);

let store;
let data = { items: [], fixed: [], catalog: {}, photos: {} };
let photoKey = null; // the product whose picture is being taken or viewed
let mode = 'fill';
let undoAction = null;
let justAdded = new Set(); // bold until the next add or remove, or until the app is left
let pending = []; // products waiting for the user to choose a category
let off = new Set(); // standing-list products unticked in the open sheet
let recorder = null;
let busy = false;
let toastTimer;

function toast(message, undo) {
  clearTimeout(toastTimer);
  undoAction = undo || null;
  $('toastText').textContent = message;
  $('toast').classList.remove('over');
  $('undo').hidden = !undo;
  $('toast').hidden = !message;
  if (message) toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000);
}

const find = (name) => data.items.find((i) => i.key === norm(name));

// Adds and/or removes in one go, with a single message and a single undo.
// The names on the family's product list, in alphabetical order.
const productNames = () => Object.values(data.catalog).map((p) => p.name).sort((a, b) => a.localeCompare(b, 'he'));

function addNames(names, removed = [], removedLabel = 'הורד', missing = []) {
  const added = [];
  const had = [];
  const seen = new Set(removed.map((i) => i.key));
  const known = new Set(Object.keys(data.catalog));
  const review = [];
  for (const name of names) {
    const key = norm(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (find(name)) { had.push(name); continue; }
    const cat = guess(name, data.catalog);
    if (cat) {
      const item = { key, name, cat, at: Date.now() };
      added.push(item);
      if (!known.has(key)) review.push({ name, item, isNew: true });
    }
    else pending.push({ name, meant: suggest(name, productNames()) });
  }
  pending.push(...review);
  justAdded = new Set(added.map((i) => i.key));
  if (removed.length) store.deleteItems(removed.map((i) => i.key));
  if (added.length) store.putItems(added);
  const list = (items) => items.map((i) => i.name).join(', ');
  const parts = [];
  if (added.length) parts.push('נוסף: ' + list(added));
  if (removed.length) parts.push(removedLabel + ': ' + list(removed));
  if (had.length && !added.length) parts.push('כבר ברשימה: ' + had.join(', '));
  if (missing.length) parts.push('לא ברשימה: ' + missing.join(', '));
  const undo = added.length || removed.length ? () => {
    justAdded = new Set();
    if (added.length) store.deleteItems(added.map((i) => i.key));
    review.forEach((r) => store.dropProduct(r.item.key)); // a new product that was taken back
    if (removed.length) store.putItems(removed);
    for (let i = pending.length - 1; i >= 0; i--) if (review.includes(pending[i])) pending.splice(i, 1);
    askCategory();
  } : null;
  if (parts.length) toast(parts.join(' · '), undo);
  askCategory();
}

function removeItems(items, message) {
  if (!items.length) return;
  justAdded = new Set();
  store.deleteItems(items.map((i) => i.key));
  toast(message, () => store.putItems(items));
}

function askCategory() {
  const next = pending[0];
  $('askSheet').hidden = !next;
  if (!next) return;
  const button = (textContent, onclick, extra = '') =>
    el('button', { type: 'button', className: 'choice' + extra, textContent, onclick });
  const cancel = button(next.isNew ? 'סגור' : 'ביטול', () => { pending.shift(); askCategory(); }, ' cancel');
  if (next.meant) {
    $('askTitle').textContent = `כתבת "${next.name}". התכוונת ל"${next.meant}"?`;
    $('choices').replaceChildren(
      button(`כן, ${next.meant}`, () => { pending.shift(); addNames([next.meant]); }),
      button('לא, זה מוצר אחר', () => { next.meant = null; askCategory(); }),
      cancel);
    return;
  }
  $('askTitle').textContent = next.isNew ? 'מוצר חדש נוסף לרשימה' : next.item ? '' : `לאן לשייך את "${next.name}"?`;
  const cats = el('div', { className: 'grid' }, ...CATS.map(([id, icon, label]) =>
    button(`${icon} ${label}`, () => choose(id, label), next.item && next.item.cat === id ? ' on' : '')));
  if (!next.item) return $('choices').replaceChildren(cats, cancel);
  const thumb = el('button', { type: 'button', id: 'thumb' });
  thumb.dataset.key = next.item.key;
  paintThumb(thumb);
  cancel.textContent = 'סגור';
  $('choices').replaceChildren(
    el('div', { className: 'top' }, renameForm(next.item), thumb),
    el('div', { className: 'label', textContent: 'קטגוריה' }),
    cats,
    footer(next.item, cancel));
}

// The picture square next to the name: the camera when there is none yet.
function paintThumb(thumb) {
  const { key } = thumb.dataset;
  const url = data.photos[key];
  thumb.className = url ? 'thumb' : 'thumb add';
  thumb.ariaLabel = url ? 'הגדלת התמונה' : 'הוספת תמונה';
  if (url) thumb.replaceChildren(el('img', { src: url, alt: '' }));
  else { thumb.innerHTML = CAMERA; thumb.append(el('small', { textContent: 'תמונה' })); }
  thumb.onclick = url ? () => openViewer(key, thumb.closest('#choices').querySelector('input').value, true) : () => choosePhoto(key);
}

// Close, and the recycle bin. The first press on the bin only asks; the second one removes.
function footer(item, cancel) {
  const foot = el('div', { className: 'foot' });
  const bin = el('button', { type: 'button', className: 'bin', ariaLabel: 'הסר לצמיתות' });
  bin.innerHTML = TRASH;
  bin.onclick = () => {
    const sure = el('button', { type: 'button', className: 'sure', onclick: () => { pending.shift(); removeForGood(item); askCategory(); } });
    sure.innerHTML = TRASH;
    sure.append(el('span', { textContent: `להסיר את ${item.name} לצמיתות? לחץ כאן` }));
    const back = el('button', { type: 'button', className: 'choice cancel close', textContent: 'ביטול', onclick: () => foot.replaceWith(footer(item, cancel)) });
    foot.classList.add('asking');
    foot.replaceChildren(sure, back);
  };
  cancel.classList.add('close');
  foot.append(cancel, bin);
  return foot;
}

function choosePhoto(key) {
  photoKey = key;
  $('picker').hidden = false;
}

function openViewer(key, name, canEdit = false) {
  photoKey = key;
  $('viewerName').textContent = name;
  $('viewerImg').src = data.photos[key];
  $('viewerEdit').hidden = !canEdit;
  delete $('viewerDelete').dataset.sure;
  $('viewerDelete').textContent = 'מחק תמונה';
  $('viewer').hidden = false;
}

// A camera picture is far too big to keep: it is made smaller before it is saved.
async function shrink(file) {
  const source = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = source;
    await img.decode();
    for (const side of [900, 700, 500]) {
      const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = el('canvas', { width: Math.round(img.naturalWidth * scale), height: Math.round(img.naturalHeight * scale) });
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', 0.7);
      if (url.length < 700000) return url;
    }
    throw new Error('too big');
  } finally {
    URL.revokeObjectURL(source);
  }
}

async function takePhoto(input) {
  const file = input.files[0];
  input.value = '';
  $('picker').hidden = true;
  if (!file || !photoKey) return;
  const key = photoKey;
  try {
    store.setPhoto(key, await shrink(file));
  } catch (e) {
    console.error(e);
    toast('לא הצלחתי לקרוא את התמונה');
    $('toast').classList.add('over'); // above the open window
  }
}

// Changes the name of a listed product. Its category, place and star stay.
function rename(item, typed) {
  const name = typed.trim().slice(0, 60);
  if (!name || name === item.name) return;
  const key = norm(name);
  if (!key) return;
  if (key !== item.key && find(name)) return toast(`${name} כבר ברשימה`);
  justAdded = new Set(justAdded.has(item.key) ? [key] : []);
  if (key !== item.key) store.deleteItems([item.key]);
  store.putItems([{ ...item, key, name }]);
  if (key !== item.key && data.photos[item.key]) { // the picture goes with the new name
    store.setPhoto(key, data.photos[item.key]);
    store.setPhoto(item.key, null);
  }
  if (data.fixed.some((n) => norm(n) === item.key)) store.setFixed(data.fixed.map((n) => (norm(n) === item.key ? name : n)));
  if (key !== item.key) store.dropProduct(item.key); // the old name leaves the product list
  toast(`השם שונה ל${name}`);
}

// Off the shopping list, off the standing list and off the product list.
function removeForGood(item) {
  justAdded = new Set();
  store.deleteItems([item.key]);
  if (data.fixed.some((n) => norm(n) === item.key)) store.setFixed(data.fixed.filter((n) => norm(n) !== item.key));
  store.dropProduct(item.key);
  if (data.photos[item.key]) store.setPhoto(item.key, null);
  toast(`${item.name} הוסר לצמיתות`);
}

const TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
const CAMERA = '<svg class="cam" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
const SAVE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 3v5h8V3M7 21v-7h10v7"/></svg>';

// The name box: the star (standing list) on its right, saving the name on its left.
function renameForm(item) {
  const input = el('input', { value: item.name, maxLength: 60, ariaLabel: 'שם המוצר' });
  let on = data.fixed.some((n) => norm(n) === item.key);
  const paint = () => {
    star.className = 'star' + (on ? ' on' : '');
    star.ariaLabel = on ? 'הסרה מהקבועים' : 'הוספה לקבועים';
  };
  const star = el('button', { type: 'button', textContent: '★', onclick: () => { toggleStar(item); on = !on; paint(); } });
  paint();
  const save = el('button', { type: 'submit', className: 'save', ariaLabel: 'שמירת השם' });
  save.innerHTML = SAVE;
  return el('form', {
    className: 'rename',
    onsubmit: (e) => { e.preventDefault(); pending.shift(); rename(item, input.value); askCategory(); },
  }, star, input, save);
}

function choose(cat, label) {
  const { name, item } = pending.shift();
  if (!item) justAdded.add(norm(name));
  store.putItems([item ? { ...item, cat } : { key: norm(name), name, cat, at: Date.now() }]);
  toast(`${name} ← ${label}`);
  askCategory();
}

function toggleStar(item) {
  const starred = data.fixed.some((n) => norm(n) === item.key);
  store.setFixed(starred ? data.fixed.filter((n) => norm(n) !== item.key) : data.fixed.concat(item.name));
  toast(item.name + (starred ? ' הוסר מהקבועים' : ' נוסף לקבועים'));
}

// A small camera on a product that has a picture.
function camera(item) {
  if (!data.photos[item.key]) return '';
  const b = el('button', { type: 'button', className: 'camb', ariaLabel: 'תמונה', onclick: () => openViewer(item.key, item.name) });
  b.innerHTML = CAMERA;
  return b;
}

function row(item) {
  const isNew = justAdded.has(item.key) ? ' new' : '';
  if (mode === 'shop') {
    return el('div', { className: 'row shop' + isNew },
      el('button', { type: 'button', className: 'buy', onclick: () => removeItems([item], item.name + ' בעגלה') },
        el('span', { className: 'circle' }), el('span', { textContent: item.name })),
      camera(item));
  }
  const starred = data.fixed.some((n) => norm(n) === item.key);
  return el('div', { className: 'row' + isNew },
    el('button', { type: 'button', className: 'star' + (starred ? ' on' : ''), textContent: '★', ariaLabel: starred ? 'הסרה מהקבועים' : 'הוספה לקבועים', onclick: () => toggleStar(item) }),
    el('button', { type: 'button', className: 'name', textContent: item.name, onclick: () => { pending.unshift({ name: item.name, item }); askCategory(); } }),
    camera(item),
    el('button', { type: 'button', className: 'x', textContent: '✕', ariaLabel: 'מחיקה', onclick: () => removeItems([item], item.name + ' נמחק') }));
}

function render() {
  const groups = CATS.map(([id, icon, label]) => {
    const items = data.items.filter((i) => i.cat === id).sort((a, b) => a.at - b.at);
    return items.length ? el('section', {}, el('h2', { textContent: `${icon} ${label}` }), ...items.map(row)) : null;
  }).filter(Boolean);
  if (!groups.length) groups.push(el('p', { className: 'empty', textContent: 'הרשימה ריקה' }));
  $('list').replaceChildren(...groups);
  $('count').textContent = data.items.length + ' מוצרים';
  $('fillTab').classList.toggle('on', mode === 'fill');
  $('shopTab').classList.toggle('on', mode === 'shop');
  $('addArea').hidden = mode !== 'fill';
  $('finish').hidden = mode !== 'shop';
  if (!$('fixedSheet').hidden) renderFixed();
  if ($('thumb')) paintThumb($('thumb'));
  if (!$('viewer').hidden) {
    const url = data.photos[photoKey];
    if (url) $('viewerImg').src = url;
    else $('viewer').hidden = true; // removed on another phone
  }
}

const chosenFixed = () => data.fixed.filter((n) => !find(n) && !off.has(n));

function renderFixed() {
  // Only what is not on the list yet, in alphabetical order.
  const missing = data.fixed.filter((n) => !find(n)).sort((a, b) => a.localeCompare(b, 'he'));
  $('fixedRows').replaceChildren(...missing.map((name) => {
    const on = !off.has(name);
    return el('button', {
      type: 'button', className: 'fixedRow',
      onclick: () => { if (off.has(name)) off.delete(name); else off.add(name); renderFixed(); },
    },
    el('span', { className: 'box' + (on ? ' on' : ''), textContent: on ? '✓' : '' }),
    el('span', { className: 'label', textContent: name }));
  }));
  $('fixedHint').textContent = !data.fixed.length
    ? 'הרשימה הקבועה ריקה. לחיצה על ★ ליד מוצר מוסיפה אותו אליה.'
    : missing.length ? 'תוריד את הסימון ממה שכבר יש בבית' : 'כל המוצרים הקבועים כבר ברשימה';
  $('addFixed').textContent = `הוסף ${chosenFixed().length} מוצרים`;
  $('addFixed').disabled = !chosenFixed().length;
}

async function mic() {
  if (busy || recorder) return;
  if (store.demo) return toast('במצב הדגמה הקול לא פעיל');
  busy = true;
  try {
    recorder = await startRecording(finishRecording);
    toast('');
    showListening('listen');
  } catch {
    toast('אין גישה למיקרופון');
  } finally {
    busy = false;
  }
}

// The listening screen: 'listen', 'decode', or nothing to close it.
function showListening(state) {
  $('listen').hidden = !state;
  if (!state) return;
  const listening = state === 'listen';
  $('listen').classList.toggle('decode', !listening);
  $('listenTitle').textContent = listening ? 'מקשיב...' : 'מפענח...';
  $('listenHint').textContent = !listening ? 'עוד רגע'
    : mode === 'shop' ? 'אמור מה לקחת. אפשר גם להוסיף' : 'אמור מה להוסיף או מה להוריד';
  $('listenStop').hidden = $('listenCancel').hidden = !listening;
  if (listening) animate();
}

function animate() {
  if (!recorder) return;
  $('wave').style.setProperty('--level', recorder.level().toFixed(2));
  requestAnimationFrame(animate);
}

function cancelRecording() {
  if (!recorder) return;
  recorder.stop();
  recorder = null;
  showListening();
}

async function finishRecording() {
  if (!recorder) return;
  const current = recorder;
  recorder = null;
  busy = true;
  showListening('decode');
  const heardIn = mode;
  try {
    const blob = await current.stop();
    const known = [...new Set(productNames().concat(data.items.map((i) => i.name)))];
    const heard = await store.listen(blob, buildPrompt(heardIn, known, data.items.map((i) => i.name)));
    showListening();
    // Only products that are really on the list can be removed.
    const removed = [...new Set(heard.remove.map(find).filter(Boolean))];
    const missing = heard.remove.filter((n) => !find(n));
    if (heard.add.length || heard.remove.length) {
      addNames(heard.add, removed, heardIn === 'shop' ? 'בעגלה' : 'הורד', missing);
    } else {
      toast('לא זיהיתי מוצרים');
    }
  } catch (error) {
    console.error(error);
    toast(navigator.onLine ? 'הקול לא הצליח, אפשר להקליד' : 'אין קליטה, אפשר להקליד');
  } finally {
    showListening();
    busy = false;
  }
}

let stopLog = () => {};

function renderLog(entries) {
  const two = (n) => String(n).padStart(2, '0');
  // Shown left to right: the date on the far left, the time after it.
  const when = (at) => { const d = new Date(at); return `${two(d.getDate())}.${two(d.getMonth() + 1)}  ${two(d.getHours())}:${two(d.getMinutes())}`; };
  $('logRows').replaceChildren(...entries.map((e) =>
    el('div', { className: 'logRow ' + e.action },
      el('div', { className: 'what', textContent: (e.action === 'add' ? '➕ ' : '➖ ') + e.names.join(', ') }),
      el('small', { textContent: e.who }),
      el('small', { className: 'when', dir: 'ltr', textContent: when(e.at) }))));
  if (!entries.length) $('logRows').replaceChildren(el('p', { className: 'empty', textContent: 'עדיין אין רישומים' }));
}

function openLog() {
  toast('');
  $('logSheet').hidden = false;
  $('logRows').replaceChildren(el('p', { className: 'empty', textContent: 'טוען...' }));
  stopLog = store.watchLog(renderLog, () => $('logRows').replaceChildren(el('p', { textContent: 'אין כרגע גישה ליומן' })));
}

function closeLog() {
  stopLog();
  $('logSheet').hidden = true;
}

// Completions from the product list while typing. After a comma, the last word is completed.
function showSuggestions() {
  const parts = $('text').value.split(',');
  const typed = parts.pop().trim();
  const before = parts.map((n) => n.trim()).filter(Boolean);
  const all = productNames().filter((n) => !find(n));
  const starts = typed ? all.filter((n) => n.startsWith(typed)) : [];
  const word = typed ? all.filter((n) => !starts.includes(n) && n.includes(' ' + typed)) : [];
  const found = starts.concat(word).slice(0, 8);
  $('suggest').hidden = !found.length;
  $('suggest').replaceChildren(...found.map((name) => el('button', {
    type: 'button',
    textContent: name,
    onpointerdown: (e) => e.preventDefault(), // keeps the keyboard open
    onclick: () => {
      $('text').value = '';
      showSuggestions();
      addNames(before.concat(name));
    },
  })));
}

function screen(name, email) {
  $('app').hidden = name !== 'app';
  $('gate').hidden = name === 'app';
  $('signIn').hidden = name !== 'out';
  $('signOut').hidden = name !== 'denied';
  $('gateText').textContent = {
    out: 'הרשימה של המשפחה',
    denied: `החשבון ${email || ''} לא ברשימת בני המשפחה`,
    error: 'אין כרגע חיבור לרשימה. נסה לרענן.',
    loading: 'טוען...',
  }[name] || '';
}

function wire() {
  $('fillTab').onclick = () => { mode = 'fill'; toast(''); render(); };
  $('shopTab').onclick = () => { mode = 'shop'; toast(''); $('fixedSheet').hidden = true; render(); };
  $('addForm').onsubmit = (e) => {
    e.preventDefault();
    const names = $('text').value.split(',').map((n) => n.trim().slice(0, 60)).filter(Boolean);
    $('text').value = '';
    showSuggestions();
    addNames(names);
  };
  $('text').oninput = showSuggestions;
  document.querySelectorAll('.mic').forEach((b) => { b.onclick = mic; });
  $('listenStop').onclick = finishRecording;
  $('takeShot').onclick = () => $('camInput').click();
  $('takeFile').onclick = () => $('fileInput').click();
  $('pickCancel').onclick = () => { $('picker').hidden = true; };
  $('camInput').onchange = () => takePhoto($('camInput'));
  $('fileInput').onchange = () => takePhoto($('fileInput'));
  $('viewerClose').onclick = () => { $('viewer').hidden = true; };
  $('viewerReplace').onclick = () => { $('viewer').hidden = true; choosePhoto(photoKey); };
  $('viewerDelete').onclick = () => { // the first press only asks
    const b = $('viewerDelete');
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'למחוק? לחץ כאן'; return; }
    $('viewer').hidden = true;
    store.setPhoto(photoKey, null);
  };
  $('openLog').onclick = openLog;
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    justAdded = new Set();
    if (!$('app').hidden) render();
  });
  $('closeLog').onclick = closeLog;
  $('listenCancel').onclick = cancelRecording;
  $('openFixed').onclick = () => { off = new Set(); toast(''); $('fixedSheet').hidden = false; renderFixed(); };
  $('closeFixed').onclick = () => { $('fixedSheet').hidden = true; };
  $('addFixed').onclick = () => { const names = chosenFixed(); $('fixedSheet').hidden = true; addNames(names); };
  $('undo').onclick = () => { if (undoAction) undoAction(); toast(''); };
  $('finish').onclick = () => {
    mode = 'fill';
    toast(data.items.length ? data.items.length + ' מוצרים נשארו לפעם הבאה' : 'הקניות הסתיימו');
    render();
  };
  $('signIn').onclick = () => store.signIn().catch((e) => { console.error(e); $('gateText').textContent = 'הכניסה לא הצליחה, נסה שוב'; });
  $('signOut').onclick = () => store.signOut();
}

// The log and the standing-list buttons and the stars are for the list's owner only.
function showOwnerButtons(on) {
  $('openLog').hidden = !on;
  $('openFixed').hidden = !on;
  $('app').classList.toggle('owner', on); // the stars too, see styles.css
}

async function start() {
  screen('loading');
  wire();
  try {
    store = LOCAL && new URLSearchParams(location.search).has('demo') ? demoStore() : await firebaseStore();
  } catch (e) {
    console.error(e);
    return screen('error');
  }
  store.onAuth((state, email) => {
    showOwnerButtons(false);
    if (state === 'out') return screen('out');
    store.isOwner(email).then(showOwnerButtons);
    store.subscribe(
      (next) => { data = next; screen('app'); render(); },
      (code) => screen(code === 'permission-denied' ? 'denied' : 'error', email),
    );
  });
  if ('serviceWorker' in navigator && !LOCAL) navigator.serviceWorker.register('sw.js');
}

start();
