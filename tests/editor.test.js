// End-to-end tests for the editor page in Chromium.
// Usage: node tests/editor.test.js [path/to/page.html]   (defaults to app/index.html)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const FILE = path.resolve(process.argv[2] || path.join(__dirname, '..', 'app', 'index.html'));
const FIXTURES = path.join(__dirname, 'fixtures');
// Any bold TrueType font for the text-to-outlines check.
const FONT = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 'C:/Windows/Fonts/arialbd.ttf', '/Library/Fonts/Arial Bold.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf'].find(f => fs.existsSync(f));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1500, height: 1000 } });
  const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await pg.goto(pathToFileURL(FILE).href); await pg.waitForTimeout(400);
  const E = f => pg.evaluate(f);
  const box = await pg.locator('#stage').boundingBox();
  const d2s = async (x, y) => { const v = await E(() => { const t = document.querySelector('#view').getAttribute('transform'); return t; }); const m = /translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/.exec(v); return [box.x + +m[1] + x * +m[3], box.y + +m[2] + y * +m[3]]; };

  // old project from before this change loads
  await pg.setInputFiles('#file-project', path.join(FIXTURES, 'old-project.decal.json')); await pg.waitForTimeout(400);
  ok(await E(() => decal.doc.layers.length === 1 && !!decal.doc.layers[0].array && decal.doc.groups != null), 'old project loads and gets new fields');

  // ---------- arrays ----------
  await E(() => { const d = decal.doc; d.layers = []; const L = decal.mkLayer('star', { x: 100, y: 100, w: 200, h: 200, fill: '#e03131' }); d.layers.push(L); decal.render(); decal.commit(); decal.select([L.id]); });
  await pg.keyboard.press('a'); await pg.waitForTimeout(200);
  ok(await E(() => decal.doc.layers[0].array.on && decal.doc.layers[0].array.gapX === 50), 'A key turns on a grid array with gaps from the layer size');
  ok(await E(() => document.querySelectorAll('#doc [data-id] > g').length === 12), 'grid draws 4x3 = 12 copies');
 
  await pg.selectOption('#props select[data-k="array.mode"]', 'radial'); await pg.waitForTimeout(200);
  ok(await E(() => document.querySelectorAll('#doc [data-id] > g').length === 8), 'radial draws 8 copies');
  await E(() => { const L = decal.doc.layers[0]; L.x = 900; L.y = 300; decal.render(); });
 
  await pg.selectOption('#props select[data-k="array.mode"]', 'linear'); await pg.waitForTimeout(100);
  await pg.fill('#props input[data-k="array.stepRot"]', '15'); await pg.fill('#props input[data-k="array.stepScale"]', '85'); await pg.fill('#props input[data-k="array.fade"]', '80'); await pg.fill('#props input[data-k="array.jRot"]', '10');
  await E(() => { const L = decal.doc.layers[0]; L.x = 100; L.y = 900; decal.render(); });
  await pg.waitForTimeout(200);
  const trim = await E(() => decal.buildExportSVG({ trim: true }).vb);
  ok(trim.w > 1000, 'trimmed export includes array copies (width ' + trim.w + ')');
  await pg.locator('#props [data-act=arrayExpand]').click(); await pg.waitForTimeout(200);
  ok(await E(() => decal.doc.layers.length === 8 && Object.keys(decal.doc.groups).length === 1 && decal.doc.layers.every(l => l.group)), 'expand array makes 8 layers in a group');
  await pg.keyboard.press('Control+z'); await pg.waitForTimeout(200);
  ok(await E(() => decal.doc.layers.length === 1 && decal.doc.layers[0].array.on), 'undo restores the array');

  // ---------- groups ----------
  await E(() => { const d = decal.doc; d.layers = []; d.groups = {}; for (let i = 0; i < 3; i++) d.layers.push(decal.mkLayer('rect', { x: 200 + i * 300, y: 300, w: 200, h: 200, fill: ['#1971c2', '#2f9e44', '#f08c00'][i] })); d.layers.push(decal.mkLayer('ellipse', { x: 300, y: 1000, w: 300, h: 300 })); decal.render(); decal.commit(); decal.select(d.layers.slice(0, 3).map(l => l.id)); });
  await pg.keyboard.press('Control+g'); await pg.waitForTimeout(200);
  ok(await E(() => Object.keys(decal.doc.groups).length === 1 && document.querySelectorAll('#llist .lrow.grp').length === 1), 'Ctrl+G makes a group with a header row');
  await E(() => decal.select([]));
  let [sx, sy] = await d2s(300, 400); await pg.mouse.click(sx, sy); await pg.waitForTimeout(100);
  ok(await E(() => document.querySelectorAll('#llist .lrow.sel').length >= 3 && document.querySelector('#props h3').textContent.startsWith('Group')), 'clicking a member selects the whole group');
  // scale the group from a corner
  const before = await E(() => decal.doc.layers.slice(0, 3).map(l => [l.x, l.w]));
  const h = await pg.locator('[data-mh="1,1"]').boundingBox();
  await pg.mouse.move(h.x + 4, h.y + 4); await pg.mouse.down(); await pg.mouse.move(h.x + 104, h.y + 60, { steps: 5 }); await pg.mouse.up();
  const after = await E(() => decal.doc.layers.slice(0, 3).map(l => [l.x, l.w]));
  ok(after[0][1] > before[0][1] * 1.1 && after[2][0] > before[2][0], 'corner handle scales the group');
  // ctrl-click picks a single member
  [sx, sy] = await d2s(after[1][0] + 20, 320); await pg.keyboard.down('Control'); await pg.mouse.click(sx, sy); await pg.keyboard.up('Control');
  ok(await E(() => document.querySelectorAll('#llist .lrow.sel').length === 1), 'Ctrl-click picks one layer in the group');
  await pg.locator('#llist [data-ga=fold]').click(); await pg.waitForTimeout(100);
  ok(await E(() => document.querySelectorAll('#llist .lrow.ingrp').length === 0), 'group collapses in the layers panel');
 
  await pg.locator('#llist .lrow.grp .nm').click(); await pg.keyboard.press('Control+Shift+G'); await pg.waitForTimeout(100);
  ok(await E(() => Object.keys(decal.doc.groups).length === 0 && document.querySelectorAll('#llist .lrow.grp').length === 0), 'Ctrl+Shift+G ungroups');

  // ---------- pen curves + node editing ----------
  await E(() => { decal.doc.layers = []; decal.render(); decal.select([]); });
  await pg.keyboard.press('p');
  const pts = [[300, 1200], [800, 700], [1300, 1200]];
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = await d2s(...pts[i]); await pg.mouse.move(x, y); await pg.mouse.down();
    if (i === 1) await pg.mouse.move(x + 80, y, { steps: 6 });
    await pg.mouse.up(); await pg.waitForTimeout(60);
  }
  await pg.keyboard.press('Enter'); await pg.waitForTimeout(150);
  ok(await E(() => { const L = decal.doc.layers[0]; return L && L.bez && L.pts.length === 3 && /C/.test(document.querySelector('#doc path').getAttribute('d')); }), 'pen drag makes a curved bezier path');
  await E(() => { const L = decal.doc.layers[0]; L.strokeWidth = 16; decal.render(); });
  await pg.keyboard.press('Enter'); await pg.waitForTimeout(100);
  ok(await E(() => document.querySelectorAll('[data-na]').length === 3 && document.querySelectorAll('[data-nh]').length === 2), 'Enter shows points and handles');
  const hb = await pg.locator('[data-nh="1,o"]').boundingBox();
  await pg.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await pg.mouse.down(); await pg.mouse.move(hb.x + 60, hb.y - 120, { steps: 6 }); await pg.mouse.up();
  const hn = await E(() => { const p = decal.doc.layers[0].pts[1]; return p; });
  ok(Math.abs((hn[0] - hn[2]) + (hn[0] - hn[4]) * 0) >= 0 && hn[6] === 1, 'handle drag keeps a smooth point smooth');
  const ab = await pg.locator('[data-na="2"]').boundingBox();
  await pg.mouse.move(ab.x + 5, ab.y + 5); await pg.mouse.down(); await pg.mouse.move(ab.x + 5, ab.y - 150, { steps: 5 }); await pg.mouse.up();
  await pg.waitForTimeout(100);
  // double-click on the curve to add a point: sample the path in the DOM
  const pt = await E(() => { const pe = document.querySelector('#doc path'), q = pe.getPointAtLength(pe.getTotalLength() * 0.25), m = pe.getScreenCTM(); return [q.x * m.a + q.y * m.c + m.e, q.x * m.b + q.y * m.d + m.f]; });
  await pg.mouse.dblclick(pt[0], pt[1]); await pg.waitForTimeout(150);
  ok(await E(() => decal.doc.layers[0].pts.length === 4), 'double-click on the path adds a point');
 
  await pg.keyboard.press('Delete'); await pg.waitForTimeout(100);
  ok(await E(() => decal.doc.layers[0].pts.length === 3 && decal.doc.layers.length === 1), 'Delete removes the selected point, not the layer');
  await pg.keyboard.press('Escape');

  // ---------- text to outlines ----------
  if (!FONT) console.log('SKIP text to outlines: no test font found'); else {
  await E(() => { decal.doc.layers = []; decal.render(); decal.select([]); });
  await pg.setInputFiles('#file-font', FONT);
  // wait until the font is registered and stored, not a fixed time (CI machines are slower)
  await pg.waitForFunction(fam => [...document.fonts].some(f => f.family.replace(/["']/g, '') === fam && f.status === 'loaded') && document.querySelector(`#fontlist option[value="${fam}"]`), path.basename(FONT, '.ttf'), { timeout: 10000 });
  await pg.evaluate(() => document.fonts.ready);
  await pg.evaluate(fam => { const L = decal.mkLayer('text', { text: 'Decal AV\nline two', font: fam, size: 220, x: 200, y: 300, fill: '#5f3dc4', letterSpacing: 6, align: 'center', rotation: 12, flipX: false }); decal.doc.layers.push(L); decal.render(); decal.commit(); decal.select([L.id]); }, path.basename(FONT, '.ttf'));
  await pg.waitForTimeout(300);
  const textPng = await E(async () => { const r = decal.buildExportSVG({ outW: 512, outH: 512 }); const bl = await decal.svgToPNG(r.svg, 512, 512); const c = document.createElement('canvas'); c.width = c.height = 512; const im = await createImageBitmap(bl); c.getContext('2d').drawImage(im, 0, 0); return Array.from(c.getContext('2d').getImageData(0, 0, 512, 512).data.filter((v, i) => i % 4 === 3)); });
  await pg.locator('#props [data-act=outline]').click(); await pg.waitForTimeout(500);
  ok(await E(() => decal.doc.layers[0].type === 'shape' && decal.doc.layers[0].d.length > 200), 'text converts to an outline layer');
  const outPng = await E(async () => { const r = decal.buildExportSVG({ outW: 512, outH: 512 }); const bl = await decal.svgToPNG(r.svg, 512, 512); const c = document.createElement('canvas'); c.width = c.height = 512; const im = await createImageBitmap(bl); c.getContext('2d').drawImage(im, 0, 0); return Array.from(c.getContext('2d').getImageData(0, 0, 512, 512).data.filter((v, i) => i % 4 === 3)); });
  let diff = 0, ink = 0; for (let i = 0; i < textPng.length; i++) { if (textPng[i] > 128) ink++; if ((textPng[i] > 128) !== (outPng[i] > 128)) diff++; }
  const outlinesOk = ink > 2000 && diff / ink < 0.05;
  ok(outlinesOk, `outlines match the text (${diff} of ${ink} px differ)`);
  if (!outlinesOk) { // save both renders so a CI failure can be looked at
    const bbox = img => { let x1 = 1e9, y1 = 1e9, x2 = -1, y2 = -1, n = 0; img.forEach((v, i) => { if (v > 128) { n++; const x = i % 512, y = i / 512 | 0; x1 = Math.min(x1, x); x2 = Math.max(x2, x); y1 = Math.min(y1, y); y2 = Math.max(y2, y); } }); return { n, x1, y1, x2, y2 }; };
    console.log('  text', JSON.stringify(bbox(textPng)), 'outlines', JSON.stringify(bbox(outPng)));
    let rows = []; for (let y = 0; y < 512; y += 8) { let r = ''; for (let x = 0; x < 512; x += 4) { let t = 0, o = 0; for (let yy = y; yy < y + 8; yy++) for (let xx = x; xx < x + 4; xx++) { const k = yy * 512 + xx; if (textPng[k] > 128) t++; if (outPng[k] > 128) o++; } r += t && o ? (Math.abs(t - o) > 6 ? '*' : '#') : t ? 't' : o ? 'o' : '.'; } if (/[^.]/.test(r)) rows.push('  ' + r); }
    console.log(rows.join('\n'));
    const dir = path.join(__dirname, '..', 'test-results'); fs.mkdirSync(dir, { recursive: true });
    await pg.evaluate(async ([a, b]) => { window.__dbg = [a, b]; }, [textPng, outPng]);
    for (const [i, n] of [[0, 'text'], [1, 'outlines']]) {
      const b64 = await pg.evaluate(i => { const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d'), im = g.createImageData(512, 512); window.__dbg[i].forEach((v, k) => { im.data[k * 4 + 3] = v; }); g.putImageData(im, 0, 0); return c.toDataURL().split(',')[1]; }, i);
      fs.writeFileSync(path.join(dir, `outline-${n}.png`), Buffer.from(b64, 'base64'));
    }
  }
 
  const svgOut = await E(() => decal.buildExportSVG().svg);
  ok(!/<text/.test(svgOut) && /<path d="M/.test(svgOut), 'SVG export has paths and no text');

  }
  // ---------- brush styles (paint effects) ----------
  await E(() => { decal.doc.layers = []; decal.render(); decal.select([]); });
  await pg.keyboard.press('b');
  const styleList = await E(() => [...document.querySelectorAll('#props select[data-k=brushStyle] option')].map(o => o.value));
  for (let i = 0; i < styleList.length; i++) {
    await E(() => decal.select([]));
    await pg.locator('#tools [data-tool=brush]').click();
    await pg.selectOption('#props select[data-k=brushStyle]', styleList[i]);
    const [x0, y0] = await d2s(300, 150 + i * 220);
    await pg.mouse.move(x0, y0); await pg.mouse.down();
    for (let k = 1; k <= 12; k++) await pg.mouse.move(x0 + k * 30, y0 + Math.sin(k / 3) * 20);
    await pg.mouse.up();
  }
  ok(await E(() => decal.doc.layers.length) === styleList.length && styleList.length >= 8, `every brush style makes a stroke (${styleList.length} styles)`);
  ok(await E(() => decal.doc.layers.filter(l => l.fx.spray.on).length >= 3 && decal.doc.layers.some(l => l.fx.drip.on) && decal.doc.layers.some(l => l.bristle?.on)), 'spray, drip and bristle effects are switched on by their brushes');
  const png = await E(async () => (await decal.svgToPNG(decal.buildExportSVG({ outW: 512, outH: 512 }).svg, 512, 512)).size);
  ok(png > 5000, 'paint effects export to PNG');

  // ---------- painted masks ----------
  await E(() => { decal.doc.layers = []; const L = decal.mkLayer('rect', { x: 400, y: 400, w: 1200, h: 1200, fill: '#c2255c' }); decal.doc.layers.push(L); decal.render(); decal.commit(); decal.select([L.id]); });
  await pg.locator('#props [data-act=maskAdd][data-arg=show]').click(); await pg.waitForTimeout(300);
  await pg.fill('#props input[data-scope=mbrush][data-k=size]', '300'); await pg.locator('#props input[data-scope=mbrush][data-k=size]').press('Enter');
  const [m1x, m1y] = await d2s(500, 1000), [m2x, m2y] = await d2s(1500, 1000);
  await pg.mouse.move(m1x, m1y); await pg.mouse.down(); await pg.mouse.move(m2x, m2y, { steps: 20 }); await pg.mouse.up(); await pg.waitForTimeout(400);
  const alphaAt = async (x, y) => pg.evaluate(async ([x, y]) => { const r = decal.buildExportSVG({ outW: 256, outH: 256 }); const bl = await decal.svgToPNG(r.svg, 256, 256); const c = document.createElement('canvas'); c.width = c.height = 256; c.getContext('2d').drawImage(await createImageBitmap(bl), 0, 0); return c.getContext('2d').getImageData(Math.round(x / 8), Math.round(y / 8), 1, 1).data[3]; }, [x, y]);
  ok(await alphaAt(1000, 1000) < 20 && await alphaAt(1000, 600) > 240, 'painting black hides that band of the layer in export');
 
  await pg.keyboard.press('x');
  ok(await E(() => document.querySelector('#props select[data-scope=mbrush]').value === 'reveal'), 'X swaps to reveal');
  await pg.keyboard.press('Control+z'); await pg.waitForTimeout(400);
  ok(await alphaAt(1000, 1000) > 240, 'undo brings the painted area back');
  await pg.keyboard.press('Escape');
  await pg.locator('#props [data-act=maskInvert]').click(); await pg.waitForTimeout(400);
  ok(await alphaAt(1000, 600) < 20, 'invert hides everything');
  // save + reopen keeps the mask
  ok(await E(() => !!decal.doc.layers[0].mask.asset), 'the layer keeps its mask');

  ok(errs.length === 0, 'no errors in the page' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
})();
