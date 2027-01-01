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

export function codesPage(getStore, toast) {
  let codes = [];
  let link = '';
  let stop = () => {};
  let loaded = false; // nothing is written before the saved list arrived

  const save = (next) => {
    codes = next;
    getStore().saveCodes(next);
    render();
  };

  function remove(code) {
    const before = codes;
    save(codes.filter((c) => c.code !== code));
    toast(`הקוד ${code} נמחק`, () => save(before));
  }

  // Pressing a balance turns it into a box; leaving the box or "done" keeps the new sum.
  function edit(entry, button) {
    const input = el('input', { className: 'sumInput', type: 'number', inputMode: 'decimal', min: '0', step: 'any', value: entry.sum });
    input.ariaLabel = 'יתרה';
    const form = el('form', {}, input);
    let done = false;
    const keep = () => {
      if (done) return;
      done = true;
      const sum = input.value === '' ? NaN : Number(input.value);
      if (sum >= 0) save(codes.map((c) => (c.code === entry.code ? { ...c, sum: Math.round(sum * 100) / 100 } : c)));
      else render();
    };
    form.onsubmit = (e) => { e.preventDefault(); keep(); };
    input.onblur = keep;
    button.replaceWith(form);
    input.focus();
    input.select();
  }

  function render() {
    $('codeRows').replaceChildren(...codes.map((c) => {
      const sum = el('button', { type: 'button', className: 'sum', textContent: money(c.sum) });
      sum.onclick = () => edit(c, sum);
      return el('div', { className: 'codeRow' },
        el('span', { className: 'code', dir: 'ltr', textContent: c.code }),
        sum,
        el('button', { type: 'button', className: 'x', textContent: '✕', ariaLabel: `מחיקת ${c.code}`, onclick: () => remove(c.code) }));
    }));
    if (!codes.length) $('codeRows').replaceChildren(el('p', { className: 'empty', textContent: loaded ? 'אין עדיין קודים' : 'טוען...' }));
    $('codeTotal').textContent = money(codes.reduce((all, c) => all + c.sum, 0));
    $('codeLink').hidden = !link;
    if (link && $('codeLink').href !== link) {
      $('codeLink').href = link;
      $('codeIcon').src = new URL('/favicon.ico', link).href;
    }
  }

  function close() {
    stop();
    stop = () => {};
    codes = [];
    link = '';
    loaded = false;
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
    save(codes.concat({ code, sum: START }));
  };
  return { close };
}
