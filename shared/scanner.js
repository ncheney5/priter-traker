// Camera barcode scanner. Uses the phone's built-in reader when there is one,
// otherwise the bundled reader (iPhones need it).
(function () {
  // Only the striped barcode types. The square UID code on the label is never read.
  const FORMATS = ['code_128', 'code_39', 'code_93'];
  const BOX_W = 0.9, BOX_H = 0.62;   // matches .guide in styles.css
  let detector = null, bundled = false;

  async function useBundled() {
    if (!window.BarcodeDetectionAPI) await loadScript('vendor/barcode-detector.js');
    const wasm = new URL('../shared/vendor/zxing_reader.wasm', location.href).href;
    BarcodeDetectionAPI.prepareZXingModule({ overrides: { locateFile: (p, pre) => p.endsWith('.wasm') ? wasm : pre + p } });
    detector = new BarcodeDetectionAPI.BarcodeDetector({ formats: FORMATS });
    bundled = true;
  }
  async function ready() {
    if (detector) return;
    try {
      if ('BarcodeDetector' in window) {
        const have = await BarcodeDetector.getSupportedFormats();
        if (have.includes('code_128')) {
          detector = new BarcodeDetector({ formats: FORMATS.filter(f => have.includes(f)) });
          return;
        }
      }
    } catch {}
    await useBundled();
  }

  // A serial's "shape": WMZKN224702938 -> AAAAA999999999
  window.shapeOf = s => s.replace(/[A-Z]/g, 'A').replace(/[0-9]/g, '9');
  window.cleanCode = s => s.replace(/[\u0000-\u001f\s]/g, '').toUpperCase();

  let audio;
  window.beep = good => {
    try {
      audio = audio || new AudioContext();
      audio.resume();
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
      o.frequency.value = good ? 1150 : 300; g.gain.value = 0.15;
      g.gain.exponentialRampToValueAtTime(0.001, t + (good ? 0.12 : 0.3));
      o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.3);
    } catch {}
    if (navigator.vibrate) navigator.vibrate(good ? 60 : [80, 60, 80]);
  };

  window.Scanner = class {
    // isSerial(code) decides which barcode on the label counts.
    constructor(el, isSerial, onCode) {
      Object.assign(this, { el, isSerial, onCode, last: '', lastAt: 0, pending: '', wrong: 0 });
      el.innerHTML = `<video playsinline muted></video><div class="guide"><i></i></div>
        <div class="hint" hidden></div>
        <button class="torch" hidden>Light</button><div class="cam-msg">Starting camera\u2026</div>`;
      this.video = el.querySelector('video'); this.msg = el.querySelector('.cam-msg'); this.hint = el.querySelector('.hint');
      this.canvas = document.createElement('canvas');
      this.start();
    }
    async start() {
      this.dead = false;
      const run = this.run = {};
      try {
        if (!navigator.mediaDevices) throw { name: 'NoCamera' };
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
        });
        if (this.dead || run !== this.run) { stream.getTracks().forEach(t => t.stop()); return; }
        this.stream = stream; this.video.srcObject = stream;
        await this.video.play();
        const track = stream.getVideoTracks()[0], caps = track.getCapabilities ? track.getCapabilities() : {};
        if (caps.focusMode && caps.focusMode.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
        const torch = this.el.querySelector('.torch');
        if (caps.torch) {
          torch.hidden = false; let on = false;
          torch.onclick = () => { on = !on; torch.classList.toggle('on', on); track.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {}); };
        }
        await ready();
        if (this.dead || run !== this.run) return;
        this.msg.hidden = true;
        this.loop(run);
      } catch (e) {
        if (this.dead || run !== this.run) return;
        this.msg.hidden = false;
        this.msg.innerHTML = '<span>' + (e.name === 'NotAllowedError'
          ? 'Camera access is off. Allow the camera for this app in your phone\u2019s settings, then try again.'
          : e.name === 'NotFoundError' || e.name === 'NoCamera' ? 'No camera found on this device.' : 'The camera didn\u2019t start.')
          + '</span><button class="btn small">Try again</button>';
        this.msg.querySelector('button').onclick = () => { this.stop(); this.msg.textContent = 'Starting camera\u2026'; this.start(); };
      }
    }
    async loop(run) {
      while (!this.dead && run === this.run) {
        if (!document.getElementById('sheet').open && this.video.readyState >= 2) {
          try { await this.look(); }
          catch { if (!bundled) await useBundled().catch(() => {}); }
        } else this.lastAt = Date.now();
        await new Promise(r => setTimeout(r, 90));
      }
    }
    async look() {
      const v = this.video, W = this.el.clientWidth, H = this.el.clientHeight;
      if (!W || !v.videoWidth) return;
      const scale = Math.max(W / v.videoWidth, H / v.videoHeight);
      const sw = W * BOX_W / scale, sh = H * BOX_H / scale;
      const k = Math.min(1, 1600 / sw), c = this.canvas;
      c.width = Math.round(sw * k); c.height = Math.round(sh * k);
      c.getContext('2d', { willReadFrequently: true }).drawImage(v, (v.videoWidth - sw) / 2, (v.videoHeight - sh) / 2, sw, sh, 0, 0, c.width, c.height);
      const found = (await detector.detect(c)).map(b => ({ code: cleanCode(b.rawValue), box: b.boundingBox }));
      if (this.dead || document.getElementById('sheet').open || !found.length) return;

      // The label has several barcodes. Ignore everything that isn't a serial number.
      // Some labels put an extra S in front of the serial inside the barcode; drop it.
      for (const f of found) if (!this.isSerial(f.code) && f.code[0] === 'S' && this.isSerial(f.code.slice(1))) f.code = f.code.slice(1);
      const serials = found.filter(f => this.isSerial(f.code));
      if (!serials.length) {
        if (++this.wrong >= 6) {
          this.hint.textContent = `That\u2019s ${found[0].code.slice(0, 24)}, not the serial. Aim at the barcode marked SN.`;
          this.hint.hidden = false; clearTimeout(this.hintT);
          this.hintT = setTimeout(() => { this.hint.hidden = true; }, 2500);
        }
        return;
      }
      this.wrong = 0; this.hint.hidden = true;
      const off = f => Math.hypot(f.box.x + f.box.width / 2 - c.width / 2, f.box.y + f.box.height / 2 - c.height / 2);
      const code = serials.sort((a, b) => off(a) - off(b))[0].code;
      // The same barcode sitting in view counts once until it leaves for 2 seconds.
      if (code === this.last && Date.now() - this.lastAt < 2000) { this.lastAt = Date.now(); return; }
      // Must read the same twice in a row, which weeds out misreads.
      if (code !== this.pending) { this.pending = code; return; }
      this.pending = ''; this.last = code; this.lastAt = Date.now();
      this.el.classList.remove('hit'); void this.el.offsetWidth; this.el.classList.add('hit');
      this.onCode(code);
    }
    stop() {
      this.dead = true; this.run = null;
      if (this.stream) this.stream.getTracks().forEach(t => t.stop());
      this.stream = null; this.video.srcObject = null;
    }
  };
})();
