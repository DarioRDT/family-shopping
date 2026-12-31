// The categories. The products themselves are NOT kept in the code: there is one product list,
// in the family's database, and the app alone changes it (catalog: key -> { name, cat }).
export const CATS = [
  ['veg', '🍎', 'ירקות ופירות'],
  ['fridge', '🧀', 'מקרר'],
  ['meat', '🥩', 'בשרים'],
  ['frozen', '🧊', 'מקפיא'],
  ['home', '🏠', 'שונות לבית'],
  ['dry', '🌾', 'מזון יבש'],
  ['deli', '🥖', 'מעדניה ומאפים'],
];

const FINALS = { 'ם': 'מ', 'ן': 'נ', 'ך': 'כ', 'ף': 'פ', 'ץ': 'צ' };
const stem = (word) => {
  const s = word.replace(/[םןךףץ]/g, (c) => FINALS[c]).replace(/יי/g, 'י');
  return s.length > 2 ? s.replace(/(ות|ימ|ה)$/, '') : s;
};
// Same key for singular/plural and for spelling with or without quote marks. "/" is not allowed in a document id.
export const norm = (name) =>
  name.replace(/['"׳״’]/g, '').replace(/\//g, ' ').trim().replace(/\s+/g, ' ').split(' ').map(stem).join(' ');

// True when the keys differ by one typing mistake: a missing, extra, wrong or swapped letter.
function oneSlip(a, b) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
  return a.slice(i + 1) === b.slice(i + 1)
    || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

// The known product the user probably meant, or null.
export function suggest(name, names = []) {
  const key = norm(name);
  if (key.length < 3) return null;
  return names.find((n) => oneSlip(key, norm(n))) || null;
}

// The category of a typed name, judged by the products already on the family's list.
export function guess(name, catalog = {}) {
  const key = norm(name);
  const has = (k) => Object.hasOwn(catalog, k);
  if (has(key)) return catalog[key].cat;
  if (/קפוא/.test(name)) return 'frozen';
  if (/מעדני/.test(name)) return 'deli';
  if (/(^| )(רוטב|רסק|שימורי|מיץ|אבקת מרק)( |$)/.test(name)) return 'dry';
  // "גבינת פטה": the first word says what it is, in its joined form (ת instead of ה).
  const head = /^(\S+)ת\s+\S/.exec(name.trim());
  const base = head && norm(head[1] + 'ה');
  if (base && has(base) && !has(norm(head[1] + 'ת'))) return catalog[base].cat;
  const hay = ' ' + key + ' ';
  const hit = Object.keys(catalog)
    .filter((k) => hay.includes(' ' + k + ' '))
    .sort((a, b) => b.length - a.length)[0];
  return hit ? catalog[hit].cat : null;
}
