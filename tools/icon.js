// Draws the app icon: the Sri Yantra in the game's own colours. Used by make-icons.mjs (needs geom.js loaded first).
function drawIcon(cv, size, maskable) {
  const G = SY.GEOM, ctx = cv.getContext('2d');
  cv.width = cv.height = size;
  ctx.fillStyle = '#120a2a'; ctx.fillRect(0, 0, size, size);
  const glow = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size * 0.55);
  glow.addColorStop(0, 'rgba(255,182,39,0.28)'); glow.addColorStop(1, 'rgba(18,10,42,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, size, size);
  // the whole figure out to the outer square is 224 units from the centre; maskable icons keep it in the 80% safe circle
  const ext = 224, k = (maskable ? 0.38 : 0.45) * size / ext;
  ctx.translate(size / 2, size / 2); ctx.scale(k, k);
  const lw = px => px / k;
  const COL = { r1: '#e01e37', r8: '#ff4f9a', r10i: '#ffd23f', r10o: '#1fd1a5', r14: '#3a86ff', p8: '#ff9f1c', p16: '#ff5c8a', circ: '#8f5bff', sq: ['#e91e63', '#ffb300', '#00a896'] };
  // bhupura: three nested squares with T-shaped gates
  const SQ = [188, 195, 202], GATE = [{ w: 10, g1: 196, b: 22, g2: 204 }, { w: 26, g1: 203, b: 38, g2: 211 }, { w: 42, g1: 210, b: 54, g2: 218 }];
  SQ.forEach((r, i) => {
    const gt = GATE[i]; ctx.beginPath();
    for (let s = 0; s < 4; s++) {
      ctx.save(); ctx.rotate(s * Math.PI / 2);
      ctx.moveTo(-r, -r); ctx.lineTo(-gt.w, -r); ctx.lineTo(-gt.w, -gt.g1); ctx.lineTo(-gt.b, -gt.g1); ctx.lineTo(-gt.b, -gt.g2);
      ctx.lineTo(gt.b, -gt.g2); ctx.lineTo(gt.b, -gt.g1); ctx.lineTo(gt.w, -gt.g1); ctx.lineTo(gt.w, -r); ctx.lineTo(r, -r);
      ctx.restore();
    }
    ctx.strokeStyle = COL.sq[i]; ctx.lineWidth = lw(size / 90); ctx.stroke();
  });
  [167, 173, 179].forEach(r => { ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.strokeStyle = COL.circ; ctx.lineWidth = lw(size / 120); ctx.stroke(); });
  function petal(r0, r1, ang, half, col) {
    const a0 = ang - half, a1 = ang + half, rm = r0 + (r1 - r0) * 0.55;
    ctx.beginPath(); ctx.moveTo(r0 * Math.cos(a0), r0 * Math.sin(a0));
    ctx.quadraticCurveTo(rm * Math.cos(a0 - half * 0.15), rm * Math.sin(a0 - half * 0.15), r1 * Math.cos(ang), r1 * Math.sin(ang));
    ctx.quadraticCurveTo(rm * Math.cos(a1 + half * 0.15), rm * Math.sin(a1 + half * 0.15), r0 * Math.cos(a1), r0 * Math.sin(a1));
    ctx.arc(0, 0, r0, a1, a0, true); ctx.closePath();
    ctx.fillStyle = col + '55'; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = lw(size / 160); ctx.stroke();
  }
  for (let i = 0; i < 16; i++) petal(132, 160, -Math.PI / 2 + i * Math.PI / 8 + Math.PI / 16, Math.PI / 16 * 0.96, COL.p16);
  for (let i = 0; i < 8; i++) petal(100, 128, -Math.PI / 2 + i * Math.PI / 4, Math.PI / 8 * 0.96, COL.p8);
  ctx.beginPath(); ctx.arc(0, 0, 100, 0, 7); ctx.fillStyle = '#1d1240'; ctx.fill();
  G.faces.forEach(f => { if (f.r === 'gap') return; ctx.beginPath(); f.p.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fillStyle = COL[f.r]; ctx.fill(); });
  G.tris.forEach(t => { ctx.beginPath(); ctx.moveTo(-t.half, t.base); ctx.lineTo(0, t.apex); ctx.lineTo(t.half, t.base); ctx.closePath(); ctx.strokeStyle = '#ffd166'; ctx.lineWidth = lw(size / 220); ctx.stroke(); });
  ctx.beginPath(); ctx.arc(0, 0, 100, 0, 7); ctx.strokeStyle = '#ffd166'; ctx.lineWidth = lw(size / 160); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 1.5, 4.5, 0, 7); ctx.fillStyle = '#fff3b0'; ctx.fill();
}
