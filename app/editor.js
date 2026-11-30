'use strict';
/* ============================================================
   Decal Studio: a local, offline SVG decal editor.
   Everything lives in this one file. No network, no build step.
   ============================================================ */
const NS = 'http://www.w3.org/2000/svg';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Math.random().toString(36).slice(2, 10);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r2 = v => Math.round(v * 100) / 100;
const r4 = v => Math.round(v * 10000) / 10000;
const D2R = Math.PI / 180;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
const SYSTEM_FONTS = ['Arial', 'Arial Black', 'Helvetica', 'Impact', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Courier New', 'Segoe UI', 'Roboto', 'Consolas', 'Franklin Gothic Medium', 'Bahnschrift', 'Stencil', 'monospace', 'serif', 'sans-serif'];

/* ---------------- host ----------------
   Inside the desktop app, preload.js provides window.desktop with real files and
   folders. In a plain browser it is missing and the editor uses downloads instead. */
const host = window.desktop || null;
let currentPath = null;   // the project file on disk (desktop app only)
let savedState = null;    // JSON of the document as last opened or saved
let dirty = false;
let exportedOnce = false;
const baseName = p => String(p).split(/[\\/]/).pop();
function updateTitle() {
  const name = currentPath ? baseName(currentPath) : doc.name;
  document.title = `${dirty ? '• ' : ''}${name} - Decal Studio`;
  if (host) host.setDirty(dirty);
}
function markSaved(path) {
  currentPath = path === undefined ? currentPath : path;
  savedState = JSON.stringify(doc); dirty = false; updateTitle();
}
/* Before replacing the document: returns true when it's fine to continue. */
async function confirmDiscard() {
  if (!dirty || !doc.layers.length) return true;
  if (!host) return confirm('Discard unsaved changes to this project?');
  const r = await host.askSave();
  if (r === 'save') return await saveProject();
  return r === 'discard';
}

/* ---------------- state ---------------- */
let doc = newDoc();
let assets = {};          // id -> {kind:'image'|'font', data:dataURL, w, h, name, family}
let sel = [];             // selected layer ids
let tool = 'select';
let view = { x: 0, y: 0, z: 1 };
let snapOn = true;
let drag = null;          // active pointer interaction
let guides = [];          // snap guide lines for the overlay
let marquee = null;       // {x,y,w,h}
let pen = null;           // {pts:[[x,y]], hover:[x,y]}
let spaceDown = false;
let clipboard = null;
const assetURL = {};      // asset id -> object URL used by the editor
let nameCounter = {};

function newDoc(w = 2048, h = 2048, name = 'decal') {
  return { version: 1, name, width: w, height: h, background: '', layers: [], groups: {} };
}

/* ---------------- layers ---------------- */
const TYPE_LABEL = { rect: 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygon', star: 'Star', path: 'Path', text: 'Text', image: 'Image', shape: 'Outlines' };
function nextName(type, label) {
  const base = label || TYPE_LABEL[type] || type;
  let n = 1;
  const names = new Set(doc.layers.map(l => l.name));
  while (names.has(base + ' ' + n)) n++;
  return base + ' ' + n;
}
function mkLayer(type, props = {}) {
  const L = Object.assign({
    id: uid(), type, name: nextName(type), visible: true, locked: false, clip: false,
    x: 0, y: 0, w: 100, h: 100, rotation: 0, flipX: false, flipY: false,
    opacity: 1, blend: 'normal',
    fillOn: true, fillType: 'solid', fill: '#ff6b35', fill2: '#0d99ff', gradAngle: 90,
    strokeOn: false, stroke: '#111111', strokeWidth: Math.max(2, Math.round(doc.width / 256)), join: 'round', dash: '',
    fx: {
      shadow: { on: false, dx: 12, dy: 12, blur: 10, color: '#000000', opacity: 0.6 },
      glow: { on: false, blur: 16, color: '#ffd400', opacity: 1 },
      blur: { on: false, amount: 4 },
      adjust: { on: false, hue: 0, sat: 1, bright: 1, contrast: 1 },
      ...paintFxDefaults(),
    },
  }, props);
  normLayer(L);
  if (type === 'rect' && L.rx == null) L.rx = 0;
  if (type === 'polygon' && L.sides == null) L.sides = 6;
  if (type === 'star') { if (L.points == null) L.points = 5; if (L.inner == null) L.inner = 0.45; }
  if (type === 'path') { if (!L.pts) L.pts = []; if (L.closed == null) L.closed = false; if (L.smooth == null) L.smooth = false; }
  if (type === 'text') Object.assign(L, Object.assign({ text: 'Text', font: 'Arial', size: Math.round(doc.height / 10), weight: 700, italic: false, align: 'left', letterSpacing: 0, lineHeight: 1.15, tx: 0, ty: 0 }, props));
  return L;
}
/* Paint / sketch effects. Lengths are in document px, scaled to the artboard so
   defaults look similar on a 1024 or a 4096 canvas. Percentages are 0 to 100. */
function paintFxDefaults() {
  const k = Math.max(0.25, Math.max(doc.width, doc.height) / 2048);
  return {
    seed: 1 + Math.floor(Math.random() * 9999),
    spray: { on: false, mode: 'spray', soft: r2(10 * k), grain: 70, size: r2(Math.max(1, 2 * k)) },
    drip: { on: false, length: r2(140 * k), width: r2(14 * k), amount: 50 },
    rough: { on: false, amount: r2(6 * k), scale: r2(30 * k) },
    streak: { on: false, amount: 55, scale: r2(4 * k), dir: 'h' },
    distress: { on: false, amount: 35, scale: r2(18 * k) },
  };
}
/* Fills in fields that projects saved by older versions don't have. */
function normLayer(L) {
  if (!L.fx) return L;
  const d = paintFxDefaults();
  for (const k in d) {
    if (L.fx[k] == null) L.fx[k] = d[k];
    else if (typeof d[k] === 'object') L.fx[k] = Object.assign(d[k], L.fx[k]);
  }
  if (L.type === 'path') L.bristle = Object.assign({ on: false, count: 14, spread: 100, dry: 30 }, L.bristle || {});
  // Array / pattern. Distances left null are filled in from the layer's size when the array is switched on.
  L.array = Object.assign({ on: false, mode: 'grid', cols: 4, rows: 3, gapX: null, gapY: null, stagger: false, count: 8, radius: null, sweep: 360, rotate: true, dx: null, dy: null, stepRot: 0, stepScale: 100, fade: 0, jPos: 0, jRot: 0, jScale: 0 }, L.array || {});
  if (L.mask === undefined) L.mask = null;
  return L;
}
function normDoc(d) { if (!d.groups) d.groups = {}; d.layers.forEach(normLayer); return d;
}
const byId = id => doc.layers.find(l => l.id === id);
const selLayers = () => sel.map(byId).filter(Boolean);

function pathLayerFromPoints(abs, props) {
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const [x, y] of abs) { minx = Math.min(minx, x); miny = Math.min(miny, y); maxx = Math.max(maxx, x); maxy = Math.max(maxy, y); }
  const w = Math.max(maxx - minx, 1), h = Math.max(maxy - miny, 1);
  const pts = abs.map(([x, y]) => [r4((x - minx) / w), r4((y - miny) / h)]);
  return Object.assign(props || {}, { x: minx, y: miny, w, h, pts });
}

/* ---------------- geometry ---------------- */
function toWorld(L, px, py) {
  const cx = L.x + L.w / 2, cy = L.y + L.h / 2, a = L.rotation * D2R, co = Math.cos(a), si = Math.sin(a);
  const dx = px - L.w / 2, dy = py - L.h / 2;
  return [cx + dx * co - dy * si, cy + dx * si + dy * co];
}
function corners(L) { return [[0, 0], [L.w, 0], [L.w, L.h], [0, L.h]].map(([x, y]) => toWorld(L, x, y)); }
function aabb(L) {
  const cs = corners(L); const xs = cs.map(c => c[0]), ys = cs.map(c => c[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
function union(bs) {
  if (!bs.length) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const b of bs) { x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y); x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h); }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}
/* "Shape" coordinates are the layer's own drawing space (inside any flip). */
function s2w(L, x, y) { return toWorld(L, L.flipX ? L.w - x : x, L.flipY ? L.h - y : y); }
function w2s(L, X, Y) {
  const [dx, dy] = rot(X - (L.x + L.w / 2), Y - (L.y + L.h / 2), -L.rotation);
  let x = dx + L.w / 2, y = dy + L.h / 2;
  if (L.flipX) x = L.w - x; if (L.flipY) y = L.h - y;
  return [x, y];
}
const frameOf = L => ({ x: L.x, y: L.y, w: L.w, h: L.h, rotation: L.rotation, flipX: L.flipX, flipY: L.flipY });
/* Give L a new box: the rectangle (mx, my, nw, nh) in frame F's shape coordinates, without moving anything on the artboard. */
function rebox(L, F, mx, my, nw, nh) {
  const [wx, wy] = s2w(F, mx + nw / 2, my + nh / 2);
  L.w = nw; L.h = nh; L.x = wx - nw / 2; L.y = wy - nh / 2; L.rotation = F.rotation; L.flipX = F.flipX; L.flipY = F.flipY;
}
/* 2D affine matrices [a b c d e f], same layout as SVG matrix(). Used by arrays. */
const r6 = v => Math.round(v * 1e6) / 1e6;
const mmul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const mT = (x, y) => [1, 0, 0, 1, x, y];
const mR = (deg, px, py) => { const a = deg * D2R, c = Math.cos(a), s = Math.sin(a); return [c, s, -s, c, px - c * px + s * py, py - s * px - c * py]; };
const mS = (k, px, py) => [k, 0, 0, k, px - k * px, py - k * py];
const mApply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const mStr = m => `matrix(${m.map(r6).join(' ')})`;
const rot = (x, y, deg) => { const a = deg * D2R, c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c]; };

/* ---------------- arrays / patterns ---------------- */
const ARRAY_MAX = 1000;
/* Copies of an arrayed layer as artboard-space matrices. The first copy is the layer itself. */
function arrayCopies(L) {
  const A = L.array; if (!A || !A.on) return null;
  const b = aabb(L), cx = L.x + L.w / 2, cy = L.y + L.h / 2, out = [];
  if (A.mode === 'radial') {
    const n = clamp(Math.round(A.count) || 1, 1, ARRAY_MAX), sweep = clamp(+A.sweep || 360, 1, 360);
    const step = sweep >= 360 ? 360 / n : sweep / Math.max(1, n - 1), px = cx, py = cy + (A.radius ?? Math.max(L.w, L.h));
    for (let i = 0; i < n; i++) {
      const m = mR(i * step, px, py);
      if (A.rotate) out.push({ m, o: 1 });
      else { const [nx, ny] = mApply(m, cx, cy); out.push({ m: mT(nx - cx, ny - cy), o: 1 }); }
    }
  } else if (A.mode === 'linear') {
    const n = clamp(Math.round(A.count) || 1, 1, ARRAY_MAX), dx = A.dx ?? b.w * 1.25, dy = A.dy ?? 0, k = Math.max(0.01, (+A.stepScale || 100) / 100);
    for (let i = 0; i < n; i++) out.push({ m: mmul(mT(i * dx, i * dy), mmul(mR(i * (+A.stepRot || 0), cx, cy), mS(Math.pow(k, i), cx, cy))), o: clamp(1 - (+A.fade || 0) / 100 * (n > 1 ? i / (n - 1) : 0), 0, 1) });
  } else {
    const cols = clamp(Math.round(A.cols) || 1, 1, ARRAY_MAX), rows = clamp(Math.round(A.rows) || 1, 1, Math.floor(ARRAY_MAX / cols));
    const sx = b.w + (A.gapX ?? b.w * 0.25), sy = b.h + (A.gapY ?? b.h * 0.25);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push({ m: mT(c * sx + (A.stagger && r % 2 ? sx / 2 : 0), r * sy), o: 1 });
  }
  if (A.jPos || A.jRot || A.jScale) { // scatter: a seeded random nudge per copy, so it looks the same every render
    const R = rng(Math.round(L.fx.seed || 1) * 104729);
    for (let i = 1; i < out.length; i++) {
      const jx = (R() * 2 - 1) * (+A.jPos || 0), jy = (R() * 2 - 1) * (+A.jPos || 0), jr = (R() * 2 - 1) * (+A.jRot || 0), js = Math.max(0.05, 1 + (R() * 2 - 1) * (+A.jScale || 0) / 100);
      out[i].m = mmul(out[i].m, mmul(mT(jx, jy), mmul(mR(jr, cx, cy), mS(js, cx, cy))));
    }
  }
  return out;
}
/* Bounding box including every array copy. */
function fullAabb(L) {
  const cs = arrayCopies(L); if (!cs) return aabb(L);
  const pts = corners(L);
  return union(cs.map(c => { const q = pts.map(p => mApply(c.m, p[0], p[1])), xs = q.map(v => v[0]), ys = q.map(v => v[1]); const x = Math.min(...xs), y = Math.min(...ys); return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }; }));
}
/* Wrap one rendered copy of a layer into all of its array copies. */
function wrapArray(L, one) {
  const cs = arrayCopies(L); if (!cs) return one(0);
  return cs.map((c, i) => `<g transform="${mStr(c.m)}"${c.o < 1 ? ` opacity="${r4(c.o)}"` : ''}>${one(i)}</g>`).join('');
}

/* ---------------- SVG generation (shared by editor + export) ---------------- */
function polyPoints(L) {
  const n = L.type === 'star' ? L.points * 2 : L.sides, cx = L.w / 2, cy = L.h / 2, out = [];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + i * 2 * Math.PI / n;
    let rx = cx, ry = cy;
    if (L.type === 'star' && i % 2) { rx *= L.inner; ry *= L.inner; }
    out.push(r2(cx + Math.cos(a) * rx) + ',' + r2(cy + Math.sin(a) * ry));
  }
  return out.join(' ');
}
/* Bezier paths: each point is [x, y, inX, inY, outX, outY, smooth], normalized to the box like plain points. */
function bezAbs(L) {
  return L.pts.map(p => ({ x: p[0] * L.w, y: p[1] * L.h, ix: (p[2] ?? p[0]) * L.w, iy: (p[3] ?? p[1]) * L.h, ox: (p[4] ?? p[0]) * L.w, oy: (p[5] ?? p[1]) * L.h, s: p[6] || 0 }));
}
function bezD(N, closed) {
  if (N.length < 2) return '';
  const f = (x, y) => r2(x) + ' ' + r2(y);
  let d = 'M' + f(N[0].x, N[0].y);
  const segs = closed ? N.length : N.length - 1;
  for (let i = 0; i < segs; i++) {
    const a = N[i], b = N[(i + 1) % N.length];
    const straight = a.ox === a.x && a.oy === a.y && b.ix === b.x && b.iy === b.y;
    d += straight ? ' L' + f(b.x, b.y) : ' C' + f(a.ox, a.oy) + ' ' + f(b.ix, b.iy) + ' ' + f(b.x, b.y);
  }
  return d + (closed ? ' Z' : '');
}
function bezPoint(a, b, t) {
  const u = 1 - t;
  return [u * u * u * a.x + 3 * u * u * t * a.ox + 3 * u * t * t * b.ix + t * t * t * b.x, u * u * u * a.y + 3 * u * u * t * a.oy + 3 * u * t * t * b.iy + t * t * t * b.y];
}
/* Turn a plain path into an editable bezier path without changing how it looks. */
function toBez(L) {
  if (L.bez) return;
  const P = L.pts.map(p => [p[0] * L.w, p[1] * L.h]), n = P.length, smooth = L.smooth && n >= 3;
  const get = i => L.closed ? P[(i + n) % n] : P[clamp(i, 0, n - 1)];
  const N = P.map((p, i) => {
    if (!smooth) return { x: p[0], y: p[1], ix: p[0], iy: p[1], ox: p[0], oy: p[1], s: 0 };
    const t = [(get(i + 1)[0] - get(i - 1)[0]) / 6, (get(i + 1)[1] - get(i - 1)[1]) / 6];
    return { x: p[0], y: p[1], ix: p[0] - t[0], iy: p[1] - t[1], ox: p[0] + t[0], oy: p[1] + t[1], s: 1 };
  });
  L.bez = true; L.smooth = false;
  setPathFromAbs(L, frameOf(L), N);
}
/* Store absolute bezier points (in frame F's shape coordinates) on L, refitting its box to the curve. */
function setPathFromAbs(L, F, N) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const add = (x, y) => { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); };
  const segs = L.closed ? N.length : N.length - 1;
  N.forEach(n => add(n.x, n.y));
  for (let i = 0; i < segs; i++) for (let k = 1; k < 24; k++) { const q = bezPoint(N[i], N[(i + 1) % N.length], k / 24); add(q[0], q[1]); }
  const nw = Math.max(1, x2 - x1), nh = Math.max(1, y2 - y1);
  rebox(L, F, x1, y1, nw, nh);
  const nx = v => r6((v - x1) / nw), ny = v => r6((v - y1) / nh);
  L.pts = N.map(n => [nx(n.x), ny(n.y), nx(n.ix), ny(n.iy), nx(n.ox), ny(n.oy), n.s ? 1 : 0]);
}
function pathD(L) {
  if (L.bez) return bezD(bezAbs(L), L.closed);
  const P = L.pts.map(p => [p[0] * L.w, p[1] * L.h]);
  if (P.length < 2) return '';
  const f = p => r2(p[0]) + ' ' + r2(p[1]);
  if (!L.smooth || P.length < 3) return 'M' + P.map(f).join(' L') + (L.closed ? ' Z' : '');
  const n = P.length, get = i => L.closed ? P[(i + n) % n] : P[clamp(i, 0, n - 1)];
  let d = 'M' + f(P[0]);
  const segs = L.closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ' C' + f(c1) + ' ' + f(c2) + ' ' + f(p2);
  }
  return d + (L.closed ? ' Z' : '');
}
const hasPaintFx = L => { const f = L.fx; return !!(f.spray?.on || f.drip?.on || f.rough?.on || f.streak?.on || f.distress?.on); };
function hasFx(L) { const f = L.fx; return f.blur.on || f.shadow.on || f.glow.on || f.adjust.on || hasPaintFx(L); }
function fxPad(L) {
  const f = L.fx; let p = 0;
  if (f.blur.on) p = Math.max(p, f.blur.amount * 3);
  if (f.shadow.on) p = Math.max(p, f.shadow.blur * 3 + Math.hypot(f.shadow.dx, f.shadow.dy));
  if (f.glow.on) p = Math.max(p, f.glow.blur * 3);
  let q = 0; // paint effects grow the shape before shadow/glow/blur run
  if (f.rough?.on) q += f.rough.amount * 1.5;
  if (f.drip?.on) q += f.drip.length * 1.6;
  if (f.spray?.on) q += f.spray.soft * 3;
  return p + q + (L.strokeOn ? L.strokeWidth : 0);
}
function gradDef(L) {
  if (L.type === 'image' || !L.fillOn || L.fillType === 'solid') return '';
  const stops = `<stop offset="0" stop-color="${L.fill}"/><stop offset="1" stop-color="${L.fill2}"/>`;
  if (L.fillType === 'radial') return `<radialGradient id="g-${L.id}" cx="0.5" cy="0.5" r="0.5">${stops}</radialGradient>`;
  const a = L.gradAngle * D2R, c = Math.cos(a) / 2, s = Math.sin(a) / 2;
  return `<linearGradient id="g-${L.id}" x1="${r4(.5 - c)}" y1="${r4(.5 - s)}" x2="${r4(.5 + c)}" y2="${r4(.5 + s)}">${stops}</linearGradient>`;
}
function filterDef(L) {
  if (!hasFx(L)) return '';
  const f = L.fx, pad = Math.ceil(fxPad(L) + 4);
  let s = `<filter id="f-${L.id}" filterUnits="userSpaceOnUse" x="${-pad}" y="${-pad}" width="${r2(L.w + 2 * pad)}" height="${r2(L.h + 2 * pad)}" color-interpolation-filters="sRGB">`;
  let src = 'SourceGraphic';
  if (hasPaintFx(L)) { const r = paintFilter(L); s += r.s; src = r.src; }
  if (f.adjust.on) {
    const a = f.adjust, sl = r4(a.contrast * a.bright), ic = r4((0.5 - 0.5 * a.contrast) * a.bright);
    s += `<feColorMatrix in="${src}" type="hueRotate" values="${a.hue}" result="a1"/><feColorMatrix in="a1" type="saturate" values="${a.sat}" result="a2"/>`;
    s += `<feComponentTransfer in="a2" result="adj">` + ['R', 'G', 'B'].map(ch => `<feFunc${ch} type="linear" slope="${sl}" intercept="${ic}"/>`).join('') + `</feComponentTransfer>`;
    src = 'adj';
  }
  if (f.blur.on && f.blur.amount > 0) { s += `<feGaussianBlur in="${src}" stdDeviation="${f.blur.amount}" result="bl"/>`; src = 'bl'; }
  const merge = [];
  if (f.shadow.on) {
    // Shadow offset is given in artboard space; convert to the layer's rotated/flipped local space.
    let [dx, dy] = rot(f.shadow.dx, f.shadow.dy, -L.rotation);
    if (L.flipX) dx = -dx; if (L.flipY) dy = -dy;
    s += `<feFlood flood-color="${f.shadow.color}" flood-opacity="${f.shadow.opacity}" result="sc"/><feComposite in="sc" in2="${src}" operator="in" result="sa"/>`;
    s += `<feGaussianBlur in="sa" stdDeviation="${f.shadow.blur}" result="sb"/><feOffset in="sb" dx="${r2(dx)}" dy="${r2(dy)}" result="sh"/>`;
    merge.push('sh');
  }
  if (f.glow.on) {
    s += `<feFlood flood-color="${f.glow.color}" flood-opacity="${f.glow.opacity}" result="gc"/><feComposite in="gc" in2="${src}" operator="in" result="ga"/>`;
    s += `<feGaussianBlur in="ga" stdDeviation="${f.glow.blur}" result="gl"/>`;
    merge.push('gl', 'gl');
  }
  merge.push(src);
  return s + '<feMerge>' + merge.map(m => `<feMergeNode in="${m}"/>`).join('') + '</feMerge></filter>';
}
/* Spray, drips, rough edges, streaks and distress, built from SVG noise
   (feTurbulence) so they stay resolution independent and export sharp at any size. */
function paintFilter(L) {
  const f = L.fx, sd = Math.round(f.seed || 1);
  const MA = '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0';
  const alphaOnly = (i, o) => `<feColorMatrix in="${i}" values="${MA} 0 0 0 1 0" result="${o}"/>`;
  const solid = (i, o) => `<feColorMatrix in="${i}" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 255 0" result="${o}"/>`;
  const noise = (freq, oct, seed, o) => `<feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="${oct}" seed="${seed}" result="${o}"/>`;
  const fq = v => r4(1 / Math.max(0.5, v));
  let s = '', src = 'SourceGraphic', drips = false;
  if (f.rough.on && f.rough.amount > 0) {
    s += noise(fq(f.rough.scale), 3, sd, 'rn');
    s += `<feDisplacementMap in="${src}" in2="rn" scale="${r2(f.rough.amount * 2.5)}" xChannelSelector="R" yChannelSelector="G" result="rough"/>`;
    src = 'rough';
  }
  if (f.drip.on && f.drip.length > 0) {
    // Mask: stretch the shape down, fade it out, then cut it with column noise so some columns run longer.
    const d = f.drip, Lg = Math.max(1, d.length), r = r2(Lg / 10), sg = r2(Lg / 3), b = r4(1.2 - clamp(d.amount, 0, 100) / 100 * 0.95);
    s += alphaOnly(src, 'da') + `<feMorphology in="da" operator="dilate" radius="0 ${r}" result="dd0"/><feOffset in="dd0" dy="${r}" result="dd1"/>`;
    s += `<feGaussianBlur in="dd1" stdDeviation="0 ${sg}" result="dd2"/><feOffset in="dd2" dy="${sg}" result="dd3"/>`;
    s += noise(`${fq(d.width * 2.2)} 0`, 2, sd + 7, 'dn0') + `<feColorMatrix in="dn0" values="${MA} 10 0 0 0 ${r4(b - 5)}" result="dn"/>`;
    s += `<feComposite in="dd3" in2="dn" operator="arithmetic" k2="14" k3="-14" result="dm0"/>`;
    s += `<feGaussianBlur in="dm0" stdDeviation="${r2(Math.max(0.5, d.width / 5))}" result="dm1"/><feColorMatrix in="dm1" values="${MA} 0 0 0 7 -3" result="dm"/>`;
    // Color: stretch the shape's color straight down so each drip takes the color above it.
    const R = r2(Lg * 0.8);
    s += `<feMorphology in="${src}" operator="dilate" radius="0 ${R}" result="dsm0"/><feOffset in="dsm0" dy="${R}" result="dsm"/>`;
    s += solid('dsm', 'dc') + `<feComposite in="dc" in2="dm" operator="in" result="drips"/>`;
    drips = true; // merged under the shape after the spray step, so drips stay crisp like wet runs
  }
  if (f.spray.on) {
    // Blur the shape, then keep pixels where the blurred alpha beats a noise value: dense in the core, speckled overspray at the edge.
    const p = f.spray, air = p.mode === 'airbrush', g = clamp(p.grain, 0, 100) / 100, c = r4(g * 3.5);
    // Spray can: hard threshold, so the edge breaks into dots. Airbrush: soft gain with a light grain on top.
    const ar = air ? `k2="2.2" k3="${r4(-g * 0.9)}" k4="${r4(g * 0.45)}"` : `k2="13.5" k3="-9" k4="0"`;
    s += `<feGaussianBlur in="${src}" stdDeviation="${r2(Math.max(0.3, p.soft))}" result="sb"/>` + alphaOnly('sb', 'sbA');
    s += noise(fq(p.size), 2, sd + 3, 'sn0') + `<feColorMatrix in="sn0" values="${MA} ${c} 0 0 0 ${r4(0.5 - c / 2)}" result="sn"/>`;
    s += `<feComposite in="sbA" in2="sn" operator="arithmetic" ${ar} result="sm"/>`;
    s += solid('sb', 'sc0') + `<feMerge result="sc"><feMergeNode in="sc0"/><feMergeNode in="${src}"/></feMerge>`;
    s += `<feComposite in="sc" in2="sm" operator="in" result="spray"/>`;
    src = 'spray';
  }
  if (drips) { s += `<feMerge result="drip"><feMergeNode in="drips"/><feMergeNode in="${src}"/></feMerge>`; src = 'drip'; }
  if (f.streak.on && f.streak.amount > 0) {
    // Long thin noise along one axis: the uneven coverage of a dry brush or roller.
    const sc = Math.max(0.5, f.streak.scale), a = clamp(f.streak.amount, 0, 100) / 100, sl = 4.5;
    const bf = f.streak.dir === 'v' ? `${fq(sc)} ${r4(0.025 / sc)}` : `${r4(0.025 / sc)} ${fq(sc)}`;
    s += noise(bf, 3, sd + 5, 'tn0') + `<feColorMatrix in="tn0" values="${MA} ${r4(-a * sl)} 0 0 0 ${r4(1 + a * sl * 0.42)}" result="tn"/>`;
    s += `<feComposite in="${src}" in2="tn" operator="in" result="streak"/>`;
    src = 'streak';
  }
  if (f.distress.on && f.distress.amount > 0) {
    // Worn, chipped paint: erase the shape wherever the noise falls under a threshold.
    const t = 0.22 + clamp(f.distress.amount, 0, 100) / 100 * 0.4;
    s += noise(fq(f.distress.scale), 4, sd + 11, 'gn0') + `<feColorMatrix in="gn0" values="${MA} 16 0 0 0 ${r4(-16 * t)}" result="gn"/>`;
    s += `<feComposite in="${src}" in2="gn" operator="in" result="distress"/>`;
    src = 'distress';
  }
  return { s, src };
}
/* Seeded random numbers so a layer's bristles and noise look the same every render. */
function rng(seed) {
  let a = (seed >>> 0) || 1;
  return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function shade(hex, f) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return hex;
  const n = parseInt(m[1], 16), ch = [n >> 16, n >> 8 & 255, n & 255].map(v => clamp(Math.round(f > 0 ? v + (255 - v) * f : v * (1 + f)), 0, 255));
  return '#' + ch.map(v => v.toString(16).padStart(2, '0')).join('');
}
/* A bristle brush stroke: the path drawn as many thin strands, each offset,
   thinner or thicker, slightly lighter or darker, and broken up when "dry". Pure vector. */
function bristleMarkup(L) {
  const b = L.bristle, d = pathD(L), w = L.strokeWidth, n = clamp(Math.round(b.count), 2, 60), R = rng(Math.round(L.fx.seed || 1) * 7919);
  const fill = !L.fillOn ? '' : `<path d="${d}" fill="${L.fillType === 'solid' ? L.fill : `url(#g-${L.id})`}"/>`;
  const dry = clamp(b.dry, 0, 95) / 100, spread = clamp(b.spread, 0, 200) / 100;
  let out = '';
  for (let i = 0; i < n; i++) {
    const sw = w * 2.2 / n * (0.55 + 0.9 * R()), rad = Math.max(0, (w - sw) / 2) * spread * Math.sqrt(R()), ang = R() * Math.PI * 2;
    let a = `fill="none" stroke="${shade(L.stroke, (R() - 0.5) * 0.3)}" stroke-width="${r2(sw)}" stroke-linecap="round" stroke-linejoin="round" opacity="${r2(0.55 + 0.45 * R())}" transform="translate(${r2(Math.cos(ang) * rad)} ${r2(Math.sin(ang) * rad)})"`;
    if (dry > 0) {
      const segs = [];
      for (let k = 0; k < 3; k++) segs.push(r2(60 + 340 * (1 - dry) * (0.4 + R())), r2(400 * dry * dry * (0.2 + R())));
      a += ` pathLength="1000" stroke-dasharray="${segs.join(' ')}" stroke-dashoffset="${r2(R() * 1000)}"`;
    }
    out += `<path d="${d}" ${a}/>`;
  }
  return fill + out;
}
/* Painted layer masks: a grayscale image (white shows, black hides) covering the
   layer's box plus a margin, so it can also hide effects that spill outside. */
const MASK_M = 0.25;
const maskRect = L => ({ x: -MASK_M * L.w, y: -MASK_M * L.h, w: L.w * (1 + 2 * MASK_M), h: L.h * (1 + 2 * MASK_M) });
const hasMask = L => !!(L.mask && L.mask.on && assets[L.mask.asset]);
function maskDef(L, ctx) {
  if (!hasMask(L)) return '';
  const r = maskRect(L);
  return `<mask id="pm-${L.id}" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000" color-interpolation="sRGB" style="mask-type:luminance"><rect x="-100000" y="-100000" width="200000" height="200000" fill="#fff"/><image href="${ctx.href(L.mask.asset)}" x="${r2(r.x)}" y="${r2(r.y)}" width="${r2(r.w)}" height="${r2(r.h)}" preserveAspectRatio="none"/></mask>`;
}
function paint(L) {
  const fill = !L.fillOn ? 'none' : L.fillType === 'solid' ? L.fill : `url(#g-${L.id})`;
  let a = `fill="${fill}"`;
  if (L.strokeOn && L.strokeWidth > 0) {
    a += ` stroke="${L.stroke}" stroke-width="${L.strokeWidth}" stroke-linejoin="${L.join}" stroke-linecap="round"`;
    if (L.dash && /^[\d.\s,]+$/.test(L.dash)) a += ` stroke-dasharray="${L.dash}"`;
  }
  return a;
}
function layerTransform(L) {
  let t = `translate(${r2(L.x)} ${r2(L.y)})`;
  if (L.rotation) t += ` rotate(${r2(L.rotation)} ${r2(L.w / 2)} ${r2(L.h / 2)})`;
  if (L.flipX || L.flipY) t += ` translate(${L.flipX ? r2(L.w) : 0} ${L.flipY ? r2(L.h) : 0}) scale(${L.flipX ? -1 : 1} ${L.flipY ? -1 : 1})`;
  return t;
}
const fontCSSName = f => `'${String(f).replace(/['\\]/g, '')}'`;
function shapeMarkup(L, ctx, inMask) {
  const p = paint(L);
  switch (L.type) {
    case 'rect': return `<rect width="${r2(L.w)}" height="${r2(L.h)}" rx="${r2(Math.min(L.rx, L.w / 2, L.h / 2))}" ${p}/>`;
    case 'ellipse': return `<ellipse cx="${r2(L.w / 2)}" cy="${r2(L.h / 2)}" rx="${r2(L.w / 2)}" ry="${r2(L.h / 2)}" ${p}/>`;
    case 'polygon': case 'star': return `<polygon points="${polyPoints(L)}" ${p}/>`;
    case 'path': return L.bristle?.on && L.strokeOn && L.strokeWidth > 0 ? bristleMarkup(L) : `<path d="${pathD(L)}" ${p}/>`;
    case 'text': {
      const anchor = { left: 'start', center: 'middle', right: 'end' }[L.align] || 'start';
      const lines = String(L.text).split('\n');
      const tsp = lines.map((ln, i) => `<tspan x="0" y="${r2(i * L.size * L.lineHeight)}">${esc(ln) || '&#160;'}</tspan>`).join('');
      const fam = esc(fontCSSName(L.font) + ', sans-serif');
      return `<text${inMask ? '' : ` id="T-${L.id}"`} transform="translate(${r2(L.tx)} ${r2(L.ty)})" xml:space="preserve" font-family="${fam}" font-size="${L.size}" font-weight="${L.weight}" font-style="${L.italic ? 'italic' : 'normal'}" letter-spacing="${L.letterSpacing}" text-anchor="${anchor}" ${p}>${tsp}</text>`;
    }
    case 'image': return `<image href="${ctx.href(L.asset)}" width="${r2(L.w)}" height="${r2(L.h)}" preserveAspectRatio="none"/>`;
    case 'shape': { // text converted to outlines: a compound path drawn at its original size, then scaled to the box
      const sx = L.w / L.dw, sy = L.h / L.dh;
      return `<path d="${L.d}" transform="scale(${r6(sx)} ${r6(sy)})" ${paint(Object.assign({}, L, { strokeWidth: r2(L.strokeWidth / Math.sqrt(sx * sy)) }))}/>`;
    }
  }
  return '';
}
function layerMarkup(L, ctx) {
  let a = ` id="${ctx.idFor(L)}"`;
  if (ctx.editor) a += ` data-id="${L.id}"` + (L.locked ? ' pointer-events="none"' : '');
  if (L.opacity < 1) a += ` opacity="${r4(L.opacity)}"`;
  if (L.blend !== 'normal') a += ` style="mix-blend-mode:${L.blend}"`;
  let inner = ` transform="${layerTransform(L)}"`;
  if (hasFx(L)) inner += ` filter="url(#f-${L.id})"`;
  if (hasMask(L)) inner += ` mask="url(#pm-${L.id})"`;
  if (!L.array?.on) return `<g${a}${inner}>${shapeMarkup(L, ctx)}</g>`;
  return `<g${a}>${wrapArray(L, i => `<g${inner}>${shapeMarkup(L, ctx, i > 0)}</g>`)}</g>`;
}
/* Clipping masks work like Photoshop: a layer with clip=true is masked by the
   alpha of the nearest non-clipped layer below it (the "base"). */
function renderLayers(list, ctx) {
  let defs = '', body = '', base = null, clips = [];
  const flush = () => {
    if (base && base !== 'hidden' && clips.length) {
      defs += `<mask id="m-${base.id}" style="mask-type:alpha" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000">${wrapArray(base, () => `<g transform="${layerTransform(base)}"${hasMask(base) ? ` mask="url(#pm-${base.id})"` : ''}>${shapeMarkup(base, ctx, true)}</g>`)}</mask>`;
      body += `<g mask="url(#m-${base.id})">${clips.join('')}</g>`;
    }
    clips = [];
  };
  for (const L of list) {
    if (!L.visible) { if (!L.clip) { flush(); base = 'hidden'; } continue; }
    if (L.clip && base === 'hidden') continue;
    defs += gradDef(L) + filterDef(L) + maskDef(L, ctx);
    const m = layerMarkup(L, ctx);
    if (L.clip && base) clips.push(m);
    else { flush(); base = L.clip ? null : L; body += m; }
  }
  flush();
  return { defs, body };
}

/* ---------------- editor rendering ---------------- */
const stage = $('#stage'), viewG = $('#view'), docG = $('#doc'), overlayG = $('#overlay');
const edCtx = { editor: true, href: id => editorAssetURL(id), idFor: L => 'L-' + L.id };
function dataURLtoBlob(d) {
  const [h, b] = d.split(','), mime = h.match(/:(.*?);/)[1], bin = atob(b), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type: mime });
}
function editorAssetURL(id) {
  const a = assets[id]; if (!a) return '';
  if (!assetURL[id]) assetURL[id] = URL.createObjectURL(dataURLtoBlob(a.data));
  return assetURL[id];
}
let lastMarkup = '', layersKey = '';
function render(opts = {}) {
  const { defs, body } = renderLayers(doc.layers, edCtx);
  const bg = doc.background ? `<rect width="${doc.width}" height="${doc.height}" fill="${doc.background}"/>` : '';
  const m = `<defs>${defs}</defs>${bg}${body}`;
  if (m !== lastMarkup) {
    docG.innerHTML = m; lastMarkup = m;
    if (measureTexts() && !opts.measured) return render({ measured: true });
  }
  $('#hint').style.display = doc.layers.length ? 'none' : '';
  drawOverlay();
  renderLayerList();
  refreshPanelValues();
  updateStatus();
}
/* Text boxes are sized from the rendered glyphs. */
function measureTexts() {
  let changed = false;
  for (const L of doc.layers) {
    if (L.type !== 'text') continue;
    const el = document.getElementById('T-' + L.id); if (!el) continue;
    let bb; try { bb = el.getBBox(); } catch (e) { continue; }
    const w = Math.max(1, r2(bb.width)), h = Math.max(1, r2(bb.height)), tx = r2(-bb.x), ty = r2(-bb.y);
    if (Math.abs(w - L.w) > 0.05 || Math.abs(h - L.h) > 0.05 || Math.abs(tx - L.tx) > 0.05 || Math.abs(ty - L.ty) > 0.05) {
      // keep the alignment anchor where the user put it
      const dw = w - L.w;
      if (L.align === 'center') L.x -= dw / 2; else if (L.align === 'right') L.x -= dw;
      L.w = w; L.h = h; L.tx = tx; L.ty = ty; changed = true;
    }
  }
  return changed;
}
function applyView() {
  viewG.setAttribute('transform', `translate(${r2(view.x)} ${r2(view.y)}) scale(${view.z})`);
  const ck = 16 / view.z, h = ck / 2, pat = $('#checker');
  pat.setAttribute('width', ck); pat.setAttribute('height', ck);
  pat.children[0].setAttribute('width', ck); pat.children[0].setAttribute('height', ck);
  for (const r of [$('#ck1'), $('#ck2')]) { r.setAttribute('width', h); r.setAttribute('height', h); }
  $('#ck2').setAttribute('x', h); $('#ck2').setAttribute('y', h);
  const W = doc.width, H = doc.height;
  $('#boardbg').setAttribute('width', W); $('#boardbg').setAttribute('height', H);
  $('#boardline').setAttribute('width', W); $('#boardline').setAttribute('height', H); $('#boardline').setAttribute('stroke-width', 1 / view.z);
  $('#dim').setAttribute('d', `M-1e6 -1e6H1e6V1e6H-1e6Z M0 0H${W}V${H}H0Z`);
  $('#zoomlbl').textContent = Math.round(view.z * 100) + '%';
  drawOverlay();
}
function fit() {
  const r = stage.getBoundingClientRect(), pad = 60;
  view.z = Math.min((r.width - pad * 2) / doc.width, (r.height - pad * 2 - 24) / doc.height);
  view.x = (r.width - doc.width * view.z) / 2; view.y = (r.height - 24 - doc.height * view.z) / 2;
  applyView();
}
function zoomAt(f, sx, sy) {
  const r = stage.getBoundingClientRect();
  if (sx == null) { sx = r.width / 2; sy = r.height / 2; }
  const nz = clamp(view.z * f, 0.02, 64);
  view.x = sx - (sx - view.x) * nz / view.z; view.y = sy - (sy - view.y) * nz / view.z; view.z = nz;
  applyView();
}
function toDoc(e) { const r = stage.getBoundingClientRect(); return { x: (e.clientX - r.left - view.x) / view.z, y: (e.clientY - r.top - view.y) / view.z }; }

const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
function drawOverlay() {
  const z = view.z, sw = 1 / z; let s = '';
  const ls = selLayers();
  for (const L of ls) s += `<polygon points="${corners(L).map(c => r2(c[0]) + ',' + r2(c[1])).join(' ')}" fill="none" stroke="#0d99ff" stroke-width="${1.5 * sw}" pointer-events="none"/>`;
  for (const L of ls) if (L.array?.on) { const u = fullAabb(L); s += `<rect x="${u.x}" y="${u.y}" width="${u.w}" height="${u.h}" fill="none" stroke="#0d99ff" stroke-opacity=".6" stroke-dasharray="${2 * sw} ${3 * sw}" stroke-width="${sw}" pointer-events="none"/>`; }
  if (ls.length > 1) {
    const u = union(ls.map(aabb)), hs = 8 * sw;
    s += `<rect x="${u.x}" y="${u.y}" width="${u.w}" height="${u.h}" fill="none" stroke="#0d99ff" stroke-dasharray="${4 * sw} ${3 * sw}" stroke-width="${sw}" pointer-events="none"/>`;
    if (tool === 'select' && !(drag && drag.hideHandles) && ls.every(L => !L.locked))
      for (const [hx, hy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const px = hx < 0 ? u.x : u.x + u.w, py = hy < 0 ? u.y : u.y + u.h; s += `<rect data-mh="${hx},${hy}" x="${px - hs / 2}" y="${py - hs / 2}" width="${hs}" height="${hs}" fill="#fff" stroke="#0d99ff" stroke-width="${1.5 * sw}" style="cursor:${hx * hy > 0 ? 'nwse-resize' : 'nesw-resize'}"/>`; }
  }
  if (nodeEd) {
    const L = byId(nodeEd.id);
    if (!L) nodeEd = null;
    else {
      const N = bezAbs(L), W = (x, y) => s2w(L, x, y);
      s += `<path d="${bezD(N.map(n => { const a = W(n.x, n.y), i = W(n.ix, n.iy), o = W(n.ox, n.oy); return { x: a[0], y: a[1], ix: i[0], iy: i[1], ox: o[0], oy: o[1] }; }), L.closed)}" fill="none" stroke="#0d99ff" stroke-width="${sw}" pointer-events="none"/>`;
      N.forEach((n, i) => {
        const a = W(n.x, n.y);
        for (const k of ['i', 'o']) {
          if (Math.hypot(n[k + 'x'] - n.x, n[k + 'y'] - n.y) < 1e-6) continue;
          const h = W(n[k + 'x'], n[k + 'y']);
          s += `<line x1="${a[0]}" y1="${a[1]}" x2="${h[0]}" y2="${h[1]}" stroke="#0d99ff" stroke-width="${sw}" pointer-events="none"/><circle data-nh="${i},${k}" cx="${h[0]}" cy="${h[1]}" r="${4 * sw}" fill="#fff" stroke="#0d99ff" stroke-width="${1.5 * sw}" style="cursor:move"/>`;
        }
      });
      N.forEach((n, i) => { const a = W(n.x, n.y), hs = 9 * sw; s += `<rect data-na="${i}" x="${a[0] - hs / 2}" y="${a[1] - hs / 2}" width="${hs}" height="${hs}" fill="${nodeEd.cur === i ? '#0d99ff' : '#fff'}" stroke="#0d99ff" stroke-width="${1.5 * sw}" style="cursor:move"/>`; });
    }
  }
  if (tool === 'mask' && maskHover) s += `<circle cx="${maskHover.x}" cy="${maskHover.y}" r="${maskBrush.size / 2}" fill="none" stroke="#fff" stroke-width="${1.5 * sw}" pointer-events="none"/><circle cx="${maskHover.x}" cy="${maskHover.y}" r="${maskBrush.size / 2}" fill="none" stroke="#000" stroke-dasharray="${3 * sw} ${3 * sw}" stroke-width="${1.5 * sw}" pointer-events="none"/>`;
  if (ls.length === 1 && !ls[0].locked && !(drag && drag.hideHandles) && tool === 'select' && !nodeEd) {
    const L = ls[0], hs = 8 * sw;
    const top = toWorld(L, L.w / 2, 0), rh = toWorld(L, L.w / 2, -26 * sw / 1);
    s += `<line x1="${top[0]}" y1="${top[1]}" x2="${rh[0]}" y2="${rh[1]}" stroke="#0d99ff" stroke-width="${sw}" pointer-events="none"/>`;
    s += `<circle data-rot="1" cx="${rh[0]}" cy="${rh[1]}" r="${5 * sw}" fill="#fff" stroke="#0d99ff" stroke-width="${1.5 * sw}" style="cursor:grab"/>`;
    for (const hx of [-1, 0, 1]) for (const hy of [-1, 0, 1]) {
      if (!hx && !hy) continue;
      const [px, py] = toWorld(L, L.w / 2 * (1 + hx), L.h / 2 * (1 + hy));
      const ang = Math.atan2(hy, hx) / D2R + L.rotation;
      const cur = RESIZE_CURSORS[((Math.round(ang / 45) % 4) + 4) % 4];
      s += `<rect data-handle="${hx},${hy}" x="${px - hs / 2}" y="${py - hs / 2}" width="${hs}" height="${hs}" transform="rotate(${L.rotation} ${px} ${py})" fill="#fff" stroke="#0d99ff" stroke-width="${1.5 * sw}" style="cursor:${cur}"/>`;
    }
  }
  for (const g of guides) s += `<line x1="${g[0]}" y1="${g[1]}" x2="${g[2]}" y2="${g[3]}" stroke="#ff2bd6" stroke-width="${sw}" pointer-events="none"/>`;
  if (marquee) s += `<rect x="${marquee.x}" y="${marquee.y}" width="${marquee.w}" height="${marquee.h}" fill="rgba(13,153,255,.08)" stroke="#0d99ff" stroke-width="${sw}" pointer-events="none"/>`;
  if (pen && pen.pts.length) {
    const N = pen.pts.map(p => ({ x: p[0], y: p[1], ix: p[2], iy: p[3], ox: p[4], oy: p[5] }));
    if (pen.hover && !drag) N.push({ x: pen.hover[0], y: pen.hover[1], ix: pen.hover[0], iy: pen.hover[1], ox: pen.hover[0], oy: pen.hover[1] });
    s += `<path d="${bezD(N, false)}" fill="none" stroke="#0d99ff" stroke-width="${1.5 * sw}" pointer-events="none"/>`;
    pen.pts.forEach((p, i) => {
      if (p[6]) s += `<line x1="${p[2]}" y1="${p[3]}" x2="${p[4]}" y2="${p[5]}" stroke="#0d99ff" stroke-width="${sw}" pointer-events="none"/><circle cx="${p[2]}" cy="${p[3]}" r="${3 * sw}" fill="#fff" stroke="#0d99ff" stroke-width="${sw}" pointer-events="none"/><circle cx="${p[4]}" cy="${p[5]}" r="${3 * sw}" fill="#fff" stroke="#0d99ff" stroke-width="${sw}" pointer-events="none"/>`;
      s += `<circle cx="${p[0]}" cy="${p[1]}" r="${(i ? 3.5 : 5) * sw}" fill="${i ? '#fff' : '#0d99ff'}" stroke="#0d99ff" stroke-width="${sw}" pointer-events="none"/>`;
    });
  }
  if (drag && drag.preview) s += drag.preview();
  overlayG.innerHTML = s;
}

/* ---------------- history + autosave ---------------- */
const hist = { stack: [], idx: -1 };
function commit() {
  const s = JSON.stringify(doc);
  if (hist.stack[hist.idx] === s) return;
  hist.stack.splice(hist.idx + 1); hist.stack.push(s);
  if (hist.stack.length > 150) hist.stack.shift();
  hist.idx = hist.stack.length - 1;
  dirty = s !== savedState; updateTitle();
  scheduleAutosave();
}
function restore(s) {
  doc = normDoc(JSON.parse(s)); sel = sel.filter(id => byId(id)); nodeEd = null;
  dirty = s !== savedState; updateTitle(); scheduleAutosave();
  lastMarkup = ''; buildPanel(); applyView(); render();
}
function undo() { if (hist.idx > 0) { hist.idx--; restore(hist.stack[hist.idx]); toast('Undo'); } }
function redo() { if (hist.idx < hist.stack.length - 1) { hist.idx++; restore(hist.stack[hist.idx]); toast('Redo'); } }

let idbP = null;
function idb() {
  if (!idbP) idbP = new Promise((res, rej) => {
    const r = indexedDB.open('decal-studio', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return idbP;
}
async function idbSet(k, v) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
async function idbGet(k) { const db = await idb(); return new Promise((res, rej) => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
let saveTimer = 0;
function scheduleAutosave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { idbSet('autosave', Object.assign(projectData(), { path: currentPath, dirty })).catch(() => toast('Autosave unavailable in this browser; use Save')); }, 700);
}
function usedAssets(layers = doc.layers) {
  const out = {};
  for (const L of layers) {
    if (L.type === 'image' && assets[L.asset]) out[L.asset] = assets[L.asset];
    if (L.mask && assets[L.mask.asset]) out[L.mask.asset] = assets[L.mask.asset];
    if (L.type === 'text') for (const [id, a] of Object.entries(assets)) if (a.kind === 'font' && a.family === L.font) out[id] = a;
  }
  return out;
}
function projectData() {
  const fonts = Object.fromEntries(Object.entries(assets).filter(([, a]) => a.kind === 'font'));
  return { app: 'decal-studio', version: 1, doc, assets: Object.assign(fonts, usedAssets()) };
}
async function loadProject(p) {
  if (!p || !p.doc || !Array.isArray(p.doc.layers)) throw new Error('Not a Decal Studio project');
  for (const u of Object.values(assetURL)) URL.revokeObjectURL(u);
  for (const k in assetURL) delete assetURL[k];
  assets = p.assets || {};
  doc = p.doc; sel = []; hist.stack = []; hist.idx = -1;
  normDoc(doc); nodeEd = null; maskEd = null;
  for (const a of Object.values(assets)) if (a.kind === 'font') await registerFont(a).catch(() => { });
  lastMarkup = ''; buildPanel(); fit(); render(); commit();
}

/* ---------------- pointer interaction ---------------- */
stage.addEventListener('pointerdown', e => {
  if (drag) return;
  const p = toDoc(e);
  stage.setPointerCapture(e.pointerId);
  if (e.button === 1 || e.button === 0 && (spaceDown || tool === 'hand')) { drag = panDrag(e); return; }
  if (e.button !== 0) return;
  const t = tool;
  if (t === 'mask') { maskDown(p); return; }
  if (t === 'select') {
    if (nodeEd) {
      const L = byId(nodeEd.id), na = e.target.closest('[data-na]'), nh = e.target.closest('[data-nh]');
      if (L && (na || nh)) { const [i, k] = na ? [+na.dataset.na, 'a'] : nh.dataset.nh.split(','); drag = nodeDrag(L, +i, k, p, e); return; }
      if (L && e.target.closest('[data-id]')?.dataset.id === L.id) return; // double-click the path to add a point
      exitNodeEdit();
    }
    const mh = e.target.closest('[data-mh]');
    if (mh) { const [hx, hy] = mh.dataset.mh.split(',').map(Number); drag = multiScaleDrag(hx, hy); return; }
    const h = e.target.closest('[data-handle]');
    if (h) { const [hx, hy] = h.dataset.handle.split(',').map(Number); drag = resizeDrag(selLayers()[0], hx, hy, p); return; }
    if (e.target.closest('[data-rot]')) { drag = rotateDrag(selLayers()[0], p); return; }
    const hit = e.target.closest('[data-id]');
    if (hit) {
      const id = hit.dataset.id, deep = e.ctrlKey || e.metaKey, ids = deep ? [id] : expandSel(id);
      if (e.shiftKey) { const on = sel.includes(id); sel = on ? sel.filter(x => !ids.includes(x)) : [...new Set(sel.concat(ids))]; buildPanel(); render(); if (on) return; }
      else if (deep) { sel = [id]; buildPanel(); } // Ctrl-click picks one layer inside a group
      else if (!sel.includes(id)) { sel = ids; buildPanel(); }
      if (e.altKey) duplicate(true);
      drag = moveDrag(p, id, e);
      render(); return;
    }
    if (!e.shiftKey && sel.length) { sel = []; buildPanel(); }
    drag = marqueeDrag(p, e.shiftKey); render(); return;
  }
  if (['rect', 'ellipse', 'polygon', 'star'].includes(t)) { drag = shapeDrag(t, p); return; }
  if (t === 'line') { drag = lineDrag(p); return; }
  if (t === 'brush') { drag = brushDrag(p); return; }
  if (t === 'pen') { penClick(p, e); if (pen && pen.pts.length) drag = penHandleDrag(pen.pts.length - 1); return; }
  if (t === 'text') { createText(p); return; }
});
stage.addEventListener('pointermove', e => {
  const p = toDoc(e);
  $('#st-pos').textContent = `${Math.round(p.x)}, ${Math.round(p.y)}`;
  if (drag) { drag.move(p, e); return; }
  if (pen) { pen.hover = [p.x, p.y]; drawOverlay(); }
  if (tool === 'mask') { maskHover = p; drawOverlay(); }
});
const endDrag = e => { if (!drag) return; const d = drag; drag = null; guides = []; marquee = null; d.up(toDoc(e), e); drawOverlay(); };
stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);
stage.addEventListener('dblclick', e => {
  if (tool === 'pen') { finishPen(false); return; }
  if (nodeEd) { nodeDblClick(toDoc(e), e); return; }
  const hit = e.target.closest('[data-id]');
  if (hit && tool === 'select') { const L = byId(hit.dataset.id); if (L?.type === 'path') { enterNodeEdit(L); return; } if (L?.group && sel.length > 1) { sel = [L.id]; buildPanel(); render(); return; } }
  if (hit && byId(hit.dataset.id)?.type === 'text') { const ta = $('#props textarea[data-k="text"]'); if (ta) { ta.focus(); ta.select(); } }
});
stage.addEventListener('wheel', e => {
  e.preventDefault();
  const r = stage.getBoundingClientRect();
  if (e.ctrlKey || e.metaKey || !e.shiftKey) zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
  else { view.x -= e.deltaY; applyView(); }
}, { passive: false });
stage.addEventListener('contextmenu', e => e.preventDefault());

function panDrag(e) {
  let lx = e.clientX, ly = e.clientY; stage.style.cursor = 'grabbing';
  return { move(p, ev) { view.x += ev.clientX - lx; view.y += ev.clientY - ly; lx = ev.clientX; ly = ev.clientY; applyView(); }, up() { setCursor(); } };
}
function snapBox(b, exclude) {
  const thr = 6 / view.z, xs = [0, doc.width / 2, doc.width], ys = [0, doc.height / 2, doc.height];
  for (const L of doc.layers) { if (!L.visible || exclude.includes(L.id)) continue; const a = aabb(L); xs.push(a.x, a.x + a.w / 2, a.x + a.w); ys.push(a.y, a.y + a.h / 2, a.y + a.h); }
  const best = (cands, vals) => { let r = null; for (const t of cands) for (const v of vals) { const d = t - v; if (Math.abs(d) <= thr && (!r || Math.abs(d) < Math.abs(r.d))) r = { d, t }; } return r; };
  const bx = best(xs, [b.x, b.x + b.w / 2, b.x + b.w]), by = best(ys, [b.y, b.y + b.h / 2, b.y + b.h]);
  const g = [];
  if (bx) g.push([bx.t, -1e5, bx.t, 1e5]);
  if (by) g.push([-1e5, by.t, 1e5, by.t]);
  return { dx: bx ? bx.d : 0, dy: by ? by.d : 0, guides: g };
}
function moveDrag(start, hitId, e0) {
  const items = selLayers().filter(L => !L.locked).map(L => ({ L, x: L.x, y: L.y }));
  const box0 = union(items.map(o => aabb(o.L)));
  let moved = false;
  return {
    move(p, e) {
      let dx = p.x - start.x, dy = p.y - start.y;
      if (!moved && Math.hypot(dx, dy) * view.z < 3) return;
      moved = true;
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      guides = [];
      if (snapOn && box0 && !e.ctrlKey) {
        const s = snapBox({ x: box0.x + dx, y: box0.y + dy, w: box0.w, h: box0.h }, items.map(o => o.L.id));
        dx += s.dx; dy += s.dy; guides = s.guides;
      }
      for (const o of items) { o.L.x = o.x + dx; o.L.y = o.y + dy; }
      render();
    },
    up(p, e) {
      if (moved) commit();
      else if (!e.shiftKey && !e.ctrlKey && !e.metaKey && sel.length > 1) { sel = expandSel(hitId); buildPanel(); render(); }
      else if (e0.altKey) commit();
    }
  };
}
function resizeDrag(L, hx, hy, start) {
  const o = { x: L.x, y: L.y, w: L.w, h: L.h, size: L.size }, c0 = [o.x + o.w / 2, o.y + o.h / 2];
  const lockDefault = L.type === 'image' || L.type === 'text';
  return {
    hideHandles: false,
    move(p, e) {
      const [lx, ly] = rot(p.x - c0[0], p.y - c0[1], -L.rotation);
      const fromCenter = e.altKey, keep = lockDefault !== e.shiftKey;
      const fx = fromCenter ? 0 : -hx * o.w / 2, fy = fromCenter ? 0 : -hy * o.h / 2;
      let w = o.w, h = o.h;
      if (hx) w = Math.max(1, (lx - fx) * hx * (fromCenter ? 2 : 1));
      if (hy) h = Math.max(1, (ly - fy) * hy * (fromCenter ? 2 : 1));
      if (keep) {
        const ratio = o.w / o.h;
        if (hx && hy) { if (w / o.w > h / o.h) h = w / ratio; else w = h * ratio; }
        else if (hx) h = w / ratio; else w = h * ratio;
      }
      const cx = fromCenter || !hx ? 0 : fx + hx * w / 2, cy = fromCenter || !hy ? 0 : fy + hy * h / 2;
      const [wx, wy] = rot(cx, cy, L.rotation);
      L.w = w; L.h = h; L.x = c0[0] + wx - w / 2; L.y = c0[1] + wy - h / 2;
      if (L.type === 'text') L.size = r2(Math.max(1, o.size * (hx ? w / o.w : h / o.h)));
      render();
    },
    up() { commit(); }
  };
}
function rotateDrag(L, start) {
  const c = [L.x + L.w / 2, L.y + L.h / 2], a0 = Math.atan2(start.y - c[1], start.x - c[0]), r0 = L.rotation;
  stage.style.cursor = 'grabbing';
  return {
    move(p, e) {
      let r = r0 + (Math.atan2(p.y - c[1], p.x - c[0]) - a0) / D2R;
      if (e.shiftKey) r = Math.round(r / 15) * 15;
      r = ((r + 180) % 360 + 360) % 360 - 180;
      L.rotation = r2(r); render();
    },
    up() { setCursor(); commit(); }
  };
}
function marqueeDrag(start, additive) {
  const base = additive ? sel.slice() : [];
  return {
    move(p) {
      marquee = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
      const hits = doc.layers.filter(L => L.visible && !L.locked && (a => a.x < marquee.x + marquee.w && a.x + a.w > marquee.x && a.y < marquee.y + marquee.h && a.y + a.h > marquee.y)(aabb(L))).flatMap(L => expandSel(L.id));
      sel = [...new Set(base.concat(hits))];
      drawOverlay();
    },
    up() { buildPanel(); render(); }
  };
}
function shapeDrag(type, start) {
  const L = mkLayer(type, { x: start.x, y: start.y, w: 1, h: 1 });
  doc.layers.push(L); sel = [L.id];
  let moved = false;
  return {
    hideHandles: true,
    move(p, e) {
      let dx = p.x - start.x, dy = p.y - start.y;
      if (Math.hypot(dx, dy) * view.z > 3) moved = true;
      if (e.shiftKey) { const m = Math.max(Math.abs(dx), Math.abs(dy)); dx = Math.sign(dx || 1) * m; dy = Math.sign(dy || 1) * m; }
      if (e.altKey) { L.x = start.x - Math.abs(dx); L.y = start.y - Math.abs(dy); L.w = Math.max(1, Math.abs(dx) * 2); L.h = Math.max(1, Math.abs(dy) * 2); }
      else { L.x = Math.min(start.x, start.x + dx); L.y = Math.min(start.y, start.y + dy); L.w = Math.max(1, Math.abs(dx)); L.h = Math.max(1, Math.abs(dy)); }
      render();
    },
    up() {
      if (!moved) { const s = Math.round(Math.min(doc.width, doc.height) / 4); L.w = L.h = s; L.x = start.x - s / 2; L.y = start.y - s / 2; }
      setTool('select'); buildPanel(); render(); commit();
    }
  };
}
function lineDrag(start) {
  const L = mkLayer('path', { name: nextName('path', 'Line'), fillOn: false, strokeOn: true, stroke: '#1e1e1e', strokeWidth: Math.max(4, Math.round(doc.width / 128)) });
  Object.assign(L, pathLayerFromPoints([[start.x, start.y], [start.x + 1, start.y]]));
  doc.layers.push(L); sel = [L.id];
  let moved = false;
  return {
    hideHandles: true,
    move(p, e) {
      let ex = p.x, ey = p.y;
      if (e.shiftKey) { const a = Math.round(Math.atan2(ey - start.y, ex - start.x) / (Math.PI / 4)) * Math.PI / 4, d = Math.hypot(ex - start.x, ey - start.y); ex = start.x + Math.cos(a) * d; ey = start.y + Math.sin(a) * d; }
      moved = true; Object.assign(L, pathLayerFromPoints([[start.x, start.y], [ex, ey]])); render();
    },
    up() { if (!moved) doc.layers.pop(), sel = []; setTool('select'); buildPanel(); render(); if (moved) commit(); }
  };
}
function brushDrag(start) {
  const pts = [[start.x, start.y]], w = brushSize;
  return {
    preview: () => `<polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="${brushColor}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" opacity=".8" pointer-events="none"/>`,
    move(p) { const l = pts[pts.length - 1]; if (Math.hypot(p.x - l[0], p.y - l[1]) * view.z >= 2) { pts.push([p.x, p.y]); drawOverlay(); } },
    up() {
      if (pts.length < 2) pts.push([start.x + 0.5, start.y + 0.5]);
      const simple = rdp(pts, 1.2 / view.z);
      const st = BRUSH_STYLES[brushStyle] ? brushStyle : 'solid';
      const L = mkLayer('path', { name: nextName('path', BRUSH_STYLES[st][1]), fillOn: false, strokeOn: true, stroke: brushColor, strokeWidth: w, smooth: simple.length > 2 });
      Object.assign(L, pathLayerFromPoints(simple));
      BRUSH_STYLES[st][2](L, w);
      doc.layers.push(L); sel = [L.id]; buildPanel(); render(); commit();
    }
  };
}
function rdp(pts, eps) {
  if (pts.length < 3) return pts.slice();
  const [a, b] = [pts[0], pts[pts.length - 1]]; let dmax = 0, idx = 0;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((b[0] - a[0]) * (a[1] - pts[i][1]) - (a[0] - pts[i][0]) * (b[1] - a[1])) / L;
    if (d > dmax) { dmax = d; idx = i; }
  }
  if (dmax <= eps) return [a, b];
  return rdp(pts.slice(0, idx + 1), eps).slice(0, -1).concat(rdp(pts.slice(idx), eps));
}
function penClick(p, e) {
  if (!pen) pen = { pts: [] };
  const f = pen.pts[0];
  if (f && pen.pts.length >= 3 && Math.hypot(p.x - f[0], p.y - f[1]) * view.z <= 9) { finishPen(true); return; }
  let pt = [p.x, p.y];
  const last = pen.pts[pen.pts.length - 1];
  if (last && e.shiftKey) { const a = Math.round(Math.atan2(pt[1] - last[1], pt[0] - last[0]) / (Math.PI / 4)) * Math.PI / 4, d = Math.hypot(pt[0] - last[0], pt[1] - last[1]); pt = [last[0] + Math.cos(a) * d, last[1] + Math.sin(a) * d]; }
  pen.pts.push([pt[0], pt[1], pt[0], pt[1], pt[0], pt[1], 0]); drawOverlay();
}
/* Pen: drag after clicking to pull out curve handles. */
function penHandleDrag(idx) {
  let moved = false;
  return {
    move(p) {
      const a = pen && pen.pts[idx]; if (!a) return;
      if (!moved && Math.hypot(p.x - a[0], p.y - a[1]) * view.z < 4) return;
      moved = true; pen.curved = true;
      a[4] = p.x; a[5] = p.y; a[2] = 2 * a[0] - p.x; a[3] = 2 * a[1] - p.y; a[6] = 1; drawOverlay();
    },
    up() { }
  };
}
function finishPen(closed) {
  if (!pen) return;
  const pts = pen.pts.filter((p, i, a) => !i || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) * view.z > 2);
  const curved = !!pen.curved; pen = null;
  if (pts.length >= 2) {
    const L = mkLayer('path', closed ? { closed: true } : { closed: false, fillOn: false, strokeOn: true, stroke: '#1e1e1e' });
    if (curved) { L.bez = true; setPathFromAbs(L, { x: 0, y: 0, w: 1, h: 1, rotation: 0, flipX: false, flipY: false }, pts.map(p => ({ x: p[0], y: p[1], ix: p[2], iy: p[3], ox: p[4], oy: p[5], s: p[6] }))); }
    else Object.assign(L, pathLayerFromPoints(pts));
    doc.layers.push(L); sel = [L.id]; commit();
  }
  pen = null; setTool('select'); buildPanel(); render();
}
function createText(p) {
  const L = mkLayer('text', { x: p.x, y: p.y, w: 0, h: 0, fill: '#1e1e1e' });
  doc.layers.push(L); sel = [L.id];
  setTool('select'); buildPanel(); render(); commit();
  const ta = $('#props textarea[data-k="text"]'); if (ta) { ta.focus(); ta.select(); }
}
let brushSize = 24, brushColor = '#1e1e1e', brushStyle = 'solid';
/* Brush presets. Each one is an ordinary path layer with paint effects turned on,
   so every setting can be tweaked afterwards in the properties panel. */
const BRUSH_STYLES = {
  solid: ['Solid', 'Brush', () => { }],
  airbrush: ['Airbrush', 'Airbrush', (L, w) => { L.strokeWidth = r2(w * 0.55); Object.assign(L.fx.spray, { on: true, mode: 'airbrush', soft: r2(w * 0.4), grain: 30, size: r2(Math.max(1, w / 14)) }); }],
  spray: ['Spray paint', 'Spray', (L, w) => { L.strokeWidth = r2(w * 0.7); Object.assign(L.fx.spray, { on: true, mode: 'spray', soft: r2(w * 0.3), grain: 80, size: r2(Math.max(0.8, w / 20)) }); }],
  drip: ['Drippy spray', 'Drip', (L, w) => { L.strokeWidth = r2(w * 0.75); Object.assign(L.fx.drip, { on: true, length: r2(w * 3.5), width: r2(Math.max(2, w * 0.3)), amount: 55 }); Object.assign(L.fx.spray, { on: true, mode: 'spray', soft: r2(w * 0.22), grain: 70, size: r2(Math.max(0.8, w / 20)) }); }],
  bristle: ['Paint streaks (bristle)', 'Streak', L => { Object.assign(L.bristle, { on: true, count: 16, spread: 100, dry: 35 }); }],
  dry: ['Dry brush', 'Dry brush', (L, w) => { Object.assign(L.bristle, { on: true, count: 22, spread: 100, dry: 65 }); Object.assign(L.fx.streak, { on: true, amount: 45, scale: r2(Math.max(1, w / 8)), dir: 'h' }); }],
  sketch: ['Pencil sketch', 'Sketch', (L, w) => { L.strokeWidth = r2(Math.max(1, w * 0.3)); Object.assign(L.fx.rough, { on: true, amount: r2(Math.max(0.6, w * 0.06)), scale: r2(Math.max(4, w)) }); Object.assign(L.fx.distress, { on: true, amount: 30, scale: r2(Math.max(0.8, w / 10)) }); }],
  chalk: ['Chalk / marker', 'Chalk', (L, w) => { Object.assign(L.fx.rough, { on: true, amount: r2(Math.max(1, w * 0.08)), scale: r2(Math.max(4, w * 0.6)) }); Object.assign(L.fx.distress, { on: true, amount: 40, scale: r2(Math.max(0.8, w / 12)) }); }],
};

/* ---------------- bezier point editing ---------------- */
let nodeEd = null; // { id, cur } while editing a path's points
function enterNodeEdit(L) {
  if (!L || L.type !== 'path' || L.locked) return;
  if (tool !== 'select') setTool('select');
  const was = L.bez; toBez(L);
  nodeEd = { id: L.id, cur: null }; sel = [L.id];
  buildPanel(true); render(); if (!was) commit();
  toast('Editing points: drag points or handles, double-click the path to add a point, Alt-click a point for corner/smooth, Enter when done');
}
function exitNodeEdit() { if (!nodeEd) return; nodeEd = null; buildPanel(true); drawOverlay(); }
function nodeDrag(L, i, part, start, e0) {
  const F = frameOf(L), N0 = bezAbs(L), s0 = w2s(F, start.x, start.y);
  let moved = false; nodeEd.cur = i; drawOverlay();
  return {
    move(p, e) {
      const q = w2s(F, p.x, p.y), dx = q[0] - s0[0], dy = q[1] - s0[1];
      if (!moved && Math.hypot(p.x - start.x, p.y - start.y) * view.z < 2) return;
      moved = true;
      const N = N0.map(n => Object.assign({}, n)), n = N[i], o = N0[i];
      if (part === 'a') { for (const k of ['', 'i', 'o']) { n[k ? k + 'x' : 'x'] += dx; n[k ? k + 'y' : 'y'] += dy; } }
      else {
        n[part + 'x'] = o[part + 'x'] + dx; n[part + 'y'] = o[part + 'y'] + dy;
        if (e.altKey) n.s = 0;
        else if (o.s) { // smooth point: keep the opposite handle in line, at its own length
          const k2 = part === 'i' ? 'o' : 'i', len = Math.hypot(o[k2 + 'x'] - o.x, o[k2 + 'y'] - o.y) || Math.hypot(n[part + 'x'] - o.x, n[part + 'y'] - o.y);
          const vx = o.x - n[part + 'x'], vy = o.y - n[part + 'y'], vl = Math.hypot(vx, vy) || 1;
          n[k2 + 'x'] = o.x + vx / vl * len; n[k2 + 'y'] = o.y + vy / vl * len;
        }
      }
      setPathFromAbs(L, F, N); render();
    },
    up() { if (moved) commit(); else if (part === 'a' && e0.altKey) toggleNodeSmooth(L, i); drawOverlay(); }
  };
}
function toggleNodeSmooth(L, i) {
  const N = bezAbs(L), n = N[i], len = N.length;
  const collapsed = Math.hypot(n.ix - n.x, n.iy - n.y) < 1e-6 && Math.hypot(n.ox - n.x, n.oy - n.y) < 1e-6;
  if (collapsed) {
    const prev = L.closed || i > 0 ? N[(i - 1 + len) % len] : n, next = L.closed || i < len - 1 ? N[(i + 1) % len] : n;
    const tx = (next.x - prev.x) / 6, ty = (next.y - prev.y) / 6;
    Object.assign(n, { ix: n.x - tx, iy: n.y - ty, ox: n.x + tx, oy: n.y + ty, s: 1 });
  } else Object.assign(n, { ix: n.x, iy: n.y, ox: n.x, oy: n.y, s: 0 });
  setPathFromAbs(L, frameOf(L), N); render(); commit();
}
function nodeDblClick(p, e) {
  const L = byId(nodeEd.id); if (!L) return;
  const na = e.target.closest('[data-na]'); if (na) { toggleNodeSmooth(L, +na.dataset.na); return; }
  const N = bezAbs(L), segs = L.closed ? N.length : N.length - 1;
  let best = null;
  for (let i = 0; i < segs; i++) for (let k = 1; k < 60; k++) {
    const t = k / 60, q = bezPoint(N[i], N[(i + 1) % N.length], t), w = s2w(L, q[0], q[1]), d = Math.hypot(w[0] - p.x, w[1] - p.y);
    if (!best || d < best.d) best = { d, i, t };
  }
  if (!best || best.d * view.z > 14) { exitNodeEdit(); return; }
  // split the segment at t (de Casteljau) so the curve keeps its shape
  const a = N[best.i], b = N[(best.i + 1) % N.length], t = best.t, lerp = (u, v) => [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t];
  const p0 = [a.x, a.y], p1 = [a.ox, a.oy], p2 = [b.ix, b.iy], p3 = [b.x, b.y];
  const p01 = lerp(p0, p1), p12 = lerp(p1, p2), p23 = lerp(p2, p3), p012 = lerp(p01, p12), p123 = lerp(p12, p23), m = lerp(p012, p123);
  a.ox = p01[0]; a.oy = p01[1]; b.ix = p23[0]; b.iy = p23[1];
  N.splice(best.i + 1, 0, { x: m[0], y: m[1], ix: p012[0], iy: p012[1], ox: p123[0], oy: p123[1], s: 1 });
  setPathFromAbs(L, frameOf(L), N); nodeEd.cur = best.i + 1; render(); commit();
}
function deleteNode() {
  const L = byId(nodeEd.id); if (!L || nodeEd.cur == null) return;
  const N = bezAbs(L); if (N.length <= 2) { toast('A path needs at least 2 points'); return; }
  N.splice(nodeEd.cur, 1); nodeEd.cur = null; setPathFromAbs(L, frameOf(L), N); render(); commit();
}

/* ---------------- groups ---------------- */
/* Groups are a label on layers (L.group) plus doc.groups[id] = {name, collapsed}.
   A group's layers always sit next to each other in the stack. */
const groupMembers = gid => doc.layers.filter(l => l.group === gid);
function expandSel(id) { const L = byId(id); return L && L.group && doc.groups[L.group] ? groupMembers(L.group).filter(l => !l.locked).map(l => l.id) : [id]; }
function tidyGroups() {
  const ls = doc.layers, placed = new Set(), res = [];
  for (let i = ls.length - 1; i >= 0; i--) {
    const L = ls[i]; if (placed.has(L)) continue;
    if (L.group && doc.groups[L.group]) { const m = ls.filter(x => x.group === L.group); for (let j = m.length - 1; j >= 0; j--) { res.push(m[j]); placed.add(m[j]); } }
    else { delete L.group; res.push(L); placed.add(L); }
  }
  doc.layers = res.reverse();
  for (const g in doc.groups) if (!doc.layers.some(l => l.group === g)) delete doc.groups[g];
}
function groupSel() {
  const ls = selLayers(); if (ls.length < 2) { toast('Select two or more layers to group'); return; }
  const names = new Set(Object.values(doc.groups).map(g => g.name)); let n = 1; while (names.has('Group ' + n)) n++;
  const gid = uid(); doc.groups[gid] = { name: 'Group ' + n, collapsed: false };
  // gather at the topmost selected layer
  const top = Math.max(...ls.map(L => doc.layers.indexOf(L)));
  const rest = doc.layers.filter((L, i) => !ls.includes(L) || false), above = doc.layers.slice(top + 1).filter(L => !ls.includes(L));
  doc.layers = rest.filter(L => !above.includes(L)).concat(ls, above);
  ls.forEach(L => L.group = gid);
  tidyGroups(); buildPanel(true); render(); commit(); toast('Grouped ' + ls.length + ' layers');
}
function ungroupSel() {
  const ls = selLayers().filter(L => L.group); if (!ls.length) return;
  ls.forEach(L => delete L.group); tidyGroups(); buildPanel(true); render(); commit(); toast('Ungrouped');
}

/* Scale several layers (or a group) together from the corners of their shared box. */
function multiScaleDrag(hx, hy) {
  const ls = selLayers().filter(L => !L.locked), u = union(ls.map(aabb));
  const ax = hx > 0 ? u.x : u.x + u.w, ay = hy > 0 ? u.y : u.y + u.h;
  const o = ls.map(L => ({ L, cx: L.x + L.w / 2, cy: L.y + L.h / 2, w: L.w, h: L.h, size: L.size, sw: L.strokeWidth, A: Object.assign({}, L.array) }));
  return {
    hideHandles: true,
    move(p) {
      const s = Math.max(0.01, Math.max((p.x - ax) * hx / u.w, (p.y - ay) * hy / u.h));
      for (const q of o) {
        const L = q.L; L.w = q.w * s; L.h = q.h * s;
        L.x = ax + (q.cx - ax) * s - L.w / 2; L.y = ay + (q.cy - ay) * s - L.h / 2;
        if (L.type === 'text') L.size = r2(Math.max(1, q.size * s));
        if (L.strokeOn) L.strokeWidth = r2(q.sw * s);
        for (const k of ['gapX', 'gapY', 'dx', 'dy', 'radius', 'jPos']) if (q.A[k] != null) L.array[k] = r2(q.A[k] * s);
      }
      render();
    },
    up() { commit(); }
  };
}

/* ---------------- painted layer masks ---------------- */
let maskBrush = { size: 80, soft: 60, flow: 100, mode: 'hide' };
let maskEd = null, maskHover = null; // maskEd: the open mask canvas {id, asset, cv, c}
function newMask(L, show) {
  const r = maskRect(L), k = 2048 / Math.max(r.w, r.h);
  const cv = document.createElement('canvas'); cv.width = Math.max(8, Math.round(r.w * k)); cv.height = Math.max(8, Math.round(r.h * k));
  const c = cv.getContext('2d'); c.fillStyle = show ? '#fff' : '#000'; c.fillRect(0, 0, cv.width, cv.height);
  const id = uid(); assets[id] = { kind: 'mask', data: cv.toDataURL('image/png'), w: cv.width, h: cv.height };
  L.mask = { on: true, asset: id }; maskEd = { id: L.id, asset: id, cv, c };
}
async function openMaskCanvas(L) {
  if (maskEd && maskEd.id === L.id && maskEd.asset === L.mask.asset) return maskEd;
  const a = assets[L.mask.asset], cv = document.createElement('canvas'); cv.width = a.w; cv.height = a.h;
  const c = cv.getContext('2d'), img = new Image(); img.src = a.data; await img.decode(); c.drawImage(img, 0, 0);
  maskEd = { id: L.id, asset: L.mask.asset, cv, c }; return maskEd;
}
function saveMask(L, m) {
  const id = uid(); assets[id] = { kind: 'mask', data: m.cv.toDataURL('image/png'), w: m.cv.width, h: m.cv.height };
  L.mask.asset = id; m.asset = id; render(); commit();
}
async function maskEdit(fn) {
  const L = selLayers()[0]; if (!L || !L.mask) return;
  const m = await openMaskCanvas(L); fn(m.c, m.cv); saveMask(L, m);
}
function maskDown(p) {
  const L = selLayers()[0];
  if (!L || !L.mask) { setTool('select'); return; }
  if (!maskEd || maskEd.id !== L.id || maskEd.asset !== L.mask.asset) { openMaskCanvas(L).then(() => toast('Mask ready, paint again')); return; }
  if (!L.mask.on) { L.mask.on = true; buildPanel(true); render(); }
  const m = maskEd, r = maskRect(L), sx = m.cv.width / r.w, sy = m.cv.height / r.h, rad = Math.max(0.5, maskBrush.size / 2 * (sx + sy) / 2);
  const toPx = q => { const [x, y] = w2s(L, q.x, q.y); return [(x - r.x) * sx, (y - r.y) * sy]; };
  const col = maskBrush.mode === 'hide' ? '0,0,0' : '255,255,255', a = clamp(maskBrush.flow, 1, 100) / 100, hard = clamp(1 - maskBrush.soft / 100, 0, 0.99);
  const stamp = (x, y) => {
    const g = m.c.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, `rgba(${col},${a})`); g.addColorStop(hard, `rgba(${col},${a})`); g.addColorStop(1, `rgba(${col},0)`);
    m.c.fillStyle = g; m.c.beginPath(); m.c.arc(x, y, rad, 0, Math.PI * 2); m.c.fill();
  };
  let last = toPx(p); stamp(...last);
  let pending = false, url = null;
  const live = () => { // show the stroke while painting without re-rendering the document
    if (pending) return; pending = true;
    m.cv.toBlob(b => { pending = false; if (!b) return; const u = URL.createObjectURL(b); for (const im of docG.querySelectorAll(`#pm-${L.id} image`)) im.setAttribute('href', u); if (url) URL.revokeObjectURL(url); url = u; });
  };
  live();
  drag = {
    move(q) {
      maskHover = q; const cur = toPx(q), d = Math.hypot(cur[0] - last[0], cur[1] - last[1]), step = Math.max(1, rad * 0.18);
      for (let t = step; t <= d; t += step) stamp(last[0] + (cur[0] - last[0]) * t / d, last[1] + (cur[1] - last[1]) * t / d);
      if (d >= step) last = cur;
      live(); drawOverlay();
    },
    up() { saveMask(L, m); }
  };
}

/* ---------------- text to outlines ---------------- */
const fontCache = {};
const weightOf = s => /thin|hairline/i.test(s) ? 100 : /(extra|ultra)\s*light/i.test(s) ? 200 : /light/i.test(s) ? 300 : /medium/i.test(s) ? 500 : /(semi|demi)\s*bold/i.test(s) ? 600 : /(extra|ultra)\s*bold/i.test(s) ? 800 : /black|heavy/i.test(s) ? 900 : /bold/i.test(s) ? 700 : 400;
async function fontFor(L) {
  const key = L.font + '|' + L.weight + '|' + (L.italic ? 1 : 0);
  if (fontCache[key]) return fontCache[key];
  let buf, italic = false;
  const a = Object.values(assets).find(x => x.kind === 'font' && x.family === L.font);
  if (a) {
    if (/\.woff2$/i.test(a.name || '')) throw new Error(`WOFF2 fonts can't be converted. Load the .ttf, .otf or .woff file for "${L.font}"`);
    buf = await dataURLtoBlob(a.data).arrayBuffer();
  } else if (window.queryLocalFonts) {
    let list;
    try { list = await window.queryLocalFonts(); } catch (e) { throw new Error(`Allow font access when the browser asks, or use Load font to add the font file for "${L.font}"`); }
    const fam = list.filter(f => f.family.toLowerCase() === String(L.font).toLowerCase());
    if (!fam.length) throw new Error(`"${L.font}" isn't an installed font. Use Load font to add its font file`);
    const best = fam.map(f => ({ f, sc: Math.abs(weightOf(f.style) - L.weight) + (/italic|oblique/i.test(f.style) !== !!L.italic ? 1000 : 0) })).sort((x, y) => x.sc - y.sc)[0].f;
    italic = /italic|oblique/i.test(best.style);
    buf = await (await best.blob()).arrayBuffer();
  } else throw new Error(`This browser can't read installed fonts. Use Load font to add the font file for "${L.font}", or use Chrome or Edge`);
  const font = opentype.parse(buf);
  if (a) italic = !!(font.tables.os2 && font.tables.os2.fsSelection & 1);
  return fontCache[key] = { font, italic };
}
async function textToOutlines(L) {
  const { font, italic } = await fontFor(L);
  const size = L.size, skew = L.italic && !italic ? 0.25 : 0; // the browser slants fonts that have no italic, so match it
  const cmds = [], el = document.getElementById('T-' + L.id);
  if (!el) throw new Error('Show the text layer before converting it');
  // Each character goes exactly where the browser drew it, so kerning, spacing and alignment match.
  let ci = 0;
  String(L.text).split('\n').forEach(ln => {
    for (const ch of ln || '\u00a0') {
      const at = el.getStartPositionOfChar(ci); ci += ch.length;
      const g = font.charToGlyph(ch);
      for (const c of g.getPath(at.x, at.y, size).commands) {
        const q = Object.assign({}, c);
        for (const [kx, ky] of [['x', 'y'], ['x1', 'y1'], ['x2', 'y2']]) if (q[kx] != null) { q[kx] += (at.y - q[ky]) * skew + L.tx; q[ky] += L.ty; }
        cmds.push(q);
      }
    }
  });
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const c of cmds) for (const [kx, ky] of [['x', 'y'], ['x1', 'y1'], ['x2', 'y2']]) if (c[kx] != null) { x1 = Math.min(x1, c[kx]); x2 = Math.max(x2, c[kx]); y1 = Math.min(y1, c[ky]); y2 = Math.max(y2, c[ky]); }
  if (!isFinite(x1)) throw new Error('There is no visible text to convert');
  const f = (x, y) => r2(x - x1) + ' ' + r2(y - y1);
  const d = cmds.map(c => c.type === 'Z' ? 'Z' : c.type === 'C' ? `C${f(c.x1, c.y1)} ${f(c.x2, c.y2)} ${f(c.x, c.y)}` : c.type === 'Q' ? `Q${f(c.x1, c.y1)} ${f(c.x, c.y)}` : `${c.type}${f(c.x, c.y)}`).join('');
  const S = JSON.parse(JSON.stringify(L));
  for (const k of ['text', 'font', 'size', 'weight', 'italic', 'align', 'letterSpacing', 'lineHeight', 'tx', 'ty']) delete S[k];
  Object.assign(S, { id: uid(), type: 'shape', d, dw: Math.max(1, x2 - x1), dh: Math.max(1, y2 - y1) });
  rebox(S, frameOf(L), x1, y1, S.dw, S.dh);
  return S;
}
async function outlineSel() {
  const ls = selLayers().filter(L => L.type === 'text'); if (!ls.length) return;
  const ids = sel.slice(); let n = 0;
  for (const L of ls) {
    try { const S = await textToOutlines(L); doc.layers[doc.layers.indexOf(L)] = S; ids[ids.indexOf(L.id)] = S.id; n++; }
    catch (e) { toast(e.message); }
  }
  if (n) { sel = ids; buildPanel(true); render(); commit(); toast(`Converted ${n} text layer${n > 1 ? 's' : ''} to outlines`); }
}

/* Turn an array into separate layers, grouped. */
function expandArray() {
  for (const L of selLayers().filter(L => L.array?.on)) {
    const cs = arrayCopies(L), cx = L.x + L.w / 2, cy = L.y + L.h / 2, gid = uid();
    doc.groups[gid] = { name: L.name + ' array', collapsed: true };
    const made = cs.map((c, i) => {
      const C = cloneLayer(L), [nx, ny] = mApply(c.m, cx, cy), k = Math.hypot(c.m[0], c.m[1]), ang = Math.atan2(c.m[1], c.m[0]) / D2R;
      C.array.on = false; C.name = `${L.name} ${i + 1}`; C.group = gid;
      C.w = L.w * k; C.h = L.h * k; C.x = nx - C.w / 2; C.y = ny - C.h / 2;
      C.rotation = r2(((L.rotation + ang + 180) % 360 + 360) % 360 - 180); C.opacity = r4(L.opacity * c.o);
      if (C.type === 'text') C.size = r2(L.size * k);
      if (C.strokeOn) C.strokeWidth = r2(L.strokeWidth * k);
      return C;
    });
    doc.layers.splice(doc.layers.indexOf(L), 1, ...made);
    sel = made.map(C => C.id);
  }
  tidyGroups(); buildPanel(true); render(); commit();
}
function arrayToggle() {
  const ls = selLayers(); if (!ls.length) { toast('Select a layer first, then press A to repeat it as a pattern'); return; }
  const on = !ls.every(L => L.array.on);
  for (const L of ls) { L.array.on = on; if (on) initArray(L); }
  buildPanel(true); render(); commit();
  if (on) $('#props [data-k="array.mode"]')?.scrollIntoView({ block: 'center' });
}
function initArray(L) {
  const b = aabb(L), A = L.array;
  if (A.gapX == null) A.gapX = r2(b.w * 0.25); if (A.gapY == null) A.gapY = r2(b.h * 0.25);
  if (A.dx == null) A.dx = r2(b.w * 1.25); if (A.dy == null) A.dy = 0;
  if (A.radius == null) A.radius = r2(Math.max(b.w, b.h) * 1.5);
}

/* ---------------- commands ---------------- */
const cloneLayer = L => Object.assign(JSON.parse(JSON.stringify(L)), { id: uid() });
function duplicate(inPlace) {
  const ls = selLayers(); if (!ls.length) return;
  const ids = [], gmap = {};
  for (const L of ls) {
    const c = cloneLayer(L); c.name = L.name + ' copy';
    if (!inPlace) { c.x += 20; c.y += 20; }
    if (c.group) { // a fully selected group is copied as a new group; a single member stays in its group
      if (groupMembers(L.group).every(m => sel.includes(m.id))) {
        if (!gmap[L.group]) { gmap[L.group] = uid(); doc.groups[gmap[L.group]] = { name: doc.groups[L.group].name + ' copy', collapsed: false }; }
        c.group = gmap[L.group];
      }
    }
    doc.layers.splice(doc.layers.indexOf(L) + 1, 0, c); ids.push(c.id);
  }
  tidyGroups(); sel = ids; buildPanel(); render(); if (!inPlace) commit();
}
function del() {
  if (!sel.length) return;
  doc.layers = doc.layers.filter(L => !sel.includes(L.id)); tidyGroups(); sel = []; buildPanel(); render(); commit();
}
function reorder(dir) { // 1 forward, -1 back, 2 front, -2 back-most
  const ls = doc.layers, set = new Set(sel); if (!set.size) return;
  if (dir === 2 || dir === -2) {
    const picked = ls.filter(L => set.has(L.id)), rest = ls.filter(L => !set.has(L.id));
    doc.layers = dir === 2 ? rest.concat(picked) : picked.concat(rest);
  } else if (dir === 1) {
    for (let i = ls.length - 2; i >= 0; i--) if (set.has(ls[i].id) && !set.has(ls[i + 1].id)) [ls[i], ls[i + 1]] = [ls[i + 1], ls[i]];
  } else {
    for (let i = 1; i < ls.length; i++) if (set.has(ls[i].id) && !set.has(ls[i - 1].id)) [ls[i], ls[i - 1]] = [ls[i - 1], ls[i]];
  }
  tidyGroups(); render(); commit();
}
function align(how) {
  const ls = selLayers().filter(L => !L.locked); if (!ls.length) return;
  const ref = ls.length === 1 ? { x: 0, y: 0, w: doc.width, h: doc.height } : union(ls.map(aabb));
  if (how === 'dh' || how === 'dv') {
    if (ls.length < 3) return;
    const h = how === 'dh', items = ls.map(L => ({ L, b: aabb(L) })).sort((a, b) => h ? a.b.x - b.b.x : a.b.y - b.b.y);
    const total = items.reduce((s, o) => s + (h ? o.b.w : o.b.h), 0), span = h ? ref.w : ref.h, gap = (span - total) / (items.length - 1);
    let pos = h ? ref.x : ref.y;
    for (const o of items) { if (h) o.L.x += pos - o.b.x; else o.L.y += pos - o.b.y; pos += (h ? o.b.w : o.b.h) + gap; }
  } else for (const L of ls) {
    const b = aabb(L);
    if (how === 'l') L.x += ref.x - b.x;
    if (how === 'hc') L.x += ref.x + ref.w / 2 - (b.x + b.w / 2);
    if (how === 'r') L.x += ref.x + ref.w - (b.x + b.w);
    if (how === 't') L.y += ref.y - b.y;
    if (how === 'vc') L.y += ref.y + ref.h / 2 - (b.y + b.h / 2);
    if (how === 'b') L.y += ref.y + ref.h - (b.y + b.h);
  }
  render(); commit();
}
function nudge(dx, dy) { for (const L of selLayers()) if (!L.locked) { L.x += dx; L.y += dy; } render(); commit(); }
function toggleClip() { for (const L of selLayers()) L.clip = !L.clip; buildPanel(); render(); commit(); }
function copySel(cut) {
  if (!sel.length) return;
  clipboard = { layers: JSON.parse(JSON.stringify(selLayers())), assets: usedAssets(selLayers()), groups: JSON.parse(JSON.stringify(doc.groups)) };
  if (cut) del();
}
function pasteLayers() {
  if (!clipboard) return;
  Object.assign(assets, clipboard.assets);
  const ids = [], gmap = {};
  for (const l of clipboard.layers) {
    const c = cloneLayer(l); c.x += 20; c.y += 20; normLayer(c);
    if (c.group) { if (!gmap[c.group]) { gmap[c.group] = uid(); doc.groups[gmap[c.group]] = { name: (clipboard.groups?.[c.group]?.name || 'Group') + ' copy', collapsed: false }; } c.group = gmap[c.group]; }
    doc.layers.push(c); ids.push(c.id);
  }
  tidyGroups();
  clipboard.layers.forEach(l => { l.x += 20; l.y += 20; });
  sel = ids; buildPanel(); render(); commit();
}

/* ---------------- import / export ---------------- */
const readAsDataURL = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(f); });
const readAsText = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsText(f); });
async function importImageFile(file, at) {
  let data = await readAsDataURL(file);
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) data = 'data:image/svg+xml;base64,' + data.split(',')[1];
  const img = new Image(); img.src = data;
  try { await img.decode(); } catch (e) { toast('Could not read ' + file.name); return; }
  let w = img.naturalWidth || 512, h = img.naturalHeight || 512;
  const id = uid(); assets[id] = { kind: 'image', data, w, h, name: file.name };
  const s = Math.min(1, doc.width * 0.8 / w, doc.height * 0.8 / h); w *= s; h *= s;
  const cx = at ? at.x : doc.width / 2, cy = at ? at.y : doc.height / 2;
  const L = mkLayer('image', { asset: id, name: file.name.replace(/\.[^.]+$/, '').slice(0, 40) || nextName('image'), x: cx - w / 2, y: cy - h / 2, w, h, fillOn: false });
  doc.layers.push(L); sel = [L.id]; buildPanel(); render(); commit();
  toast('Imported ' + file.name);
}
async function registerFont(a) {
  // A font file is one face: cover every weight so the browser never fakes bold on it,
  // which keeps text, its export and Convert to outlines the same shape.
  const ff = new FontFace(a.family, `url(${a.data})`, { weight: '1 1000' });
  await ff.load(); document.fonts.add(ff);
  if (![...$('#fontlist').options].some(o => o.value === a.family)) $('#fontlist').insertAdjacentHTML('afterbegin', `<option value="${esc(a.family)}">`);
}
async function loadFontFile(file) {
  const data = await readAsDataURL(file), family = file.name.replace(/\.[^.]+$/, '');
  const a = { kind: 'font', family, data, name: file.name };
  try { await registerFont(a); } catch (e) { toast('Could not load font ' + file.name); return; }
  assets[uid()] = a;
  for (const L of selLayers()) if (L.type === 'text') L.font = family;
  lastMarkup = ''; buildPanel(); render(); commit();
  toast(`Font "${family}" loaded`);
}
function fontFaceCSS(layers) {
  const fams = new Set(layers.filter(L => L.type === 'text' && L.visible).map(L => L.font));
  return Object.values(assets).filter(a => a.kind === 'font' && fams.has(a.family))
    .map(a => `@font-face{font-family:${fontCSSName(a.family)};font-weight:1 1000;src:url(${a.data});}`).join('');
}
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'layer'; }
function buildExportSVG({ onlySel = false, trim = false, pad = 0, outW = null, outH = null } = {}) {
  const layers = onlySel ? doc.layers.filter(L => sel.includes(L.id)) : doc.layers;
  let vb = { x: 0, y: 0, w: doc.width, h: doc.height };
  if (trim) {
    const bs = layers.filter(L => L.visible).map(L => { const a = fullAabb(L), p = hasFx(L) ? fxPad(L) : (L.strokeOn ? L.strokeWidth / 2 : 0); return { x: a.x - p, y: a.y - p, w: a.w + 2 * p, h: a.h + 2 * p }; });
    const u = union(bs);
    if (u) { const x = Math.floor(u.x - pad), y = Math.floor(u.y - pad); vb = { x, y, w: Math.ceil(u.x + u.w + pad) - x, h: Math.ceil(u.y + u.h + pad) - y }; }
  }
  const used = {};
  const ctx = { editor: false, href: id => assets[id] ? assets[id].data : '', idFor: L => { let s = slug(L.name), n = s, i = 2; while (used[n]) n = s + '-' + i++; used[n] = 1; return n; } };
  const { defs, body } = renderLayers(layers, ctx);
  const css = fontFaceCSS(layers);
  const bg = doc.background ? `<rect x="${vb.x}" y="${vb.y}" width="${vb.w}" height="${vb.h}" fill="${doc.background}"/>\n` : '';
  const W = outW || vb.w, H = outH || vb.h;
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${vb.x} ${vb.y} ${vb.w} ${vb.h}">\n<title>${esc(doc.name)}</title>\n${css ? `<style>${css}</style>\n` : ''}<defs>${defs}</defs>\n${bg}<g id="decal" style="isolation:isolate">\n${body}\n</g>\n</svg>\n`;
  return { svg, vb };
}
async function svgToPNG(svg, w, h) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image(); img.src = url; await img.decode();
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    return await new Promise(res => c.toBlob(res, 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function showExportFolder() {
  if (!host) return;
  $('#ex-folder-row').style.display = '';
  host.getExportDir().then(d => { $('#ex-folder').textContent = d || 'You will be asked on the first export'; });
}
function exportSettings() {
  const fmt = $('#ex-fmt').value, sz = $('#ex-size').value, long = sz === 'custom' ? clamp(+$('#ex-custom').value || 1024, 16, 16384) : +sz;
  const trim = $('#ex-area').value === 'trim', onlySel = $('#ex-layers').value === 'sel', pad = Math.max(0, +$('#ex-pad').value || 0);
  const { vb } = buildExportSVG({ onlySel, trim, pad });
  const s = long / Math.max(vb.w, vb.h);
  return { fmt, onlySel, trim, pad, vb, outW: Math.max(1, Math.round(vb.w * s)), outH: Math.max(1, Math.round(vb.h * s)), name: (($('#ex-name').value || 'decal').replace(/[\\/:*?"<>|]+/g, '_')) };
}
function updateExportInfo() {
  const s = exportSettings();
  $('#ex-size-row').style.display = s.fmt === 'png' ? '' : 'none';
  $('#ex-custom-row').style.display = s.fmt === 'png' && $('#ex-size').value === 'custom' ? '' : 'none';
  $('#ex-pad-row').style.display = s.trim ? '' : 'none';
  $('#ex-svgnote').style.display = s.fmt === 'svg' ? '' : 'none';
  $('#ex-info').textContent = (s.fmt === 'png' ? `Output: ${s.outW} × ${s.outH} px PNG` : `Output: SVG, ${Math.round(s.vb.w)} × ${Math.round(s.vb.h)} units`)
    + (doc.background ? `, filled with the background color ${doc.background}. Turn off Background color in the Document panel for a transparent decal.` : (s.fmt === 'png' ? ' with a transparent background' : ''));
}
async function doExport() {
  const s = exportSettings();
  if (s.onlySel && !sel.length) { toast('Nothing selected'); return; }
  if (s.fmt === 'svg') {
    const { svg } = buildExportSVG(s);
    const where = await deliver(new Blob([svg], { type: 'image/svg+xml' }), s.name + '.svg');
    if (!where) { toast('Export cancelled'); return; }
    toast('Exported ' + where);
  } else {
    toast('Rendering PNG…');
    const { svg } = buildExportSVG(Object.assign({}, s, { outW: s.outW, outH: s.outH }));
    try {
      const where = await deliver(await svgToPNG(svg, s.outW, s.outH), s.name + '.png');
      if (!where) { toast('Export cancelled'); return; }
      toast(`Exported ${s.outW}×${s.outH} PNG${host ? ' to ' + where : ''}`);
    }
    catch (e) { toast('PNG export failed: ' + e.message); return; }
  }
  exportedOnce = true;
  $('#dlg-export').close();
}
/* Save: to the current file (desktop), or ask where. Save As always asks. */
async function saveProject(saveAs) {
  const text = JSON.stringify(projectData()), name = slug(doc.name) || 'decal';
  if (host) {
    let r;
    try { r = await host.saveProject({ text, path: saveAs === true ? null : currentPath, name }); }
    catch (e) { toast('Could not save: ' + e.message); return false; }
    if (!r) return false;
    markSaved(r.path); scheduleAutosave(); toast('Saved ' + r.path); return true;
  }
  download(new Blob([text], { type: 'application/json' }), name + '.decal.json');
  markSaved(); toast('Project saved'); return true;
}
async function openProject(path) {
  if (!host) { $('#file-project').click(); return; }
  if (!await confirmDiscard()) return;
  const r = await host.openProject(path || null); if (!r) return;
  await openProjectText(r.text, r.path);
}
async function openProjectText(text, path) {
  try { await loadProject(JSON.parse(text)); markSaved(path || null); toast('Opened ' + (path || 'project')); }
  catch (e) { toast('Could not open: ' + e.message); }
}
/* Exports go to the export folder in the desktop app, or to downloads in a browser. */
async function deliver(blob, name) {
  if (!host) { download(blob, name); return name; }
  const r = await host.writeExport({ name, bytes: await blob.arrayBuffer() });
  return r ? r.path : null;
}

/* ---------------- tools bar ---------------- */
const ICONS = {
  select: '<path d="M5 3l12 8-5.5 1.2L9 18z"/>',
  hand: '<path d="M8 11V5.5a1.5 1.5 0 013 0V10m0-.5V4.5a1.5 1.5 0 013 0V10m0-4a1.5 1.5 0 013 0v7c0 4-2.5 6-6 6-2.6 0-4-1.2-5.6-3.4L3.6 13a1.5 1.5 0 012.4-1.8L8 13"/>',
  rect: '<rect x="4" y="5" width="14" height="12" rx="1"/>',
  ellipse: '<ellipse cx="11" cy="11" rx="7.5" ry="6.5"/>',
  polygon: '<path d="M11 3.5l6.8 4v7.5L11 19l-6.8-4V7.5z"/>',
  star: '<path d="M11 3l2.4 5 5.4.6-4 3.7 1.1 5.4L11 15l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6z"/>',
  line: '<path d="M4 18L18 4"/>',
  pen: '<path d="M11 3l5 9-5 7-5-7z"/><circle cx="11" cy="11" r="1.4"/><path d="M11 3v6.6"/>',
  brush: '<path d="M18 3.5l-8 9M10 12.5c-2 0-3.5 1.5-3.5 3.5 0 1.5-1 2.5-2.5 2.5 3 1.5 8 1 8-3"/>',
  text: '<path d="M5 5h12M11 5v13M8 18h6"/>',
  image: '<rect x="3.5" y="4.5" width="15" height="13" rx="1.5"/><circle cx="8" cy="9" r="1.5"/><path d="M4 16l4.5-4.5 3 3 2.5-2.5 4.5 4.5"/>',
  array: '<rect x="3.5" y="3.5" width="6" height="6" rx="1"/><rect x="12.5" y="3.5" width="6" height="6" rx="1"/><rect x="3.5" y="12.5" width="6" height="6" rx="1"/><rect x="12.5" y="12.5" width="6" height="6" rx="1"/>',
  help: '<circle cx="11" cy="11" r="8"/><path d="M8.8 8.6a2.3 2.3 0 114 1.6c-.9.7-1.8 1.2-1.8 2.4M11 15.3v.2"/>',
};
const TOOLS = [['select', 'Select (V)'], ['hand', 'Pan (H / Space)'], '-', ['rect', 'Rectangle (R)'], ['ellipse', 'Ellipse (O)'], ['polygon', 'Polygon (Y)'], ['star', 'Star (S)'], ['line', 'Line (L)'], ['pen', 'Pen: click points, Enter to finish (P)'], ['brush', 'Brush (B)'], ['text', 'Text (T)'], '-', ['array', 'Array / pattern: repeat the selected layer (A)'], ['image', 'Import image (I)'], ['help', 'Shortcuts (?)']];
$('#tools').innerHTML = TOOLS.map(t => t === '-' ? '<div class="tsep"></div>' : `<button data-tool="${t[0]}" title="${t[1]}"><svg viewBox="0 0 22 22">${ICONS[t[0]]}</svg></button>`).join('');
$('#tools').addEventListener('click', e => {
  const b = e.target.closest('[data-tool]'); if (!b) return;
  const t = b.dataset.tool;
  if (t === 'image') return $('#file-image').click();
  if (t === 'help') return $('#dlg-help').showModal();
  if (t === 'array') return arrayToggle();
  setTool(t);
});
function setTool(t) {
  if (pen && t !== 'pen') { pen = null; }
  if (nodeEd && t !== 'select') nodeEd = null;
  if (t !== 'mask') maskHover = null;
  tool = t;
  $$('#tools [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  setCursor(); buildPanel(); drawOverlay();
}
function setCursor() {
  stage.style.cursor = spaceDown || tool === 'hand' ? 'grab' : tool === 'select' ? 'default' : tool === 'text' ? 'text' : 'crosshair';
}

/* ---------------- properties panel ---------------- */
const getK = (o, k) => k.split('.').reduce((a, p) => a == null ? a : a[p], o);
const setK = (o, k, v) => { const ps = k.split('.'), last = ps.pop(); const t = ps.reduce((a, p) => a[p], o); t[last] = v; };
const fNum = (k, label, o = {}) => `<label class="f" title="${o.title || ''}"><span>${label}</span><input type="number" data-k="${k}" step="${o.step || 1}"${o.min != null ? ` min="${o.min}"` : ''}${o.max != null ? ` max="${o.max}"` : ''}${o.scale ? ` data-scale="${o.scale}"` : ''}${o.scope ? ` data-scope="${o.scope}"` : ''}></label>`;
const fRange = (k, label, min, max, step, scale, scope) => `<div class="rng"><span>${label}</span><input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}"${scale ? ` data-scale="${scale}"` : ''}${scope ? ` data-scope="${scope}"` : ''}><input type="number" data-k="${k}" min="${min}" max="${max}" step="${step}"${scale ? ` data-scale="${scale}"` : ''}${scope ? ` data-scope="${scope}"` : ''}></div>`;
const fCol = (k, label, scope) => `<label class="f"><span>${label}</span><input type="color" data-k="${k}"${scope ? ` data-scope="${scope}"` : ''}></label>`;
const fChk = (k, label, rb) => `<label class="f" style="cursor:pointer"><input type="checkbox" data-k="${k}"${rb ? ' data-rebuild="1"' : ''}><span>${label}</span></label>`;
const fSel = (k, label, opts, rb) => `<label class="f"><span>${label}</span><select data-k="${k}"${rb ? ' data-rebuild="1"' : ''}>${opts.map(o => Array.isArray(o) ? `<option value="${o[0]}">${o[1]}</option>` : `<option>${o}</option>`).join('')}</select></label>`;
const sec = (title, inner, right = '') => `<section class="sec"><h3>${title}<span class="r">${right}</span></h3>${inner}</section>`;
const AL = {
  l: '<path d="M4 3v16M7 7h10v3H7zM7 12h6v3H7z"/>', hc: '<path d="M11 3v16M5 7h12v3H5zM7 12h8v3H7z"/>', r: '<path d="M18 3v16M5 7h10v3H5zM9 12h6v3H9z"/>',
  t: '<path d="M3 4h16M7 7v10h3V7zM12 7v6h3V7z"/>', vc: '<path d="M3 11h16M7 5v12h3V5zM12 7v8h3V7z"/>', b: '<path d="M3 18h16M7 5v10h3V5zM12 9v6h3V9z"/>',
  dh: '<path d="M4 3v16M18 3v16M9 7h4v8H9z"/>', dv: '<path d="M3 4h16M3 18h16M7 9h8v4H7z"/>',
};
const ib = (act, arg, title, icon) => `<button class="ic" data-act="${act}" data-arg="${arg}" title="${title}"><svg viewBox="0 0 22 22">${icon}</svg></button>`;

let panelKey = '';
function buildPanel(force) {
  const ls = selLayers(), L = ls[0];
  if (nodeEd && !(ls.length === 1 && L.id === nodeEd.id)) nodeEd = null;
  if (tool === 'mask' && !(ls.length === 1 && L.mask)) { tool = 'select'; maskHover = null; setCursor(); $$('#tools [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === 'select')); }
  if (tool === 'mask' && L.mask && (!maskEd || maskEd.id !== L.id || maskEd.asset !== L.mask.asset)) openMaskCanvas(L);
  const key = tool + '|' + !!nodeEd + '|' + ls.map(l => l.id + l.type + l.fillOn + l.fillType + l.strokeOn + JSON.stringify([l.fx.shadow.on, l.fx.glow.on, l.fx.blur.on, l.fx.adjust.on, l.fx.spray?.on, l.fx.drip?.on, l.fx.rough?.on, l.fx.streak?.on, l.fx.distress?.on, l.bristle?.on, l.array?.on, l.array?.mode, !!l.mask, l.mask?.on, l.bez, l.group])).join(',') + (doc.background ? 'bg' : '');
  if (!force && key === panelKey) { refreshPanelValues(); return; }
  panelKey = key;
  let h = '';
  if (!L) {
    if (tool === 'brush') h += sec('Brush', `${fSel('brushStyle', 'Style', Object.entries(BRUSH_STYLES).map(([k, v]) => [k, v[0]]), false).replace('<select', '<select data-scope="brush"')}
      <div class="grid2" style="margin-top:6px">${fNum('brushSize', 'Size', { min: 1, scope: 'brush' })}${fCol('brushColor', 'Color', 'brush')}</div>
      <div class="muted" style="margin-top:4px">Each stroke becomes its own layer. Select it afterwards to fine-tune the spray, drips, streaks or grain.</div>`);
    h += sec('Document', `
      <label class="f"><span>Name</span><input type="text" data-k="name" data-scope="doc"></label>
      <div class="grid2" style="margin-top:6px">${fNum('width', 'W', { min: 1, max: 16384, scope: 'doc' })}${fNum('height', 'H', { min: 1, max: 16384, scope: 'doc' })}</div>
      <div class="row"><label class="f" style="cursor:pointer"><input type="checkbox" id="bgon" ${doc.background ? 'checked' : ''}><span>Background color</span></label>${doc.background ? `<input type="color" data-k="background" data-scope="doc">` : '<span class="muted">transparent</span>'}</div>
      <div class="btns"><button data-act="newDialog">New…</button><button data-act="exportDialog" class="primary">Export…</button></div>`);
    h += sec('Tips', `<div class="muted" style="line-height:1.7">Draw with the tools on the left. Drop, paste or import PNG/JPG/SVG images. Double-click a text layer to edit it. Use <b>Clip to layer below</b> to mask a texture into a shape, like Photoshop clipping masks. Press <kbd>?</kbd> for shortcuts.</div>`);
    $('#props').innerHTML = h; refreshPanelValues(); return;
  }
  const multi = ls.length > 1, types = new Set(ls.map(l => l.type)), only = t => types.size === 1 && types.has(t);
  const gids = [...new Set(ls.map(l => l.group))], oneGroup = gids.length === 1 && gids[0] && groupMembers(gids[0]).every(m => sel.includes(m.id));
  h += sec(oneGroup ? `Group: ${esc(doc.groups[gids[0]].name)}` : multi ? `${ls.length} layers` : esc(TYPE_LABEL[L.type]),
    `${multi ? '' : `<label class="f"><span>Name</span><input type="text" data-k="name"></label>`}
     <div class="grid2" style="margin-top:6px">${fNum('x', 'X')}${fNum('y', 'Y')}${fNum('w', 'W', { min: 1 })}${fNum('h', 'H', { min: 1 })}${fNum('rotation', '∠', { step: 1, title: 'Rotation (degrees)' })}
     <div class="btns" style="margin:0"><button data-act="flip" data-arg="x" title="Flip horizontal">⇋ Flip</button><button data-act="flip" data-arg="y" title="Flip vertical">⇵ Flip</button></div></div>`,
    `${ib('reorder', '2', 'Bring to front', '<path d="M11 18V5M6 10l5-5 5 5M5 3h12"/>')}${ib('reorder', '-2', 'Send to back', '<path d="M11 4v13M6 12l5 5 5-5M5 19h12"/>')}`);
  h += sec('Align', `<div class="btns" style="margin:0">${['l', 'hc', 'r', 't', 'vc', 'b'].map(a => ib('align', a, 'Align ' + a, AL[a])).join('')}${multi && ls.length > 2 ? ib('align', 'dh', 'Distribute horizontally', AL.dh) + ib('align', 'dv', 'Distribute vertically', AL.dv) : ''}</div><div class="muted" style="margin-top:4px">${multi ? 'Aligns to the selection' : 'Aligns to the artboard'}</div>`);
  h += sec('Layer', `${fRange('opacity', 'Opacity', 0, 100, 1, 100)}<div class="row">${fSel('blend', 'Blend', BLENDS)}</div><div class="row">${fChk('clip', 'Clip to layer below (Ctrl+Alt+G)', true)}</div>`);
  if (!multi) {
    const scoped = (x, sc) => x.replace(/data-k=/g, `data-scope="${sc}" data-k=`);
    if (!L.mask) h += sec('Layer mask', `<div class="btns" style="margin:0"><button data-act="maskAdd" data-arg="show">Add mask</button><button data-act="maskAdd" data-arg="hide">Add hidden mask</button></div><div class="muted" style="margin-top:4px">Paint black to hide parts of this layer and white to bring them back. Great for wear, fades and cut-outs.</div>`);
    else h += sec('Layer mask', (tool === 'mask'
      ? `${scoped(fSel('mode', 'Paint', [['hide', 'Hide (black)'], ['reveal', 'Reveal (white)']]), 'mbrush')}<div class="grid2" style="margin-top:6px">${scoped(fNum('size', 'Size', { min: 1 }), 'mbrush')}</div>${scoped(fRange('soft', 'Softness', 0, 100, 1), 'mbrush')}${scoped(fRange('flow', 'Flow', 1, 100, 1), 'mbrush')}
         <div class="btns"><button data-act="maskDone" class="primary">Done painting</button></div><div class="muted" style="margin-top:4px">Paint on the canvas. <kbd>X</kbd> swaps hide/reveal, <kbd>[</kbd> <kbd>]</kbd> change the size.</div>`
      : `<div class="btns" style="margin:0"><button data-act="maskPaint" class="primary">Paint mask</button></div>`)
      + `<div class="btns"><button data-act="maskInvert">Invert</button><button data-act="maskFill" data-arg="show">Reveal all</button><button data-act="maskFill" data-arg="hide">Hide all</button><button data-act="maskDelete" style="color:var(--danger)">Delete</button></div>`, fChk('mask.on', '', true));
  }
  {
    const A = L.array, mode = A.mode;
    const body = `${fSel('array.mode', 'Type', [['grid', 'Grid'], ['radial', 'Radial (circle)'], ['linear', 'Linear (step and repeat)']], true)}
      <div class="grid2" style="margin-top:6px">${mode === 'grid' ? fNum('array.cols', 'Cols', { min: 1 }) + fNum('array.rows', 'Rows', { min: 1 }) + fNum('array.gapX', 'Gap X', { title: 'Space between columns (px), negative to overlap' }) + fNum('array.gapY', 'Gap Y', { title: 'Space between rows (px)' }) + fChk('array.stagger', 'Brick offset')
        : mode === 'radial' ? fNum('array.count', 'Count', { min: 1 }) + fNum('array.radius', 'Radius', { title: 'Distance from the layer to the circle center, which sits below it (px). 0 spins it in place' }) + fNum('array.sweep', 'Arc °', { min: 1, max: 360, title: '360 for a full circle' }) + fChk('array.rotate', 'Rotate copies')
        : fNum('array.count', 'Count', { min: 1 }) + fNum('array.dx', 'Step X') + fNum('array.dy', 'Step Y') + fNum('array.stepRot', 'Turn °', { title: 'Rotation added per copy' }) + fNum('array.stepScale', 'Scale %', { min: 1, title: 'Size of each copy relative to the one before' }) + fNum('array.fade', 'Fade %', { min: 0, max: 100, title: 'Opacity lost by the last copy' })}</div>
      <div class="muted" style="margin:8px 0 4px">Scatter (random per copy)</div><div class="grid2">${fNum('array.jPos', 'Move', { min: 0, title: 'Random offset (px)' })}${fNum('array.jRot', 'Turn °', { min: 0 })}${fNum('array.jScale', 'Size %', { min: 0 })}</div>
      <div class="btns"><button data-act="arrayExpand" title="Make every copy its own layer, in a group">Expand to layers</button><button data-act="reseed" title="New random scatter">Shuffle</button></div>
      <div class="muted" style="margin-top:4px">Tip: clip an array to the layer below (Ctrl+Alt+G) to fill a shape with the pattern.</div>`;
    h += sec('Array / pattern', A.on ? body : '<div class="muted">Repeat this layer in a grid, circle or line (A).</div>', fChk('array.on', '', true));
  }
  if (only('text')) h += sec('Text', `<textarea data-k="text" rows="3" spellcheck="false"></textarea>
      <div class="row"><label class="f"><span>Font</span><input type="text" data-k="font" list="fontlist"></label></div>
      <div class="grid2" style="margin-top:6px">${fNum('size', 'Size', { min: 1 })}${fSel('weight', 'Wt', [[100, 'Thin'], [300, 'Light'], [400, 'Regular'], [500, 'Medium'], [700, 'Bold'], [900, 'Black']])}
      ${fNum('letterSpacing', 'Track', { step: 0.5 })}${fNum('lineHeight', 'Line', { step: 0.05, min: 0.5 })}
      ${fSel('align', 'Align', [['left', 'Left'], ['center', 'Center'], ['right', 'Right']])}${fChk('italic', 'Italic')}</div>
      <div class="muted" style="margin-top:4px">Any installed font name works, or use <a href="#" data-act="loadFont" style="color:var(--accent)">Load font</a> to embed a font file.</div>
      <div class="btns"><button data-act="outline" title="Turn the text into vector shapes, so it imports into Blender as curves">Convert to outlines</button></div>`);
  if (only('rect')) h += sec('Corners', fRange('rx', 'Radius', 0, Math.round(Math.min(L.w, L.h) / 2), 1));
  if (only('polygon')) h += sec('Polygon', fRange('sides', 'Sides', 3, 24, 1));
  if (only('star')) h += sec('Star', fRange('points', 'Points', 3, 24, 1) + fRange('inner', 'Inner ratio', 5, 95, 1, 100));
  if (only('path')) h += sec('Path', `<div class="grid2">${fChk('closed', 'Closed')}${L.bez ? '<span class="muted">Custom curves</span>' : fChk('smooth', 'Smooth curves')}</div>
      ${multi ? '' : `<div class="btns">${nodeEd ? '<button data-act="nodeDone" class="primary">Done editing points</button>' : '<button data-act="editNodes" title="Edit points and bezier handles (Enter, or double-click the path)">Edit points</button>'}${L.bez ? '<button data-act="resetCurves" title="Go back to automatic smooth curves">Reset curves</button>' : ''}</div>`}
      ${nodeEd ? '<div class="muted" style="margin-top:4px;line-height:1.6">Drag points and handles. Double-click the path to add a point. Alt-click a point to switch corner/smooth, Alt-drag a handle to break it. Delete removes the selected point.</div>' : ''}`);
  if (only('path') && L.strokeOn) h += sec('Bristles', L.bristle.on ? fRange('bristle.count', 'Strands', 2, 60, 1) + fRange('bristle.spread', 'Spread', 0, 200, 1) + fRange('bristle.dry', 'Dryness', 0, 95, 1) + `<div class="muted" style="margin-top:4px">Paint streaks drawn as real vector strands, so they survive SVG export.</div>` : '', fChk('bristle.on', '', true));
  if (only('image')) h += sec('Image', `<div class="btns" style="margin:0"><button data-act="imgReset">Original size</button><button data-act="imgFit">Fit artboard</button></div>`);
  if (!types.has('image')) {
    h += sec('Fill', L.fillOn ? `<div class="grid2">${fSel('fillType', 'Type', [['solid', 'Solid'], ['linear', 'Linear'], ['radial', 'Radial']], true)}${fCol('fill', L.fillType === 'solid' ? 'Color' : 'From')}
        ${L.fillType !== 'solid' ? fCol('fill2', 'To') : ''}${L.fillType === 'linear' ? fNum('gradAngle', 'Angle') : ''}</div>` : '', fChk('fillOn', '', true));
    h += sec('Stroke', L.strokeOn ? `<div class="grid2">${fCol('stroke', 'Color')}${fNum('strokeWidth', 'Width', { min: 0, step: 0.5 })}
        ${fSel('join', 'Join', [['round', 'Round'], ['miter', 'Miter'], ['bevel', 'Bevel']])}<label class="f" title="Dash pattern, e.g. 20 10"><span>Dash</span><input type="text" data-k="dash" placeholder="e.g. 20 10"></label></div>` : '', fChk('strokeOn', '', true));
  }
  const f = L.fx;
  h += sec('Drop shadow', f.shadow.on ? `<div class="grid2">${fNum('fx.shadow.dx', 'X')}${fNum('fx.shadow.dy', 'Y')}${fNum('fx.shadow.blur', 'Blur', { min: 0 })}${fCol('fx.shadow.color', 'Color')}</div>${fRange('fx.shadow.opacity', 'Opacity', 0, 100, 1, 100)}` : '', fChk('fx.shadow.on', '', true));
  h += sec('Outer glow', f.glow.on ? `<div class="grid2">${fNum('fx.glow.blur', 'Size', { min: 0 })}${fCol('fx.glow.color', 'Color')}</div>${fRange('fx.glow.opacity', 'Opacity', 0, 100, 1, 100)}` : '', fChk('fx.glow.on', '', true));
  h += sec('Blur', f.blur.on ? fRange('fx.blur.amount', 'Amount', 0, 100, 0.5) : '', fChk('fx.blur.on', '', true));
  h += `<div class="fxhead">Paint &amp; sketch<button data-act="reseed" title="Re-roll the random pattern of the noise and bristles">Shuffle</button></div>`;
  h += sec('Spray paint', f.spray.on ? `<div class="grid2">${fSel('fx.spray.mode', 'Type', [['spray', 'Spray can'], ['airbrush', 'Airbrush']])}${fNum('fx.spray.soft', 'Spread', { min: 0, step: 0.5, title: 'How far the overspray reaches (px)' })}</div>${fRange('fx.spray.grain', 'Speckle', 0, 100, 1)}<div class="grid2" style="margin-top:6px">${fNum('fx.spray.size', 'Dot', { min: 0.5, step: 0.25, title: 'Speckle size (px)' })}</div>` : '', fChk('fx.spray.on', '', true));
  h += sec('Drips', f.drip.on ? `<div class="grid2">${fNum('fx.drip.length', 'Length', { min: 1 })}${fNum('fx.drip.width', 'Width', { min: 1, step: 0.5 })}</div>${fRange('fx.drip.amount', 'Amount', 0, 100, 1)}<div class="muted" style="margin-top:4px">Drips run toward the layer's bottom edge.</div>` : '', fChk('fx.drip.on', '', true));
  h += sec('Rough edges', f.rough.on ? `<div class="grid2">${fNum('fx.rough.amount', 'Amount', { min: 0, step: 0.5, title: 'How far edges wobble (px)' })}${fNum('fx.rough.scale', 'Scale', { min: 1, title: 'Size of the wobbles (px)' })}</div>` : '', fChk('fx.rough.on', '', true));
  h += sec('Paint streaks', f.streak.on ? `${fRange('fx.streak.amount', 'Amount', 0, 100, 1)}<div class="grid2" style="margin-top:6px">${fNum('fx.streak.scale', 'Scale', { min: 0.5, step: 0.5 })}${fSel('fx.streak.dir', 'Dir', [['h', 'Horizontal'], ['v', 'Vertical']])}</div>` : '', fChk('fx.streak.on', '', true));
  h += sec('Distress / grain', f.distress.on ? `${fRange('fx.distress.amount', 'Wear', 0, 100, 1)}<div class="grid2" style="margin-top:6px">${fNum('fx.distress.scale', 'Scale', { min: 0.5, step: 0.5 })}</div>` : '', fChk('fx.distress.on', '', true));
  h += sec('Adjustments', f.adjust.on ? fRange('fx.adjust.hue', 'Hue', -180, 180, 1) + fRange('fx.adjust.sat', 'Saturation', 0, 300, 1, 100) + fRange('fx.adjust.bright', 'Brightness', 0, 300, 1, 100) + fRange('fx.adjust.contrast', 'Contrast', 0, 300, 1, 100) : '', fChk('fx.adjust.on', '', true));
  h += sec('Actions', `<div class="btns" style="margin:0">${multi && !oneGroup ? '<button data-act="group" title="Ctrl+G">Group</button>' : ''}${ls.some(l => l.group) ? '<button data-act="ungroup" title="Ctrl+Shift+G">Ungroup</button>' : ''}<button data-act="dup">Duplicate</button><button data-act="exportSel">Export selection</button><button data-act="del" style="color:var(--danger)">Delete</button></div>`);
  $('#props').innerHTML = h; refreshPanelValues();
}
function targetFor(el) { const s = el.dataset.scope; return s === 'doc' ? [doc] : s === 'brush' ? [BRUSH] : s === 'mbrush' ? [maskBrush] : selLayers(); }
const BRUSH = { get brushSize() { return brushSize; }, set brushSize(v) { brushSize = v; }, get brushColor() { return brushColor; }, set brushColor(v) { brushColor = v; }, get brushStyle() { return brushStyle; }, set brushStyle(v) { brushStyle = v; } };
function refreshPanelValues() {
  for (const el of $$('#props [data-k]')) {
    if (el === document.activeElement && el.type !== 'range') continue;
    const t = targetFor(el)[0]; if (!t) continue;
    let v = getK(t, el.dataset.k);
    if (el.type === 'checkbox') el.checked = !!v;
    else if (el.type === 'number' || el.type === 'range') { const sc = +el.dataset.scale || 1; el.value = v == null ? '' : r2(v * sc); }
    else if (el.type === 'color') el.value = v || '#000000';
    else el.value = v == null ? '' : v;
  }
}
const props = $('#props');
props.addEventListener('input', e => {
  const el = e.target; const k = el.dataset.k; if (!k) return;
  let v;
  if (el.type === 'checkbox') v = el.checked;
  else if (el.type === 'number' || el.type === 'range') { v = parseFloat(el.value); if (!isFinite(v)) return; v /= (+el.dataset.scale || 1); }
  else v = el.value;
  if (['weight', 'sides', 'points'].includes(k)) v = +v;
  for (const t of targetFor(el)) {
    if (t === doc && (k === 'width' || k === 'height')) { t[k] = clamp(Math.round(v), 1, 16384); applyView(); continue; }
    if (t.type === 'text' && (k === 'w' || k === 'h')) { const f = v / (k === 'w' ? t.w : t.h); if (f > 0) t.size = r2(t.size * f); continue; }
    if ((k === 'w' || k === 'h') && v < 1) continue;
    if (k === 'mask.on' && !t.mask) continue;
    setK(t, k, v);
    if (k === 'array.on' && v) initArray(t);
  }
  // keep sibling range/number inputs in sync
  for (const o of $$(`#props [data-k="${k}"]`)) if (o !== el && (o.type === 'number' || o.type === 'range')) o.value = el.value;
  if (el.dataset.rebuild) buildPanel(true);
  render();
});
props.addEventListener('change', e => {
  if (e.target.id === 'bgon') { doc.background = e.target.checked ? '#ffffff' : ''; buildPanel(true); render(); commit(); return; }
  if (e.target.dataset.k) commit();
});
props.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.target.blur(); e.stopPropagation(); } });

/* ---------------- layers panel ---------------- */
const LICON = {
  shape: '<path d="M4 17V5h5a3.5 3.5 0 010 7H4M13 17l3-12 3 12M14 13h4"/>',
  rect: ICONS.rect, ellipse: ICONS.ellipse, polygon: ICONS.polygon, star: ICONS.star, path: '<path d="M4 16c3-9 6 2 8-5s4-5 6-6"/>', text: ICONS.text, image: ICONS.image,
  eye: '<path d="M2 11s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><circle cx="11" cy="11" r="2.5"/>',
  lock: '<rect x="5" y="10" width="12" height="8" rx="1.5"/><path d="M8 10V7a3 3 0 016 0v3"/>',
  unlock: '<rect x="5" y="10" width="12" height="8" rx="1.5"/><path d="M8 10V7a3 3 0 015.6-1.5"/>',
};
let renaming = null;
function renderLayerList() {
  if (renaming) return;
  const key = JSON.stringify([doc.layers.map(l => [l.id, l.name, l.visible, l.locked, l.clip, l.type, l.group, !!l.mask, l.array?.on]), sel, doc.groups]);
  if (key === layersKey) return; layersKey = key;
  const rows = []; let lastG = null;
  for (const L of doc.layers.slice().reverse()) {
    const g = L.group && doc.groups[L.group];
    if (g && L.group !== lastG) {
      const m = groupMembers(L.group), allSel = m.every(x => sel.includes(x.id)), anyVis = m.some(x => x.visible), allLock = m.every(x => x.locked);
      rows.push(`<div class="lrow grp${allSel ? ' sel' : ''}${anyVis ? '' : ' hidden'}" data-gid="${L.group}">
      <button data-ga="vis" class="${anyVis ? '' : 'off'}" title="Show/hide group"><svg viewBox="0 0 22 22">${LICON.eye}</svg></button>
      <button data-ga="fold" class="fold" title="Expand/collapse"><svg viewBox="0 0 22 22"><path d="${g.collapsed ? 'M8 6l5 5-5 5' : 'M6 8l5 5 5-5'}"/></svg></button>
      <span class="nm" title="Double-click to rename">${esc(g.name)}</span><span class="badge">${m.length}</span>
      <button data-ga="lock" class="${allLock ? '' : 'off'}" title="Lock/unlock group"><svg viewBox="0 0 22 22">${allLock ? LICON.lock : LICON.unlock}</svg></button></div>`);
    }
    lastG = g ? L.group : null;
    if (g && g.collapsed) continue;
    rows.push(`<div class="lrow${sel.includes(L.id) ? ' sel' : ''}${L.visible ? '' : ' hidden'}${L.clip ? ' clip' : ''}${g ? ' ingrp' : ''}" data-lid="${L.id}" draggable="true">
      <button data-la="vis" class="${L.visible ? '' : 'off'}" title="Show/hide"><svg viewBox="0 0 22 22">${LICON.eye}</svg></button>
      <span class="ty"><svg viewBox="0 0 22 22">${LICON[L.type]}</svg></span>
      <span class="nm" title="Double-click to rename">${esc(L.name)}</span>${L.array?.on ? '<span class="badge" title="Array">▦</span>' : ''}${L.mask ? `<span class="badge" title="Layer mask${L.mask.on ? '' : ' (off)'}">${L.mask.on ? '◐' : '○'}</span>` : ''}
      <button data-la="lock" class="${L.locked ? '' : 'off'}" title="Lock/unlock"><svg viewBox="0 0 22 22">${L.locked ? LICON.lock : LICON.unlock}</svg></button></div>`);
  }
  $('#llist').innerHTML = rows.join('') || '<div class="muted" style="padding:10px">No layers yet</div>';
}
const llist = $('#llist');
llist.addEventListener('click', e => {
  const row = e.target.closest('.lrow'); if (!row) return;
  if (row.dataset.gid) {
    const gid = row.dataset.gid, m = groupMembers(gid), ga = e.target.closest('[data-ga]')?.dataset.ga;
    if (ga === 'fold') { doc.groups[gid].collapsed = !doc.groups[gid].collapsed; layersKey = ''; renderLayerList(); commit(); return; }
    if (ga === 'vis') { const v = !m.some(x => x.visible); m.forEach(x => x.visible = v); render(); commit(); return; }
    if (ga === 'lock') { const v = !m.every(x => x.locked); m.forEach(x => x.locked = v); render(); commit(); return; }
    const ids = m.map(x => x.id);
    sel = e.shiftKey || e.ctrlKey || e.metaKey ? [...new Set(sel.concat(ids))] : ids;
    buildPanel(); render(); return;
  }
  const L = byId(row.dataset.lid); const la = e.target.closest('[data-la]');
  if (la) {
    if (la.dataset.la === 'vis') L.visible = !L.visible;
    if (la.dataset.la === 'lock') L.locked = !L.locked;
    render(); commit(); return;
  }
  if (e.shiftKey && sel.length) {
    const ids = doc.layers.map(l => l.id), a = ids.indexOf(sel[sel.length - 1]), b = ids.indexOf(L.id);
    sel = [...new Set(sel.concat(ids.slice(Math.min(a, b), Math.max(a, b) + 1)))];
  } else if (e.ctrlKey || e.metaKey) sel = sel.includes(L.id) ? sel.filter(x => x !== L.id) : sel.concat(L.id);
  else sel = [L.id];
  buildPanel(); render();
});
llist.addEventListener('dblclick', e => {
  const nm = e.target.closest('.nm'); if (!nm) return;
  const gid = nm.parentElement.dataset.gid;
  const L = gid ? doc.groups[gid] : byId(nm.parentElement.dataset.lid); if (!L) return; renaming = gid || L.id; L.id = L.id || gid;
  nm.innerHTML = `<input type="text" value="${esc(L.name)}">`;
  const inp = nm.firstChild; inp.focus(); inp.select();
  const done = ok => { if (renaming !== L.id) return; renaming = null; if (gid) delete L.id; if (ok && inp.value.trim()) L.name = inp.value.trim().slice(0, 80); layersKey = ''; buildPanel(true); render(); commit(); };
  inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') done(true); if (ev.key === 'Escape') done(false); ev.stopPropagation(); });
  inp.addEventListener('blur', () => done(true));
});
let dragLid = null;
llist.addEventListener('dragstart', e => { const r = e.target.closest('.lrow'); if (!r) return; dragLid = r.dataset.lid; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragLid); });
llist.addEventListener('dragover', e => {
  const r = e.target.closest('.lrow'); if (!r || !dragLid) return; e.preventDefault();
  $$('.lrow', llist).forEach(x => x.classList.remove('dropabove', 'dropbelow'));
  const b = r.getBoundingClientRect(); r.classList.add(e.clientY < b.top + b.height / 2 ? 'dropabove' : 'dropbelow');
});
llist.addEventListener('drop', e => {
  const r = e.target.closest('.lrow'); if (!r || !dragLid) return; e.preventDefault();
  const above = r.classList.contains('dropabove'), moving = byId(dragLid), gid = r.dataset.gid;
  const target = gid ? groupMembers(gid).pop() : byId(r.dataset.lid); // dropping on a group's header lands at the top of the group
  dragLid = null; if (!moving || moving === target || !target) { layersKey = ''; renderLayerList(); return; }
  doc.layers.splice(doc.layers.indexOf(moving), 1);
  const ti = doc.layers.indexOf(target);
  doc.layers.splice(above || gid ? ti + 1 : ti, 0, moving); // list is shown top-first, so "above" means a higher index
  if (gid && above) delete moving.group; // dropped above a group's header: outside the group
  else if (target.group) moving.group = target.group; else delete moving.group; // joins the group it was dropped into
  tidyGroups(); layersKey = ''; render(); commit();
});
llist.addEventListener('dragend', () => { dragLid = null; layersKey = ''; renderLayerList(); });

/* ---------------- actions + keyboard ---------------- */
const ACTIONS = {
  newDialog: async () => { if (!await confirmDiscard()) return; $('#nw').value = doc.width; $('#nh').value = doc.height; $('#dlg-new').showModal(); },
  openProject: () => openProject(), saveProject: () => saveProject(false), saveAs: () => saveProject(true),
  exportAgain: () => exportedOnce ? doExport() : ACTIONS.exportDialog(),
  chooseExportDir: async () => { if (!host) return; const d = await host.chooseExportDir(); if (d) { $('#ex-folder').textContent = d; toast('Exports go to ' + d); } },
  help: () => $('#dlg-help').showModal(),
  importImage: () => $('#file-image').click(), loadFont: () => $('#file-font').click(),
  undo, redo,
  toggleSnap: () => { snapOn = !snapOn; $('#snapbtn').classList.toggle('on', snapOn); },
  zoomIn: () => zoomAt(1.25), zoomOut: () => zoomAt(0.8), fit,
  exportDialog: () => { $('#ex-name').value = slug(doc.name); $('#ex-layers').value = 'all'; updateExportInfo(); showExportFolder(); $('#dlg-export').showModal(); },
  exportSel: () => { $('#ex-name').value = slug(selLayers()[0]?.name || doc.name); $('#ex-layers').value = 'sel'; $('#ex-area').value = 'trim'; updateExportInfo(); showExportFolder(); $('#dlg-export').showModal(); },
  dup: () => duplicate(false), del,
  reorder: a => reorder(+a), align: a => align(a),
  flip: a => { for (const L of selLayers()) L[a === 'x' ? 'flipX' : 'flipY'] = !L[a === 'x' ? 'flipX' : 'flipY']; render(); commit(); },
  group: groupSel, ungroup: ungroupSel, arrayExpand: expandArray, arrayToggle, outline: outlineSel,
  editNodes: () => enterNodeEdit(selLayers()[0]), nodeDone: exitNodeEdit,
  resetCurves: () => { for (const L of selLayers()) if (L.bez) { L.pts = L.pts.map(p => [p[0], p[1]]); L.bez = false; L.smooth = true; } nodeEd = null; buildPanel(true); render(); commit(); },
  maskAdd: a => { const L = selLayers()[0]; if (!L) return; newMask(L, a === 'show'); setTool('mask'); buildPanel(true); render(); commit(); },
  maskPaint: async () => { const L = selLayers()[0]; if (!L?.mask) return; L.mask.on = true; await openMaskCanvas(L); setTool('mask'); render(); },
  maskDone: () => setTool('select'),
  maskInvert: () => maskEdit((c, cv) => { const d = c.getImageData(0, 0, cv.width, cv.height), p = d.data; for (let i = 0; i < p.length; i += 4) { p[i] = 255 - p[i]; p[i + 1] = 255 - p[i + 1]; p[i + 2] = 255 - p[i + 2]; } c.putImageData(d, 0, 0); }),
  maskFill: a => maskEdit((c, cv) => { c.fillStyle = a === 'show' ? '#fff' : '#000'; c.fillRect(0, 0, cv.width, cv.height); }),
  maskDelete: () => { const L = selLayers()[0]; if (!L) return; L.mask = null; maskEd = null; setTool('select'); render(); commit(); },
  reseed: () => { for (const L of selLayers()) L.fx.seed = 1 + Math.floor(Math.random() * 9999); render(); commit(); },
  imgReset: () => { for (const L of selLayers()) { const a = assets[L.asset]; if (a) { const cx = L.x + L.w / 2, cy = L.y + L.h / 2; L.w = a.w; L.h = a.h; L.x = cx - a.w / 2; L.y = cy - a.h / 2; } } render(); commit(); },
  imgFit: () => { for (const L of selLayers()) { const a = assets[L.asset]; if (!a) continue; const s = Math.min(doc.width / a.w, doc.height / a.h); L.w = a.w * s; L.h = a.h * s; L.rotation = 0; L.x = (doc.width - L.w) / 2; L.y = (doc.height - L.h) / 2; } render(); commit(); },
};
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  e.preventDefault(); const f = ACTIONS[b.dataset.act]; if (f) f(b.dataset.arg);
});
const typing = () => { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable); };
document.addEventListener('keydown', e => {
  if ($('dialog[open]')) return;
  if (typing()) { if (e.key === 'Escape') document.activeElement.blur(); return; }
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (k === ' ' && !spaceDown) { spaceDown = true; setCursor(); e.preventDefault(); return; }
  if (mod) {
    if (k === 'z' && !e.shiftKey) { undo(); e.preventDefault(); }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { redo(); e.preventDefault(); }
    else if (k === 'd') { duplicate(false); e.preventDefault(); }
    else if (k === 'c') { copySel(false); }
    else if (k === 'x') { copySel(true); }
    else if (k === 'a') { sel = doc.layers.filter(L => L.visible && !L.locked).map(L => L.id); buildPanel(); render(); e.preventDefault(); }
    else if (k === 's') { saveProject(e.shiftKey); e.preventDefault(); }
    else if (k === 'o') { ACTIONS.openProject(); e.preventDefault(); }
    else if (k === 'e') { if (e.shiftKey) ACTIONS.exportAgain(); else ACTIONS.exportDialog(); e.preventDefault(); }
    else if (k === 'n' && host) { ACTIONS.newDialog(); e.preventDefault(); }
    else if (k === 'g' && e.altKey) { toggleClip(); e.preventDefault(); }
    else if (k === 'g') { if (e.shiftKey) ungroupSel(); else groupSel(); e.preventDefault(); }
    else if (e.code === 'BracketRight') { reorder(e.shiftKey ? 2 : 1); e.preventDefault(); }
    else if (e.code === 'BracketLeft') { reorder(e.shiftKey ? -2 : -1); e.preventDefault(); }
    else if (k === '0' || k === '1') { if (k === '1') { const r = stage.getBoundingClientRect(); zoomAt(1 / view.z); } else fit(); e.preventDefault(); }
    else if (k === '=' || k === '+') { zoomAt(1.25); e.preventDefault(); }
    else if (k === '-') { zoomAt(0.8); e.preventDefault(); }
    return;
  }
  if (pen && e.key === 'Enter') { finishPen(false); return; }
  if (nodeEd && (e.key === 'Enter' || e.key === 'Escape')) { exitNodeEdit(); return; }
  if (e.key === 'Enter' && sel.length === 1 && byId(sel[0])?.type === 'path') { enterNodeEdit(byId(sel[0])); return; }
  if (tool === 'mask') {
    if (e.key === 'Escape' || e.key === 'Enter') { setTool('select'); return; }
    if (k === 'x') { maskBrush.mode = maskBrush.mode === 'hide' ? 'reveal' : 'hide'; refreshPanelValues(); toast(maskBrush.mode === 'hide' ? 'Painting hides' : 'Painting reveals'); return; }
    if (e.code === 'BracketRight' || e.code === 'BracketLeft') { maskBrush.size = Math.max(1, Math.round(maskBrush.size * (e.code === 'BracketRight' ? 1.2 : 1 / 1.2))); refreshPanelValues(); drawOverlay(); return; }
  }
  if (tool === 'brush' && (e.code === 'BracketRight' || e.code === 'BracketLeft')) { brushSize = Math.max(1, Math.round(brushSize * (e.code === 'BracketRight' ? 1.2 : 1 / 1.2))); refreshPanelValues(); return; }
  if (e.key === 'Escape') { if (pen) { pen = null; drawOverlay(); } else if (sel.length) { sel = []; buildPanel(); render(); } return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { if (pen && pen.pts.length) { pen.pts.pop(); drawOverlay(); } else if (nodeEd) deleteNode(); else del(); e.preventDefault(); return; }
  if (e.key.startsWith('Arrow') && sel.length) {
    const s = e.shiftKey ? 10 : 1; nudge(e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0, e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0); e.preventDefault(); return;
  }
  if (e.key === '!' || (e.shiftKey && e.code === 'Digit1')) { fit(); return; }
  if (e.key === '?') { $('#dlg-help').showModal(); return; }
  if (k === '+' || k === '=') return zoomAt(1.25);
  if (k === '-') return zoomAt(0.8);
  const map = { v: 'select', h: 'hand', r: 'rect', o: 'ellipse', y: 'polygon', s: 'star', l: 'line', p: 'pen', b: 'brush', t: 'text' };
  if (map[k] && !e.altKey) setTool(map[k]);
  if (k === 'i') $('#file-image').click();
  if (k === 'a' && !e.altKey) arrayToggle();
});
document.addEventListener('keyup', e => { if (e.key === ' ') { spaceDown = false; setCursor(); } });
window.addEventListener('blur', () => { spaceDown = false; setCursor(); });

document.addEventListener('paste', async e => {
  if (typing()) return;
  const files = [...(e.clipboardData?.items || [])].filter(i => i.kind === 'file' && i.type.startsWith('image/')).map(i => i.getAsFile());
  if (files.length) { e.preventDefault(); for (const f of files) await importImageFile(f); return; }
  if (clipboard) { e.preventDefault(); pasteLayers(); }
});

/* file inputs */
$('#file-image').addEventListener('change', async e => { for (const f of e.target.files) await importImageFile(f); e.target.value = ''; });
$('#file-font').addEventListener('change', async e => { const f = e.target.files[0]; if (f) await loadFontFile(f); e.target.value = ''; });
$('#file-project').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  if (!await confirmDiscard()) return;
  try { await loadProject(JSON.parse(await readAsText(f))); markSaved(null); toast('Opened ' + f.name); } catch (err) { toast('Could not open: ' + err.message); }
});
/* drag and drop onto the canvas */
const ws = $('#workspace');
ws.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); ws.classList.add('dropping'); } });
ws.addEventListener('dragleave', () => ws.classList.remove('dropping'));
ws.addEventListener('drop', async e => {
  ws.classList.remove('dropping'); if (!e.dataTransfer.files.length) return; e.preventDefault();
  const p = toDoc(e);
  for (const f of e.dataTransfer.files) {
    if (/\.(json|decal)$/i.test(f.name)) { if (!await confirmDiscard()) return; try { await loadProject(JSON.parse(await readAsText(f))); markSaved(host ? host.pathForFile(f) : null); } catch (err) { toast('Could not open: ' + err.message); } }
    else if (/\.(ttf|otf|woff2?)$/i.test(f.name)) await loadFontFile(f);
    else if (f.type.startsWith('image/') || /\.svg$/i.test(f.name)) await importImageFile(f, p);
  }
});

/* dialogs */
$$('dialog [data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
$$('#dlg-new [data-np]').forEach(b => b.addEventListener('click', () => { const [w, h] = b.dataset.np.split('x'); $('#nw').value = w; $('#nh').value = h; }));
$('#nok').addEventListener('click', () => {
  const w = clamp(+$('#nw').value || 2048, 1, 16384), h = clamp(+$('#nh').value || 2048, 1, 16384);
  const fonts = Object.fromEntries(Object.entries(assets).filter(([, a]) => a.kind === 'font'));
  assets = fonts; doc = newDoc(w, h, $('#nn').value.trim() || 'decal'); sel = []; hist.stack = []; hist.idx = -1; nodeEd = null; maskEd = null;
  $('#dlg-new').close(); lastMarkup = ''; buildPanel(true); fit(); render(); commit(); markSaved(null);
});
$('#ex-folder-btn').addEventListener('click', () => ACTIONS.chooseExportDir());
['#ex-fmt', '#ex-size', '#ex-custom', '#ex-area', '#ex-pad', '#ex-layers'].forEach(s => $(s).addEventListener('input', updateExportInfo));
$('#ex-ok').addEventListener('click', doExport);

/* status */
let toastTimer = 0;
function toast(m) { $('#st-msg').textContent = m; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#st-msg').textContent = '', 3500); }
function updateStatus() {
  $('#st-doc').textContent = `${doc.width} × ${doc.height} px`;
  $('#st-sel').textContent = sel.length ? `${sel.length} selected` : `${doc.layers.length} layers`;
}
window.addEventListener('resize', () => applyView());
window.addEventListener('beforeunload', () => { try { idbSet('autosave', projectData()); } catch (e) { } });

/* ---------------- boot ---------------- */
$('#fontlist').innerHTML = SYSTEM_FONTS.map(f => `<option value="${f}">`).join('');
(async function boot() {
  setTool('select');
  let restored = false;
  const startup = host ? await host.startupFile().catch(() => null) : null; // a project double-clicked in Explorer
  if (startup) { try { await loadProject(JSON.parse(startup.text)); markSaved(startup.path); restored = true; } catch (e) { toast('Could not open ' + startup.path); } }
  if (!restored) try {
    const p = await idbGet('autosave');
    if (p && p.doc) {
      await loadProject(p); restored = true;
      currentPath = p.path || null; savedState = p.dirty ? null : JSON.stringify(doc); dirty = !!p.dirty; updateTitle();
      toast(p.dirty ? 'Restored your unsaved work from last time' : 'Restored your last session');
    }
  } catch (e) { }
  if (!restored) { fit(); buildPanel(true); render(); commit(); markSaved(null); }
  if (host) {
    host.onOpenFile(r => { confirmDiscard().then(ok => { if (ok) openProjectText(r.text, r.path); }); });
    host.onMenu(a => { const f = ACTIONS[a]; if (f) f(); });
    host.onCloseRequest(async () => { if (await confirmDiscard()) host.closeNow(); });
  }
  if (document.fonts) document.fonts.ready.then(() => { lastMarkup = ''; render(); });
})();

// Small API for scripting and testing from the browser console.
window.decal = { get doc() { return doc; }, render, commit, buildExportSVG, svgToPNG, mkLayer, select: ids => { sel = ids; buildPanel(); render(); } };
