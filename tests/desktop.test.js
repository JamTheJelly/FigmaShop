// End-to-end tests for the desktop app: opening, saving, exporting and closing.
// Native dialogs are replaced with stubs so the test runs unattended.
// On Linux without a display, run it under xvfb-run.
const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 5000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(100); } return false; }

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'decal-studio-test-'));
  const paths = {
    userData: path.join(tmp, 'profile'),
    startup: path.join(tmp, 'startup.decal'),
    open: path.join(tmp, 'other.decal'),
    save: path.join(tmp, 'saved.decal'),
    exportDir: path.join(tmp, 'exports'),
  };
  fs.mkdirSync(paths.exportDir);
  const fixture = fs.readFileSync(path.join(__dirname, 'fixtures', 'old-project.decal.json'), 'utf8');
  fs.writeFileSync(paths.startup, fixture);
  const other = JSON.parse(fixture); other.doc.name = 'other'; other.doc.layers.push(Object.assign({}, other.doc.layers[0], { id: 'second', name: 'Second' }));
  fs.writeFileSync(paths.open, JSON.stringify(other));

  const app = await electron.launch({ args: ['--no-sandbox', ROOT, paths.startup], env: Object.assign({}, process.env, { DECAL_STUDIO_USER_DATA: paths.userData }) });
  const errs = [];
  const page = await app.firstWindow();
  page.on('pageerror', e => errs.push(e.message));
  await page.waitForFunction(() => window.decal && document.title.includes('startup.decal'), null, { timeout: 15000 }).catch(() => { });
  ok((await page.title()).includes('startup.decal'), 'opens the project it was started with (double-click in Explorer)');
  ok(await page.evaluate(() => typeof window.desktop === 'object' && typeof require === 'undefined'), 'page gets the desktop bridge but no Node.js access');

  // stub the native dialogs
  await app.evaluate(({ dialog }, p) => {
    global.__asked = [];
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: p.save });
    dialog.showOpenDialog = async (w, o) => ({ canceled: false, filePaths: [(o || w).properties.includes('openDirectory') ? p.exportDir : p.open] });
    dialog.showMessageBox = async (w, o) => { global.__asked.push((o || w).message); return { response: 1 }; }; // "Don't Save"
  }, paths);

  // edit, then Save As
  await page.evaluate(() => { const d = decal.doc; d.layers.push(decal.mkLayer('rect', { x: 100, y: 100, w: 300, h: 300 })); decal.render(); decal.commit(); });
  ok((await page.title()).startsWith('•'), 'title shows unsaved changes');
  await page.keyboard.press('Control+Shift+S');
  ok(await until(() => fs.existsSync(paths.save)), 'Save As writes the project file');
  const saved = JSON.parse(fs.readFileSync(paths.save, 'utf8'));
  ok(saved.doc.layers.length === 2 && saved.app === 'decal-studio', 'saved file has both layers');
  ok(await until(async () => !(await page.title()).startsWith('•') && (await page.title()).includes('saved.decal')), 'title switches to the saved file and is clean');

  // Ctrl+S saves to the same file without asking
  await page.evaluate(() => { decal.doc.name = 'renamed'; decal.commit(); });
  const t0 = fs.statSync(paths.save).mtimeMs;
  await sleep(50);
  await page.keyboard.press('Control+s');
  ok(await until(() => fs.statSync(paths.save).mtimeMs > t0 && JSON.parse(fs.readFileSync(paths.save, 'utf8')).doc.name === 'renamed'), 'Ctrl+S saves over the current file');

  // export: asks for the folder once, then writes there
  await page.keyboard.press('Control+e');
  await page.waitForSelector('#dlg-export[open]');
  ok(await page.isVisible('#ex-folder-row'), 'export dialog shows the export folder');
  await page.fill('#ex-name', 'my-decal');
  await page.click('#ex-ok');
  const png = path.join(paths.exportDir, 'my-decal.png');
  ok(await until(() => fs.existsSync(png)), 'export writes the PNG into the export folder');
  ok(fs.readFileSync(png).subarray(1, 4).toString() === 'PNG', 'the export is a PNG');
  const m0 = fs.statSync(png).mtimeMs;
  await sleep(50);
  await page.keyboard.press('Control+Shift+E');
  ok(await until(() => fs.statSync(png).mtimeMs > m0), 'Export Again overwrites the same file (Blender auto-refresh picks it up)');
  ok(fs.readdirSync(paths.exportDir).length === 1, 'no temp files left behind');

  // open another project: unsaved changes are asked about first
  await page.evaluate(() => { decal.doc.layers.pop(); decal.render(); decal.commit(); });
  await page.keyboard.press('Control+o');
  ok(await until(async () => (await page.title()).includes('other.decal')), 'Ctrl+O opens a project file');
  ok(await app.evaluate(() => global.__asked.length === 1), 'it asked about unsaved changes first');
  ok(await page.evaluate(() => decal.doc.layers.length === 2 && decal.doc.name === 'other'), 'the opened project is loaded');

  // installed fonts are readable without a prompt (for Convert to outlines)
  const fonts = await page.evaluate(async () => { try { return (await window.queryLocalFonts()).length; } catch (e) { return 'error: ' + e.message; } });
  ok(typeof fonts === 'number', `installed fonts are available (${fonts})`);

  // settings remembered
  const settings = JSON.parse(fs.readFileSync(path.join(paths.userData, 'settings.json'), 'utf8'));
  ok(settings.exportDir === paths.exportDir && settings.recent[0] === paths.open, 'export folder and recent files are remembered');

  // closing with unsaved changes asks, then closes
  await page.evaluate(() => { decal.doc.layers.pop(); decal.render(); decal.commit(); });
  const closed = new Promise(r => app.on('close', r));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  const done = await Promise.race([closed.then(() => true), sleep(8000).then(() => false)]);
  ok(done, 'closing asks about unsaved changes and then quits');
  ok(await Promise.resolve(errs.length === 0), 'no errors in the page' + (errs.length ? ': ' + errs.join(' | ') : ''));
  if (!done) await app.close();
  fs.rmSync(tmp, { recursive: true, force: true });
})().catch(e => { console.error(e); process.exit(1); });
