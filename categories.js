// Categories in walking order, the product catalog, and automatic Hebrew categorization.
export const CATS = [
  ['veg', '🍎', 'ירקות ופירות', 'עגבניה,עגבניות שרי,בצל,תפוח,בננה,מלפפון,גזר,תפוח אדמה,תפוא,בטטה,פלפל,חסה,לימון,אבוקדו,שום,קישוא,חציל,כרוב,תפוז,אבטיח,ענבים,פטריות,פירות,אוכמניות,תרד,קולורבי,סלק,פטרוזיליה,כוסברה,בצל ירוק'],
  ['fridge', '🧀', 'מקרר', 'חלב,ביצים,יוגורט,קוטג,גבינה,גבינה לבנה,חמאה,שמנת,חומוס,טחינה מוכנה,פסטרמה,מילקי,משקה קפה,פיוז טי,גבינה מותכת,קולה,קולה זירו,גבינת מוצרלה,נקניקיות,מעדנים,מיץ תפוזים'],
  ['meat', '🥩', 'בשרים', 'עוף,חזה עוף,בשר,בשר טחון,שניצל,כרעיים,אנטריקוט,דג,סלמון,הודו,שוקיים,כבד,לבבות,סטייק'],
  ['frozen', '🧊', 'מקפיא', 'גלידה,גלידות,בורקס,פיצה,מלווח,גחנון,אדממה,שניצל עוף,שניצל תירס,ציפס קפוא,בזיליקום קפוא,פטרוזילה קפואה,שעועית קפואה,אפונה קפואה'],
  ['home', '🏠', 'שונות לבית', 'סבון,סבון כלים,נייר טואלט,מגבונים,שמפו,משחת שיניים,אבקת כביסה,שקיות זבל,חיתולים,מגבות נייר,סיליט באנג,שקיות סנדוויצים,סקוץ,כוסות אספרסו,כוסות קפה,כוסות מים,נייר סופג,נייר טישו,טבליות כביסה,מרכך כביסה,נייר אפייה,נייר כסף,סבון ידיים'],
  ['dry', '🌾', 'מזון יבש', 'אורז,פסטה,קמח,סוכר,מלח,שמן,שמן זית,תה,קורנפלקס,עוגיות,קרקרים,במבה,שוקולד,מים,טונה,עדשים,רוטב,רוטב עגבניות,רסק עגבניות,M&M,טוסטונים,צילי מתוק,ביסלי,במבה נוגט,רוטב לפסטה,ערמונים,שיבולת שועל,אגוז מוסקט,קרמבו,זיתים,פתיתים,קטשופ'],
  ['deli', '🥖', 'מעדניה ומאפים', 'לחם,לחמניה,פיתה,נקניק,גבינה צהובה'],
];

export const CATALOG = CATS.flatMap((c) => c[3].split(','));

const FINALS = { 'ם': 'מ', 'ן': 'נ', 'ך': 'כ', 'ף': 'פ', 'ץ': 'צ' };
const stem = (word) => {
  const s = word.replace(/[םןךףץ]/g, (c) => FINALS[c]).replace(/יי/g, 'י');
  return s.length > 2 ? s.replace(/(ות|ימ|ה)$/, '') : s;
};
// Same key for singular/plural and for spelling with or without quote marks. "/" is not allowed in a document id.
export const norm = (name) =>
  name.replace(/['"׳״’]/g, '').replace(/\//g, ' ').trim().replace(/\s+/g, ' ').split(' ').map(stem).join(' ');

const DICT = {};
CATS.forEach((c) => c[3].split(',').forEach((n) => { DICT[norm(n)] = c[0]; }));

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
export function suggest(name, extra = []) {
  const key = norm(name);
  if (key.length < 3) return null;
  return CATALOG.concat(extra).find((n) => oneSlip(key, norm(n))) || null;
}

export function guess(name, learned = {}) {
  const key = norm(name);
  if (Object.hasOwn(learned, key)) return learned[key];
  if (Object.hasOwn(DICT, key)) return DICT[key];
  if (/קפוא/.test(name)) return 'frozen';
  if (/מעדני/.test(name)) return 'deli';
  if (/(^| )(רוטב|רסק|שימורי|מיץ|אבקת מרק)( |$)/.test(name)) return 'dry';
  // "גבינת פטה": the first word says what it is, in its joined form (ת instead of ה).
  const head = /^(\S+)ת\s+\S/.exec(name.trim());
  const base = head && norm(head[1] + 'ה');
  if (base && Object.hasOwn(DICT, base) && !Object.hasOwn(DICT, norm(head[1] + 'ת'))) return DICT[base];
  const hay = ' ' + key + ' ';
  const hit = Object.keys(DICT)
    .filter((d) => hay.includes(' ' + d + ' '))
    .sort((a, b) => b.length - a.length)[0];
  return hit ? DICT[hit] : null;
}
