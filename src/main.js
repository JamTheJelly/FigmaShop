// Decal Studio desktop app: the Electron main process.
// It owns the window, the menu, and everything that touches the disk:
// opening and saving projects, writing exports, and remembering settings.
const { app, BrowserWindow, Menu, dialog, ipcMain, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');

const ROOT = path.join(__dirname, '..');
const PAGE = path.join(ROOT, 'app', 'index.html');
const PROJECT_EXT = ['decal', 'json'];
const isProjectFile = p => /\.(decal|json)$/i.test(p || '');

// Tests point the app at a throwaway profile folder.
if (process.env.DECAL_STUDIO_USER_DATA) app.setPath('userData', process.env.DECAL_STUDIO_USER_DATA);

/* ---------------- settings ---------------- */
let settings = { exportDir: null, recent: [], bounds: null, maximized: false, lastDir: null };
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() {
  try { Object.assign(settings, JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))); } catch (e) { /* first run */ }
  settings.recent = (settings.recent || []).filter(p => typeof p === 'string');
}
function saveSettings() {
  try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)); } catch (e) { /* not fatal */ }
}
function addRecent(p) {
  settings.recent = [p, ...settings.recent.filter(x => x !== p)].slice(0, 10);
  settings.lastDir = path.dirname(p);
  saveSettings(); app.addRecentDocument(p); buildMenu();
}

/* ---------------- files ---------------- */
async function writeAtomic(file, data) { // write next to the target, then swap, so a crash never leaves half a file
  const tmp = file + '.' + process.pid + '.tmp';
  await fsp.writeFile(tmp, data);
  try { await fsp.rename(tmp, file); } catch (e) { await fsp.rm(tmp, { force: true }); throw e; }
}
async function readProject(p) {
  const text = await fsp.readFile(p, 'utf8');
  addRecent(p);
  return { path: p, text };
}
const fileArg = argv => argv.slice(1).find(a => !a.startsWith('-') && isProjectFile(a) && fs.existsSync(a));
let startupFile = fileArg(process.argv) || null;

/* ---------------- window ---------------- */
let win = null, isDirty = false, allowClose = false;
function createWindow() {
  const b = settings.bounds || {};
  win = new BrowserWindow({
    width: b.width || 1440, height: b.height || 900, x: b.x, y: b.y, minWidth: 900, minHeight: 600,
    backgroundColor: '#1b1b1d', title: 'Decal Studio', show: false,
    icon: path.join(ROOT, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  if (settings.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.loadFile(PAGE);
  // The editor never navigates or opens windows; block it so a stray drop or link can't replace the page.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.on('close', e => {
    if (!win.isMinimized()) { settings.bounds = win.getNormalBounds(); settings.maximized = win.isMaximized(); saveSettings(); }
    if (isDirty && !allowClose) { e.preventDefault(); win.webContents.send('window:closeRequest'); }
  });
  win.on('closed', () => { win = null; });
}
const send = (action) => () => { if (win) win.webContents.send('menu', action); };
async function openInWindow(p) {
  try { win.webContents.send('project:openFile', await readProject(p)); }
  catch (e) { dialog.showErrorBox('Could not open the project', `${p}\n\n${e.message}`); }
}

/* ---------------- menu ----------------
   Shortcuts the editor already handles itself are only shown in the menu
   (registerAccelerator: false), so the keypress still reaches the page. */
const shown = accelerator => ({ accelerator, registerAccelerator: false });
function addonPath() {
  const packaged = path.join(process.resourcesPath || '', 'blender', 'decal_studio_import.py');
  return fs.existsSync(packaged) ? packaged : path.join(ROOT, 'blender', 'decal_studio_import.py');
}
function buildMenu() {
  const recent = settings.recent.length
    ? [...settings.recent.map(p => ({ label: p, click: () => win && openRecent(p) })), { type: 'separator' }, { label: 'Clear Recent', click: () => { settings.recent = []; saveSettings(); app.clearRecentDocuments(); buildMenu(); } }]
    : [{ label: 'No recent projects', enabled: false }];
  const template = [
    { label: '&File', submenu: [
      { label: 'New…', ...shown('CmdOrCtrl+N'), click: send('newDialog') },
      { label: 'Open…', ...shown('CmdOrCtrl+O'), click: send('openProject') },
      { label: 'Open Recent', submenu: recent },
      { type: 'separator' },
      { label: 'Save', ...shown('CmdOrCtrl+S'), click: send('saveProject') },
      { label: 'Save As…', ...shown('CmdOrCtrl+Shift+S'), click: send('saveAs') },
      { type: 'separator' },
      { label: 'Import Image…', ...shown('I'), click: send('importImage') },
      { label: 'Load Font…', click: send('loadFont') },
      { type: 'separator' },
      { label: 'Export…', ...shown('CmdOrCtrl+E'), click: send('exportDialog') },
      { label: 'Export Again', ...shown('CmdOrCtrl+Shift+E'), click: send('exportAgain') },
      { label: 'Choose Export Folder…', click: send('chooseExportDir') },
      { label: 'Open Export Folder', click: () => { if (settings.exportDir) shell.openPath(settings.exportDir); else send('chooseExportDir')(); } },
      { type: 'separator' },
      { role: 'quit', label: 'Exit' },
    ] },
    { label: '&Edit', submenu: [
      { label: 'Undo', ...shown('CmdOrCtrl+Z'), click: send('undo') },
      { label: 'Redo', ...shown('CmdOrCtrl+Y'), click: send('redo') },
      { type: 'separator' },
      { label: 'Duplicate', ...shown('CmdOrCtrl+D'), click: send('dup') },
      { label: 'Delete', ...shown('Delete'), click: send('del') },
      { type: 'separator' },
      { label: 'Group', ...shown('CmdOrCtrl+G'), click: send('group') },
      { label: 'Ungroup', ...shown('CmdOrCtrl+Shift+G'), click: send('ungroup') },
    ] },
    { label: '&View', submenu: [
      { label: 'Zoom In', ...shown('CmdOrCtrl+='), click: send('zoomIn') },
      { label: 'Zoom Out', ...shown('CmdOrCtrl+-'), click: send('zoomOut') },
      { label: 'Fit Artboard', ...shown('Shift+1'), click: send('fit') },
      { type: 'separator' },
      { role: 'togglefullscreen' },
      { role: 'toggleDevTools', label: 'Developer Tools' },
    ] },
    { label: '&Help', submenu: [
      { label: 'Keyboard Shortcuts', ...shown('?'), click: send('help') },
      { label: 'Show Blender Add-on File', click: () => shell.showItemInFolder(addonPath()) },
      { type: 'separator' },
      { label: 'About Decal Studio', click: () => dialog.showMessageBox(win, { title: 'About Decal Studio', message: `Decal Studio ${app.getVersion()}`, detail: `A local decal editor for Blender.\nElectron ${process.versions.electron}, Chromium ${process.versions.chrome}` }) },
    ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
async function openRecent(p) {
  if (!fs.existsSync(p)) { settings.recent = settings.recent.filter(x => x !== p); saveSettings(); buildMenu(); dialog.showErrorBox('File not found', p); return; }
  await openInWindow(p); // the page asks about unsaved changes before it swaps the project
}

/* ---------------- IPC ---------------- */
// Only the editor page loaded from disk may call these.
const trusted = e => { try { return new URL(e.senderFrame.url).protocol === 'file:'; } catch (err) { return false; } };
const handle = (ch, fn) => ipcMain.handle(ch, (e, ...a) => { if (!trusted(e)) throw new Error('Untrusted sender'); return fn(...a); });

handle('project:startup', async () => { const p = startupFile; startupFile = null; return p ? readProject(p).catch(() => null) : null; });
handle('project:open', async p => {
  if (!p) {
    const r = await dialog.showOpenDialog(win, { title: 'Open project', defaultPath: settings.lastDir || app.getPath('documents'), filters: [{ name: 'Decal Studio project', extensions: PROJECT_EXT }], properties: ['openFile'] });
    if (r.canceled || !r.filePaths[0]) return null;
    p = r.filePaths[0];
  }
  return readProject(p);
});
handle('project:save', async ({ text, path: p, name }) => {
  if (typeof text !== 'string') throw new Error('Nothing to save');
  if (!p || !isProjectFile(p)) {
    const r = await dialog.showSaveDialog(win, { title: 'Save project', defaultPath: path.join(settings.lastDir || app.getPath('documents'), (String(name || 'decal').replace(/[\\/:*?"<>|]+/g, '_')) + '.decal'), filters: [{ name: 'Decal Studio project', extensions: ['decal'] }, { name: 'JSON', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return null;
    p = r.filePath;
  }
  await writeAtomic(p, text);
  addRecent(p);
  return { path: p };
});
async function chooseExportDir() {
  const r = await dialog.showOpenDialog(win, { title: 'Choose where exports are saved', defaultPath: settings.exportDir || app.getPath('pictures'), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  settings.exportDir = r.filePaths[0]; saveSettings();
  return settings.exportDir;
}
handle('export:getDir', () => settings.exportDir);
handle('export:chooseDir', chooseExportDir);
handle('export:write', async ({ name, bytes }) => {
  const file = path.basename(String(name || '')).replace(/[\\/:*?"<>|]+/g, '_');
  if (!/\.(png|svg)$/i.test(file)) throw new Error('Exports must be .png or .svg');
  let dir = settings.exportDir;
  if (!dir || !fs.existsSync(dir)) dir = await chooseExportDir();
  if (!dir) return null;
  const out = path.join(dir, file);
  await writeAtomic(out, Buffer.from(bytes)); // same name overwrites, so Blender picks up the new version
  return { path: out };
});
handle('dialog:askSave', async () => {
  const r = await dialog.showMessageBox(win, { type: 'warning', title: 'Decal Studio', buttons: ['Save', "Don't Save", 'Cancel'], defaultId: 0, cancelId: 2, noLink: true, message: 'Save changes to this project?', detail: "Your changes will be lost if you don't save them." });
  return ['save', 'discard', 'cancel'][r.response];
});
ipcMain.on('state:dirty', (e, d) => { if (trusted(e)) isDirty = !!d; });
ipcMain.on('window:closeNow', e => { if (trusted(e) && win) { allowClose = true; win.close(); } });

/* ---------------- start ---------------- */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Double-clicking another project while the app is open: open it in the existing window.
  app.on('second-instance', (e, argv) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const f = fileArg(argv);
    if (f) openInWindow(f);
  });
  app.whenReady().then(() => {
    // Let "Convert to outlines" read installed fonts without asking every time.
    const allowed = new Set(['local-fonts', 'clipboard-read', 'clipboard-sanitized-write']);
    session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(allowed.has(perm)));
    session.defaultSession.setPermissionCheckHandler((wc, perm) => allowed.has(perm));
    loadSettings();
    buildMenu();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
