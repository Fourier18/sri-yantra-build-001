/* ---- audio.js ---- */
/* Sri Yantra - music and sound engine.
   Every sound is synthesised live with the Web Audio API; no audio files.
   Music: original Indian-pop groove in Raga Bhupali (Sa Re Ga Pa Dha), Sa = D,
   104 bpm, 8-matra keherwa tala over a tanpura drone.
   API: SY.audio.unlock / setMusic / setSound / setLayer / sfx / isUnlocked */
(function () {
  'use strict';
  var root = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this);
  var SY = root.SY = root.SY || {};

  /* ---------- constants ---------- */
  var SA = 146.83;                    // Sa = D3
  var SEMI = [0, 2, 4, 7, 9];          // Bhupali: S R G P D (no Ma, no Ni)
  var BPM = 104, STEP = 60 / BPM / 4;  // one step = a 16th; 2 steps = one keherwa matra
  var BAR = STEP * 16, LOOK = 0.12, TICK = 25;
  var KS_SR = 24000;                   // sample rate of the pre-rendered santoor strings
  var MUSIC_LVL = 0.5, SFX_LVL = 0.5;
  var LIM_MUSIC = 90, LIM_SFX = 160;   // voice (oscillator) budget

  /* ---------- state ---------- */
  var ctx = null, unlocked = false, hidden = false, wasRunning = false, timer = null;
  var comp, outG, musicBus, sfxBus, duckG, revIn, noiseBuf, padF;
  var musicOn = true, soundOn = true;
  var want = 0, layer = 0, playing = false, nextT = 0, step = 0, bar = 0;
  var GR = {}, ORDER = ['tanpura', 'tabla', 'pop', 'santoor', 'perc', 'bansuri'];
  var ksCache = {}, warmQ = [];
  var actE = [], actN = [], actSum = 0;
  var lastSlide = -1;

  /* Bhupali degree -> frequency. d = 0 is Sa (D3); 5 degrees per octave. */
  function df(d) { var o = Math.floor(d / 5), k = d - o * 5; return SA * Math.pow(2, o + SEMI[k] / 12); }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function clampi(v, a, b) { v = Math.floor(+v || 0); return v < a ? a : v > b ? b : v; }
  function mulberry(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  var rng = mulberry(108);
  function pick(a) { return a[Math.floor(rng() * a.length)]; }

  /* voice budget: n oscillators until time `end` */
  function take(n, end, lim) {
    var now = ctx.currentTime, i, j = 0;
    actSum = 0;
    for (i = 0; i < actE.length; i++) {
      if (actE[i] > now) { actE[j] = actE[i]; actN[j] = actN[i]; actSum += actN[i]; j++; }
    }
    actE.length = j; actN.length = j;
    if (actSum + n > lim) return false;
    actE.push(end); actN.push(n); actSum += n;
    return true;
  }

  /* ---------- node helpers ---------- */
  function gain(v, dest) { var g = ctx.createGain(); g.gain.value = v; if (dest) g.connect(dest); return g; }
  function filt(type, f, q, dest) {
    var b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q;
    if (dest) b.connect(dest); return b;
  }
  function osc(type, f, t, end, dest) {
    var o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
    o.connect(dest); o.start(t); o.stop(end); return o;
  }
  function perc(g, t, a, peak, d) {
    var p = g.gain; peak = Math.max(peak, 0.0002);
    p.setValueAtTime(0, t); p.linearRampToValueAtTime(peak, t + a);
    p.exponentialRampToValueAtTime(0.0001, t + a + d);
  }
  function noiseSrc(t, end, dest) {
    var s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; s.connect(dest);
    s.start(t, Math.random() * 0.9); s.stop(end); return s;
  }
  /* filtered noise burst */
  function nz(t, dur, v, type, f, q, dest, att) {
    att = att || 0.001;
    var fl = filt(type, f, q, dest), g = gain(0, fl);
    perc(g, t, att, v, dur); noiseSrc(t, t + att + dur + 0.02, g);
  }
  /* bank of decaying sine partials */
  function partials(t, f, R, A, D, v, dest, att) {
    att = att || 0.002;
    for (var k = 0; k < R.length; k++) {
      var fk = f * R[k]; if (fk > 12000) continue;
      var g = gain(0, dest); perc(g, t, att, v * A[k], D[k]);
      osc('sine', fk, t, t + att + D[k] + 0.03, g);
    }
  }
  function panner(p, dest) {
    if (ctx.createStereoPanner) { var s = ctx.createStereoPanner(); s.pan.value = p; s.connect(dest); return s; }
    return gain(1, dest);
  }

  /* ---------- graph ---------- */
  function makeIR(sec) {
    var sr = ctx.sampleRate, n = Math.floor(sr * sec), b = ctx.createBuffer(2, n, sr), c, i, d, lp, k;
    for (c = 0; c < 2; c++) {
      d = b.getChannelData(c); lp = 0;
      for (i = 0; i < n; i++) {
        k = 0.2 + 0.75 * i / n;                    // tail gets darker
        lp += (Math.random() * 2 - 1 - lp) * (1 - k);
        d[i] = lp * Math.pow(1 - i / n, 2.6) * (i < 400 ? i / 400 : 1);
      }
    }
    return b;
  }
  function build() {
    var i, d, sr = ctx.sampleRate;
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 4;
    comp.attack.value = 0.004; comp.release.value = 0.25;
    var lim = ctx.createDynamicsCompressor();          // gentle compressor, then a fast limiter
    lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20;
    lim.attack.value = 0.001; lim.release.value = 0.12;
    var sh = ctx.createWaveShaper(), cv = new Float32Array(1025), x, ax;   // soft safety clip
    for (i = 0; i < 1025; i++) {
      x = i / 512 - 1; ax = Math.abs(x);
      cv[i] = ax < 0.7 ? x : (x < 0 ? -1 : 1) * (0.7 + 0.28 * Math.tanh((ax - 0.7) / 0.28));
    }
    sh.curve = cv; sh.connect(ctx.destination);
    comp.connect(lim); outG = gain(0.85, sh); lim.connect(outG);
    revIn = gain(1);
    var rev = ctx.createConvolver(); rev.buffer = makeIR(1.7);
    revIn.connect(rev); rev.connect(gain(0.3, comp));
    duckG = gain(1, comp); duckG.connect(gain(0.2, revIn));
    musicBus = gain(musicOn ? MUSIC_LVL : 0, duckG);
    sfxBus = gain(soundOn ? SFX_LVL : 0, comp); sfxBus.connect(gain(0.36, revIn));
    noiseBuf = ctx.createBuffer(1, sr, sr); d = noiseBuf.getChannelData(0);
    for (i = 0; i < sr; i++) d[i] = Math.random() * 2 - 1;
    var pans = [-0.2, 0, 0, 0.22, 0.3, -0.18];
    for (i = 0; i < 6; i++) GR[ORDER[i]] = { on: false, g: gain(0, panner(pans[i], musicBus)) };
    padF = filt('lowpass', 1100, 0.5, GR.pop.g);
  }

  /* ---------- santoor: Karplus-Strong, three detuned strings per course ---------- */
  function ks(f, t60, bright) {
    var key = f.toFixed(1) + ':' + t60.toFixed(2) + ':' + bright;
    if (ksCache[key]) return ksCache[key];
    var sr = KS_SR, dur = Math.min(1.8, t60 * 0.95), n = Math.floor(sr * dur);
    var out = new Float32Array(n), y = new Float32Array(n);
    var det = [1, 1.0019, 0.9984], amp = [1, 0.8, 0.7], s, i, P, ip, fr, rho, L, lp, m, pk = 0;
    for (s = 0; s < 3; s++) {
      var fs = f * det[s]; P = sr / fs - 0.5; ip = Math.floor(P); fr = P - ip; L = ip + 2;
      if (L >= n) continue;
      rho = Math.pow(10, -3 / (fs * t60));
      lp = 0; m = 0;
      for (i = 0; i < L; i++) { lp += (Math.random() * 2 - 1 - lp) * bright; y[i] = lp; m += lp; }
      m /= L; for (i = 0; i < L; i++) y[i] -= m;
      for (i = L; i < n; i++) {
        y[i] = rho * 0.5 * (y[i - ip] * (1 - fr) + y[i - ip - 1] + y[i - ip - 2] * fr);
      }
      for (i = 0; i < n; i++) out[i] += y[i] * amp[s];
    }
    var fade = Math.floor(n * 0.15);
    for (i = 0; i < n; i++) {
      if (i >= n - fade) out[i] *= (n - i) / fade;
      if (Math.abs(out[i]) > pk) pk = Math.abs(out[i]);
    }
    var b = ctx.createBuffer(1, n, sr), ch = b.getChannelData(0), g = pk > 0 ? 0.9 / pk : 1;
    for (i = 0; i < n; i++) ch[i] = out[i] * g;
    ksCache[key] = b;
    return b;
  }
  function ksN(f) { return ks(f, 0.7 + 260 / f, 0.55); }
  function pluck(t, f, v, dest, lim, buf) {
    var b = buf || ksN(f);
    if (!take(1, t + b.duration, lim || LIM_SFX)) return;
    var s = ctx.createBufferSource(); s.buffer = b; s.connect(gain(v, dest));
    s.start(t); s.stop(t + b.duration + 0.01);
  }

  /* ---------- music instruments ---------- */
  /* tanpura pluck: twin sawtooths, a falling resonant band (jawari) plus body */
  function tanpura(t, f, v) {
    var dur = 4.0, end = t + dur;
    if (!take(2, end, LIM_MUSIC)) return;
    var g = gain(0, GR.tanpura.g); perc(g, t, 0.015, v, dur - 0.05);
    var bp = filt('bandpass', f * 14, 5, g);
    bp.frequency.setValueAtTime(f * 14, t); bp.frequency.exponentialRampToValueAtTime(f * 3, t + dur * 0.8);
    var lp = filt('lowpass', f * 3, 0.7, gain(0.5, g));
    var mix = gain(1); mix.connect(bp); mix.connect(lp);
    osc('sawtooth', f, t, end, mix); osc('sawtooth', f * 1.0035, t, end, mix);
  }
  var TANP = [df(-2), df(0), df(0), df(-5)];   // Pa(low) Sa Sa Sa(low)

  /* tabla */
  var DF = df(5);   // dayan tuned to Sa (D4)
  function dayan(t, v, k) {
    var d = GR.tabla.g;
    if (!take(4, t + 0.6, LIM_MUSIC)) return;
    if (k === 0) {        // na: open rim, ringing
      partials(t, DF, [1, 2, 3, 4.02], [1, 0.5, 0.32, 0.12], [0.5, 0.3, 0.16, 0.08], v * 0.45, d);
      nz(t, 0.012, v * 0.22, 'bandpass', 3200, 1.2, d);
    } else if (k === 1) { // tin: open centre, fundamental heavy
      partials(t, DF, [1, 2, 3], [1, 0.25, 0.1], [0.55, 0.22, 0.1], v * 0.45, d);
      nz(t, 0.01, v * 0.1, 'bandpass', 2000, 1, d);
    } else {              // ti / ra: closed, damped
      partials(t, DF, [1, 2, 3], [0.5, 0.45, 0.3], [0.07, 0.05, 0.035], v * 0.45, d);
      nz(t, 0.018, v * 0.26, 'bandpass', 2400, 1.4, d);
    }
  }
  function bayan(t, v) {   // ge: low boom with downward glide
    var d = GR.tabla.g;
    if (!take(2, t + 0.65, LIM_MUSIC)) return;
    var g = gain(0, d); perc(g, t, 0.004, v * 0.75, 0.55);
    var o = osc('sine', 120, t, t + 0.62, g); o.frequency.exponentialRampToValueAtTime(78, t + 0.36);
    var g2 = gain(0, d); perc(g2, t, 0.003, v * 0.22, 0.18);
    var o2 = osc('triangle', 240, t, t + 0.22, g2); o2.frequency.exponentialRampToValueAtTime(160, t + 0.18);
    nz(t, 0.02, v * 0.25, 'lowpass', 400, 0.7, d);
  }
  function ka(t, v) { nz(t, 0.045, v * 0.5, 'bandpass', 800, 1.1, GR.tabla.g); }
  function bol(name, t, v) {
    switch (name) {
      case 'dha': dayan(t, v, 0); bayan(t, v); break;
      case 'dhi': dayan(t, v, 1); bayan(t, v); break;
      case 'ge': bayan(t, v); break;
      case 'na': dayan(t, v, 0); break;
      case 'ta': dayan(t, v * 0.8, 0); break;
      case 'ti': dayan(t, v, 2); break;
      case 'ra': dayan(t, v * 0.6, 2); break;
      case 'ka': case 'ki': ka(t, v); break;
    }
  }
  /* keherwa theka, one bol per matra: Dha Ge Na Ti | Na Ka Dhi Na */
  var THEKA = ['dha', 0, 'ge', 0, 'na', 0, 'ti', 0, 'na', 0, 'ka', 0, 'dhi', 0, 'na', 0];
  function tablaStep(t, s, b) {
    var name = THEKA[s], v;
    if (b === 3 && s >= 12) name = ['ti', 'ra', 'ki', 'ta'][s - 12];       // tirakita fill into sam
    else if (!name && s === 7 && (b === 1 || b === 2)) name = 'ka';         // ghost strokes
    else if (!name && s === 15 && (b === 0 || b === 2)) name = 'ti';
    if (!name) return;
    v = s === 0 ? 1 : s === 8 ? 0.72 : (s & 1) ? 0.42 : 0.82;
    bol(name, t + rnd(-0.006, 0.006), 0.5 * v * rnd(0.88, 1.06));
  }

  /* pop layer */
  function kick(t, v) {
    if (!take(1, t + 0.4, LIM_MUSIC)) return;
    var g = gain(0, GR.pop.g); perc(g, t, 0.003, v, 0.34);
    var o = osc('sine', 150, t, t + 0.4, g); o.frequency.exponentialRampToValueAtTime(46, t + 0.13);
  }
  function bass(t, f, len, v) {
    var end = t + len + 0.15;
    if (!take(2, end, LIM_MUSIC)) return;
    var g = gain(0, GR.pop.g), p = g.gain;
    p.setValueAtTime(0, t); p.linearRampToValueAtTime(v, t + 0.006);
    p.setTargetAtTime(v * 0.6, t + 0.03, 0.1); p.setTargetAtTime(0, t + len, 0.03);
    var lp = filt('lowpass', 1100, 3, g);
    lp.frequency.setValueAtTime(1100, t); lp.frequency.exponentialRampToValueAtTime(320, t + 0.22);
    osc('sawtooth', f, t, end, lp); osc('sine', f, t, end, gain(0.8, g));
  }
  /* [step, length, degree above root] ; roots per bar: Sa, Sa, Pa(low), Dha(low)->Sa */
  var BASSP = [[0, 3, 0], [3, 1, 5], [6, 2, 0], [8, 3, 0], [11, 1, 3], [14, 2, 5]];
  function bassStep(t, s, b) {
    for (var k = 0; k < BASSP.length; k++) {
      if (BASSP[k][0] !== s) continue;
      var r = b < 2 ? 0 : b === 2 ? -2 : (s < 8 ? -1 : 0);
      bass(t, df(r + BASSP[k][2]) / 2, BASSP[k][1] * STEP, (k === 0 || k === 3) ? 0.11 : 0.08);
    }
  }
  function pad(t, v) {   // Sa + Pa + Sa'
    var dur = BAR * 2 + 1.4, end = t + dur;
    if (!take(6, end, LIM_MUSIC)) return;
    var g = gain(0, padF), p = g.gain;
    p.setValueAtTime(0, t); p.linearRampToValueAtTime(v, t + 1.1);
    p.setValueAtTime(v, t + BAR * 2 - 0.1); p.linearRampToValueAtTime(0, end);
    var F = [df(0), df(3), df(5)], A = [1, 0.8, 0.55];
    for (var k = 0; k < 3; k++) {
      var gk = gain(A[k], g);
      osc('sawtooth', F[k] * 0.997, t, end, gk); osc('sawtooth', F[k] * 1.003, t, end, gk);
    }
  }
  function clap(t, v) {
    var d = GR.perc.g;
    if (!take(2, t + 0.3, LIM_MUSIC)) return;
    var bp = filt('bandpass', 1500, 0.9, d), g = gain(0, bp), p = g.gain, k;
    p.setValueAtTime(0, t);
    for (k = 0; k < 3; k++) {
      p.setValueAtTime(v, t + k * 0.011); p.exponentialRampToValueAtTime(v * 0.15, t + k * 0.011 + 0.009);
    }
    p.setValueAtTime(v * 0.8, t + 0.034); p.exponentialRampToValueAtTime(0.0001, t + 0.2);
    noiseSrc(t, t + 0.22, g);
    nz(t + 0.004, 0.03, v * 0.45, 'bandpass', 2800, 3, d);   // finger snap
  }
  var SHK = [0.3, 0.16, 0.55, 0.2];
  function shaker(t, v) {
    if (!take(1, t + 0.07, LIM_MUSIC)) return;
    nz(t, 0.045, v, 'highpass', 6500, 0.7, GR.perc.g, 0.006);
  }

  /* bansuri: one breath per line, meend glides, growing vibrato, breath noise */
  function bansuri(t, notes, v) {
    if (!notes.length) return;
    var t0 = t + notes[0].s * STEP, la = notes[notes.length - 1];
    var tEnd = t + (la.s + la.len) * STEP + 0.3;
    if (!take(4, tEnd + 0.2, LIM_MUSIC)) return;
    var out = gain(0, GR.bansuri.g), p = out.gain, lp = filt('lowpass', 2600, 0.7, out);
    var o = ctx.createOscillator(), f0 = df(notes[0].d), k, n, tk, prev, mee;
    o.type = 'triangle';
    o.frequency.setValueAtTime(df(notes[0].d - 1), t0);
    o.frequency.setTargetAtTime(f0, t0 + 0.02, 0.04);           // kan swar from below
    o.connect(lp);
    p.setValueAtTime(0, t0); p.linearRampToValueAtTime(v, t0 + 0.12);
    for (k = 1; k < notes.length; k++) {
      n = notes[k]; prev = notes[k - 1]; tk = t + n.s * STEP;
      mee = Math.abs(n.d - prev.d) <= 2 && (k & 1);               // meend on close intervals
      o.frequency.setTargetAtTime(df(n.d), tk - (mee ? 0.14 : 0.012), mee ? 0.08 : 0.02);
      if (!mee) { p.setTargetAtTime(v * 0.55, tk - 0.03, 0.012); p.setTargetAtTime(v, tk + 0.01, 0.03); }
    }
    p.setTargetAtTime(0, tEnd - 0.3, 0.09);
    var lg = gain(0); lg.connect(o.frequency);
    lg.gain.setValueAtTime(0, t0 + 0.3); lg.gain.linearRampToValueAtTime(f0 * 0.007, t0 + 1.0);
    osc('sine', 5.2, t0, tEnd + 0.1, lg);
    var bp = filt('bandpass', f0 * 2, 1.2, gain(0.5, out));
    noiseSrc(t0, tEnd + 0.1, bp);
    o.start(t0); o.stop(tEnd + 0.1);
  }

  /* ---------- melody: original phrases from Bhupali movements ----------
     motif = list of [degree, steps]; degree 0 = Sa (D4), null = rest; each sums to 16 */
  var M = {
    a: [[0, 2], [1, 2], [2, 3], [3, 3], [2, 6]],                  // S R G P G
    b: [[2, 2], [3, 2], [4, 4], [5, 8]],                          // G P D S'
    c: [[5, 3], [4, 3], [3, 2], [2, 2], [1, 2], [0, 4]],          // S' D P G R S
    d: [[3, 2], [2, 2], [4, 3], [3, 3], [2, 2], [1, 2], [0, 2]],  // P G D P G R S
    e: [[2, 3], [1, 3], [0, 2], [-1, 4], [0, 4]],                 // G R S D. S
    f: [[1, 2], [2, 2], [1, 2], [0, 2], [-1, 4], [0, 4]],         // R G R S D. S
    g: [[2, 2], [1, 1], [2, 1], [3, 4], [4, 2], [3, 2], [2, 4]],  // G R G P D P G
    h: [[4, 3], [5, 3], [6, 2], [5, 2], [4, 2], [3, 4]],          // D S' R' S' D P
    i: [[3, 2], [4, 2], [5, 4], [null, 2], [5, 2], [4, 2], [3, 2]], // P D S' - S' D P
    j: [[2, 3], [2, 1], [1, 2], [2, 2], [3, 6], [2, 2]],          // G G R G P G
    k: [[1, 2], [0, 2], [-1, 2], [0, 10]],                        // R S D. S
    l: [[2, 4], [1, 4], [0, 8]],                                  // G R S
    m: [[5, 2], [6, 2], [7, 4], [6, 2], [5, 2], [4, 4]],          // S' R' G' R' S' D
    n: [[-2, 2], [-1, 2], [0, 3], [1, 3], [2, 6]]                 // P. D. S R G
  };
  var POOL = [['a', 'g', 'j', 'd', 'n'], ['b', 'h', 'i', 'm', 'a'], ['c', 'd', 'h', 'e', 'g'], ['k', 'l', 'e', 'f']];
  function cp(m) { return m.map(function (x) { return x.slice(); }); }
  function vary(m) {
    m = cp(m);
    var op = rng(), k, n, x, mx = -9;
    if (op < 0.4) {                        // move one inner note to a scale neighbour
      k = 1 + Math.floor(rng() * (m.length - 2));
      if (m[k][0] !== null) { x = m[k][0] + (rng() < 0.5 ? -1 : 1); if (x >= -2 && x <= 7) m[k][0] = x; }
    } else if (op < 0.8) {                 // ornament a long note: note, upper neighbour, note
      for (k = 0; k < m.length - 1; k++) {
        n = m[k];
        if (n[0] !== null && n[1] >= 4) { m.splice(k, 1, [n[0], n[1] - 2], [Math.min(n[0] + 1, 7), 1], [n[0], 1]); break; }
      }
    } else {                               // lift a low line an octave
      m.forEach(function (n) { if (n[0] !== null && n[0] > mx) mx = n[0]; });
      if (mx <= 2) m.forEach(function (n) { if (n[0] !== null) n[0] += 5; });
    }
    return m;
  }
  function newPhrase() {
    if (rng() < 0.35) {                    // 2-bar idea, answered
      var a = M[pick(POOL[0])], b = M[pick(POOL[1].concat(POOL[2]))];
      return [cp(a), cp(b), vary(a), cp(M[pick(POOL[3])])];
    }
    return [cp(M[pick(POOL[0])]), cp(M[pick(POOL[1])]), cp(M[pick(POOL[2])]), cp(M[pick(POOL[3])])];
  }
  function variant(p) {
    return [rng() < 0.5 ? vary(p[0]) : cp(p[0]), vary(p[1]), rng() < 0.5 ? vary(p[2]) : cp(p[2]),
      rng() < 0.5 ? cp(p[3]) : cp(M[pick(POOL[3])])];
  }
  function expand(m) {                     // -> [step, degree, velocity]; long notes get santoor tremolo
    var ev = [], s = 0, k, n, r;
    for (k = 0; k < m.length; k++) {
      n = m[k];
      if (n[0] !== null) {
        ev.push([s, n[0], (s % 4 === 0 ? 0.62 : 0.5) * rnd(0.9, 1.08)]);
        if (n[1] >= 6) for (r = s + 2; r < s + n[1]; r += 2) ev.push([r, n[0], 0.22 * (1 - (r - s) / (n[1] * 1.6))]);
      }
      s += n[1];
    }
    return ev;
  }
  function banNotes(m, cad) {
    var list = [], s = 0, k, top, d;
    m.forEach(function (n) { if (n[0] !== null) list.push({ s: s, len: n[1], d: n[0] }); s += n[1]; });
    top = list.slice().sort(function (a, b) { return b.len - a.len || a.s - b.s; })
      .slice(0, cad ? 3 : 2).sort(function (a, b) { return a.s - b.s; });
    for (k = 0; k < top.length; k++) {
      d = top[k].d + 10; if (d > 13) d -= 5;
      top[k] = { s: top[k].s, d: d, len: (k + 1 < top.length ? top[k + 1].s : 15) - top[k].s };
    }
    return top;
  }
  var base = null, phrase = null, melBar = [], banBar = null;
  function planBar() {
    var b = bar % 4, c = Math.floor(bar / 4);
    if (b === 0) {
      if (c % 2 === 0 || !base) { base = newPhrase(); phrase = base; } else phrase = variant(base);
    }
    melBar = expand(phrase[b]);
    banBar = (c % 2 === 1 && (b === 1 || b === 3)) ? banNotes(phrase[b], b === 3) : null;
  }

  /* ---------- scheduler ---------- */
  function applyLayer(t) {
    layer = musicOn ? want : 0;
    for (var k = 0; k < 6; k++) {
      var g = GR[ORDER[k]], on = layer >= k + 1;
      if (on !== g.on) {
        g.on = on; g.g.gain.cancelScheduledValues(t);
        g.g.gain.setTargetAtTime(on ? 1 : 0, t, on ? 0.08 : 0.25);
      }
    }
  }
  function doStep(t, s) {
    var b = bar % 4, k, e;
    if (GR.tanpura.on && (s & 3) === 0) tanpura(t + rnd(0, 0.02), TANP[s >> 2], [0.18, 0.145, 0.145, 0.2][s >> 2]);
    if (GR.tabla.on) tablaStep(t, s, b);
    if (GR.pop.on) {
      if (s === 0 || s === 8) kick(t, 0.56);
      bassStep(t, s, b);
      if (s === 0 && (bar & 1) === 0) pad(t, 0.036);
    }
    if (GR.santoor.on) for (k = 0; k < melBar.length; k++) {
      e = melBar[k];
      if (e[0] === s) pluck(t + rnd(-0.004, 0.004), df(e[1] + 5), e[2] * 1.1, GR.santoor.g, LIM_MUSIC);
    }
    if (GR.perc.on) {
      if (s === 4 || s === 12) clap(t + rnd(-0.003, 0.003), 0.66);
      shaker(t + rnd(-0.004, 0.004), SHK[s & 3] * 0.22 * rnd(0.8, 1.1));
    }
    if (GR.bansuri.on && s === 0 && banBar) bansuri(t, banBar, 0.16);
  }
  function tick() {
    if (!ctx || hidden || ctx.state !== 'running') return;
    if (warmQ.length) ksN(warmQ.shift());
    var now = ctx.currentTime;
    if (!playing) {
      if (!musicOn || want <= 0) return;
      playing = true; nextT = now + 0.06; step = 0; bar = 0;
    }
    if (nextT < now - 0.2) { nextT = now + 0.05; step = 0; }      // fell behind: restart the bar
    while (nextT < now + LOOK) {
      if (step === 0) {
        applyLayer(nextT);
        if (layer === 0) { playing = false; return; }
        planBar();
      }
      doStep(nextT, step);
      nextT += STEP;
      if (++step === 16) { step = 0; bar++; }
    }
  }
  function safeTick() { try { tick(); } catch (e) { playing = false; } }
  function startTimer() { if (!timer) timer = setInterval(safeTick, TICK); }
  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }

  /* ---------- sacred sounds ---------- */
  var BR = [1, 2.76, 5.40, 8.93, 13.34], BA = [1, 0.5, 0.32, 0.2, 0.12], BD = [1, 0.55, 0.35, 0.22, 0.14];
  function bell(t, f, v, len, np, dest) {   // ghanta: inharmonic partials, beating fundamental
    np = np || 5; v *= 0.6;
    if (!take(np + 1, t + len, LIM_SFX)) return;
    var D = [], k;
    for (k = 0; k < np; k++) D[k] = len * BD[k];
    partials(t, f, BR.slice(0, np), BA, D, v, dest, 0.0015);
    partials(t, f * 1.004, [1], [0.45], [len * 0.8], v, dest);
    nz(t, 0.008, v * 0.3, 'bandpass', Math.min(f * 3, 9000), 1.5, dest);
  }
  var GRT = [1, 1.48, 2.02, 2.53, 3.11, 4.18, 5.43], GAM = [1, 0.7, 0.55, 0.42, 0.32, 0.22, 0.14],
    GDC = [5.5, 4.2, 3.6, 2.8, 2.2, 1.6, 1.1];
  function gong(t, f, v, dest) {
    if (!take(7, t + 5.6, LIM_SFX)) return;
    for (var k = 0; k < 7; k++) {
      var g = gain(0, dest), p = g.gain;
      p.setValueAtTime(0, t); p.linearRampToValueAtTime(v * GAM[k], t + 0.004 + k * 0.035);
      p.exponentialRampToValueAtTime(0.0001, t + GDC[k]);
      var o = osc('sine', f * GRT[k], t, t + GDC[k] + 0.05, g);
      o.frequency.linearRampToValueAtTime(f * GRT[k] * 0.993, t + 3);
    }
    nz(t, 0.06, v * 0.5, 'lowpass', 300, 0.8, dest);
  }
  function swell(t, v, dest) {   // low Sa rising out of silence
    var end = t + 3.6;
    if (!take(2, end, LIM_SFX)) return;
    var g = gain(0, filt('lowpass', 500, 0.7, dest)), p = g.gain;
    p.setValueAtTime(0, t); p.linearRampToValueAtTime(v, t + 0.9); p.exponentialRampToValueAtTime(0.0001, end);
    osc('sine', df(-5), t, end, g); osc('triangle', df(0), t, end, gain(0.6, g));
  }
  function conch(t, i, dest) {   // shankh: breathy horn, slow attack, rising slightly
    var f = df(5 + i), dur = 2.6, end = t + dur;
    if (!take(4, end, LIM_SFX)) return;
    var g = gain(0, dest), p = g.gain, lp = filt('lowpass', f * 1.2, 2.5, g);
    p.setValueAtTime(0, t); p.linearRampToValueAtTime(0.14, t + 0.8);
    p.setValueAtTime(0.14, t + 1.7); p.exponentialRampToValueAtTime(0.0001, end);
    lp.frequency.setValueAtTime(f * 1.2, t); lp.frequency.exponentialRampToValueAtTime(f * 5, t + 0.9);
    lp.frequency.exponentialRampToValueAtTime(f * 3, end);
    var o1 = osc('sawtooth', f * 0.96, t, end, lp), o2 = osc('sawtooth', f * 0.966, t, end, lp);
    o1.frequency.exponentialRampToValueAtTime(f, t + 0.9); o1.frequency.linearRampToValueAtTime(f * 1.012, end);
    o2.frequency.exponentialRampToValueAtTime(f * 1.005, t + 0.9); o2.frequency.linearRampToValueAtTime(f * 1.017, end);
    var lg = gain(0); lg.connect(o1.frequency); lg.connect(o2.frequency);
    lg.gain.setValueAtTime(0, t + 0.9); lg.gain.linearRampToValueAtTime(f * 0.004, t + 1.6);
    osc('sine', 4.6, t, end, lg);
    noiseSrc(t, end, filt('bandpass', f * 2.5, 0.8, gain(0.3, g)));
  }
  /* Om: buzzy voice at Sa through formants, aa -> oo -> mm */
  function om(t, v, dest) {
    var dur = 4.4, end = t + dur, k;
    if (!take(5, end, LIM_SFX + 10)) return;
    var out = gain(0, dest), p = out.gain, src = gain(1);
    p.setValueAtTime(0, t); p.linearRampToValueAtTime(v, t + 0.7);
    p.setValueAtTime(v, t + 3.3); p.exponentialRampToValueAtTime(0.0001, end);
    var o1 = osc('sawtooth', SA, t, end, src), o2 = osc('sawtooth', SA * 1.004, t, end, src);
    osc('sawtooth', SA / 2, t, end, gain(0.5, src));
    var vg = gain(SA * 0.004); vg.connect(o1.frequency); vg.connect(o2.frequency);
    osc('sine', 4.8, t, end, vg);
    var AF = [700, 1100, 2600], AG = [1, 0.5, 0.18], OF = [300, 870, 2250], OG = [1, 0.32, 0.06], Q = [8, 10, 13], FG = 3.2;
    for (k = 0; k < 3; k++) {
      var fg = gain(0, out), bp = filt('bandpass', AF[k], Q[k], fg); src.connect(bp);
      bp.frequency.setValueAtTime(AF[k], t + 1.5); bp.frequency.linearRampToValueAtTime(OF[k], t + 2.3);
      fg.gain.setValueAtTime(AG[k] * FG, t); fg.gain.setValueAtTime(AG[k] * FG, t + 1.5);
      fg.gain.linearRampToValueAtTime(OG[k] * FG, t + 2.3); fg.gain.linearRampToValueAtTime(0, t + 3.0);
    }
    var hg = gain(0, out), hl = filt('lowpass', 300, 0.8, hg); src.connect(hl);
    hg.gain.setValueAtTime(0, t + 2.2); hg.gain.linearRampToValueAtTime(1.6, t + 3.0);
  }
  function duck(t, dur) {
    var g = duckG.gain; g.cancelScheduledValues(t);
    g.setTargetAtTime(0.4, t, 0.15); g.setTargetAtTime(1, t + dur, 0.6);
  }

  function sfx(name, i) {
    if (!ctx || !soundOn || ctx.state !== 'running') return;
    var t = ctx.currentTime + 0.012, d = sfxBus, k, x;
    try {
      switch (name) {
        case 'bindu': bell(t, df(5), 0.3, 4.5, 5, d); swell(t, 0.13, d); break;
        case 'place': i = clampi(i, 0, 8); bell(t, df(15), 0.07, 1.4, 3, d); pluck(t + 0.02, df(5 + i), 0.55, d); break;
        case 'perfect':
          for (k = 0; k < 6; k++) bell(t + k * 0.045, df(15 + k), 0.08, 0.9, 3, d);
          if (take(1, t + 0.6, LIM_SFX)) nz(t, 0.5, 0.04, 'highpass', 7000, 0.7, d, 0.25);
          break;
        case 'slide':
          if (ctx.currentTime - lastSlide < 1 / 12) return;
          lastSlide = ctx.currentTime;
          if (!take(1, t + 0.03, LIM_SFX)) return;
          x = gain(0, d); perc(x, t, 0.001, 0.025, 0.012); osc('sine', 2800, t, t + 0.03, x);
          break;
        case 'tap': pluck(t, df(5 + clampi(i, 0, 1e6) % 10), 0.6, d); break;
        case 'ring':
          i = clampi(i, 0, 4);
          [0, 2, 3, 5].forEach(function (o, j) { pluck(t + j * 0.05, df(5 + i + o), 0.36 + j * 0.04, d); });
          bell(t + 0.2, df(15 + i), 0.06, 1.5, 3, d);
          break;
        case 'petal':
          x = 5 + Math.round((clampi(i, 0, 1e6) % 16) * 10 / 15);
          pluck(t, df(x), 0.4, d); bell(t, df(x + 10), 0.035, 0.7, 2, d);
          break;
        case 'circle': gong(t, [df(0), df(-2), df(-5)][clampi(i, 0, 2)], 0.22, d); break;
        case 'gate': conch(t, clampi(i, 0, 3), d); break;
        case 'enclosure': i = clampi(i, 0, 8); bell(t, df(Math.round(12 - i * 1.5)), 0.24, 3 + i * 0.25, 5, d); break;
        case 'complete':
          for (k = 0; k < 11; k++) bell(t + k * 0.085, df(15 - k), 0.07, 1.2, 3, d);
          bell(t + 0.95, df(5), 0.28, 5, 5, d); bell(t + 0.95, df(0), 0.2, 6, 5, d);
          om(t + 1.7, 0.22, d); duck(t, 6.5);
          break;
        case 'om': om(t, 0.22, d); duck(t, 4.6); break;
        case 'miss':
          pluck(t, 110, 0.4, filt('lowpass', 700, 0.7, d), LIM_SFX, ks(110, 0.35, 0.25));
          break;
        case 'ui':
          if (!take(1, t + 0.05, LIM_SFX)) return;
          x = gain(0, d); perc(x, t, 0.001, 0.07, 0.025); osc('sine', 1600, t, t + 0.04, x);
          nz(t, 0.004, 0.03, 'highpass', 4000, 0.7, d);
          break;
      }
    } catch (e) { /* never let a sound break the game */ }
  }

  /* ---------- public controls ---------- */
  function fadeBus(bus, v) {
    var n = ctx.currentTime; bus.gain.cancelScheduledValues(n); bus.gain.setTargetAtTime(v, n, 0.08);
  }
  function unlock() {
    try {
      if (!ctx) {
        var AC = root.AudioContext || root.webkitAudioContext;
        if (!AC) return false;
        try { ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { ctx = new AC(); }
        try { build(); } catch (e) { try { ctx.close(); } catch (e2) { } ctx = null; return false; }
        ctx.onstatechange = function () { if (ctx.state === 'running') unlocked = true; };
        for (var d = 3; d <= 15; d++) warmQ.push(df(d));
      }
      if (!hidden && ctx.state !== 'running' && ctx.state !== 'closed') {
        var s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, 22050);
        s.connect(ctx.destination); s.start(0);                        // iOS gesture unlock
        var pr = ctx.resume();
        if (pr && pr.then) pr.then(function () { if (ctx.state === 'running') unlocked = true; }, function () {});
      }
      if (ctx.state === 'running') unlocked = true;
      if (!hidden) startTimer();
    } catch (e) { }
    return unlocked;
  }
  function setMusic(on) {
    musicOn = !!on;
    if (!ctx) return;
    fadeBus(musicBus, musicOn ? MUSIC_LVL : 0);
    if (!musicOn) playing = false;
  }
  function setSound(on) { soundOn = !!on; if (ctx) fadeBus(sfxBus, soundOn ? SFX_LVL : 0); }
  function setLayer(n) { want = clampi(Math.round(+n || 0), 0, 6); }
  function onVis() {
    hidden = !!document.hidden;
    if (!ctx) return;
    if (hidden) {
      stopTimer();
      if (ctx.state === 'running') { wasRunning = true; ctx.suspend(); }
    } else {
      if (wasRunning) { wasRunning = false; ctx.resume(); }
      startTimer();
    }
  }
  if (typeof document !== 'undefined' && document.addEventListener) {
    hidden = !!document.hidden;
    document.addEventListener('visibilitychange', onVis);
  }

  SY.audio = {
    unlock: unlock,
    setMusic: setMusic,
    setSound: setSound,
    setLayer: setLayer,
    sfx: sfx,
    isUnlocked: function () { return !!ctx && unlocked && ctx.state !== 'closed'; }
  };
})();

/* ---- geom.js ---- */
/* Sri Yantra geometry: nine triangles (circle radius 100, centre 0,0, y down) from texample.net/sri-yantra (CC BY-SA 4.0), checked; faces computed with shapely: odd containment depth = the 43 triangles. */
globalThis.SY=globalThis.SY||{};
SY.GEOM={"tris":[{"id":"D1","up":false,"base":-26.7949,"apex":100,"half":96.3433,"mark":17,"apexOn":"bottom"},{"id":"U1","up":true,"base":24.2466,"apex":-100,"half":97.016,"mark":30,"apexOn":"top"},{"id":"U3","up":true,"base":70.0383,"apex":-26.7949,"half":51.2818,"mark":42,"apexOn":"D1"},{"id":"D5","up":false,"base":-5.2022,"apex":24.2466,"half":25.3881,"mark":23,"apexOn":"U1"},{"id":"D2","up":false,"base":-46.878,"apex":70.0383,"half":69.0162,"mark":12,"apexOn":"U3"},{"id":"U4","up":true,"base":10.6601,"apex":-46.878,"half":35.0511,"mark":27,"apexOn":"D2"},{"id":"D3","up":false,"base":-71.895,"apex":10.6601,"half":59.5143,"mark":6,"apexOn":"U4"},{"id":"U2","up":true,"base":47.9232,"apex":-71.895,"half":71.7353,"mark":36,"apexOn":"D3"},{"id":"D4","up":false,"base":-15.6924,"apex":47.9232,"half":33.6486,"mark":20,"apexOn":"U2"}],"faces":[{"r":"r14","p":[[-96.34,-26.79],[-77.02,-1.36],[-57.16,-26.79]],"c":[-76.84,-18.31]},{"r":"gap","p":[[-77.02,-1.36],[-57.56,24.25],[-42.19,-1.43],[-57.16,-26.79]],"c":[-58.48,-1.33]},{"r":"r14","p":[[-57.56,24.25],[-77.02,-1.36],[-97.02,24.25]],"c":[-77.2,15.71]},{"r":"gap","p":[[-57.56,24.25],[-39.57,47.92],[-27.03,24.25]],"c":[-41.39,32.14]},{"r":"r14","p":[[-39.57,47.92],[-57.56,24.25],[-71.74,47.92]],"c":[-56.29,40.03]},{"r":"gap","p":[[-39.57,47.92],[-22.77,70.04],[0.0,70.04],[-13.05,47.92]],"c":[-18.85,58.98]},{"r":"r14","p":[[-22.77,70.04],[-39.57,47.92],[-51.28,70.04]],"c":[-37.87,62.67]},{"r":"r14","p":[[-22.77,70.04],[0.0,100.0],[22.77,70.04],[0.0,70.04]],"c":[0.0,77.53]},{"r":"gap","p":[[22.77,70.04],[39.57,47.92],[13.05,47.92],[0.0,70.04]],"c":[18.85,58.98]},{"r":"r14","p":[[39.57,47.92],[22.77,70.04],[51.28,70.04]],"c":[37.87,62.67]},{"r":"gap","p":[[39.57,47.92],[57.56,24.25],[27.03,24.25]],"c":[41.39,32.14]},{"r":"r14","p":[[57.56,24.25],[39.57,47.92],[71.74,47.92]],"c":[56.29,40.03]},{"r":"gap","p":[[57.56,24.25],[77.02,-1.36],[57.16,-26.79],[42.19,-1.43]],"c":[58.48,-1.33]},{"r":"r14","p":[[77.02,-1.36],[57.56,24.25],[97.02,24.25]],"c":[77.2,15.71]},{"r":"r14","p":[[77.02,-1.36],[96.34,-26.79],[57.16,-26.79]],"c":[76.84,-18.31]},{"r":"r10o","p":[[57.16,-26.79],[27.0,-26.79],[33.65,-15.69],[42.19,-1.43]],"c":[40.0,-17.68]},{"r":"gap","p":[[27.0,-26.79],[57.16,-26.79],[41.48,-46.88]],"c":[41.88,-33.49]},{"r":"r10i","p":[[27.0,-26.79],[12.23,-26.79],[19.0,-15.69]],"c":[19.41,-23.09]},{"r":"gap","p":[[12.23,-26.79],[27.0,-26.79],[14.98,-46.88],[0.0,-46.88]],"c":[13.55,-36.84]},{"r":"gap","p":[[12.23,-26.79],[0.0,-26.79],[5.88,-15.69],[19.0,-15.69]],"c":[9.28,-21.24]},{"r":"r10i","p":[[0.0,-26.79],[12.23,-26.79],[0.0,-46.88],[-12.23,-26.79]],"c":[0.0,-31.81]},{"r":"gap","p":[[0.0,-26.79],[-12.23,-26.79],[-19.0,-15.69],[-5.88,-15.69]],"c":[-9.28,-21.24]},{"r":"r10i","p":[[-12.23,-26.79],[-27.0,-26.79],[-19.0,-15.69]],"c":[-19.41,-23.09]},{"r":"gap","p":[[-27.0,-26.79],[-12.23,-26.79],[0.0,-46.88],[-14.98,-46.88]],"c":[-13.55,-36.84]},{"r":"r10o","p":[[-27.0,-26.79],[-57.16,-26.79],[-42.19,-1.43],[-33.65,-15.69]],"c":[-40.0,-17.68]},{"r":"gap","p":[[-57.16,-26.79],[-27.0,-26.79],[-41.48,-46.88]],"c":[-41.88,-33.49]},{"r":"r14","p":[[-57.16,-26.79],[-41.48,-46.88],[-69.02,-46.88]],"c":[-55.89,-40.18]},{"r":"r14","p":[[-41.48,-46.88],[-21.95,-71.9],[-59.51,-71.9]],"c":[-40.98,-63.56]},{"r":"gap","p":[[-21.95,-71.9],[-41.48,-46.88],[-14.98,-46.88],[0.0,-71.9]],"c":[-19.6,-59.39]},{"r":"r14","p":[[0.0,-100.0],[-21.95,-71.9],[0.0,-71.9],[21.95,-71.9]],"c":[0.0,-78.93]},{"r":"r14","p":[[21.95,-71.9],[41.48,-46.88],[59.51,-71.9]],"c":[40.98,-63.56]},{"r":"gap","p":[[41.48,-46.88],[21.95,-71.9],[0.0,-71.9],[14.98,-46.88]],"c":[19.6,-59.39]},{"r":"r14","p":[[41.48,-46.88],[57.16,-26.79],[69.02,-46.88]],"c":[55.89,-40.18]},{"r":"r10o","p":[[27.03,24.25],[57.56,24.25],[42.19,-1.43],[35.05,10.66]],"c":[40.46,14.43]},{"r":"gap","p":[[27.03,24.25],[12.52,24.25],[0.0,47.92],[13.05,47.92]],"c":[13.15,36.09]},{"r":"r10i","p":[[12.52,24.25],[27.03,24.25],[19.84,10.66]],"c":[19.8,19.72]},{"r":"r10i","p":[[12.52,24.25],[0.0,24.25],[-12.52,24.25],[0.0,47.92]],"c":[0.0,30.17]},{"r":"gap","p":[[0.0,24.25],[12.52,24.25],[19.71,10.66],[11.71,10.66]],"c":[10.98,17.45]},{"r":"gap","p":[[-12.52,24.25],[0.0,24.25],[-11.71,10.66],[-19.71,10.66]],"c":[-10.98,17.45]},{"r":"gap","p":[[-12.52,24.25],[-27.03,24.25],[-13.05,47.92],[0.0,47.92]],"c":[-13.15,36.09]},{"r":"r10i","p":[[-27.03,24.25],[-12.52,24.25],[-19.71,10.66]],"c":[-19.75,19.72]},{"r":"r10o","p":[[-57.56,24.25],[-27.03,24.25],[-35.05,10.66],[-42.19,-1.43]],"c":[-40.46,14.43]},{"r":"r10o","p":[[-27.03,24.25],[-39.57,47.92],[-13.05,47.92]],"c":[-26.55,40.03]},{"r":"gap","p":[[-27.03,24.25],[-19.84,10.66],[-35.05,10.66]],"c":[-27.31,15.19]},{"r":"r10i","p":[[-19.84,10.66],[-26.84,-2.82],[-35.05,10.66]],"c":[-27.24,6.17]},{"r":"gap","p":[[-19.77,10.54],[-16.74,4.82],[-25.39,-5.2],[-26.84,-2.82]],"c":[-22.18,1.83]},{"r":"r8","p":[[-16.74,4.82],[-19.77,10.54],[-11.71,10.66]],"c":[-16.07,8.67]},{"r":"r8","p":[[-16.74,4.82],[-11.44,-5.2],[-25.39,-5.2]],"c":[-17.86,-1.86]},{"r":"gap","p":[[-11.44,-5.2],[-16.74,4.82],[-11.71,10.66],[0.0,10.66]],"c":[-9.97,5.24]},{"r":"r8","p":[[-11.44,-5.2],[-5.88,-15.69],[-19.0,-15.69]],"c":[-12.11,-12.19]},{"r":"gap","p":[[-5.88,-15.69],[-11.44,-5.2],[11.44,-5.2],[5.88,-15.69]],"c":[0.0,-10.45]},{"r":"r8","p":[[0.0,-26.79],[-5.88,-15.69],[5.88,-15.69]],"c":[0.0,-19.39]},{"r":"r8","p":[[5.88,-15.69],[11.44,-5.2],[19.0,-15.69]],"c":[12.11,-12.19]},{"r":"r8","p":[[11.44,-5.2],[16.74,4.82],[25.39,-5.2]],"c":[17.86,-1.86]},{"r":"gap","p":[[16.74,4.82],[11.44,-5.2],[0.0,10.66],[11.71,10.66]],"c":[9.97,5.24]},{"r":"gap","p":[[16.74,4.82],[19.77,10.54],[26.84,-2.82],[25.39,-5.2]],"c":[22.18,1.83]},{"r":"r8","p":[[19.77,10.54],[16.74,4.82],[11.71,10.66]],"c":[16.07,8.67]},{"r":"r10i","p":[[19.77,10.54],[35.05,10.66],[26.84,-2.82]],"c":[27.22,6.13]},{"r":"gap","p":[[19.84,10.66],[27.03,24.25],[35.05,10.66]],"c":[27.31,15.19]},{"r":"r10o","p":[[39.57,47.92],[27.03,24.25],[13.05,47.92]],"c":[26.55,40.03]},{"r":"gap","p":[[-33.65,-15.69],[-42.19,-1.43],[-35.05,10.66],[-26.84,-2.82]],"c":[-34.43,-2.32]},{"r":"gap","p":[[-27.0,-26.79],[-33.65,-15.69],[-19.0,-15.69]],"c":[-26.55,-19.39]},{"r":"r10o","p":[[-27.0,-26.79],[-14.98,-46.88],[-41.48,-46.88]],"c":[-27.82,-40.18]},{"r":"r10o","p":[[0.0,-71.9],[-14.98,-46.88],[0.0,-46.88],[14.98,-46.88]],"c":[0.0,-53.14]},{"r":"r10o","p":[[14.98,-46.88],[27.0,-26.79],[41.48,-46.88]],"c":[27.82,-40.18]},{"r":"gap","p":[[33.65,-15.69],[27.0,-26.79],[19.0,-15.69]],"c":[26.55,-19.39]},{"r":"gap","p":[[42.19,-1.43],[33.65,-15.69],[26.84,-2.82],[35.05,10.66]],"c":[34.43,-2.32]},{"r":"r10o","p":[[13.05,47.92],[0.0,47.92],[-13.05,47.92],[0.0,70.04]],"c":[0.0,53.45]},{"r":"gap","p":[[-11.44,-5.2],[-19.0,-15.69],[-25.39,-5.2]],"c":[-18.61,-8.7]},{"r":"r1","p":[[-11.44,-5.2],[0.0,10.66],[11.44,-5.2]],"c":[0.0,0.09]},{"r":"gap","p":[[19.0,-15.69],[11.44,-5.2],[25.39,-5.2]],"c":[18.61,-8.7]},{"r":"r10i","p":[[-26.84,-2.82],[-25.39,-5.2],[-19.0,-15.69],[-33.65,-15.69]],"c":[-26.22,-9.85]},{"r":"r10i","p":[[19.0,-15.69],[25.39,-5.2],[26.84,-2.82],[33.65,-15.69]],"c":[26.22,-9.85]},{"r":"r8","p":[[11.71,10.66],[0.0,10.66],[-11.71,10.66],[0.0,24.25]],"c":[0.0,14.06]}]};

/* ---- lore.js ---- */
/* Sri Yantra lore used by the game. Every statement here is taken from the sources listed in SY.SOURCES.
   Avarana names, Chakreshvaris and yogini classes: shivashakti.com/shripuja and en.wikipedia.org/wiki/Sri_Yantra.
   Drawing practice: Saundaryalahari commentaries of Kaivalyashrama and Lakshmidhara (as reported in Kavi Mahesh's 2023
   IJSR paper and the "Brief notes on Sri Chakra" pdf); Sri Vidya Ratna Sutras' centre-outward list (Kavi Mahesh 2023).
   Yoginis of the outer ten: Kulottirna (Sreevidya Tantram commentary on Saundaryalahari 11), Kulakula (shivashakti.com). */
(function (SY) {
  'use strict';

  // The nine enclosures, numbered from the outside inward, the order of worship.
  SY.AVARANAS = [
    { key: 'bhupura', name: 'Trailokya Mohana Chakra', meaning: 'Enchanter of the three worlds',
      shape: 'The bhupura: the earth square of three lines with four gates', ruler: 'Tripura',
      yogini: 'Prakata yoginis (the manifest ones)' },
    { key: 'p16', name: 'Sarvasha Paripuraka Chakra', meaning: 'Fulfiller of all hopes',
      shape: 'The lotus of sixteen petals', ruler: 'Tripureshi', yogini: 'Gupta yoginis (the hidden ones)' },
    { key: 'p8', name: 'Sarva Sankshobhana Chakra', meaning: 'Stirrer of all',
      shape: 'The lotus of eight petals', ruler: 'Tripurasundari', yogini: 'Guptatara yoginis (the more hidden ones)' },
    { key: 'r14', name: 'Sarva Saubhagyadayaka Chakra', meaning: 'Giver of all good fortune',
      shape: 'The fourteen triangles (chaturdashara)', ruler: 'Tripuravasini', yogini: 'Sampradaya yoginis (of the tradition)' },
    { key: 'r10o', name: 'Sarvartha Sadhaka Chakra', meaning: 'Accomplisher of all aims',
      shape: 'The outer ten triangles (bahirdashara)', ruler: 'Tripurashri', yogini: 'Kulottirna yoginis (called Kulakula in some puja texts)' },
    { key: 'r10i', name: 'Sarva Rakshakara Chakra', meaning: 'Protector of all',
      shape: 'The inner ten triangles (antardashara)', ruler: 'Tripuramalini', yogini: 'Nigarbha yoginis' },
    { key: 'r8', name: 'Sarva Rogahara Chakra', meaning: 'Remover of all ills',
      shape: 'The eight triangles (ashtakona)', ruler: 'Tripurasiddha', yogini: 'Rahasya yoginis (the secret ones)' },
    { key: 'r1', name: 'Sarva Siddhiprada Chakra', meaning: 'Giver of all attainments',
      shape: 'The central triangle (trikona), pointing down', ruler: 'Tripuramba', yogini: 'Atirahasya yoginis (the most secret ones)' },
    { key: 'bindu', name: 'Sarvanandamaya Chakra', meaning: 'Full of all bliss',
      shape: 'The bindu, the central point', ruler: 'Lalita Maha Tripurasundari, the Devi herself',
      yogini: 'Here the Devi herself is worshipped' }
  ];

  // The five rings of the 43 triangles, listed from the centre outward (1, 8, 10, 10, 14).
  SY.RINGS = [
    { key: 'r1', count: 1, name: 'Trikona', note: 'the central triangle' },
    { key: 'r8', count: 8, name: 'Ashtakona', note: 'eight triangles' },
    { key: 'r10i', count: 10, name: 'Antardashara', note: 'inner ten triangles' },
    { key: 'r10o', count: 10, name: 'Bahirdashara', note: 'outer ten triangles' },
    { key: 'r14', count: 14, name: 'Chaturdashara', note: 'fourteen triangles' }
  ];

  SY.LEARN = [
    ['What the Sri Yantra is', 'The Sri Yantra (Sri Chakra) is the yantra of the Shri Vidya tradition, the geometric form of the Devi Lalita Tripurasundari. Nine triangles interlock around a central point: four point up and are called Shiva triangles, five point down and are called Shakti triangles. Together they form 43 small triangles, inside a lotus of eight petals, a lotus of sixteen petals, three circles and the bhupura, the earth square with four gates.'],
    ['How it is drawn', 'The centre, the vertical diameter and a circle are laid down first, only as reference. The diameter is divided into 48 parts and nine horizontal lines are drawn at parts 6, 12, 17, 20, 23, 27, 30, 36 and 42. The two ends of each line are joined to the centre of another line, and that makes the nine triangles. This method is given in the Saundaryalahari commentaries of Kaivalyashrama and Lakshmidhara. The Sri Vidya Ratna Sutras list the parts from the centre outward: the bindu, the triangles, the eight petals, the sixteen petals, the three circles and the earth square, which is the order the outer parts are drawn here. The bindu is the last point drawn, at the centre of the innermost triangle.'],
    ['Why this game uses refined lines', 'Drawn with whole-number marks, the lines do not meet exactly at every crossing. This game uses a refined version of the same nine lines so that every meeting point is exact. Each line still shows its traditional mark.'],
    ['The 43 triangles', 'Counted from the centre outward: the trikona (1), the ashtakona (8), the inner ten (10), the outer ten (10) and the fourteen (14). 1 + 8 + 10 + 10 + 14 = 43.'],
    ['Two directions', 'Srishti, manifestation, reads the chakra from the centre outward. Samhara, also called laya, gathers it back from the bhupura inward to the bindu; this inward path is the path of the sadhaka. In the navavarana puja the nine enclosures are counted from the bhupura and worshipped one by one inward, ending at the bindu.'],
    ['About this game', 'This is a learning game, not a ritual and not a substitute for initiation (diksha) or a teacher. Ritual procedures in Shri Vidya are taught by a guru. The music is original and made in code, in raga Bhupali (Mohanam).']
  ];

  SY.SOURCES = [
    ['Sri Yantra, Wikipedia', 'https://en.wikipedia.org/wiki/Sri_Yantra'],
    ['Shri Yantra puja, shivashakti.com', 'https://shivashakti.com/shripuja'],
    ['What Is Sri Chakra?, srividya.net', 'https://srividya.net/?p=12610'],
    ['Kavi Mahesh, Understanding the geometry of Sri Chakra, International Journal of Sanskrit Research, 2023', 'https://www.anantaajournal.com/archives/2023/vol9issue6/PartD/9-6-39-715.pdf'],
    ['Brief notes on Sri Chakra: construction and archana', 'https://srilalithatripurasundari.wordpress.com/wp-content/uploads/2012/06/brief-notes-on-sri-chakra-yantra-definition-construction-and-archana-procedure.pdf'],
    ['Geometry of Srichakra, Vagmi', 'https://www.vagmionline.com/html/downloads/Geometry_Of_SriChakra.pdf'],
    ['Saundaryalahari verses 11 to 20 with commentary, Sreevidya Tantram', 'https://sreevidyatantram.blogspot.com/2017/04/saundaryalahari-11-20.html'],
    ['Sri Yantra: mathematical construction (triangle data, CC BY-SA 4.0), texample.net', 'https://texample.net/sri-yantra/']
  ];
})(globalThis.SY = globalThis.SY || {});

/* ---- game.js ---- */
/* Sri Yantra: draw the yantra in the traditional order, then walk its nine enclosures inward. Plain JS + Canvas 2D. */
(function (SY) {
  'use strict';
  const A = SY.audio || { unlock() {}, setMusic() {}, setSound() {}, setLayer() {}, sfx() {} };
  const G = SY.GEOM;

  // ---------- The game's own colours: temple night, marigold and vermilion ----------
  const THEME = { id: 'yantra', name: 'Yantra', dark: true, t: { '--bg': '#120a2a', '--panel-bg': '#1d1240', '--border': '#3b2a6e', '--control-border': '#7a62c4', '--text': '#fff6e3', '--text-dim': '#c9b8ec', '--accent': '#ffb627', '--on-accent': '#2a1200', '--error': '#ff5a4e', '--gold': '#ffd166' } };

  // ---------- Settings ----------
  const SKEY = 'sriyantra.settings.v1', PKEY = 'sriyantra.progress.v1';
  function readJSON(k) { try { const s = localStorage.getItem(k); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
  function writeJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage may be off */ } }
  // Saved data is only trusted after it is checked: known keys, right types, sensible ranges. Anything else falls back to defaults.
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function cleanSettings(d) {
    const out = { music: true, sound: true, vibration: true, reduced: false };
    if (isObj(d)) for (const k of Object.keys(out)) if (own(d, k) && typeof d[k] === 'boolean') out[k] = d[k];
    return out;
  }
  const settings = cleanSettings(readJSON(SKEY));
  function saveSettings() { writeJSON(SKEY, settings); }
  const theme = THEME;
  function applyTheme() {
    const r = document.documentElement.style;
    for (const k in theme.t) r.setProperty(k, theme.t[k]);
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', theme.t['--bg']);
  }
  function buzz(ms) { if (settings.vibration && navigator.vibrate) { try { navigator.vibrate(ms); } catch (e) { /* ignore */ } } }

  // ---------- Geometry ----------
  const TRI = {}; G.tris.forEach(t => { TRI[t.id] = t; });
  const LINE_ORDER = ['D3', 'D2', 'D1', 'D4', 'D5', 'U4', 'U1', 'U2', 'U3'];   // top to bottom: marks 6..42
  const JOIN_ORDER = ['D1', 'U1', 'U3', 'D5', 'D2', 'U4', 'D3', 'U2', 'D4'];   // each tip rests on a line already joined
  const lineNo = id => LINE_ORDER.indexOf(id) + 1;
  const P8 = [100, 128], P16 = [132, 160], CIRC = [167, 173, 179];
  const SQ = [188, 195, 202];
  // T-shaped gates, nested so the three lines never cross: neck half-width, neck top, bar half-width, bar top
  const GATE = [{ w: 10, g1: 196, b: 22, g2: 204 }, { w: 26, g1: 203, b: 38, g2: 211 }, { w: 42, g1: 210, b: 54, g2: 218 }];
  const EXTENT = 224;
  const FACES = G.faces;
  const ringFaces = {}; FACES.forEach(f => { (ringFaces[f.r] = ringFaces[f.r] || []).push(f); });
  const ringSpan = {};
  for (const k in ringFaces) {
    let lo = 1e9, hi = 0;
    ringFaces[k].forEach(f => f.p.forEach(p => { const d = Math.hypot(p[0], p[1]); lo = Math.min(lo, d); hi = Math.max(hi, d); }));
    ringSpan[k] = [k === 'r1' ? 0 : lo, hi];
  }
  const COL = {
    shiva: '#3fb8ff', shakti: '#ff3d7f', r1: '#e01e37', r8: '#ff4f9a', r10i: '#ffd23f', r10o: '#1fd1a5', r14: '#3a86ff',
    p8: '#ff9f1c', p16: '#ff5c8a', circ: '#8f5bff', sq: ['#e91e63', '#ffb300', '#00a896'], bindu: '#fff3b0'
  };

  // ---------- Steps ----------
  const STEPS = [
    { id: 'ref', title: 'Reference centre', layer: 1, n: 1 },
    { id: 'lines', title: 'The nine lines', layer: 2, n: 9 },
    { id: 'join', title: 'The nine triangles', layer: 2, n: 9 },
    { id: 'rings', title: 'The 43 triangles', layer: 3, n: 5 },
    { id: 'p8', title: 'Eight petals', layer: 4, n: 8 },
    { id: 'p16', title: 'Sixteen petals', layer: 4, n: 16 },
    { id: 'circles', title: 'Three circles', layer: 5, n: 3 },
    { id: 'square', title: 'The bhupura', layer: 5, n: 3 },
    { id: 'gates', title: 'Four gates', layer: 6, n: 4 },
    { id: 'bindu', title: 'The bindu', layer: 6, n: 1 }
  ];

  // ---------- State ----------
  const fresh = () => ({ step: 0, sub: 0, exact: 0, tries: 0, drawn: false, journeyDone: false });
  const isInt = (v, lo, hi) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
  function cleanProg(d) {
    const out = fresh();
    if (!isObj(d) || !own(d, 'step') || !isInt(d.step, 0, STEPS.length)) return out;
    out.step = d.step;
    const n = out.step < STEPS.length ? STEPS[out.step].n : 1;
    if (own(d, 'sub') && isInt(d.sub, 0, n - 1)) out.sub = d.sub;
    if (own(d, 'exact') && isInt(d.exact, 0, 1e6)) out.exact = d.exact;
    if (own(d, 'tries') && isInt(d.tries, 0, 1e6)) out.tries = d.tries;
    out.drawn = own(d, 'drawn') && d.drawn === true && out.step === STEPS.length;
    out.journeyDone = own(d, 'journeyDone') && d.journeyDone === true && out.drawn;
    return out;
  }
  let prog = cleanProg(readJSON(PKEY));
  function saveProg() { writeJSON(PKEY, prog); }
  let mode = 'home';          // home | draw | done | journey
  let jStep = 0;              // journey enclosure 0..8
  let slider = null;          // { y, target, kind:'line'|'tip', id }
  let pulse = null;           // timing ring for circles / square: { r, dir, target }
  let hintOn = false, misses = 0;
  const particles = [];
  const bloom = {};           // animation start times for built pieces
  let t0 = performance.now(), now = 0;

  // ---------- Canvas ----------
  const cv = document.getElementById('scene'); let ctx = cv.getContext('2d');
  let W = 0, H = 0, DPR = 1, S = 1, CX = 0, CY = 0;
  let areaTop = 60, areaBot = 120, fitPx = 300, curExt = EXTENT;
  const STEP_EXT = { ref: 112, lines: 112, join: 112, rings: 112, p8: 136, p16: 166, circles: 186, square: 224, gates: 224, bindu: 44 };
  const JOURNEY_EXT = [224, 168, 138, 112, 96, 74, 56, 40, 34];
  function targetExt() {
    if (mode === 'draw') { const st = STEPS[prog.step]; return st ? STEP_EXT[st.id] : EXTENT; }
    if (mode === 'journey') return JOURNEY_EXT[jStep];
    return EXTENT;
  }
  function layout() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    const tb = document.querySelector('.topbar'), bb = document.querySelector('.bottombar'), card = document.querySelector('.card');
    areaTop = tb && tb.offsetParent ? tb.offsetHeight : 0;
    if (card && card.offsetParent && card.textContent) { card.style.top = (areaTop + 6) + 'px'; areaTop += card.offsetHeight + 10; }
    areaBot = bb && bb.offsetParent ? bb.offsetHeight : 0;
    if (mode === 'home') { const hp = document.querySelector('.home-panel'); areaTop = 10; areaBot = hp ? hp.offsetHeight + 24 : 0; }
    const ah = Math.max(120, H - areaTop - areaBot - 8);
    fitPx = Math.min(W - 12, ah);
    S = fitPx / (2 * curExt);
    CX = W / 2; CY = areaTop + 4 + ah / 2;
    const toast = document.querySelector('.toast'); if (toast) toast.style.top = (CY - 30) + 'px';
  }
  const toWorld = (px, py) => [(px - CX) / S, (py - CY) / S];

  // ---------- Drawing helpers ----------
  function rgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')';
  }
  function ink(a) { return theme.dark ? 'rgba(255,240,205,' + a + ')' : 'rgba(40,30,60,' + a + ')'; }
  function ease(x) { x = Math.max(0, Math.min(1, x)); return 1 - Math.pow(1 - x, 3); }
  function grow(key, dur) { const s = bloom[key]; if (s === undefined) return 1; return settings.reduced ? 1 : ease((now - s) / (dur || 600)); }
  function poly(pts) { ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); }
  function triPts(t, apexY) { return [[-t.half, t.base], [0, apexY === undefined ? t.apex : apexY], [t.half, t.base]]; }
  function petalPath(r0, r1, ang, half) {
    const a0 = ang - half, a1 = ang + half, rm = r0 + (r1 - r0) * 0.55;
    ctx.beginPath();
    ctx.moveTo(r0 * Math.cos(a0), r0 * Math.sin(a0));
    ctx.quadraticCurveTo(rm * Math.cos(a0 - half * 0.15), rm * Math.sin(a0 - half * 0.15), r1 * Math.cos(ang), r1 * Math.sin(ang));
    ctx.quadraticCurveTo(rm * Math.cos(a1 + half * 0.15), rm * Math.sin(a1 + half * 0.15), r0 * Math.cos(a1), r0 * Math.sin(a1));
    ctx.arc(0, 0, r0, a1, a0, true);
    ctx.closePath();
  }
  const petalAng = (n, i) => -Math.PI / 2 + i * 2 * Math.PI / n + (n === 16 ? Math.PI / 16 : 0);
  function squarePath(i) {
    squarePathS(SQ[i], i);
  }
  function squarePathS(s, i) {
    const q = GATE[i], k0 = s - SQ[i], w = q.w, g1 = q.g1 + k0, b = q.b, g2 = q.g2 + k0;
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      ctx.save();
      const pts = [[-s, -s], [-w, -s], [-w, -g1], [-b, -g1], [-b, -g2], [b, -g2], [b, -g1], [w, -g1], [w, -s], [s, -s]];
      const rot = k * Math.PI / 2, c = Math.cos(rot), sn = Math.sin(rot);
      pts.forEach((p, j) => { const x = p[0] * c - p[1] * sn, y = p[0] * sn + p[1] * c; if (k === 0 && j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
      ctx.restore();
    }
    ctx.closePath();
  }
  const GATE_POS = [[0, -212], [212, 0], [0, 212], [-212, 0]];   // top, right, bottom, left
  const GATE_NAMES = ['top', 'right', 'bottom', 'left'];

  // What is built, derived from progress (so a reload redraws everything)
  function built(stepId) { const i = STEPS.findIndex(s => s.id === stepId); return prog.step > i ? STEPS[i].n : (prog.step === i ? prog.sub : 0); }

  // ---------- Render ----------
  function frame(ts) {
    now = ts - t0;
    const te = targetExt();
    if (Math.abs(curExt - te) > 0.05) { curExt += (te - curExt) * (settings.reduced ? 1 : 0.08); } else curExt = te;
    S = fitPx / (2 * curExt);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    // background
    const bg = theme.t['--bg'];
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    const gl = ctx.createRadialGradient(CX, CY, 10, CX, CY, Math.max(W, H) * 0.7);
    gl.addColorStop(0, theme.dark ? 'rgba(255,170,60,0.16)' : 'rgba(255,170,80,0.18)');
    gl.addColorStop(0.5, theme.dark ? 'rgba(160,60,200,0.08)' : 'rgba(120,200,220,0.10)');
    gl.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gl; ctx.fillRect(0, 0, W, H);

    ctx.setTransform(DPR * S, 0, 0, DPR * S, DPR * CX, DPR * CY);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    if (mode === 'home' && prog.step === 0 && !prog.drawn) drawGhost(); else drawYantra();
    drawTargets();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    drawLabels();
    drawParticles();
    requestAnimationFrame(frame);
  }

  // Faint preview of the finished yantra on the first home screen
  let ghostCv = null, ghostKey = '';
  function drawGhost() {
    const key = W + 'x' + H + theme.id + Math.round(S * 100);
    if (ghostKey !== key) {
      ghostKey = key; ghostCv = document.createElement('canvas'); ghostCv.width = cv.width; ghostCv.height = cv.height;
      const realCtx = ctx, realProg = prog, realMode = mode;
      ctx = ghostCv.getContext('2d'); ctx.setTransform(DPR * S, 0, 0, DPR * S, DPR * CX, DPR * CY);
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      prog = Object.assign(fresh(), { step: STEPS.length, drawn: true }); mode = 'ghost';
      try { drawYantra(); } finally { ctx = realCtx; prog = realProg; mode = realMode; }
    }
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 0.28 + 0.06 * Math.sin(now / 1200); ctx.drawImage(ghostCv, 0, 0); ctx.restore();
  }

  function hi(key) { return mode === 'journey' && SY.AVARANAS[jStep].key === key; }
  function dimFor(key) { return mode === 'journey' && !hi(key) && !(jStep === 8 && key === 'bindu') ? 0.35 : 1; }

  function drawYantra() {
    const lw = 1.6 / S;
    const nRef = built('ref'), nLines = built('lines'), nJoin = built('join'), nRings = built('rings');
    const n8 = built('p8'), n16 = built('p16'), nC = built('circles'), nSq = built('square'), nG = built('gates'), nB = built('bindu');
    const allDrawn = prog.drawn;

    // Bhupura
    for (let i = 0; i < nSq; i++) {
      const g = grow('sq' + i, 900);
      ctx.globalAlpha = g * dimFor('bhupura');
      squarePath(i);
      ctx.lineWidth = (hi('bhupura') ? 4.2 : 3) / S * (1 + 0.15 * Math.sin(now / 300) * (hi('bhupura') ? 1 : 0));
      ctx.strokeStyle = COL.sq[i]; ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // Gates: opened gates glow
    for (let i = 0; i < nG; i++) {
      const g = grow('gate' + i, 800), p = GATE_POS[i];
      ctx.globalAlpha = g * dimFor('bhupura');
      const rg = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], 24);
      rg.addColorStop(0, 'rgba(255,230,140,0.9)'); rg.addColorStop(1, 'rgba(255,200,80,0)');
      ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(p[0], p[1], 24, 0, 7); ctx.fill();
      ctx.globalAlpha = 1;
    }
    // Three circles
    for (let i = 0; i < nC; i++) {
      ctx.globalAlpha = grow('c' + i, 700) * dimFor('circles');
      ctx.beginPath(); ctx.arc(0, 0, CIRC[i], 0, Math.PI * 2 * grow('c' + i, 700));
      ctx.lineWidth = 2.2 / S; ctx.strokeStyle = COL.circ; ctx.stroke(); ctx.globalAlpha = 1;
    }
    // Sixteen petals
    if (n16 > 0) {
      ctx.globalAlpha = dimFor('p16');
      ctx.beginPath(); ctx.arc(0, 0, P16[1], 0, 7); ctx.lineWidth = lw; ctx.strokeStyle = ink(0.5); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    for (let i = 0; i < n16; i++) {
      const g = grow('p16_' + i, 700);
      ctx.globalAlpha = dimFor('p16');
      petalPath(P16[0], P16[0] + (P16[1] - P16[0]) * g, petalAng(16, i), Math.PI / 16 * 0.96);
      const gr = ctx.createRadialGradient(0, 0, P16[0], 0, 0, P16[1]);
      gr.addColorStop(0, rgba(COL.p16, hi('p16') ? 0.95 : 0.75)); gr.addColorStop(1, rgba('#ffb3c7', hi('p16') ? 0.95 : 0.7));
      ctx.fillStyle = gr; ctx.fill(); ctx.lineWidth = lw; ctx.strokeStyle = ink(0.7); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // Eight petals
    if (n8 > 0 || nJoin > 0) {
      ctx.beginPath(); ctx.arc(0, 0, P8[0], 0, 7); ctx.lineWidth = lw * 1.2; ctx.strokeStyle = ink(nJoin ? 0.75 : 0.3);
      if (!n8) ctx.setLineDash([4, 4]);
      ctx.globalAlpha = dimFor('p8'); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    if (n8 > 0) { ctx.globalAlpha = dimFor('p8'); ctx.beginPath(); ctx.arc(0, 0, P8[1] + 2, 0, 7); ctx.lineWidth = lw; ctx.strokeStyle = ink(0.5); ctx.stroke(); ctx.globalAlpha = 1; }
    for (let i = 0; i < n8; i++) {
      const g = grow('p8_' + i, 700);
      ctx.globalAlpha = dimFor('p8');
      petalPath(P8[0], P8[0] + (P8[1] - P8[0]) * g, petalAng(8, i), Math.PI / 8 * 0.96);
      const gr = ctx.createRadialGradient(0, 0, P8[0], 0, 0, P8[1]);
      gr.addColorStop(0, rgba(COL.p8, hi('p8') ? 0.95 : 0.8)); gr.addColorStop(1, rgba('#ffe08a', hi('p8') ? 0.95 : 0.75));
      ctx.fillStyle = gr; ctx.fill(); ctx.lineWidth = lw; ctx.strokeStyle = ink(0.7); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // Reference guides: axis + circle (dashed, faint)
    if (nRef && !allDrawn) {
      ctx.setLineDash([3 / S * 2, 3 / S * 2]); ctx.lineWidth = 1 / S; ctx.strokeStyle = ink(0.35);
      const g = grow('ref', 900);
      ctx.beginPath(); ctx.moveTo(0, -100 * g); ctx.lineTo(0, 100 * g); ctx.stroke();
      if (!nJoin) { ctx.beginPath(); ctx.arc(0, 0, 100, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * g); ctx.stroke(); }
      ctx.setLineDash([]);
      if (!nB) { ctx.fillStyle = ink(0.6); ctx.beginPath(); ctx.arc(0, 0, 1.6, 0, 7); ctx.fill(); }
    }
    // Faces: gaps get a soft wash once the triangles are complete; rings get their colours
    if (nJoin >= 9) {
      ringFaces.gap.forEach(f => { poly(f.p); ctx.fillStyle = theme.dark ? 'rgba(255,255,255,0.06)' : 'rgba(60,40,90,0.06)'; ctx.fill(); });
      for (let i = 0; i < nRings; i++) {
        const rk = SY.RINGS[i].key, g = grow('ring' + i, 900);
        ctx.globalAlpha = dimFor(rk);
        ringFaces[rk].forEach((f, j) => {
          const local = Math.max(0, Math.min(1, g * 1.6 - j / ringFaces[rk].length * 0.6));
          if (local <= 0) return;
          poly(f.p);
          ctx.fillStyle = rgba(COL[rk], (hi(rk) ? 1 : 0.85) * local); ctx.fill();
        });
        ctx.globalAlpha = 1;
      }
    }
    // Triangles: joined ones, the base lines placed, and the live slider
    const joined = JOIN_ORDER.slice(0, nJoin);
    ctx.globalAlpha = mode === 'journey' ? 0.75 : 1;
    joined.forEach(id => {
      const t = TRI[id], g = grow('j' + id, 700);
      poly(triPts(t, t.base + (t.apex - t.base) * g));
      ctx.lineWidth = (allDrawn ? 1.4 : 1.8) / S;
      ctx.strokeStyle = allDrawn ? ink(0.9) : (t.up ? COL.shiva : COL.shakti); ctx.stroke();
    });
    const placed = LINE_ORDER.slice(0, nLines);
    placed.forEach(id => {
      if (joined.includes(id)) return;
      const t = TRI[id];
      ctx.beginPath(); ctx.moveTo(-t.half, t.base); ctx.lineTo(t.half, t.base);
      ctx.lineWidth = 2 / S; ctx.strokeStyle = t.up ? COL.shiva : COL.shakti; ctx.stroke();
    });
    ctx.globalAlpha = 1;
    if (slider) {
      const t = TRI[slider.id];
      ctx.lineWidth = 3 / S; ctx.strokeStyle = t.up ? COL.shiva : COL.shakti;
      ctx.shadowColor = ctx.strokeStyle; ctx.shadowBlur = 10;
      if (slider.kind === 'line') { ctx.beginPath(); ctx.moveTo(-t.half, slider.y); ctx.lineTo(t.half, slider.y); ctx.stroke(); }
      else { poly(triPts(t, slider.y)); ctx.stroke(); ctx.fillStyle = ink(0.9); ctx.beginPath(); ctx.arc(0, slider.y, 3, 0, 7); ctx.fill(); }
      ctx.shadowBlur = 0;
    }
    // Bindu
    if (nB) {
      const g = grow('bindu', 1200), r = 3.2 + 1.2 * Math.sin(now / 500);
      const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, 16 * g);
      rg.addColorStop(0, 'rgba(255,250,220,1)'); rg.addColorStop(0.3, 'rgba(255,210,90,0.85)'); rg.addColorStop(1, 'rgba(255,160,60,0)');
      ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(0, 0, 16 * g, 0, 7); ctx.fill();
      ctx.fillStyle = '#c8102e'; ctx.beginPath(); ctx.arc(0, 0, r * g, 0, 7); ctx.fill();
    }
    // Journey glow ring on the active enclosure
    if (mode === 'journey') drawJourneyGlow();
  }

  function drawJourneyGlow() {
    const key = SY.AVARANAS[jStep].key, a = 0.35 + 0.25 * Math.sin(now / 350);
    ctx.lineWidth = 6 / S; ctx.strokeStyle = 'rgba(255,215,110,' + a + ')';
    if (key === 'bhupura') { for (let i = 0; i < 3; i++) { squarePath(i); ctx.stroke(); } }
    else if (key === 'p16') { ctx.beginPath(); ctx.arc(0, 0, P16[1], 0, 7); ctx.stroke(); ctx.beginPath(); ctx.arc(0, 0, P16[0], 0, 7); ctx.stroke(); }
    else if (key === 'p8') { ctx.beginPath(); ctx.arc(0, 0, P8[1], 0, 7); ctx.stroke(); ctx.beginPath(); ctx.arc(0, 0, P8[0], 0, 7); ctx.stroke(); }
    else if (key === 'bindu') { ctx.beginPath(); ctx.arc(0, 0, 10 + 4 * Math.sin(now / 300), 0, 7); ctx.stroke(); }
    else { ctx.lineWidth = 2.4 / S; ringFaces[key].forEach(f => { poly(f.p); ctx.stroke(); }); }
  }

  function drawTargets() {
    if (mode !== 'draw') return;
    const st = STEPS[prog.step]; if (!st) return;
    const a = 0.55 + 0.35 * Math.sin(now / 260), tc = theme.dark ? '255,215,90' : '214,51,108';
    ctx.strokeStyle = 'rgba(' + tc + ',' + a + ')'; ctx.fillStyle = 'rgba(' + tc + ',' + (a * 0.4) + ')';
    if (st.id === 'ref') { ctx.lineWidth = 2.5 / S; ctx.beginPath(); ctx.arc(0, 0, 9 + 3 * Math.sin(now / 300), 0, 7); ctx.stroke(); }
    if (slider) {
      const t = TRI[slider.id];
      ctx.lineWidth = 2 / S; ctx.setLineDash([5 / S, 4 / S]);
      if (slider.kind === 'line') { ctx.beginPath(); ctx.moveTo(-t.half - 6, slider.target); ctx.lineTo(t.half + 6, slider.target); ctx.stroke(); }
      else { ctx.beginPath(); ctx.arc(0, slider.target, 6, 0, 7); ctx.stroke(); }
      ctx.setLineDash([]);
      if (hintOn || misses >= 2) {
        ctx.beginPath(); ctx.arc(0, slider.target, 12 + 4 * Math.sin(now / 200), 0, 7); ctx.lineWidth = 3 / S; ctx.stroke();
      }
    }
    if (st.id === 'rings') {
      const rk = SY.RINGS[prog.sub] && SY.RINGS[prog.sub].key;
      if (rk) { ctx.lineWidth = 2 / S; ringFaces[rk].forEach(f => { poly(f.p); ctx.stroke(); if (hintOn) ctx.fill(); }); }
    }
    if (st.id === 'p8' || st.id === 'p16') {
      const n = st.id === 'p8' ? 8 : 16, R = st.id === 'p8' ? P8 : P16, done = prog.sub;
      ctx.lineWidth = 1.8 / S; ctx.setLineDash([4 / S, 4 / S]);
      for (let i = done; i < n; i++) { petalPath(R[0], R[1], petalAng(n, i), Math.PI / n * 0.96); ctx.stroke(); if (hintOn && i === done) ctx.fill(); }
      ctx.setLineDash([]);
    }
    if ((st.id === 'circles' || st.id === 'square') && pulse) {
      ctx.setLineDash([5 / S, 4 / S]); ctx.lineWidth = 1.6 / S; ctx.strokeStyle = ink(0.55);
      if (st.id === 'circles') { ctx.beginPath(); ctx.arc(0, 0, pulse.target, 0, 7); ctx.stroke(); } else { squarePathAt(pulse.target, prog.sub); ctx.stroke(); }
      ctx.setLineDash([]);
      const close = Math.abs(pulse.r - pulse.target) <= tol();
      ctx.lineWidth = (close ? 4 : 2.5) / S; ctx.strokeStyle = close ? '#ffd23f' : (st.id === 'circles' ? COL.circ : COL.sq[prog.sub]);
      if (st.id === 'circles') { ctx.beginPath(); ctx.arc(0, 0, pulse.r, 0, 7); ctx.stroke(); } else { squarePathAt(pulse.r, prog.sub); ctx.stroke(); }
    }
    if (st.id === 'gates') {
      for (let i = prog.sub; i < 4; i++) { const p = GATE_POS[i]; ctx.lineWidth = 2.4 / S; ctx.beginPath(); ctx.arc(p[0], p[1], 14 + 3 * Math.sin(now / 260 + i), 0, 7); ctx.stroke(); }
    }
    if (st.id === 'bindu') { ctx.lineWidth = 2.4 / S; ctx.beginPath(); ctx.arc(0, 0, 7 + 3 * Math.sin(now / 260), 0, 7); ctx.stroke(); }
  }
  function squarePathAt(s, i) { squarePathS(s, i); }
  const tol = () => (misses >= 2 ? 7 : 4.5);

  function drawLabels() {
    if (mode !== 'draw') return;
    const st = STEPS[prog.step]; if (!st || (st.id !== 'lines' && st.id !== 'join')) return;
    ctx.font = '600 13px ' + getComputedStyle(document.body).fontFamily;
    ctx.textBaseline = 'middle';
    const n = built('lines');
    LINE_ORDER.slice(0, n).forEach((id, i) => {
      const t = TRI[id], x = CX + (t.half + 4) * S, y = CY + t.base * S;
      const label = String(i + 1);
      ctx.fillStyle = theme.dark ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.8)';
      ctx.beginPath(); ctx.arc(x + 8, y, 9, 0, 7); ctx.fill();
      ctx.fillStyle = t.up ? COL.shiva : COL.shakti; ctx.textAlign = 'center'; ctx.fillText(label, x + 8, y + 0.5);
    });
  }

  // ---------- Particles ----------
  const PCOL = ['#ffd23f', '#ff4f9a', '#1fd1a5', '#3fb8ff', '#ff9f1c', '#8f5bff'];
  function burst(wx, wy, n, col) {
    if (settings.reduced) n = Math.min(n, 6);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, v = 40 + Math.random() * 140;
      particles.push({ x: CX + wx * S, y: CY + wy * S, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, col: col || PCOL[i % PCOL.length], r: 1.5 + Math.random() * 2.5 });
    }
    if (particles.length > 400) particles.splice(0, particles.length - 400);
  }
  let lastP = 0;
  function drawParticles() {
    const dt = Math.min(0.05, (now - lastP) / 1000); lastP = now;
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.96; p.vy = p.vy * 0.96 + 20 * dt; p.life -= dt * 0.9;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      ctx.globalAlpha = p.life; ctx.fillStyle = p.col; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // ---------- Step logic ----------
  function stepNow() { return STEPS[prog.step]; }
  function startSub() {
    const st = stepNow(); slider = null; pulse = null; hintOn = false; misses = 0;
    if (!st) return;
    if (st.id === 'lines') {
      const t = TRI[LINE_ORDER[prog.sub]];
      const start = Math.max(-95, Math.min(95, t.base + (prog.sub % 2 ? 34 : -34)));
      slider = { kind: 'line', id: t.id, y: start, target: t.base };
    } else if (st.id === 'join') {
      const t = TRI[JOIN_ORDER[prog.sub]];
      slider = { kind: 'tip', id: t.id, y: t.base + (t.up ? -8 : 8), target: t.apex };
    } else if (st.id === 'circles') {
      pulse = { r: CIRC[prog.sub] - 22, dir: 1, target: CIRC[prog.sub], lo: CIRC[prog.sub] - 22, hi: CIRC[prog.sub] + 14 };
    } else if (st.id === 'square') {
      pulse = { r: SQ[prog.sub] - 20, dir: 1, target: SQ[prog.sub], lo: SQ[prog.sub] - 20, hi: SQ[prog.sub] + 12 };
    }
    A.setLayer(st.layer);
    ui.refresh();
  }
  function advance(key, wx, wy) {
    const st = stepNow();
    if (key) bloom[key] = now;
    prog.sub++;
    if (prog.sub >= st.n) {
      prog.step++; prog.sub = 0;
      if (prog.step >= STEPS.length) { finishDrawing(); saveProg(); return; }
      const next = stepNow();
      if (next.id === 'p8') bloom.circle8 = now;
      toast(st.title + ' complete');
    }
    saveProg();
    startSub();
  }
  function finishDrawing() {
    prog.drawn = true; slider = null; pulse = null;
    A.setLayer(6); A.sfx('complete'); buzz([30, 60, 30]);
    for (let i = 0; i < 6; i++) setTimeout(() => burst(Math.cos(i) * 120, Math.sin(i) * 120, 40), i * 220);
    mode = 'done'; ui.refresh();
  }
  function rate(d) {
    if (d <= 1.2) { prog.exact++; toast('Exact!'); A.sfx('perfect'); return; }
    toast('Close');
  }

  // Slider controls (lines and triangle tips)
  function sliderMove(dy) {
    if (!slider) return;
    const prev = slider.y;
    slider.y = Math.max(-104, Math.min(104, slider.y + dy));
    if (Math.round(prev) !== Math.round(slider.y)) A.sfx('slide');
  }
  function sliderSet() {
    if (!slider) return;
    const d = Math.abs(slider.y - slider.target);
    const lim = misses >= 2 ? 9 : 5.5;
    prog.tries++;
    if (d <= lim) {
      const t = TRI[slider.id];
      rate(d);
      const idx = prog.sub;
      if (slider.kind === 'line') A.sfx('place', idx); else A.sfx('place', idx);
      buzz(20);
      burst(0, slider.target, 24, t.up ? COL.shiva : COL.shakti);
      slider.y = slider.target;
      const key = (slider.kind === 'line' ? 'l' : 'j') + t.id;
      advance(key);
    } else {
      misses++; A.sfx('miss');
      const t = TRI[slider.id];
      const where = slider.y < slider.target ? 'Move it down' : 'Move it up';
      if (slider.kind === 'line') toast(where + ' to its glowing place');
      else toast(where + ': the tip rests on ' + (t.apexOn === 'top' ? 'the top of the circle' : t.apexOn === 'bottom' ? 'the bottom of the circle' : 'the centre of line ' + lineNo(t.apexOn)));
      ui.refresh();
    }
  }

  // Taps
  function tap(px, py) {
    const [x, y] = toWorld(px, py), r = Math.hypot(x, y), st = stepNow();
    if (mode === 'journey') { journeyTap(x, y, r); return; }
    if (mode !== 'draw' || !st) return;
    if (st.id === 'ref') {
      if (r * S <= 46) { A.sfx('bindu'); bloom.ref = now; burst(0, 0, 18); buzz(15); advance('refpt'); }
      else { A.sfx('miss'); toast('Tap the glowing centre'); }
    } else if (st.id === 'rings') {
      const rk = SY.RINGS[prog.sub].key, sp = ringSpan[rk];
      if (r >= sp[0] - 6 && r <= sp[1] + 6) colourRing(); else { A.sfx('miss'); toast('Tap inside the glowing ring'); }
    } else if (st.id === 'p8' || st.id === 'p16') {
      const n = st.id === 'p8' ? 8 : 16, R = st.id === 'p8' ? P8 : P16;
      if (r < R[0] - 10 || r > R[1] + 12) { A.sfx('miss'); toast('Tap one of the dashed petals'); return; }
      let a = Math.atan2(y, x), best = -1, bd = 9;
      for (let i = prog.sub; i < n; i++) { let d = Math.abs(((a - petalAng(n, i)) % 6.283 + 9.425) % 6.283 - 3.1416); if (d < bd) { bd = d; best = i; } }
      if (best < 0) return;
      // petals open in sequence; tapping any waiting petal opens the next one in order
      openPetal(n);
    } else if (st.id === 'circles' || st.id === 'square') {
      drawNow();
    } else if (st.id === 'gates') {
      let best = -1, bd = 60;
      for (let i = prog.sub; i < 4; i++) { const d = Math.hypot(x - GATE_POS[i][0], y - GATE_POS[i][1]); if (d < bd) { bd = d; best = i; } }
      if (best === prog.sub) openGate();
      else if (best > prog.sub) { A.sfx('miss'); toast('Open the gate on the ' + GATE_NAMES[prog.sub] + ' first'); }
      else { A.sfx('miss'); toast('Tap the glowing gate on the ' + GATE_NAMES[prog.sub]); }
    } else if (st.id === 'bindu') {
      if (r * S <= 40) placeBindu(); else { A.sfx('miss'); toast('Tap the very centre of the smallest triangle'); }
    }
  }
  function colourRing() {
    const i = prog.sub, rk = SY.RINGS[i].key;
    A.sfx('ring', i); buzz(18);
    ringFaces[rk].forEach((f, j) => setTimeout(() => A.sfx('tap', j), j * 45));
    burst(ringFaces[rk][0].c[0], ringFaces[rk][0].c[1], 20, COL[rk]);
    toast(SY.RINGS[i].name + ': ' + SY.RINGS[i].count + (SY.RINGS[i].count === 1 ? ' triangle' : ' triangles'));
    advance('ring' + i);
  }
  function openPetal(n) {
    const i = prog.sub, R = n === 8 ? P8 : P16, a = petalAng(n, i);
    A.sfx('petal', i); buzz(10);
    burst(Math.cos(a) * (R[0] + R[1]) / 2, Math.sin(a) * (R[0] + R[1]) / 2, 10, n === 8 ? COL.p8 : COL.p16);
    advance('p' + n + '_' + i);
  }
  function drawNow() {
    if (!pulse) return;
    const st = stepNow(), d = Math.abs(pulse.r - pulse.target);
    if (d <= tol()) {
      const i = prog.sub;
      if (d <= 1.5) { prog.exact++; toast('Exact!'); A.sfx('perfect'); } else toast('Good');
      A.sfx('circle', i); buzz(20);
      burst(0, -pulse.target, 18, st.id === 'circles' ? COL.circ : COL.sq[i]);
      advance((st.id === 'circles' ? 'c' : 'sq') + i);
    } else {
      misses++; A.sfx('miss'); toast(pulse.r < pulse.target ? 'A little later' : 'A little sooner'); ui.refresh();
    }
  }
  function openGate() {
    const i = prog.sub; A.sfx('gate', i); buzz(25); burst(GATE_POS[i][0], GATE_POS[i][1], 22, '#ffd23f'); advance('gate' + i);
  }
  function placeBindu() {
    A.sfx('bindu'); buzz([20, 40, 20]); bloom.bindu = now; burst(0, 0, 60); advance('bindu');
  }

  // ---------- Journey (navavarana, from the bhupura inward) ----------
  function startJourney() { mode = 'journey'; jStep = 0; A.setLayer(3); A.sfx('enclosure', 0); ui.refresh(); }
  function journeyTap(x, y, r) {
    const key = SY.AVARANAS[jStep].key; let ok = false;
    if (key === 'bhupura') ok = r > 182 || Math.abs(x) > 182 || Math.abs(y) > 182;
    else if (key === 'p16') ok = r >= P16[0] - 4 && r <= P16[1] + 4;
    else if (key === 'p8') ok = r >= P8[0] - 4 && r <= P8[1] + 4;
    else if (key === 'bindu') ok = r * S <= 40;
    else { const sp = ringSpan[key]; ok = r >= sp[0] - 5 && r <= sp[1] + 5; }
    if (ok) journeyNext(); else { A.sfx('miss'); toast('Tap the glowing enclosure, or press Go inward'); }
  }
  function journeyNext() {
    if (jStep >= 8) { prog.journeyDone = true; saveProg(); A.sfx('om'); burst(0, 0, 70); ui.journeyEnd(); return; }
    jStep++;
    A.sfx('enclosure', jStep); buzz(15);
    A.setLayer(Math.min(6, 3 + Math.floor(jStep / 3)));
    if (jStep === 8) { A.sfx('om'); burst(0, 0, 40); }
    ui.refresh();
  }

  // ---------- Input ----------
  let down = null;
  cv.addEventListener('pointerdown', e => {
    A.unlock(); e.preventDefault();
    try { cv.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    down = { x: e.clientX, y: e.clientY, last: e.clientY, moved: false };
  });
  cv.addEventListener('pointermove', e => {
    if (!down) return;
    if (!down.moved && (Math.abs(e.clientY - down.y) > 6 || Math.abs(e.clientX - down.x) > 6)) { down.moved = true; down.last = down.y; }
    if (slider && down.moved) { sliderMove((e.clientY - down.last) / S); down.last = e.clientY; }
  });
  function endPointer(e, cancel) {
    if (!down) return;
    const d = down; down = null;
    if (cancel) return;
    if (slider) { if (d.moved) sliderSet(); return; }
    if (!d.moved) tap(e.clientX, e.clientY);
  }
  cv.addEventListener('pointerup', e => endPointer(e, false));
  cv.addEventListener('pointercancel', e => endPointer(e, true));

  // Timing pulse update
  setInterval(() => {
    if (!pulse || mode !== 'draw') return;
    const speed = (misses >= 2 ? 14 : 22) * 0.05 * (settings.reduced ? 0.8 : 1);
    pulse.r += pulse.dir * speed;
    if (pulse.r > pulse.hi) { pulse.r = pulse.hi; pulse.dir = -1; }
    if (pulse.r < pulse.lo) { pulse.r = pulse.lo; pulse.dir = 1; }
  }, 50);

  // ---------- UI ----------
  const root = document.getElementById('ui');
  let toastTimer = 0;
  function toast(msg) {
    const el = root.querySelector('.toast'); if (!el) return;
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 1600);
  }
  // Instruction text may contain <b>...</b> for emphasis. It is never parsed as HTML: every piece goes in as plain text.
  function setRich(el, str) {
    String(str).split(/(<b>|<\/b>)/).reduce((bold, part) => {
      if (part === '<b>') return true;
      if (part === '</b>') return false;
      if (part) el.appendChild(bold ? h('b', '', part) : document.createTextNode(part));
      return bold;
    }, false);
  }
  function h(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function btn(label, sub, fn, cls) {
    const b = h('button', 'btn' + (cls ? ' ' + cls : ''));
    b.type = 'button';
    b.appendChild(document.createTextNode(label));
    if (sub) b.appendChild(h('span', 'sub', sub));
    b.addEventListener('click', e => { e.stopPropagation(); A.unlock(); A.sfx('ui'); fn(); });
    return b;
  }

  function instruction() {
    const st = stepNow();
    if (mode === 'done') return 'The Sri Yantra is drawn. Its nine enclosures now wait to be walked from the outside in.';
    if (mode === 'journey') return '';
    if (!st) return '';
    switch (st.id) {
      case 'ref': return 'First lay down the reference: tap the glowing <b>centre</b>. The vertical axis and a circle follow, as guides only.';
      case 'lines': {
        const t = TRI[LINE_ORDER[prog.sub]];
        return 'The diameter is divided into 48 parts. Drag <b>line ' + (prog.sub + 1) + '</b> (traditional mark ' + t.mark + ' of 48) onto the dashed guide, then let go.';
      }
      case 'join': {
        const t = TRI[JOIN_ORDER[prog.sub]];
        const on = t.apexOn === 'top' ? 'the top of the circle' : t.apexOn === 'bottom' ? 'the bottom of the circle' : 'the centre of line ' + lineNo(t.apexOn);
        return 'Join the ends of <b>line ' + lineNo(t.id) + '</b> to ' + on + '. Drag the tip ' + (t.up ? 'up' : 'down') + ' and let go. This is a ' + (t.up ? 'Shiva triangle (points up).' : 'Shakti triangle (points down).');
      }
      case 'rings': {
        const r = SY.RINGS[prog.sub];
        return 'The nine triangles have made 43 small triangles. Tap the glowing ring: <b>' + r.name + '</b>, ' + r.note + '.';
      }
      case 'p8': return 'Around the triangles, the lotus of <b>eight petals</b>. Tap the dashed petals to open them, one by one.';
      case 'p16': return 'Next, the lotus of <b>sixteen petals</b>. Tap the dashed petals to open them.';
      case 'circles': return 'Draw the <b>three circles</b>. Tap when the moving circle meets the dashed one (or press Draw now).';
      case 'square': return 'Now the <b>bhupura</b>, the earth square of three lines. Tap when the moving square meets the dashed one.';
      case 'gates': return 'Open the <b>four gates</b> of the bhupura: tap the glowing gate on the ' + GATE_NAMES[prog.sub] + '.';
      case 'bindu': return 'Last of all, the <b>bindu</b>: tap the centre of the smallest triangle.';
    }
    return '';
  }

  function counterText() {
    const st = stepNow();
    if (mode === 'journey') return (jStep + 1) + ' of 9';
    if (mode !== 'draw' || !st) return '';
    const names = { lines: 'Line', join: 'Triangle', rings: 'Ring', p8: 'Petal', p16: 'Petal', circles: 'Circle', square: 'Line', gates: 'Gate' };
    if (!names[st.id]) return '';
    return names[st.id] + ' ' + Math.min(prog.sub + 1, st.n) + ' of ' + st.n;
  }

  function ctxButtons(row) {
    const st = stepNow();
    if (mode === 'draw' && slider) {
      let holdT = 0;
      const mk = (label, dir) => {
        let lastPd = 0;
        const step = () => sliderMove(dir);
        const b = btn(label, null, () => { if (performance.now() - lastPd > 600) step(); }, 'btn-small');
        b.addEventListener('pointerdown', e => { e.preventDefault(); lastPd = performance.now(); A.unlock(); step(); clearInterval(holdT); holdT = setInterval(step, 70); });
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, () => clearInterval(holdT)));
        return b;
      };
      row.appendChild(mk('Up', -1));
      row.appendChild(btn(slider.kind === 'line' ? 'Place line' : 'Join here', null, sliderSet, 'btn-primary'));
      row.appendChild(mk('Down', 1));
    } else if (mode === 'draw' && st) {
      if (st.id === 'ref') row.appendChild(btn('Mark the centre', null, () => tap(CX, CY), 'btn-primary'));
      if (st.id === 'rings') row.appendChild(btn('Colour this ring', null, colourRing, 'btn-primary'));
      if (st.id === 'p8') row.appendChild(btn('Open next petal', null, () => openPetal(8), 'btn-primary'));
      if (st.id === 'p16') row.appendChild(btn('Open next petal', null, () => openPetal(16), 'btn-primary'));
      if (st.id === 'circles' || st.id === 'square') row.appendChild(btn('Draw now', null, drawNow, 'btn-primary'));
      if (st.id === 'gates') row.appendChild(btn('Open the ' + GATE_NAMES[prog.sub] + ' gate', null, openGate, 'btn-primary'));
      if (st.id === 'bindu') row.appendChild(btn('Place the bindu', null, placeBindu, 'btn-primary'));
    } else if (mode === 'journey') {
      row.appendChild(btn(jStep >= 8 ? 'Complete the journey' : 'Go inward', null, journeyNext, 'btn-primary'));
    }
  }

  function bottomBar(withHint) {
    const bb = h('div', 'bottombar');
    const ctxRow = h('div', 'row ctx'); ctxButtons(ctxRow); bb.appendChild(ctxRow);
    const row = h('div', 'row');
    if (withHint) row.appendChild(btn('Hint', null, () => { hintOn = true; toast(hintText()); }));
    row.appendChild(btn('Learn', null, () => ui.learn()));
    row.appendChild(btn('Settings', null, () => ui.settings()));
    bb.appendChild(row);
    return bb;
  }
  function hintText() {
    const st = stepNow(); if (!st) return '';
    if (slider) return 'The dashed guide shows where it goes. Use Up and Down, or drag anywhere.';
    if (st.id === 'circles' || st.id === 'square') return 'Wait until the moving line turns gold, then tap.';
    return 'The glowing shape shows where to tap.';
  }

  function topBar() {
    const tb = h('div', 'topbar');
    tb.appendChild(btn('Menu', null, () => { mode = 'home'; slider = null; pulse = null; A.setLayer(prog.drawn ? 1 : 0); ui.refresh(); }, 'btn-small'));
    const mid = h('div', 'top-mid');
    if (mode === 'journey') { mid.appendChild(h('div', 'step-small', 'Worship journey')); mid.appendChild(h('div', 'step-big', SY.AVARANAS[jStep].name)); }
    else if (mode === 'done') { mid.appendChild(h('div', 'step-small', 'All 10 steps')); mid.appendChild(h('div', 'step-big', 'The Sri Yantra is drawn')); }
    else { const st = stepNow(); mid.appendChild(h('div', 'step-small', 'Step ' + (prog.step + 1) + ' of ' + STEPS.length)); mid.appendChild(h('div', 'step-big', st ? st.title : '')); }
    tb.appendChild(mid);
    tb.appendChild(h('div', 'counter', counterText()));
    return tb;
  }

  function journeyCard() {
    const av = SY.AVARANAS[jStep];
    const c = h('div', 'card');
    const facts = h('ul', 'facts');
    facts.className = 'facts jfacts';
    [['', av.meaning], ['Shape', av.shape], ['Chakreshvari', av.ruler], ['Yoginis', av.yogini]].forEach(([k, v]) => {
      const li = h('li'); if (k) li.appendChild(h('span', 'ki', k + ': ')); else li.className = 'jmean';
      li.appendChild(document.createTextNode(v)); facts.appendChild(li);
    });
    c.appendChild(facts);
    return c;
  }

  const ui = {
    refresh() {
      root.replaceChildren();
      if (mode === 'home') { this.home(); layout(); return; }
      root.appendChild(topBar());
      const card = h('div', 'card');
      if (mode === 'journey') { const jc = journeyCard(); while (jc.firstChild) card.appendChild(jc.firstChild); }
      else setRich(card, instruction());
      root.appendChild(card);
      root.appendChild(h('div', 'toast'));
      if (mode === 'done') {
        const bb = h('div', 'bottombar');
        const r1 = h('div', 'row'); r1.appendChild(btn('Begin the worship journey', 'From the bhupura inward to the bindu', startJourney, 'btn-primary')); bb.appendChild(r1);
        const r2 = h('div', 'row'); r2.appendChild(btn('Learn', null, () => ui.learn())); r2.appendChild(btn('Settings', null, () => ui.settings())); bb.appendChild(r2);
        root.appendChild(bb);
      } else root.appendChild(bottomBar(mode === 'draw'));
      layout();
    },
    home() {
      const wrap = h('div', 'home'), p = h('div', 'home-panel');
      p.appendChild(h('h1', '', 'Sri Yantra'));
      p.appendChild(h('p', '', 'Draw the sacred yantra line by line in the traditional order, then walk its nine enclosures from the outside in.'));
      const st = h('div', 'stack'); st.style.display = 'flex'; st.style.flexDirection = 'column'; st.style.gap = '8px';
      const started = prog.step > 0 && !prog.drawn;
      st.appendChild(btn(prog.drawn ? 'Draw it again' : started ? 'Continue drawing' : 'Begin drawing',
        started ? 'Step ' + (prog.step + 1) + ' of ' + STEPS.length + ': ' + STEPS[prog.step].title : '10 steps, about 10 minutes',
        () => { if (prog.drawn) { prog = fresh(); for (const k in bloom) delete bloom[k]; saveProg(); } mode = 'draw'; startSub(); }, 'btn-primary'));
      const jb = btn('Worship journey', prog.drawn ? 'The nine enclosures, from the bhupura to the bindu' : 'Opens when the yantra is drawn', () => { if (prog.drawn) startJourney(); });
      if (!prog.drawn) jb.disabled = true;
      st.appendChild(jb);
      const r = h('div', 'row'); r.appendChild(btn('Learn', null, () => ui.learn())); r.appendChild(btn('Settings', null, () => ui.settings()));
      st.appendChild(r);
      p.appendChild(st); wrap.appendChild(p); root.appendChild(wrap);
    },
    sheet(title, build, center) {
      const veil = h('div', 'veil' + (center ? ' center' : '')), sh = h('div', 'sheet');
      sh.appendChild(h('h2', '', title)); build(sh);
      const close = btn('Close', null, () => veil.remove(), 'btn-primary'); close.style.width = '100%'; close.style.marginTop = '14px';
      sh.appendChild(close);
      veil.addEventListener('click', e => { if (e.target === veil) veil.remove(); });
      veil.appendChild(sh); root.appendChild(veil);
    },
    learn() {
      this.sheet('About the Sri Yantra', sh => {
        SY.LEARN.forEach(([t, body]) => { sh.appendChild(h('h3', '', t)); sh.appendChild(h('p', '', body)); });
        sh.appendChild(h('h3', '', 'The nine enclosures, outside in'));
        const ol = h('ol', 'facts'); ol.style.listStyle = 'decimal'; ol.style.paddingLeft = '22px';
        SY.AVARANAS.forEach(a => { const li = h('li'); li.appendChild(h('span', 'k', a.shape)); li.appendChild(document.createTextNode(a.name + ': ' + a.meaning.toLowerCase() + '. Presided over by ' + a.ruler + '.')); ol.appendChild(li); });
        sh.appendChild(ol);
        sh.appendChild(h('h3', '', 'Sources'));
        SY.SOURCES.forEach(([t, u]) => { const pp = h('p'); const a = h('a', '', t); a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; pp.appendChild(a); sh.appendChild(pp); });
      });
    },
    settings() {
      this.sheet('Settings', sh => {
        sh.appendChild(h('h3', '', 'Sound and motion'));
        [['music', 'Music'], ['sound', 'Sound effects'], ['vibration', 'Vibration'], ['reduced', 'Reduced motion']].forEach(([k, label]) => {
          const row = h('div', 'toggle'); row.appendChild(h('span', '', label));
          const b = btn(settings[k] ? 'On' : 'Off', null, () => {
            settings[k] = !settings[k]; saveSettings(); b.firstChild.textContent = settings[k] ? 'On' : 'Off';
            b.classList.toggle('btn-primary', settings[k]);
            if (k === 'music') A.setMusic(settings.music); if (k === 'sound') A.setSound(settings.sound);
          }, settings[k] ? 'btn-primary' : '');
          row.appendChild(b); sh.appendChild(row);
        });
        sh.appendChild(h('h3', '', 'Progress'));
        sh.appendChild(btn('Start over', 'Clears the drawing and the journey', () => {
          prog = fresh(); for (const k in bloom) delete bloom[k]; saveProg(); mode = 'home'; slider = null; pulse = null; A.setLayer(0);
          root.querySelector('.veil').remove(); ui.refresh();
        }, 'btn-gold'));
      });
    },
    journeyEnd() {
      this.sheet('Sarvanandamaya', sh => {
        sh.appendChild(h('p', '', 'You have walked the nine enclosures from the bhupura inward to the bindu, the seat of Lalita Maha Tripurasundari, where Shiva and Shakti are one.'));
        const s = h('div', 'stack');
        s.appendChild(btn('Walk the journey again', null, () => { root.querySelector('.veil').remove(); startJourney(); }));
        s.appendChild(btn('Return to the menu', null, () => { root.querySelector('.veil').remove(); mode = 'home'; A.setLayer(1); ui.refresh(); }));
        sh.appendChild(s);
      }, true);
    }
  };

  // ---------- Boot ----------
  try {
    const hot = window.claude && window.claude.hot;
    if (hot) {
      hot.snapshot(() => ({ prog }));
      const restore = d => { if (isObj(d) && isObj(d.prog) && isInt(d.prog.step, 0, STEPS.length)) { prog = cleanProg(d.prog); saveProg(); ui.refresh(); } };
      if (hot.ready) hot.ready(restore); else restore(hot.data);
    }
  } catch (e) { /* not in the Claude viewer */ }
  applyTheme();
  A.setMusic(settings.music); A.setSound(settings.sound);
  if (prog.drawn) mode = 'home';
  ui.refresh();
  window.addEventListener('resize', () => layout());
  document.addEventListener('pointerdown', () => A.unlock(), { capture: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => layout());
  requestAnimationFrame(frame);

  // Test hooks (used by the automated checks only)
  SY._test = { get prog() { return prog; }, get mode() { return mode; }, get slider() { return slider; }, get pulse() { return pulse; },
    sliderSet, sliderMove, tap, drawNow, colourRing, openPetal, openGate, placeBindu, journeyNext, startJourney, layout,
    snap() { if (slider) slider.y = slider.target; if (pulse) pulse.r = pulse.target; }, world: () => ({ S, CX, CY }) };
})(globalThis.SY = globalThis.SY || {});
