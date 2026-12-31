import { CATS, CATALOG, norm, guess, suggest } from './categories.js';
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
let data = { items: [], fixed: [], learned: {} };
let mode = 'fill';
let undoAction = null;
let pending = []; // products waiting for the user to choose a category
let off = new Set(); // standing-list products unticked in the open sheet
let recorder = null;
let busy = false;
let toastTimer;

function toast(message, undo) {
  clearTimeout(toastTimer);
  undoAction = undo || null;
  $('toastText').textContent = message;
  $('undo').hidden = !undo;
  $('toast').hidden = !message;
  if (message) toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000);
}

const find = (name) => data.items.find((i) => i.key === norm(name));

function addNames(names) {
  const added = [];
  const had = [];
  const seen = new Set();
  for (const name of names) {
    const key = norm(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (find(name)) { had.push(name); continue; }
    const cat = guess(name, data.learned);
    if (cat) added.push({ key, name, cat, at: Date.now() });
    else pending.push({ name, meant: suggest(name, data.fixed) });
  }
  if (added.length) {
    store.putItems(added);
    toast('נוסף: ' + added.map((i) => i.name).join(', '), () => store.deleteItems(added.map((i) => i.key)));
  } else if (had.length) {
    toast('כבר ברשימה: ' + had.join(', '));
  }
  askCategory();
}

function removeItems(items, message) {
  if (!items.length) return;
  store.deleteItems(items.map((i) => i.key));
  toast(message, () => store.putItems(items));
}

function askCategory() {
  const next = pending[0];
  $('askSheet').hidden = !next;
  if (!next) return;
  const button = (textContent, onclick, extra = '') =>
    el('button', { type: 'button', className: 'choice' + extra, textContent, onclick });
  const cancel = button('ביטול', () => { pending.shift(); askCategory(); }, ' cancel');
  if (next.meant) {
    $('askTitle').textContent = `כתבת "${next.name}". התכוונת ל"${next.meant}"?`;
    $('choices').replaceChildren(
      button(`כן, ${next.meant}`, () => { pending.shift(); addNames([next.meant]); }),
      button('לא, זה מוצר אחר', () => { next.meant = null; askCategory(); }),
      cancel);
    return;
  }
  $('askTitle').textContent = `לאן לשייך את "${next.name}"?`;
  $('choices').replaceChildren(...CATS.map(([id, icon, label]) => button(`${icon} ${label}`, () => choose(id, label))), cancel);
}

function choose(cat, label) {
  const { name, item } = pending.shift();
  store.learn(norm(name), cat);
  store.putItems([item ? { ...item, cat } : { key: norm(name), name, cat, at: Date.now() }]);
  toast(`${name} ← ${label}`);
  askCategory();
}

function toggleStar(item) {
  const starred = data.fixed.some((n) => norm(n) === item.key);
  store.setFixed(starred ? data.fixed.filter((n) => norm(n) !== item.key) : data.fixed.concat(item.name));
  toast(item.name + (starred ? ' הוסר מהקבועים' : ' נוסף לקבועים'));
}

function row(item) {
  if (mode === 'shop') {
    return el('div', { className: 'row shop' },
      el('button', { type: 'button', className: 'buy', onclick: () => removeItems([item], item.name + ' בעגלה') },
        el('span', { className: 'circle' }), el('span', { textContent: item.name })));
  }
  const starred = data.fixed.some((n) => norm(n) === item.key);
  return el('div', { className: 'row' },
    el('button', { type: 'button', className: 'star' + (starred ? ' on' : ''), textContent: '★', ariaLabel: starred ? 'הסרה מהקבועים' : 'הוספה לקבועים', onclick: () => toggleStar(item) }),
    el('button', { type: 'button', className: 'name', textContent: item.name, onclick: () => { pending.unshift({ name: item.name, item }); askCategory(); } }),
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
}

const chosenFixed = () => data.fixed.filter((n) => !find(n) && !off.has(n));

function renderFixed() {
  $('fixedRows').replaceChildren(...data.fixed.map((name) => {
    const have = Boolean(find(name));
    const on = !have && !off.has(name);
    return el('button', {
      type: 'button', className: 'fixedRow', disabled: have,
      onclick: () => { if (off.has(name)) off.delete(name); else off.add(name); renderFixed(); },
    },
    el('span', { className: 'box' + (have ? ' have' : on ? ' on' : ''), textContent: on || have ? '✓' : '' }),
    el('span', { className: 'label', textContent: name }),
    el('small', { textContent: have ? 'כבר ברשימה' : '' }));
  }));
  $('fixedHint').textContent = data.fixed.length
    ? 'תוריד את הסימון ממה שכבר יש בבית'
    : 'הרשימה הקבועה ריקה. לחיצה על ★ ליד מוצר מוסיפה אותו אליה.';
  $('addFixed').textContent = `הוסף ${chosenFixed().length} מוצרים`;
  $('addFixed').disabled = !chosenFixed().length;
}

async function mic() {
  if (busy) return;
  if (recorder) return finishRecording();
  if (store.demo) return toast('במצב הדגמה הקול לא פעיל');
  busy = true;
  try {
    recorder = await startRecording(finishRecording);
    setMic(true);
    toast('מקשיב... לחץ שוב לסיום');
    clearTimeout(toastTimer);
  } catch {
    toast('אין גישה למיקרופון');
  } finally {
    busy = false;
  }
}

function setMic(on) {
  document.querySelectorAll('.mic').forEach((b) => b.classList.toggle('on', on));
}

async function finishRecording() {
  if (!recorder) return;
  const current = recorder;
  recorder = null;
  busy = true;
  setMic(false);
  toast('מפענח...');
  clearTimeout(toastTimer);
  const heardIn = mode;
  try {
    const blob = await current.stop();
    const known = [...new Set(CATALOG.concat(data.fixed, data.items.map((i) => i.name)))];
    const names = await store.listen(blob, buildPrompt(heardIn, known, data.items.map((i) => i.name)));
    if (heardIn === 'shop') {
      // Only products that are really on the list can be removed.
      const taken = [...new Set(names.map(find).filter(Boolean))];
      if (taken.length) removeItems(taken, 'בעגלה: ' + taken.map((i) => i.name).join(', '));
      else toast('לא זיהיתי מוצר מהרשימה');
    } else if (names.length) {
      toast('');
      addNames(names);
    } else {
      toast('לא זיהיתי מוצרים');
    }
  } catch (error) {
    console.error(error);
    toast(navigator.onLine ? 'הקול לא הצליח, אפשר להקליד' : 'אין קליטה, אפשר להקליד');
  } finally {
    busy = false;
  }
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
    addNames(names);
  };
  document.querySelectorAll('.mic').forEach((b) => { b.onclick = mic; });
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
    if (state === 'out') return screen('out');
    store.subscribe(
      (next) => { data = next; screen('app'); render(); },
      (code) => screen(code === 'permission-denied' ? 'denied' : 'error', email),
    );
  });
  if ('serviceWorker' in navigator && !LOCAL) navigator.serviceWorker.register('sw.js');
}

start();
