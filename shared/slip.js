// Sign-off slip: a printed list of the last 4 of each serial, with lines to write on.
// One layout feeds the on-screen preview, a Zebra printer over Bluetooth, and a regular printer.
(function () {
  const W = 576, M = 16;                       // 72 mm print head at 203 dots per inch
  const SERVICE = '38eb4a80-c570-11e3-9507-0002a5d5c51b';   // Zebra's documented BLE print service
  const WRITE = '38eb4a82-c570-11e3-9507-0002a5d5c51b';

  // Last 4, or longer when two printers on the same slip would look alike.
  window.shortCodes = serials => serials.map(s => {
    let k = 4;
    while (k < s.length && serials.some(o => o !== s && o.slice(-k) === s.slice(-k))) k++;
    return s.slice(-k);
  });

  // Strips for the checkout book: just under 1 inch wide, two serials across.
  // Up to three strips fit side by side on one 3-inch label.
  const STRIP = 186, ROW = 56;
  function bookStrips(codes, inches) {
    const across = codes.some(c => c.length > 7) ? 1 : 2;
    const tall = inches ? Math.round(inches * 203) : 609;
    const perStrip = Math.floor((tall - 40) / ROW) * across, pages = [];
    for (let left = codes.slice(); left.length;) {
      const ops = []; let bottom = 0;
      for (let k = 0; k < 3 && left.length; k++) {
        const take = left.splice(0, perStrip), x = 4 + k * 190, y = 8, y2 = y + Math.ceil(take.length / across) * ROW + 12;
        ops.push({ t: 'box', x, y, x2: x + STRIP, y2, w: 1 });
        take.forEach((c, i) => {
          const cell = STRIP / across;
          ops.push({ t: 'text', big: 2, s: c, x: Math.round(x + cell * (i % across) + (cell - c.length * 12) / 2), y: y + 10 + Math.floor(i / across) * ROW });
        });
        bottom = Math.max(bottom, y2);
      }
      pages.push({ ops, h: inches ? tall : bottom + 40 });
    }
    return pages;
  }

  // opts.kind: 'book' strip, 'one' name for all, or 'each' (a name line per printer).
  // opts.inches: label length, 0 = continuous roll.
  window.buildSlip = function (serials, opts) {
    const codes = shortCodes(serials).sort(), date = new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    if (opts.kind === 'book') return bookStrips(codes, opts.inches);
    const each = opts.kind === 'each';
    const max = opts.inches ? Math.round(opts.inches * 203) - 10 : Infinity;
    const pages = []; let ops, y;
    const open = () => {
      ops = []; y = 8;
      ops.push({ t: 'text', x: M, y, s: pages.length ? 'Printer check-out (cont.)' : 'Printer check-out', big: 0 });
      ops.push({ t: 'text', x: M, y: y + 30, s: `${date}   ${codes.length} printer${codes.length === 1 ? '' : 's'}`, big: 0 });
      ops.push({ t: 'line', x: M, y: y + 62, x2: W - M });
      y += 76;
    };
    const close = () => pages.push({ ops, h: opts.inches ? max + 10 : y + 60 });
    const need = h => { if (y + h > max) { close(); open(); } };
    const wide = codes.some(c => c.length > 7);
    const cols = each || wide ? 1 : 2, rowH = each ? 66 : 60;
    open();
    // Fill down the columns, page by page.
    let left = codes.slice();
    while (left.length) {
      need(rowH);
      const rows = Math.min(Math.ceil(left.length / cols), Math.max(1, Math.floor((max - y) / rowH)));
      const take = left.splice(0, rows * cols);
      take.forEach((c, i) => {
        const x = M + Math.floor(i / rows) * 280, ry = y + (i % rows) * rowH;
        ops.push({ t: 'box', x, y: ry + 6, x2: x + 34, y2: ry + 40 });
        ops.push({ t: 'text', x: x + 50, y: ry, s: c, big: 1 });
        if (each) ops.push({ t: 'line', x: x + 50 + c.length * 24 + 16, y: ry + 44, x2: W - M });
      });
      y += rows * rowH;
    }
    (each ? ['Signed', 'Returned to'] : ['Given to', 'Signed', 'Returned to']).forEach(s => {
      need(70);
      ops.push({ t: 'text', x: M, y: y + 34, s, big: 0 });
      ops.push({ t: 'line', x: M + 150, y: y + 60, x2: W - M }); y += 70;
    });
    y += 6; close();
    return pages;
  };

  window.slipToCPCL = (pages, isLabel) => pages.map(p => [
    `! 0 200 200 ${p.h} 1`, `PW ${W}`,
    ...p.ops.flatMap(o => o.t === 'box' ? [`BOX ${o.x} ${o.y} ${o.x2} ${o.y2} ${o.w || 3}`]
      : o.t === 'line' ? [`LINE ${o.x} ${o.y} ${o.x2} ${o.y} 2`]
      : o.big ? [o.big === 2 ? 'SETMAG 1 2' : 'SETMAG 2 2', `TEXT 7 0 ${o.x} ${o.y} ${o.s}`, 'SETMAG 0 0'] : [`TEXT 7 0 ${o.x} ${o.y} ${o.s}`]),
    ...(isLabel ? ['FORM'] : []), 'PRINT', ''].join('\r\n')).join('');

  window.slipToSVG = pages => pages.map(p => `<svg class="slip" viewBox="0 0 ${W} ${p.h}" role="img" aria-label="Slip preview">${p.ops.map(o =>
    o.t === 'box' ? `<rect x="${o.x}" y="${o.y}" width="${o.x2 - o.x}" height="${o.y2 - o.y}" fill="none" stroke="#000" stroke-width="${o.w || 3}"/>`
    : o.t === 'line' ? `<line x1="${o.x}" y1="${o.y}" x2="${o.x2}" y2="${o.y}" stroke="#000" stroke-width="2"/>`
    : o.big === 2 ? `<text transform="translate(${o.x} ${o.y + 38}) scale(1 2)" font-size="20" textLength="${o.s.length * 12}">${o.s}</text>`
    : `<text x="${o.x}" y="${o.y + (o.big ? 38 : 19)}" font-size="${o.big ? 40 : 20}" textLength="${o.s.length * (o.big ? 24 : 12)}" xml:space="preserve">${o.s}</text>`).join('')}</svg>`).join('');

  // Classic Bluetooth, the kind work apps use. Chrome on Android 138+ offers it for
  // printers already paired in the phone's Bluetooth settings.
  window.pairedReady = () => !!(navigator.serial && navigator.serial.requestPort);
  window.printPaired = async function (text, say) {
    const port = await navigator.serial.requestPort();
    say('Connecting\u2026');
    const limit = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new DOMException('Timed out', 'TimeoutError')), ms))]);
    await limit(port.open({ baudRate: 115200 }), 20000);
    let writer;
    try {
      say('Sending\u2026');
      writer = port.writable.getWriter();
      await limit(writer.write(new TextEncoder().encode(text)), 15000);
      await new Promise(r => setTimeout(r, 1200));   // let the last bytes leave before hanging up
    } finally {
      if (writer) writer.releaseLock();
      await limit(port.close(), 3000).catch(() => {});
    }
  };

  let device = null;
  window.zebraReady = () => !!(navigator.bluetooth && navigator.bluetooth.requestDevice);
  window.forgetZebra = () => { device = null; };
  window.printZebra = async function (text, say, showAll) {
    if (showAll) device = null;
    if (!device) device = await navigator.bluetooth.requestDevice(showAll
      ? { acceptAllDevices: true, optionalServices: [SERVICE] }
      : { filters: [{ services: [0xfe79] }, { namePrefix: 'X' }, { namePrefix: 'W' }], optionalServices: [SERVICE] });
    say('Connecting to ' + (device.name || 'printer') + '\u2026');
    try {
      const gatt = await device.gatt.connect();
      const ch = await (await gatt.getPrimaryService(SERVICE)).getCharacteristic(WRITE);
      const data = new TextEncoder().encode(text);
      for (let i = 0; i < data.length; i += 20) {      // 20 bytes works on every BLE connection
        await ch.writeValueWithResponse(data.slice(i, i + 20));
        say(`Sending ${Math.round(Math.min(1, (i + 20) / data.length) * 100)}%`);
      }
      await new Promise(r => setTimeout(r, 600));
    } finally { const d = device; if (d && d.gatt.connected) d.gatt.disconnect(); }
  };
})();
