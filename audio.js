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
