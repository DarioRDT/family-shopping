// Two interchangeable stores: Firestore (shared by the family) and a local demo store (this browser only).
import { firebaseConfig, recaptchaSiteKey } from './firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';
const empty = () => ({ items: [], fixed: [], catalog: {}, photos: {} });
const products = (items) => Object.fromEntries(items.map((i) => [i.key, { name: i.name, cat: i.cat }]));

// One log line: who did what, and when. Changing the category of a listed product is not logged.
const entry = (who, action, names) => ({ at: Date.now(), who, action, names });
const fresh = (list, items) => items.filter((i) => !list.some((x) => x.key === i.key)).map((i) => i.name);
const gone = (list, keys) => list.filter((i) => keys.includes(i.key)).map((i) => i.name);

const WEEK = 7 * 24 * 60 * 60 * 1000; // the log keeps one week
const lastWeek = (log) => (log || []).filter((e) => e.at >= Date.now() - WEEK);

export function demoStore() {
  const KEY = 'family-shopping-demo';
  let state = { ...empty(), ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  let listener = () => {};
  const commit = (next) => {
    state = next;
    localStorage.setItem(KEY, JSON.stringify(state));
    listener(state);
  };
  const logged = (action, names) => (names.length ? [entry('הדגמה', action, names), ...lastWeek(state.log)] : state.log);
  return {
    demo: true,
    async isOwner() { return !new URLSearchParams(location.search).has('member'); },
    watchLog(cb) { cb(lastWeek(state.log)); return () => {}; },
    onAuth(cb) { cb('in'); },
    subscribe(cb) { listener = cb; cb(state); },
    putItems(items) {
      const keys = new Set(items.map((i) => i.key));
      const log = logged('add', fresh(state.items, items));
      commit({ ...state, log, catalog: { ...state.catalog, ...products(items) }, items: state.items.filter((i) => !keys.has(i.key)).concat(items) });
    },
    deleteItems(keys) {
      const log = logged('remove', gone(state.items, keys));
      commit({ ...state, log, items: state.items.filter((i) => !keys.includes(i.key)) });
    },
    dropProduct(key) {
      const { [key]: gone, ...catalog } = state.catalog;
      commit({ ...state, catalog });
    },
    setFixed(fixed) { commit({ ...state, fixed }); },
    watchCodes(cb) { cb({ codes: state.codes, link: 'https://example.com/' }); return () => {}; },
    saveCodes(codes) { commit({ ...state, codes }); },
    setPhoto(key, url) {
      const { [key]: old, ...photos } = state.photos;
      commit({ ...state, photos: url ? { ...photos, [key]: url } : photos });
    },
    async listen() { throw new Error('demo'); },
    signIn() {},
    signOut() {},
  };
}

export async function firebaseStore() {
  const [{ initializeApp }, auth, db] = await Promise.all([
    import(SDK + 'firebase-app.js'),
    import(SDK + 'firebase-auth.js'),
    import(SDK + 'firebase-firestore.js'),
  ]);
  const app = initializeApp(firebaseConfig);
  if (recaptchaSiteKey) {
    const check = await import(SDK + 'firebase-app-check.js');
    check.initializeAppCheck(app, {
      provider: new check.ReCaptchaEnterpriseProvider(recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  }
  const session = auth.getAuth(app);
  const store = db.initializeFirestore(app, { localCache: db.persistentLocalCache() });
  const root = db.doc(store, 'lists', 'main');
  const itemRef = (key) => db.doc(store, 'lists', 'main', 'items', key);
  const report = (e) => console.error(e);
  let stop = [];
  let shown = []; // the items now on the list, to know what really changed
  const writeLog = (action, names) => {
    if (!names.length) return;
    const user = session.currentUser;
    const who = user.displayName || user.email.split('@')[0];
    db.setDoc(db.doc(db.collection(root, 'log')), entry(who, action, names)).catch(report);
  };

  // Erases log lines older than a week. The products on the list are never touched here.
  const pruneLog = () => db.getDocs(db.query(db.collection(root, 'log'), db.where('at', '<', Date.now() - WEEK), db.limit(400)))
    .then((old) => {
      const batch = db.writeBatch(store);
      old.forEach((d) => batch.delete(d.ref));
      return batch.commit();
    }).catch(report);

  return {
    demo: false,
    // The owner is whoever has owner: true on their own entry in "allowed" (set in the Firebase console).
    async isOwner(email) {
      try {
        const mine = await db.getDoc(db.doc(store, 'allowed', email));
        return mine.data()?.owner === true;
      } catch (e) {
        report(e);
        return false;
      }
    },
    onAuth(cb) {
      auth.onAuthStateChanged(session, (user) => cb(user ? 'in' : 'out', user && user.email));
    },
    // onError receives 'permission-denied' for an account that is not on the family list.
    subscribe(cb, onError) {
      stop.forEach((f) => f());
      const state = empty();
      let gotItems = false;
      pruneLog();
      const failed = (e) => onError(e.code);
      stop = [
        db.onSnapshot(db.collection(root, 'items'), (snap) => {
          state.items = snap.docs.map((d) => ({ key: d.id, ...d.data() }));
          gotItems = true;
          shown = state.items;
          cb(state);
        }, failed),
        db.onSnapshot(root, (snap) => {
          const data = snap.data() || {};
          state.fixed = data.fixed || [];
          state.catalog = data.catalog || {};
          if (gotItems) cb(state);
        }, failed),
        // Product pictures, one small document each, under the product's key.
        db.onSnapshot(db.collection(root, 'photos'), (snap) => {
          state.photos = Object.fromEntries(snap.docs.map((d) => [d.id, d.data().url]));
          if (gotItems) cb(state);
        }, report),
      ];
    },
    // Writes are not awaited: the local cache updates the screen at once, also without reception.
    // The last week of the log, updated live until the returned function is called.
    watchLog(cb, onError) {
      const log = db.collection(root, 'log');
      const since = Date.now() - WEEK;
      const newest = db.query(log, db.where('at', '>=', since), db.orderBy('at', 'desc'));
      return db.onSnapshot(newest, (snap) => cb(snap.docs.map((d) => d.data())), onError);
    },
    putItems(items) {
      writeLog('add', fresh(shown, items));
      const batch = db.writeBatch(store);
      items.forEach(({ key, ...data }) => batch.set(itemRef(key), data));
      batch.set(root, { catalog: products(items) }, { merge: true });
      batch.commit().catch(report);
    },
    deleteItems(keys) {
      writeLog('remove', gone(shown, keys));
      const batch = db.writeBatch(store);
      keys.forEach((key) => batch.delete(itemRef(key)));
      batch.commit().catch(report);
    },
    dropProduct(key) { db.updateDoc(root, new db.FieldPath('catalog', key), db.deleteField()).catch(report); },
    setFixed(fixed) { db.setDoc(root, { fixed }, { merge: true }).catch(report); },
    // The owner's card codes, in a document of their own that no one else can read.
    watchCodes(cb, onError) {
      return db.onSnapshot(db.doc(store, 'private', session.currentUser.email), (snap) => cb(snap.data() || {}), onError);
    },
    saveCodes(codes) {
      db.setDoc(db.doc(store, 'private', session.currentUser.email), { codes }, { merge: true }).catch(report);
    },
    setPhoto(key, url) {
      const ref = db.doc(store, 'lists', 'main', 'photos', key);
      (url ? db.setDoc(ref, { url }) : db.deleteDoc(ref)).catch(report);
    },
    async listen(blob, prompt) {
      const { askGemini } = await import('./voice.js');
      return askGemini(app, SDK, blob, prompt);
    },
    signIn() { return auth.signInWithPopup(session, new auth.GoogleAuthProvider()); },
    signOut() { return auth.signOut(session); },
  };
}
