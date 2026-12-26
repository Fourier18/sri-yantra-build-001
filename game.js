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
