# Decal Studio

A local decal editor for Blender. Draw vector shapes and text, add spray paint, drips, sketchy and worn effects, repeat things into patterns, paint masks, and export sharp transparent PNGs that a Blender add-on turns into decals in one click.

It runs as a Windows desktop app, and the same editor also works as a single HTML file in any modern browser.

## Install (Windows)

1. Download **Decal-Studio-Setup-x.y.z.exe** from the repository's **Releases** page. For the newest build that isn't released yet, open the **Actions** tab, pick the latest green **Build** run and download the **Decal-Studio-Windows** artifact.
2. Run the installer. The app isn't code-signed yet, so Windows SmartScreen may say it "protected your PC": click **More info → Run anyway**.
3. Start **Decal Studio** from the Start menu or the desktop shortcut. `.decal` project files open in it when you double-click them.

Prefer not to install anything? `decal-studio.html` (in the same release or artifact) is the whole editor in one file: double-click it to open it in Chrome or Edge.

## The desktop app

Compared with the browser version, the desktop app adds:

- **Real project files.** Open (Ctrl+O), Save (Ctrl+S) and Save As (Ctrl+Shift+S) work with `.decal` files on disk, with recent files under File → Open Recent and in the taskbar jump list. Projects saved by the browser version (`.decal.json`) open too.
- **No lost work.** The app asks before closing or opening another project when there are unsaved changes, and it restores unsaved work after a crash.
- **An export folder.** Pick it once and every export lands there, ready for Blender. File → Open Export Folder shows it in Explorer.
- **Installed fonts for Convert to outlines**, without a permission prompt.
- **The Blender add-on is bundled.** Help → Show Blender Add-on File opens its folder.

## Blender add-on

The add-on (`blender/decal_studio_import.py`) imports Decal Studio PNGs as decal planes.

1. In Blender, open *Edit → Preferences → Add-ons*. In Blender 4.2 and later use the drop-down arrow at the top right and choose *Install from Disk*; in older versions click *Install…*. Pick `decal_studio_import.py` and tick its checkbox.
2. Select the object the decal goes on, and put the 3D cursor where you want it. To aim the decal at a surface, set the Cursor tool's *Orientation* to *Geometry* and click on the surface.
3. Press N in the 3D viewport, open the **Decal** tab and click **Import Decal**, then pick one or more PNG exports. In Blender 4.1+ you can also drag PNGs straight into the viewport, or use *File → Import → Decal Studio PNG*.

Each PNG becomes a plane with the right aspect ratio and a transparent material, wrapped onto the selected object (a Shrinkwrap modifier on a subdivided plane, so it bends around curved surfaces) and parented to it. The import options set the size, the alignment (3D cursor, view, floor or front), the transparency mode, the subdivisions and the gap above the surface.

**Live updates:** with **Auto-refresh decals** on (the default, in the Decal tab), Blender reloads a decal as soon as its PNG changes on disk. So the loop is: tweak the decal in Decal Studio, press **Ctrl+Shift+E** (Export Again), and look at Blender. **Reload Decal Images** does the same by hand.

The add-on is tested with Blender 4.2 and works back to 3.0.

**Without the add-on**

- **PNG decals** (recommended): in Blender 4.2+ use *Add → Image → Mesh Plane* (older versions: the *Import Images as Planes* add-on). For a decal on a surface, plug the PNG's Alpha into a Mix Shader or the Principled BSDF Alpha, and set the material's blend mode to Alpha Clip or Hashed.
- **SVG**: *File → Import → Scalable Vector Graphics* turns rectangles, ellipses, polygons and paths into curves. Blender's importer **skips text, images, effects, blend modes and masks**, so use PNG for anything that relies on those. That includes spray, drips, rough edges, streaks, distress and painted masks. Bristle strokes, arrays, groups and text converted to outlines are plain shapes and paths, so they do import. SVG units are pixels, so scale the imported curves to fit.

## What it does

**Vector editing (the Figma side)**
- Shapes: rectangle (with corner radius), ellipse, polygon, star, line, pen, freehand brush, and text
- Pen tool (P): click for corners, click and drag for curves, and click the first point to close the shape
- **Edit points and bezier handles**: double-click a path (or select it and press Enter, or use **Edit points**). Drag points and handles, double-click the path to add a point, Alt-click a point to switch corner/smooth, Alt-drag a handle to break the curve, and press Delete to remove the selected point. Enter or Esc finishes.
- Select, move, resize, rotate and flip, with multi-select and marquee selection. Several selected layers get corner handles to scale them together.
- **Groups**: Ctrl+G groups the selected layers and Ctrl+Shift+G ungroups. Clicking any member selects the whole group; Ctrl-click (Cmd-click on Mac) or double-click picks a single layer inside it. In the layers panel a group has its own row to show/hide, lock, collapse and rename (double-click) it. Drag a layer into or out of a group in the panel.
- **Arrays and patterns** (A, or the grid button in the toolbar): repeat a layer as a **Grid** (columns, rows, gaps, brick offset), **Radial** (copies around a circle or an arc, optionally rotated) or **Linear** step-and-repeat (step, turn, scale and fade per copy). Scatter adds a random nudge, turn and size per copy, and Shuffle re-rolls it. **Expand to layers** turns the copies into real layers in a group. Clip an array to the layer below (Ctrl+Alt+G) to fill a shape with a pattern.
- **Convert text to outlines** (Text section): turns text into vector shapes that look exactly the same, so they import into Blender as curves. It works with fonts you loaded with **Load font**, and with installed fonts in Chrome and Edge (the browser asks once for permission to read your fonts). Firefox needs the font loaded with **Load font** first.
- Snapping to the artboard and to other layers, with guides
- Align and distribute
- Solid, linear or radial gradient fills; strokes with width, join and dash
- Layers panel: drag to reorder, show/hide, lock, and double-click to rename

**Raster and effects (the Photoshop side)**
- Import PNG, JPG or SVG images by button, drag-and-drop or paste
- 16 blend modes and per-layer opacity
- Clipping masks (Ctrl+Alt+G): a layer clips to the alpha of the layer below, for example a grunge texture clipped into a logo
- **Painted layer masks**: **Add mask** (or **Add hidden mask**) in the Layer mask section, then **Paint mask**. Black hides and white reveals (X swaps them, [ and ] change the size), with softness and flow for soft fades. Invert, Reveal all, Hide all, turn the mask off with its checkbox, or delete it. The mask reaches a little past the layer's edges, so it can also hide spray and drips. It is saved in the project and every undo step.
- Drop shadow, outer glow, blur, and hue/saturation/brightness/contrast adjustments
- Load a `.ttf`, `.otf` or `.woff` font, which gets embedded in exports

**Paint and sketch effects**
- The Brush tool (B) has a **Style** menu: Solid, Airbrush, Spray paint, Drippy spray, Paint streaks (bristle), Dry brush, Pencil sketch, and Chalk / marker. Each stroke becomes its own layer with the matching effects turned on, so you can fine-tune it afterwards.
- These effects work on any layer (text, shapes, strokes and imported images), under **Paint & sketch** in the properties panel:
  - **Spray paint**: soft overspray with speckled dots (Spray can) or a smooth fade (Airbrush). Set the spread, speckle amount and dot size.
  - **Drips**: paint runs down from the layer's bottom edges. Set the length, drip width and how many drip.
  - **Rough edges**: hand-drawn wobble on the outline.
  - **Paint streaks**: uneven, streaky coverage like a roller or dry brush, horizontal or vertical.
  - **Distress / grain**: worn, chipped paint.
  - **Shuffle** re-rolls the random pattern of the noise, drips and bristles.
- **Bristles** (brush and path layers): draws the stroke as many thin strands with gaps, for real paint-streak strokes.
- Everything is built from vector noise, so it stays sharp at any export size. Example: a text layer with Spray paint and Drips makes a graffiti tag.

**Export (Ctrl+E) and Export Again (Ctrl+Shift+E)**
- In the desktop app, exports are written straight into an export folder you pick once (File → Choose Export Folder). Exporting again with the same name overwrites the file, so Blender's add-on refreshes the decal by itself.
- **PNG** with transparency at 512 to 8192 px or a custom size, rendered from vectors so it stays sharp at any size. Everything in the app (effects, masks, arrays) is included.
- **SVG**, a clean file with layer names used as element ids
- Export the full artboard or trim to content, and export all layers or only the selected ones (**Export selection**)

## Shortcuts

Press `?` in the app to see the full list.

| Key | Tool |
|---|---|
| V | Select |
| H / Space | Pan |
| R | Rectangle |
| O | Ellipse |
| Y | Polygon |
| S | Star |
| L | Line |
| P | Pen |
| B | Brush |
| T | Text |
| A | Array / pattern on the selected layer |
| I | Import image |

| Key | Action |
|---|---|
| Ctrl N | New document (desktop app) |
| Ctrl O / Ctrl S / Ctrl Shift S | Open / save / save as |
| Ctrl E / Ctrl Shift E | Export / export again with the same settings |
| Ctrl Z / Ctrl Shift Z | Undo / redo |
| Ctrl D | Duplicate |
| Ctrl C / X / V | Copy / cut / paste |
| Ctrl ] / [ | Move layer forward / back (add Shift for front / back) |
| Ctrl Alt G | Clip to layer below |
| Ctrl G / Ctrl Shift G | Group / ungroup |
| Ctrl-click | Pick one layer inside a group |
| Enter or double-click a path | Edit points and handles |
| [ / ] | Smaller / larger brush or mask brush |
| X (while painting a mask) | Swap hide and reveal |
| Shift 1 | Fit artboard to view |
| Arrows | Nudge (Shift for 10 px) |
| Shift while dragging | Constrain |
| Alt while dragging | Duplicate, or draw from the center |

## Good to know

- Groups can't be nested. Grouping layers that are already in another group moves them into the new one.
- Drips always run toward the layer's own bottom edge, so they rotate with the layer.
- Converting text to outlines replaces the text layer (Ctrl+Z brings it back). WOFF2 font files can't be converted; load the `.ttf`, `.otf` or `.woff` version instead.

## Development

You need [Node.js](https://nodejs.org) 22 or later.

```
npm install          # once
npm start            # run the desktop app
npm test             # editor tests in Chromium, then desktop app tests
npm run dist         # build the Windows installer into dist/
npm run build:web    # build the single-file browser version into dist-web/
```

On Linux without a display, run the desktop tests with `xvfb-run -a npm run test:desktop`.

**Layout**

| Path | What it is |
|---|---|
| `app/` | The editor page: `index.html`, `styles.css`, `editor.js`, and `vendor/opentype.min.js` (font parsing for Convert to outlines) |
| `src/main.js` | Electron main process: window, menu, files, export folder, settings |
| `src/preload.js` | The small `window.desktop` bridge the page uses for files and folders |
| `blender/` | The Blender add-on |
| `build/icon.png` | App icon |
| `scripts/build-standalone.js` | Inlines `app/` into one HTML file |
| `tests/` | End-to-end tests (Playwright) |
| `.github/workflows/build.yml` | CI: runs the tests, builds the installer, publishes releases |

The editor runs the same in both places: when `window.desktop` is missing (in a browser), saving and exporting fall back to downloads.

**Releasing:** bump `version` in `package.json`, commit, then tag and push, for example `git tag v1.0.1 && git push origin v1.0.1`. The Build workflow tests it, builds the installer and publishes a GitHub release with the installer, the browser version and the Blender add-on attached.
