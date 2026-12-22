<div align="center">

<img src="public/icon.svg" width="84" alt="">

# Euclid

**A fast, free viewer that opens DWG and DXF drawings in your browser**

No installation, no account. Your file never leaves your computer.

[**Open the site**](https://kemal-keles.github.io/euclid/) &nbsp;·&nbsp; [**Download**](https://github.com/Kemal-keles/euclid/releases/latest/download/Euclid.html) &nbsp;·&nbsp; [Report a problem](https://github.com/Kemal-keles/euclid/issues/new) &nbsp;·&nbsp; [Türkçe](README.md)

[![Build and test](https://github.com/Kemal-keles/euclid/actions/workflows/pages.yml/badge.svg)](https://github.com/Kemal-keles/euclid/actions/workflows/pages.yml)
[![Release](https://img.shields.io/github/v/release/Kemal-keles/euclid?label=release&color=f0a63a)](https://github.com/Kemal-keles/euclid/releases/latest)
[![Licence: GPL-3.0](https://img.shields.io/badge/licence-GPL--3.0--or--later-39424d)](LICENSE)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/screen-light.png">
  <img src="docs/screen-dark.png" width="960" alt="A floor plan open in Euclid: layer list on the right, an area measurement over the living room">
</picture>

</div>

Euclid was made for opening, measuring and printing the drawings attached to specifications and project documents, without installing AutoCAD. It is named after the founder of geometry; from version 1.2 on, the 1.x series is called **Lemma**. The first versions were published as *Ozalit*.

The interface is available in English and Turkish. It follows the language of your browser, and a button in the bottom right corner switches it.

## Usage

| | How | Internet |
|---|---|---|
| **Web** | Open [the site](https://kemal-keles.github.io/euclid/) and drop your file onto the window. | Needed for the first visit; after that it also opens offline. Needed again if the browser data is cleared. |
| **Local** | Download [`Euclid.html`](https://github.com/Kemal-keles/euclid/releases/latest/download/Euclid.html) (about 3 MB) and double-click it. You can carry it on a USB drive. | Never needed. |
| **App** | In Chrome or Edge, press **Install as an app** on the site. You can then also open `.dwg` and `.dxf` files with right-click → *Open with*. | Needed to install; after that the same as the web version. |

The web version updates itself; a new version arrives once you close all open Euclid tabs and open the site again. The local file does not update, so you need to download the new one.

## Features

- **Files:** DWG (R13 to 2018 format), DXF (text and binary), DWT, DWS
- **View:** model and layout tabs, viewports, layers on/off, dark / light / black-and-white theme
- **Measuring:** distance and area, with snapping to end, middle and centre points
- **Object details:** type, layer, length and area of the object you click
- **Text:** search inside the drawing; Turkish characters, including old Windows-1254 files
- **Keyboard:** undo with `Ctrl+Z`, return to the previous view, move between layouts, copy the result; press `F1` for the full list
- **Output:** save as PNG, print and PDF
- **Speed:** a 74 MB DXF with 400 thousand lines opens in about 1.4 seconds (measured on a desktop with an RTX 3070 Ti; not measured on weak office computers)

<details>
<summary><b>Keyboard and mouse shortcuts</b></summary>

| Key | Action | Key | Action |
|---|---|---|---|
| `Ctrl+Z` | Undo (measuring point, layer) | Wheel, `+` `−` | Zoom |
| `Ctrl+Y` | Redo | Drag, arrow keys | Pan (`Shift` for faster) |
| `Ctrl+C` | Copy the measurement or selected object | Double-click, `F`, `Home` | Fit to screen |
| `Ctrl+O` | Open file | `Z`, `Shift+Z` | Previous, next view |
| `Ctrl+F`, `F3` | Find text, next result | `PgUp`, `PgDn` | Previous, next layout |
| `Ctrl+S` | Save as PNG | `L` | Layers |
| `Ctrl+P` | Print | `H` | Hide the layer of the selected object |
| `M`, `A` | Measure distance, area | `Y` | Show only that layer |
| `Enter` | Finish measuring | `T` | Turn all layers on |
| `Backspace` | Delete the last measuring point | `B` | Theme |
| `Esc` | Cancel | `F1`, `?` | List of shortcuts |

</details>

## Privacy and security

- The drawing is decoded inside your browser only and is never uploaded. There are no accounts, cookies, ads or usage tracking.
- The part that decodes the file runs in a separate thread. Its network functions are removed at the start, and the browser's content security policy (CSP) stops it from connecting to any other site. It is shut down completely and replaced after every file.
- In the local file, network access is blocked for the whole program.
- Dependencies and build steps are pinned by version and hash.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Known limits

> [!IMPORTANT]
> DWG reading has only been tried with one real project (DWG 2018) so far; older versions have not been tested with real files yet. For official quantities, manufacturing or quotations, check the dimensions against the authoritative drawing.

- 3D solids, add-on specific (proxy) objects and PDF underlays are not shown. The types that could not be shown are listed on screen.
- For attached images, only the frame and the file name are shown. Xref drawings stored in separate files are not opened; their names are reported.
- Wipeout masks, xref/block clipping, draw order and line weights are not applied.
- Arial is used instead of SHX fonts, so text widths may differ slightly from AutoCAD.
- In drawings that produce millions of objects, or stack hundreds of them in the same place, the excess is not shown; a warning appears on screen.
- In DXF files from the DOS era (code page 857), Turkish letters may come out wrong.

## Development

Node.js 22 or newer is required.

```sh
npm ci --ignore-scripts
npm run dev     # http://localhost:5173
npm test
npm run build   # dist/ and dist/euclid.html
```

| File | Purpose |
|---|---|
| `src/dxf.js`, `src/dwg.js` | Turn the file into a common structure |
| `src/build.js` | Turns that structure into graphics card buffers |
| `src/renderer.js` | Draws with WebGL2 |
| `src/worker.js` | Runs the decoding in a separate thread |
| `src/i18n.js` | English translations of the interface |
| `test/make_samples.py` | Produces sample drawings (needs `ezdxf`) |

Code comments are in Turkish. For bug reports and contributions, use the [Issues](https://github.com/Kemal-keles/euclid/issues) page; writing in English is fine. That page is public, so do not attach a confidential project.

## Licence

[GPL-3.0-or-later](LICENSE). DWG files are read with [libredwg-web](https://github.com/mlightcad/libredwg-web) ([LibreDWG](https://www.gnu.org/software/libredwg/), GPL-3.0), and fills are triangulated with [earcut](https://github.com/mapbox/earcut) (ISC). DWG and AutoCAD are trademarks of Autodesk; this project is not affiliated with Autodesk.
