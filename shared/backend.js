// Data layer. Same functions whether running on Firebase or in demo mode.
(function () {
  const ROLE = document.body.dataset.role;
  const BASE = new URL('../shared/', location.href).href;
  const idFor = serial => encodeURIComponent(serial).replace(/\./g, '%2E');
  const demo = !(window.FIREBASE_CONFIG && FIREBASE_CONFIG.apiKey);

  window.loadScript = src => new Promise((ok, bad) => {
    const s = document.createElement('script');
    s.src = BASE + src; s.onload = ok;
    s.onerror = () => bad(new Error('Could not load ' + src));
    document.head.append(s);
  });

  function demoBackend() {
    const KEY = 'printer-demo';
    const read = () => {
      const empty = { printers: {}, reports: {}, activity: {}, settings: {} };
      try { return Object.assign(empty, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { return empty; }
    };
    let cbs = null, authCb = null;
    const push = () => {
      if (!cbs) return;
      const d = read();
      const list = o => Object.entries(o).map(([id, v]) => ({ ...v, id })).sort((a, b) => b.at - a.at);
      cbs.printers(Object.values(d.printers), true, false);
      cbs.reports(list(d.reports)); cbs.activity(list(d.activity).slice(0, 100)); cbs.settings(d.settings);
    };
    const change = fn => { const d = read(); fn(d); localStorage.setItem(KEY, JSON.stringify(d)); push(); };
    const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    addEventListener('storage', e => { if (e.key === KEY) push(); });
    const flag = 'demo-in-' + ROLE;
    return {
      demo: true,
      async init(cb) { authCb = cb; cb(localStorage.getItem(flag) === '1'); },
      async signIn() { localStorage.setItem(flag, '1'); authCb(true); },
      async signOut() { cbs = null; localStorage.removeItem(flag); authCb(false); },
      listen(c) { cbs = c; push(); },
      async write(ops) {
        change(d => ops.forEach(o => {
          if (o.set) d.printers[idFor(o.set.serial)] = o.set;
          if (o.patch) Object.assign(d.printers[idFor(o.serial)], o.patch);
          if (o.erase) delete d.printers[idFor(o.erase)];
          if (o.log) d.activity[rid()] = o.log;
          if (o.report) d.reports[rid()] = o.report;
          if (o.eraseReport) delete d.reports[o.eraseReport];
          if (o.settings) d.settings = o.settings;
        }));
      }
    };
  }

  function fireBackend() {
    let auth, db, stops = [];
    return {
      demo: false,
      async init(cb) {
        await loadScript('vendor/firebase-app-compat.js');
        await Promise.all([loadScript('vendor/firebase-auth-compat.js'), loadScript('vendor/firebase-firestore-compat.js')]);
        // A separate name per app keeps Team and Admin sign-ins apart on one phone.
        const app = firebase.initializeApp(FIREBASE_CONFIG, ROLE);
        auth = app.auth(); db = app.firestore();
        if (window.TEST_HOOK) TEST_HOOK(auth, db);
        await db.enablePersistence({ synchronizeTabs: true }).catch(() => {});
        auth.onAuthStateChanged(u => cb(!!u));
      },
      async signIn(code) {
        try { await auth.signInWithEmailAndPassword(ACCOUNTS[ROLE], code); }
        catch (e) {
          const c = e.code || '';
          if (/wrong-password|invalid-credential|invalid-login|user-not-found/.test(c)) throw new Error('That code didn\u2019t work. Check it and try again.');
          if (/network/.test(c)) throw new Error('No connection. Get online and try again.');
          if (/too-many/.test(c)) throw new Error('Too many tries. Wait a few minutes, then try again.');
          throw new Error('Sign-in failed (' + (c || e.message) + ').');
        }
      },
      async signOut() { stops.forEach(f => f()); stops = []; await auth.signOut(); },
      listen(c) {
        stops.forEach(f => f());
        const bad = e => c.error(e);
        const rows = s => s.docs.map(d => ({ ...d.data(), id: d.id }));
        stops = [
          db.collection('printers').onSnapshot({ includeMetadataChanges: true }, s =>
            c.printers(s.docs.map(d => d.data()), !(s.metadata.fromCache && s.empty), s.metadata.fromCache), bad),
          db.collection('reports').orderBy('at', 'desc').limit(30).onSnapshot(s => c.reports(rows(s)), bad),
          db.collection('activity').orderBy('at', 'desc').limit(100).onSnapshot(s => c.activity(rows(s)), bad),
          db.collection('settings').doc('scan').onSnapshot(s => c.settings(s.data() || {}), bad)
        ];
      },
      // Resolves once the server has it. While offline it waits, but the
      // change already shows on this phone and is sent when back online.
      async write(ops) {
        const jobs = [];
        for (let i = 0; i < ops.length; i += 200) {
          const b = db.batch();
          for (const o of ops.slice(i, i + 200)) {
            if (o.set) b.set(db.collection('printers').doc(idFor(o.set.serial)), o.set);
            if (o.patch) b.update(db.collection('printers').doc(idFor(o.serial)), o.patch);
            if (o.erase) b.delete(db.collection('printers').doc(idFor(o.erase)));
            if (o.log) b.set(db.collection('activity').doc(), o.log);
            if (o.report) b.set(db.collection('reports').doc(), o.report);
            if (o.eraseReport) b.delete(db.collection('reports').doc(o.eraseReport));
            if (o.settings) b.set(db.collection('settings').doc('scan'), o.settings);
          }
          jobs.push(b.commit());
        }
        await Promise.all(jobs);
      }
    };
  }
  window.backend = demo ? demoBackend() : fireBackend();
})();
