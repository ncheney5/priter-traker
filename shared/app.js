(function () {
  const ROLE = document.body.dataset.role, ADMIN = ROLE === 'admin';
  const APP = ADMIN ? 'Printer Tracker Admin' : 'Printer Tracker';
  const $ = (s, el = document) => el.querySelector(s);
  const root = $('#root'), dlg = $('#sheet');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(ROLE + ':' + k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(ROLE + ':' + k, JSON.stringify(v)); } catch {} }
  };
  const when = ms => ms ? new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const n = (k, one, many) => `${k} ${k === 1 ? one : many || one + 's'}`;

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

  // ---------- Download page (shown in a browser tab) ----------
  const installed = navigator.standalone === true ||
    ['standalone', 'fullscreen', 'minimal-ui'].some(m => matchMedia(`(display-mode: ${m})`).matches);
  if (!installed) return downloadPage();

  function downloadPage() {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    let prompt = null, done = false;
    const draw = () => {
      root.innerHTML = `<main class="get">
        <img src="../shared/icons/${ROLE}-192.png" alt="" width="104" height="104">
        <h1>${APP}</h1>
        ${done ? `<p class="lead">Installed. Open <b>${ADMIN ? 'Printers Admin' : 'Printers'}</b> from your home screen or app list.</p>`
        : `<p class="lead">${ADMIN ? 'For leads: manage the printer master list and export it to Excel.' : 'Scan printers in, count them, and check them out.'}</p>
        ${ios ? `<ol><li>Tap the <b>Share</b> button in your browser.</li><li>Tap <b>Add to Home Screen</b>.</li><li>Tap <b>Add</b>, then open the app from your home screen.</li></ol>`
        : `<button class="btn yellow big" id="get">Download app</button>
           <div id="manual" hidden><p>Your browser didn\u2019t offer the download. In <b>Chrome</b>:</p>
           <ol><li>Tap the <b>\u22ee</b> menu at the top right.</li><li>Tap <b>Add to Home screen</b>, then <b>Install</b>.</li></ol>
           <p>Already installed? Open it from your home screen.</p></div>`}`}
      </main>`;
      const b = $('#get');
      if (b) b.onclick = async () => {
        if (!prompt) { $('#manual').hidden = false; return; }
        const p = prompt; prompt = null; p.prompt();
        await p.userChoice;
      };
    };
    addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; });
    addEventListener('appinstalled', () => { done = true; draw(); });
    draw();
  }

  // ---------- State ----------
  const S = { printers: new Map(), reports: [], activity: [], settings: {}, ready: false, offline: false,
    tab: 'list', filter: 'all', q: '', recent: [], batch: [], mode: 'out', count: store.get('count', null) };
  let me = store.get('name', ''), scanner = null;
  const active = () => [...S.printers.values()].filter(p => !p.removed).sort((a, b) => a.serial.localeCompare(b.serial));
  const get = s => { const p = S.printers.get(s); return p && !p.removed ? p : null; };

  // Serial format check. Default: 5 letters + 9 digits, like WMZKN224702938.
  const DEFAULT_EXAMPLES = ['WMZKN224702938'];
  const examples = () => S.settings.examples && S.settings.examples.length ? S.settings.examples : DEFAULT_EXAMPLES;
  const isSerial = code => examples().some(e => shapeOf(e) === shapeOf(code));

  // ---------- Small UI helpers ----------
  let toastT;
  function toast(msg, bad) {
    const t = $('#toast'); t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
    clearTimeout(toastT); toastT = setTimeout(() => { t.className = ''; }, bad ? 4000 : 2400);
  }
  // Bottom sheet. Resolves with the tapped button's value, or null if closed.
  function sheet(html, buttons = []) {
    return new Promise(done => {
      dlg.innerHTML = `<form method="dialog">${html}<div class="acts">${buttons.map(([v, label, cls = '']) =>
        `<button class="btn ${cls}" value="${v}" ${v === '' ? 'formnovalidate' : ''}>${label}</button>`).join('')}</div></form>`;
      dlg.returnValue = '';
      dlg.onclose = () => { const v = dlg.returnValue || null; const f = Object.fromEntries(new FormData($('form', dlg))); done(v && { v, ...f }); };
      dlg.onclick = e => { if (e.target === dlg) dlg.close(''); };
      // Enter should do the main action, not the first button (Cancel).
      $('form', dlg).onkeydown = e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); const b = dlg.querySelectorAll('.acts .btn')[1]; if (b) b.click(); } };
      dlg.showModal();
    });
  }
  const pills = p => `${p.status === 'broken' ? '<span class="pill broken">Broken</span>' : '<span class="pill good">Good</span>'}${p.outTo ? `<span class="pill out">${esc(p.outTo)}</span>` : ''}`;
  const row = (p, extra = '') => `<div class="row"><div><b class="sn">${esc(p.serial)}</b><small>${p.outTo ? 'Out since ' + when(p.outAt) : 'Added ' + when(p.addedAt)}</small></div><div class="pills">${pills(p)}</div>${extra}</div>`;

  // ---------- Writes ----------
  function save(ops) {
    return backend.write(ops).catch(e => {
      console.error(e);
      toast(/permission/.test(e.code || '') ? 'Not saved: this sign-in isn\u2019t allowed to do that.' : 'Not saved: ' + (e.message || 'something went wrong') + '.', true);
      throw e;
    });
  }
  const send = ops => { save(ops).catch(() => {}); };
  const log = (type, serial, note = '') => ({ type, serial, note, who: me, at: Date.now() });
  const patch = (serial, changes, type, note) => ({ serial, patch: { ...changes, updatedBy: me, updatedAt: Date.now() }, log: log(type, serial, note) });
  function addPrinter(serial) {
    const t = Date.now();
    send([{ set: { serial, status: 'good', removed: false, outTo: '', outAt: 0, addedBy: me, addedAt: t, updatedBy: me, updatedAt: t }, log: log('Added', serial) }]);
  }
  const setStatus = (s, status) => send([patch(s, { status }, status === 'broken' ? 'Marked broken' : 'Marked good')]);
  const removePrinter = s => send([patch(s, { removed: true, outTo: '', outAt: 0 }, 'Removed')]);

  // ---------- Tabs ----------
  const ICON = {
    list: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    add: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 9v6M12 9v6M16 9v6"/>',
    count: '<path d="M9 5H6a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-3M9 3h6v4H9zM8.5 13.5l2.5 2.5 4.5-5"/>',
    out: '<path d="M4 9h13l-3.500-4M20 15H7l3.500 4"/>',
    admin: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.500-7 8-7s8 3 8 7"/>'
  };
  const TABS = [['list', 'Printers'], ['add', 'Scan in'], ['count', 'Count'], ['out', 'Check out'], ...(ADMIN ? [['admin', 'Admin']] : [])];

  function shell() {
    root.innerHTML = `<header><div><h1>${APP}</h1><span id="sync"></span></div><button id="who"></button></header>
      <main id="view"></main>
      <nav>${TABS.map(([id, label]) => `<button data-tab="${id}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[id]}</svg>${label}</button>`).join('')}</nav>`;
    $('nav').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) go(b.dataset.tab); };
    $('#who').onclick = account;
    go(S.tab);
  }
  function go(tab) {
    if (scanner) { scanner.stop(); scanner = null; }
    S.tab = tab;
    root.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-current', b.dataset.tab === tab ? 'page' : 'false'));
    $('#view').innerHTML = ''; $('#view').scrollTop = 0;
    VIEWS[tab].open($('#view')); refresh();
  }
  function refresh() {
    if (!$('#view')) return;
    $('#who').textContent = me;
    $('#sync').textContent = backend.demo ? 'Demo mode: saved on this phone only' : !S.ready ? 'Connecting\u2026' : S.offline ? 'Offline: changes will send later' : 'Shared and up to date';
    VIEWS[S.tab].draw();
  }
  function openScanner(el, onCode) {
    scanner = new Scanner($('.scanner', el), isSerial, code => {
      if (!S.ready) return toast('Still loading the master list. Try again in a moment.', true);
      onCode(code);
    });
    const f = $('.manual', el);
    if (f) f.onsubmit = e => {
      e.preventDefault();
      const code = cleanCode(f.code.value); if (!code) return;
      if (!isSerial(code)) return toast(`${code} doesn\u2019t match the serial format. Check it, or add the format under Admin.`, true);
      if (!S.ready) return toast('Still loading the master list. Try again in a moment.', true);
      f.reset(); f.code.blur(); onCode(code);
    };
  }
  const scanHtml = `<div class="scanner"></div>${ADMIN ? `<form class="manual"><input name="code" placeholder="Or type a serial number" aria-label="Serial number" autocomplete="off" autocapitalize="characters" spellcheck="false"><button class="btn small">Enter</button></form>` : ''}`;
  document.addEventListener('visibilitychange', () => {
    if (!scanner) return;
    if (document.hidden) scanner.stop(); else if (scanner.dead) scanner.start();
  });

  const VIEWS = {
    // ----- Master list -----
    list: {
      open(v) {
        v.innerHTML = `<div class="tools"><input type="search" id="q" placeholder="Search serial or name" aria-label="Search" autocomplete="off"><div class="chips" id="chips"></div></div><div id="dyn"></div>`;
        $('#q').value = S.q;
        $('#q').oninput = e => { S.q = e.target.value; this.draw(); };
        $('#chips').onclick = e => { const b = e.target.closest('button'); if (b) { S.filter = b.dataset.f; this.draw(); } };
        $('#dyn').onclick = e => { const b = e.target.closest('[data-sn]'); if (b) managePrinter(b.dataset.sn); };
      },
      draw() {
        const all = active(), F = { all: () => true, out: p => p.outTo, broken: p => p.status === 'broken' };
        $('#chips').innerHTML = [['all', 'All'], ['out', 'Checked out'], ['broken', 'Broken']].map(([f, l]) =>
          `<button data-f="${f}" aria-pressed="${S.filter === f}">${l} <b>${all.filter(F[f]).length}</b></button>`).join('');
        const q = S.q.trim().toUpperCase();
        const rows = all.filter(F[S.filter]).filter(p => !q || p.serial.includes(q) || (p.outTo || '').toUpperCase().includes(q));
        $('#dyn').innerHTML = !S.ready ? '<p class="empty">Loading the master list\u2026</p>'
          : !all.length ? '<p class="empty">No printers yet. Open <b>Scan in</b> to add the first one.</p>'
          : !rows.length ? '<p class="empty">No printers match.</p>'
          : `<div class="card">${rows.map(p => ADMIN ? row(p, `<button class="edit" data-sn="${esc(p.serial)}">Edit<span class="vh"> ${esc(p.serial)}</span></button>`) : row(p)).join('')}</div>`;
      }
    },

    // ----- Scan in -----
    add: {
      open(v) {
        v.innerHTML = scanHtml + '<div id="dyn"></div>';
        openScanner(v, code => {
          const p = get(code);
          if (p) { beep(false); return duplicate(p); }
          beep(true); addPrinter(code);
          S.recent = [code, ...S.recent.filter(c => c !== code)].slice(0, 30);
          toast(code + ' added'); this.draw();
        });
        $('#dyn').onclick = e => {
          const b = e.target.closest('[data-undo]'); if (!b) return;
          removePrinter(b.dataset.undo); S.recent = S.recent.filter(c => c !== b.dataset.undo); this.draw();
        };
      },
      draw() {
        const rec = S.recent.map(get).filter(Boolean);
        $('#dyn').innerHTML = `<h2>${n(active().length, 'printer')} on the master list</h2>` + (rec.length
          ? `<div class="card">${rec.map(p => row(p, `<button class="edit" data-undo="${esc(p.serial)}">Undo<span class="vh"> ${esc(p.serial)}</span></button>`)).join('')}</div>`
          : '<p class="empty">Point the camera at the barcode marked SN. New printers are added as Good.</p>');
      }
    },

    // ----- Count -----
    count: {
      open(v) {
        if (S.count) {
          v.innerHTML = scanHtml + '<div id="dyn"></div>';
          openScanner(v, code => {
            if (S.count.found.includes(code) || S.count.unknown.includes(code)) return toast(code + ' already counted');
            const p = get(code);
            (p ? S.count.found : S.count.unknown).push(code);
            store.set('count', S.count); beep(!!p);
            toast(p ? code + ' found' : code + ' isn\u2019t on the master list', !p); this.draw();
          });
        } else v.innerHTML = '<div id="dyn"></div>';
        $('#dyn').onclick = e => this.tap(e);
      },
      tally() {
        const all = active(), found = new Set(S.count.found), left = all.filter(p => !found.has(p.serial));
        return { expected: all.length, found: all.filter(p => found.has(p.serial)).map(p => p.serial),
          missing: left.filter(p => !p.outTo).map(p => p.serial),
          out: left.filter(p => p.outTo).map(p => ({ serial: p.serial, to: p.outTo })),
          unknown: S.count.unknown.filter(c => !get(c)) };
      },
      draw() {
        if (!S.count) {
          $('#dyn').innerHTML = `<div class="start"><p>Scan every printer you can find. The report lists which ones are missing.</p>
            <button class="btn yellow big" data-a="start">Start a count</button></div>
            ${S.reports.length ? `<h2>Past counts</h2><div class="card">${S.reports.map((r, i) => `<button class="row tap" data-r="${i}"><div><b>${when(r.at)}</b><small>${esc(r.by)}</small></div>
              <div class="pills">${r.missing.length ? `<span class="pill broken">${r.missing.length} missing</span>` : '<span class="pill good">None missing</span>'}</div></button>`).join('')}</div>` : ''}`;
          return;
        }
        const t = this.tally();
        $('#dyn').innerHTML = `<div class="tally"><div><b>${t.found.length}</b>found</div><div class="miss"><b>${t.missing.length}</b>still missing</div><div><b>${t.out.length}</b>checked out</div></div>
          <div class="two"><button class="btn" data-a="cancel">Cancel</button><button class="btn yellow" data-a="finish">Finish count</button></div>
          ${t.unknown.length ? `<h2>Not on the master list</h2>${serials(t.unknown)}` : ''}
          <h2>Still missing</h2>${t.missing.length ? serials(t.missing) : '<p class="empty">Everything is accounted for.</p>'}`;
      },
      async tap(e) {
        const r = e.target.closest('[data-r]'); if (r) return showReport(S.reports[+r.dataset.r]);
        const a = e.target.closest('[data-a]'); if (!a) return;
        if (a.dataset.a === 'start') {
          if (!active().length) return toast('Add printers to the master list first.', true);
          S.count = { found: [], unknown: [], startedAt: Date.now() }; store.set('count', S.count); return go('count');
        }
        if (a.dataset.a === 'cancel') {
          if (S.count.found.length && !await sheet('<h2>Cancel this count?</h2><p>The scans from this count will be cleared.</p>', [['', 'Keep counting'], ['yes', 'Cancel count', 'red']])) return;
          S.count = null; store.set('count', null); return go('count');
        }
        const report = { ...this.tally(), at: Date.now(), by: me };
        send([{ report, log: log('Finished a count', '', `${report.missing.length} missing`) }]);
        S.count = null; store.set('count', null); go('count'); showReport(report);
      }
    },

    // ----- Check out / return -----
    out: {
      open(v) {
        v.innerHTML = `<div class="seg"><button data-m="out">Check out</button><button data-m="in">Return</button></div>${scanHtml}<div id="dyn"></div>`;
        $('.seg').onclick = e => { const m = e.target.dataset.m; if (m && m !== S.mode) { S.mode = m; S.batch = []; this.draw(); } };
        openScanner(v, code => {
          const p = get(code);
          if (S.batch.includes(code)) return toast(code + ' already scanned');
          if (!p) { beep(false); return toast(code + ' isn\u2019t on the master list. Scan it in first.', true); }
          if (S.mode === 'in' && !p.outTo) { beep(false); return toast(code + ' isn\u2019t checked out.', true); }
          S.batch.unshift(code); beep(true); this.draw();
        });
        $('#dyn').onclick = e => this.tap(e);
      },
      draw() {
        const out = S.mode === 'out';
        root.querySelectorAll('.seg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === S.mode));
        S.batch = S.batch.filter(c => { const p = get(c); return p && (out || p.outTo); });
        $('#dyn').innerHTML = S.batch.length
          ? `<button class="btn yellow big" data-a="go">${out ? 'Check out' : 'Return'} ${n(S.batch.length, 'printer')}</button>
             ${out ? '<button class="btn big" data-a="slip">Print a slip only</button>' : ''}
             <div class="card">${S.batch.map(c => row(get(c), `<button class="edit" data-x="${esc(c)}">Remove<span class="vh"> ${esc(c)}</span></button>`)).join('')}</div>`
          : `<p class="empty">${out ? 'Scan each printer being taken, then check them all out together.' : 'Scan each printer coming back.'}</p>`;
      },
      async tap(e) {
        const x = e.target.closest('[data-x]');
        if (x) { S.batch = S.batch.filter(c => c !== x.dataset.x); return this.draw(); }
        const a = e.target.closest('[data-a]'); if (!a) return;
        const list = [...S.batch];
        if (a.dataset.a === 'slip') return slipSheet(list);
        if (S.mode === 'in') {
          send(list.map(c => patch(c, { outTo: '', outAt: 0 }, 'Returned', 'from ' + get(c).outTo)));
          S.batch = []; this.draw(); return toast(n(list.length, 'printer') + ' returned');
        }
        const ps = list.map(get), broken = ps.filter(p => p.status === 'broken').length, held = ps.filter(p => p.outTo);
        const r = await sheet(`<h2>Check out ${n(list.length, 'printer')}</h2>
          ${broken ? `<p class="warn">${n(broken, 'printer is', 'printers are')} marked broken.</p>` : ''}
          ${held.length ? `<p class="warn">Already out: ${held.map(p => `${esc(p.serial)} (${esc(p.outTo)})`).join(', ')}. Continuing moves ${held.length === 1 ? 'it' : 'them'} to the new person.</p>` : ''}
          <label>Who is taking ${list.length === 1 ? 'it' : 'them'}?<input name="to" required maxlength="40" value="${esc(me)}" autocomplete="off"></label>`,
          [['', 'Cancel'], ['yes', 'Check out', 'yellow'], ['print', 'Check out and print a slip', 'blue']]);
        const to = r && r.to.trim(); if (!to) return;
        const t = Date.now();
        send(list.filter(get).map(c => patch(c, { outTo: to, outAt: t }, 'Checked out', 'to ' + to)));
        S.batch = []; this.draw(); toast(`${n(list.length, 'printer')} checked out to ${to}`);
        if (r.v === 'print') slipSheet(list);
      }
    },

    // ----- Admin -----
    admin: {
      open(v) { v.innerHTML = '<div id="dyn"></div>'; $('#dyn').onclick = e => { const b = e.target.closest('[data-a]'); if (b) this[b.dataset.a](b); }; },
      draw() {
        const gone = [...S.printers.values()].filter(p => p.removed).sort((a, b) => b.updatedAt - a.updatedAt);
        $('#dyn').innerHTML = `<button class="btn yellow big" data-a="excel">Export master list to Excel</button>
          <button class="btn big" data-a="share">Share the Team app link</button>
          <h2>Serial number formats</h2><p class="note">Only barcodes shaped like these are accepted. Others on the label are ignored.</p>
          <div class="card">${examples().map((x, i) => `<div class="row"><b class="sn">${esc(x)}</b>${examples().length > 1 ? `<button class="edit" data-a="dropFormat" data-i="${i}">Remove<span class="vh"> ${esc(x)}</span></button>` : ''}</div>`).join('')}
          <button class="row tap link" data-a="addFormat">Add a format</button></div>
          <h2>Removed printers</h2>${gone.length ? `<div class="card">${gone.map(p => `<div class="row"><div><b class="sn">${esc(p.serial)}</b><small>${esc(p.updatedBy)}, ${when(p.updatedAt)}</small></div>
            <button class="edit" data-a="restore" data-sn="${esc(p.serial)}">Restore</button><button class="edit red" data-a="erase" data-sn="${esc(p.serial)}">Delete</button></div>`).join('')}</div>` : '<p class="empty">None.</p>'}
          <h2>Recent activity</h2>${S.activity.length ? `<div class="card">${S.activity.slice(0, 40).map(a => `<div class="row"><div><b>${esc(a.type)}</b>${a.serial ? ` <span class="sn">${esc(a.serial)}</span>` : ''}<small>${esc([a.note, 'by ' + a.who, when(a.at)].filter(Boolean).join(', '))}</small></div></div>`).join('')}</div>` : '<p class="empty">Nothing yet.</p>'}
          <h2>Delete everything</h2><button class="btn red big" data-a="wipe">Delete the entire master list</button>`;
      },
      async excel(b) {
        if (!S.ready) return toast('Still loading the master list.', true);
        b.disabled = true;
        try { await exportExcel({ printers: [...S.printers.values()], reports: S.reports }); toast('Excel file ready'); }
        catch (e) { toast('Export failed: ' + e.message, true); }
        b.disabled = false;
      },
      async share() {
        const url = new URL('../team/', location.href).href;
        try { if (navigator.share) return await navigator.share({ title: 'Printer Tracker', url }); } catch (e) { if (e.name === 'AbortError') return; }
        try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { sheet(`<h2>Team app link</h2><p class="sn">${esc(url)}</p>`, [['', 'Close']]); }
      },
      async addFormat() {
        const r = await sheet('<h2>Add a serial format</h2><p>Type one real serial number. Any barcode with the same pattern of letters and digits will be accepted.</p><label>Example serial<input name="ex" required minlength="4" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>', [['', 'Cancel'], ['yes', 'Add format', 'yellow']]);
        const ex = r && cleanCode(r.ex); if (!ex) return;
        if (isSerial(ex)) return toast('That format is already accepted.');
        send([{ settings: { ...S.settings, examples: [...examples(), ex] } }]);
      },
      dropFormat(b) { send([{ settings: { ...S.settings, examples: examples().filter((_, i) => i !== +b.dataset.i) } }]); },
      restore(b) { send([patch(b.dataset.sn, { removed: false }, 'Restored')]); },
      async erase(b) {
        const s = b.dataset.sn;
        if (await sheet(`<h2>Delete ${esc(s)} for good?</h2><p>This can\u2019t be undone.</p>`, [['', 'Cancel'], ['yes', 'Delete', 'red']])) send([{ erase: s, log: log('Deleted for good', s) }]);
      },
      async wipe() {
        const all = [...S.printers.keys()];
        if (!all.length) return toast('The list is already empty.');
        const r = await sheet(`<h2>Delete all ${n(all.length, 'printer')}?</h2><p>This clears the list for everyone and can\u2019t be undone. Export to Excel first if you want a copy.</p><label>Type DELETE to confirm<input name="ok" required pattern="[Dd][Ee][Ll][Ee][Tt][Ee]" autocomplete="off"></label>`, [['', 'Cancel'], ['yes', 'Delete everything', 'red']]);
        if (r) send([...all.map(s => ({ erase: s })), { log: log('Deleted the entire list', '', n(all.length, 'printer')) }]);
      }
    }
  };
  const serials = list => `<div class="card">${list.map(s => `<div class="row"><b class="sn">${esc(s)}</b></div>`).join('')}</div>`;

  // ---------- Sheets ----------
  async function duplicate(p) {
    const broken = p.status === 'broken';
    const r = await sheet(`<h2>Already on the list</h2><p><b class="sn">${esc(p.serial)}</b></p><p>${pills(p)}</p><p class="note">Added by ${esc(p.addedBy)}, ${when(p.addedAt)}</p>`,
      [['', 'Do nothing'], broken ? ['good', 'Mark as good again', 'blue'] : ['broken', 'Mark as broken', 'yellow'], ['remove', 'Remove from list', 'red']]);
    if (!r) return;
    if (r.v === 'remove') { removePrinter(p.serial); toast(p.serial + ' removed'); }
    else { setStatus(p.serial, r.v); toast(`${p.serial} marked ${r.v}`); }
  }
  async function managePrinter(s) {
    const p = get(s); if (!p) return;
    const r = await sheet(`<h2 class="sn">${esc(s)}</h2><p>${pills(p)}</p><p class="note">Added by ${esc(p.addedBy)}, ${when(p.addedAt)}<br>Last change by ${esc(p.updatedBy)}, ${when(p.updatedAt)}</p>`,
      [['', 'Close'], p.status === 'broken' ? ['good', 'Mark as good', 'blue'] : ['broken', 'Mark as broken', 'yellow'], ...(p.outTo ? [['back', 'Mark as returned', 'blue']] : []), ['remove', 'Remove from list', 'red']]);
    if (!r) return;
    if (r.v === 'remove') removePrinter(s);
    else if (r.v === 'back') send([patch(s, { outTo: '', outAt: 0 }, 'Returned', 'from ' + p.outTo)]);
    else setStatus(s, r.v);
  }
  async function showReport(r) {
    const res = await sheet(`<h2>${r.missing.length ? n(r.missing.length, 'printer') + ' missing' : 'Nothing missing'}</h2>
      <p class="note">${when(r.at)}, counted by ${esc(r.by)}. Found ${r.found.length} of ${r.expected}.</p>
      ${r.missing.length ? `<h3>Missing</h3>${serials(r.missing)}` : ''}
      ${r.out.length ? `<h3>Not scanned, but checked out</h3><div class="card">${r.out.map(o => `<div class="row"><b class="sn">${esc(o.serial)}</b><span class="pill out">${esc(o.to)}</span></div>`).join('')}</div>` : ''}
      ${r.unknown.length ? `<h3>Scanned, but not on the master list</h3>${serials(r.unknown)}` : ''}`,
      [['', 'Close'], ...(ADMIN && r.id ? [['del', 'Delete this report', 'red']] : [])]);
    if (res && res.v === 'del') send([{ eraseReport: r.id, log: log('Deleted a count report', '', when(r.at)) }]);
  }
  async function account() {
    const r = await sheet(`<h2>Your name</h2><label>Shown on everything you scan<input name="name" required maxlength="40" value="${esc(me)}" autocomplete="off"></label>`, [['', 'Cancel'], ['save', 'Save', 'yellow'], ['bye', 'Sign out']]);
    if (!r) return;
    if (r.v === 'bye') { if (scanner) { scanner.stop(); scanner = null; } S.ready = false; S.printers.clear(); return backend.signOut(); }
    if (r.name.trim()) { me = r.name.trim(); store.set('name', me); refresh(); }
  }

  // ---------- Printed sign-off slip ----------
  function slipSheet(list) {
    const o = store.get('slip2', { kind: 'book', inches: 3 });
    const done = sheet(`<h2>Sign-off slip</h2><div id="paper"></div>
      <div class="seg three" id="lay"><button type="button" data-v="book">Book strip</button><button type="button" data-v="one">One name</button><button type="button" data-v="each">Name each</button></div>
      <label>Paper in the Zebra<select id="len"><option value="0">Continuous roll</option>${[2, 3, 4, 5, 6].map(i => `<option value="${i}">Labels, ${i} inches long</option>`).join('')}</select></label>
      <p class="note" id="say" role="status">${pairedReady() ? 'First time with a printer: pair it in your phone\u2019s Bluetooth settings (hold FEED on the printer for 5 seconds). Then print here.' : zebraReady() ? 'Update Chrome to print to paired printers, or search nearby.' : 'This phone can\u2019t print to a Zebra from here. That needs Android with Chrome.'}</p>
      <div class="acts">${pairedReady() ? '<button type="button" class="btn yellow" id="zebra">Print on a paired Zebra</button>' : ''}${zebraReady() ? '<button type="button" class="btn" id="all">Search for nearby printers</button>' : ''}
      <button type="button" class="btn" id="paperprint">Print on a regular printer</button></div>`, [['', 'Close']]);
    const f = $('form', dlg); let pages;
    const draw = () => {
      pages = buildSlip(list, o); $('#paper', f).innerHTML = slipToSVG(pages); $('#len', f).value = o.inches;
      f.querySelectorAll('#lay button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === o.kind));
      store.set('slip2', o);
    };
    $('#lay', f).onclick = e => { if (e.target.dataset.v) { o.kind = e.target.dataset.v; draw(); } };
    $('#len', f).onchange = e => { o.inches = +e.target.value; draw(); };
    const say = m => { $('#say', f).textContent = m; };
    const zebra = async near => {
      const bs = f.querySelectorAll('#zebra, #all'); bs.forEach(b => { b.disabled = true; });
      try { const job = slipToCPCL(pages, !!o.inches); await (near ? printZebra(job, say, true) : printPaired(job, say)); say('Sent. Check the printer.'); }
      catch (e) {
        console.warn(e);
        if (e.name !== 'NotFoundError' || /service/i.test(e.message)) forgetZebra();
        say(e.name === 'NotFoundError' && !/service|characteristic/i.test(e.message) ? (near ? 'No printer picked.' : 'No printer picked. If the list was empty, pair the printer in your phone\u2019s Bluetooth settings first.')
          : e.name === 'NotFoundError' ? 'That device doesn\u2019t offer Bluetooth printing.'
          : 'Couldn\u2019t print. The printer may be off, out of range, in use by another device, or set to refuse this phone. (' + e.name + ')');
      }
      bs.forEach(b => { b.disabled = false; });
    };
    if (pairedReady()) $('#zebra', f).onclick = () => zebra(false);
    if (zebraReady()) $('#all', f).onclick = () => zebra(true);
    $('#paperprint', f).onclick = () => {
      let p = $('#printout'); if (!p) { p = document.createElement('div'); p.id = 'printout'; document.body.append(p); }
      p.innerHTML = slipToSVG(buildSlip(list, { ...o, inches: 0 })); print();
    };
    draw(); return done;
  }

  // ---------- Sign in ----------
  function signIn() {
    root.innerHTML = `<main class="get"><img src="../shared/icons/${ROLE}-192.png" alt="" width="88" height="88"><h1>${APP}</h1>
      <form id="in"><label>Your name<input name="name" required maxlength="40" value="${esc(me)}" autocomplete="name"></label>
      ${backend.demo ? '<p class="note">Demo mode: no code needed. Data stays on this phone.</p>' : `<label>${ADMIN ? 'Admin' : 'Team'} code<input name="code" type="password" required autocomplete="current-password"></label>`}
      <p class="err" role="alert"></p><button class="btn yellow big">Sign in</button></form></main>`;
    $('#in').onsubmit = async e => {
      e.preventDefault(); const f = e.target, b = $('button', f);
      if (!f.elements.name.value.trim()) return;
      me = f.elements.name.value.trim(); store.set('name', me); b.disabled = true; $('.err', f).textContent = '';
      try { await backend.signIn(f.elements.code ? f.elements.code.value : ''); }
      catch (x) { $('.err', f).textContent = x.message; b.disabled = false; }
    };
  }

  root.innerHTML = '<main class="get"><p class="lead">Opening\u2026</p></main>';
  backend.init(ok => {
    if (!ok || !me) return signIn();
    shell();
    backend.listen({
      printers(list, ready, offline) { S.printers = new Map(list.map(p => [p.serial, p])); S.ready = ready; S.offline = !!offline; refresh(); },
      reports(r) { S.reports = r; refresh(); },
      activity(a) { S.activity = a; refresh(); },
      settings(s) { S.settings = s; refresh(); },
      error(e) { console.error(e); toast(/permission/.test(e.code || '') ? 'No access to the shared list. Check the database rules (README, step 4).' : 'Lost the shared list. Close and reopen the app.', true); }
    });
  }).catch(e => { root.innerHTML = `<main class="get"><p class="lead">The app couldn\u2019t start. Check config.js and your connection.</p><p class="note">${esc(e.message)}</p></main>`; });
})();
