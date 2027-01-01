// The owner's private page: card codes and the balance left on each one.
// The codes and the link to the cards' site live only in the database, never in this code.
const START = 250; // the balance of a newly added code

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const money = (n) => `${n.toLocaleString('he-IL', { maximumFractionDigits: 2 })} ₪`;

// 150234356-7205: the dash is put in while typing.
const format = (typed) => {
  const digits = typed.replace(/\D/g, '').slice(0, 13);
  return digits.length > 9 ? `${digits.slice(0, 9)}-${digits.slice(9)}` : digits;
};

const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';

export function codesPage(getStore, toast) {
  let codes = [];
  let link = '';
  let stop = () => {};
  let loaded = false; // nothing is written before the saved list arrived
  let shown = new Set(); // the codes uncovered with the eye; all are covered again on leaving

  const save = (next) => {
    codes = next;
    getStore().saveCodes(next);
    render();
  };

  // A code just added wears a green frame for ten seconds, and is scrolled into sight.
  let added = '';
  let addedTimer;
  function mark(code) {
    clearTimeout(addedTimer);
    added = code;
    addedTimer = setTimeout(() => {
      added = '';
      document.querySelector('.codeRow.new')?.classList.remove('new'); // no redraw: a box may be open
    }, 10000);
  }

  function remove(code) {
    const before = codes;
    const number = codes.map((c) => c.code).sort((a, b) => a.localeCompare(b)).indexOf(code) + 1; // as on its row
    save(codes.filter((c) => c.code !== code));
    toast(`קוד מספר ${number} נמחק`, () => save(before)); // the code itself stays covered
  }

  const total = () => { $('codeTotal').textContent = money(codes.reduce((all, c) => all + c.sum, 0)); };

  // The balance is an open box. The rows are not redrawn here, so the next box pressed stays open.
  function sumField(entry) {
    const input = el('input', { className: 'sum', type: 'number', inputMode: 'decimal', min: '0', step: 'any', value: entry.sum, enterKeyHint: 'done' });
    input.ariaLabel = `יתרה של ${entry.code}`;
    input.onfocus = () => input.select();
    input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); };
    input.onchange = () => {
      const sum = input.value === '' ? NaN : Math.round(Number(input.value) * 100) / 100;
      const now = codes.find((c) => c.code === entry.code);
      if (!(sum >= 0)) { input.value = now.sum; return; }
      codes = codes.map((c) => (c === now ? { ...c, sum } : c));
      getStore().saveCodes(codes);
      total();
    };
    return el('label', { className: 'sumBox' }, input);
  }

  // A code is covered until its eye is pressed.
  function codeCells(code) {
    const text = el('span', { className: 'code', dir: 'ltr' });
    const eye = el('button', { type: 'button', innerHTML: EYE });
    const paint = () => {
      const open = shown.has(code);
      text.textContent = open ? code : '•••••••••-••••';
      text.classList.toggle('covered', !open);
      eye.className = open ? 'eye on' : 'eye';
      eye.ariaLabel = open ? 'הסתרת הקוד' : 'הצגת הקוד';
    };
    eye.onclick = () => { if (!shown.delete(code)) shown.add(code); paint(); };
    text.onclick = eye.onclick; // pressing the code itself does the same
    paint();
    return [text, eye];
  }

  function render() {
    $('codeRows').replaceChildren(...[...codes].sort((a, b) => a.code.localeCompare(b.code)).map((c, i) => {
      return el('div', { className: c.code === added ? 'codeRow new' : 'codeRow' },
        el('span', { className: 'num', dir: 'ltr', textContent: `${i + 1}.` }),
        ...codeCells(c.code),
        sumField(c),
        el('button', { type: 'button', className: 'x', textContent: '✕', ariaLabel: `מחיקת קוד מספר ${i + 1}`, onclick: () => remove(c.code) }));
    }));
    if (!codes.length) $('codeRows').replaceChildren(el('p', { className: 'empty', textContent: loaded ? 'אין עדיין קודים' : 'טוען...' }));
    total();
    $('codeLink').hidden = !link;
    if (link && $('codeLink').href !== link) {
      $('codeLink').href = link;
    }
  }

  function close() {
    stop();
    stop = () => {};
    codes = [];
    link = '';
    loaded = false;
    shown = new Set();
    added = '';
    $('codes').hidden = true;
  }

  $('openCodes').onclick = () => {
    toast('');
    $('codes').hidden = false;
    render();
    stop = getStore().watchCodes((data) => {
      codes = data.codes || [];
      link = String(data.link || '').startsWith('https://') ? data.link : '';
      loaded = true;
      render();
    }, () => $('codeRows').replaceChildren(el('p', { className: 'empty', textContent: 'אין כרגע גישה לקודים' })));
  };
  $('closeCodes').onclick = () => { toast(''); close(); };
  $('codeText').oninput = () => { $('codeText').value = format($('codeText').value); };
  $('codeForm').onsubmit = (e) => {
    e.preventDefault();
    const code = format($('codeText').value);
    if (!loaded) return;
    if (code.length !== 14) return toast('קוד הוא 13 ספרות');
    if (codes.some((c) => c.code === code)) return toast('הקוד כבר ברשימה');
    $('codeText').value = '';
    mark(code);
    save(codes.concat({ code, sum: START }));
    document.querySelector('.codeRow.new')?.scrollIntoView({ block: 'nearest' });
  };
  return { close };
}
