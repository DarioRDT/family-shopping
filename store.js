// Two interchangeable stores: Firestore (shared by the family) and a local demo store (this browser only).
import { firebaseConfig, recaptchaSiteKey } from './firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';
const empty = () => ({ items: [], fixed: [], learned: {} });

export function demoStore() {
  const KEY = 'family-shopping-demo';
  let state = { ...empty(), ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  let listener = () => {};
  const commit = (next) => {
    state = next;
    localStorage.setItem(KEY, JSON.stringify(state));
    listener(state);
  };
  return {
    demo: true,
    onAuth(cb) { cb('in'); },
    subscribe(cb) { listener = cb; cb(state); },
    putItems(items) {
      const keys = new Set(items.map((i) => i.key));
      commit({ ...state, items: state.items.filter((i) => !keys.has(i.key)).concat(items) });
    },
    deleteItems(keys) { commit({ ...state, items: state.items.filter((i) => !keys.includes(i.key)) }); },
    setFixed(fixed) { commit({ ...state, fixed }); },
    learn(key, cat) { commit({ ...state, learned: { ...state.learned, [key]: cat } }); },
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

  return {
    demo: false,
    onAuth(cb) {
      auth.onAuthStateChanged(session, (user) => cb(user ? 'in' : 'out', user && user.email));
    },
    // onError receives 'permission-denied' for an account that is not on the family list.
    subscribe(cb, onError) {
      stop.forEach((f) => f());
      const state = empty();
      let gotItems = false;
      const failed = (e) => onError(e.code);
      stop = [
        db.onSnapshot(db.collection(root, 'items'), (snap) => {
          state.items = snap.docs.map((d) => ({ key: d.id, ...d.data() }));
          gotItems = true;
          cb(state);
        }, failed),
        db.onSnapshot(root, (snap) => {
          const data = snap.data() || {};
          state.fixed = data.fixed || [];
          state.learned = data.learned || {};
          if (gotItems) cb(state);
        }, failed),
      ];
    },
    // Writes are not awaited: the local cache updates the screen at once, also without reception.
    putItems(items) {
      const batch = db.writeBatch(store);
      items.forEach(({ key, ...data }) => batch.set(itemRef(key), data));
      batch.commit().catch(report);
    },
    deleteItems(keys) {
      const batch = db.writeBatch(store);
      keys.forEach((key) => batch.delete(itemRef(key)));
      batch.commit().catch(report);
    },
    setFixed(fixed) { db.setDoc(root, { fixed }, { merge: true }).catch(report); },
    learn(key, cat) { db.setDoc(root, { learned: { [key]: cat } }, { merge: true }).catch(report); },
    async listen(blob, prompt) {
      const { askGemini } = await import('./voice.js');
      return askGemini(app, SDK, blob, prompt);
    },
    signIn() { return auth.signInWithPopup(session, new auth.GoogleAuthProvider()); },
    signOut() { return auth.signOut(session); },
  };
}
