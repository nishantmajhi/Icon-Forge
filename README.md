# Icon Forge

Drop in one PNG and download a zip of every icon a set of platforms needs:
resized, named the way each platform expects, and packed into real `.ico` and
`.icns` files where a platform wants them. It is a static page. The image never
leaves the browser, and the page fetches nothing but its own files (the fonts
are bundled).

**Live demo:** <https://nishantmajhi.github.io/Icon-Forge/> (published by
`.github/workflows/pages.yml` once the repository is pushed and Pages is set to
"GitHub Actions").

## Using it

- **Add a PNG** by clicking the stage, dropping a file anywhere on the page,
  pasting an image, or pressing Ctrl+O (⌘O on a Mac). Only PNG is accepted.
- **The stage** shows your icon at 16, 32, 48, 64, 128 and 256 px, rendered by
  the same resampler as the download. The three dots at its foot preview it on
  light, dark or a transparency checkerboard.
- **Choose platforms** on the right. Each chip shows how many files it adds.
  Browser extension and VS Code extension are selected to start with.
- **Download** (or Ctrl/⌘ S) saves `<your file name>.zip`. "See all N files"
  below the stage lists every PNG that will be in it.
- The palette dots under the file name are the image's dominant colours; click
  one to copy its hex value. The button at the top right switches between the
  system theme, light and dark, and remembers the choice.

Things the page tells you about, and what they mean:

- **Not a PNG.** The file's type was not `image/png`, or it claimed to be a PNG
  and did not decode.
- **Too large.** Sources are capped at 8192 px a side and 32 megapixels.
  Resizing allocates a canvas the size of the source, and a 10,000 × 10,000 PNG
  is 400 MB before any work starts. The image already loaded, if any, stays.
- **Smaller than the largest requested size.** Allowed, but those outputs are
  upscaled and will look soft. The warning follows the platforms selected.
- **Not square, will stretch.** Every format here wants a square, so a 16:9
  image is squashed, not cropped or padded. Crop it first if that matters.

A source with no transparency gives icons with no transparency: nothing here
removes a background.

## What is in the zip

One folder per platform, plus the palette at the root:

| Platform | Folder | Notes |
| --- | --- | --- |
| Browser extension, VS Code, JetBrains, Java Swing, JavaFX, Tkinter, Qt, Electron | named after the platform | loose PNGs at the sizes each documents |
| Android | `android/` | `mipmap-*/ic_launcher.png` and `play-store-icon.png` |
| Flutter | `flutter/` | Android mipmaps, iOS sizes and two web icons, in `android/`, `ios/` and `web/` subfolders |
| iOS | `ios/AppIcon.appiconset/` | iPhone slots and the App Store icon, with `Contents.json` |
| macOS | `macos.iconset/` | `AppIcon.icns` plus the ten `icon_*.png` files |
| Windows | `windows/` | `app.ico` (16, 32, 48, 256) plus each frame as a PNG |
| Linux | `linux/hicolor/` | `NxN/apps/icon.png` for the hicolor theme |
| Favicon / PWA | `web/` | `favicon.ico` (16, 32, 48), the loose favicon PNGs, `apple-touch-icon.png`, the 192 and 512 `android-chrome` icons, `site.webmanifest` |
| (always) | root | `colors.css` and `colors.json` |

Containers are written alongside the frames they pack, not instead of them. A
favicon set needs both `favicon.ico` and the loose `favicon-32x32.png` that a
`<link rel="icon">` tag points at.

The iOS set is iPhone-only: no iPad sizes and no 1x slots. `Contents.json`
describes each image by idiom, point size and scale, which is what Xcode reads.

## Requirements

- Node 24 or later (CI uses 24). The tests run the TypeScript in `src/`
  directly, which needs Node's built-in type stripping.
- Google Chrome or Microsoft Edge, for the browser tests only.

## Install, run, build

```bash
npm install
npm run dev       # http://localhost:5173
npm run build     # static site in dist/, built for the /Icon-Forge/ base path
npm run preview   # serve dist/ at http://localhost:4173/Icon-Forge/
```

The build's base path is set in `vite.config.ts` for the GitHub Pages project
site. To host it anywhere else, change `base` there.

## Tests

```bash
npm test               # 114 checks, node --test, no framework
npm run test:browser   # 21 + 19 checks in headless Chrome
npm run check          # svelte-check
```

**`npm test`** covers everything that does not need a canvas: the two container
writers, the preset table, the plan of what the zip contains, the source limits,
the palette, and the small display and theme decisions. `tests/ts-resolve.mjs`
is a resolver hook that lets Node load `src/` as written for Vite, with
extensionless imports.

- `tests/containers.js` parses `.ico` and `.icns` from the format
  documentation, not from `src/`, so a wrong byte order or length field fails a
  round trip instead of agreeing with itself.
- `tests/pngbuild.js` builds real PNGs byte by byte, each size a colour of its
  own, so a container that swaps two frames fails.

**`npm run test:browser`** runs two suites in real headless Chrome, driven over
the DevTools protocol with no dependency beyond Node (`tests/browser/cdp.js`).

- `run.js` builds `tests/browser/harness.ts` with the project's Vite and
  exercises `resize.ts` and `pipeline.ts`: real resizing with pica, and zips it
  unpacks and checks against the plan.
- `app.js` builds the app itself, serves it at its real base path, and uses
  it: files through the picker, drop and paste, refusals, warnings, the
  download count, the theme switch, Remove, and Download producing a zip.

Each prints `SKIP` and exits 0 when it finds no browser, which is why they are
not part of `npm test`. CI fails the job on a `SKIP`. Set `CHROME=<path>` to
choose the browser.

Checks named `regression:` pin a specific defect that was once present. See
`review.md` for each.

**On Windows**, one more check opens a generated `.ico` with the Windows
Imaging Component, the decoder Explorer uses:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests\platform\ico-check.ps1
```

13 checks, including that the 256 px frame (stored as size 0) reads back as
256. Nothing equivalent exists for `.icns`, which is verified against the
specification only.

## How it works

`src/presets.ts` is the whole platform table: each output's size and filename,
and an optional `icoGroup` or `icnsGroup` naming a container it is also packed
into. Adding a platform means adding an entry there.

From the selection, `src/lib/zipPlan.ts` decides everything the zip will
contain before any pixel is touched. `src/lib/pipeline.ts` walks that plan,
resizing once per distinct size with `src/lib/resize.ts` (canvas and pica), and
zips the result with JSZip. Those two files are the only ones that need a
browser.

The container formats are why this needs no server. A `.ico` with PNG frames is
a six-byte header, a sixteen-byte entry per frame, and the PNG bytes. A `.icns`
is an eight-byte header and, per size, a four-character OSType, a length and
the PNG bytes. `icoWriter.ts` and `icnsWriter.ts` are about fifty lines each.
The catch is that a malformed container has no error message: Windows and macOS
just show no icon, which is why those files have the most tests.

The palette (`colorExtract.ts`) is median cut. It samples opaque pixels on an
even grid, repeatedly splits the box with the widest channel range at its
median until it has enough boxes, then averages each box, merges equal colours
and orders them by how many pixels they cover. An image of two flat colours
gives a palette of two.

```
src/
  App.svelte          page state: the loaded image, selection, notes, export
  presets.ts          the platform table
  lib/
    zipPlan.ts        what the zip contains
    sourceChecks.ts   size limits, the upscaling warning, the PNG type check
    colorExtract.ts   median-cut palette
    icoWriter.ts      .ico container
    icnsWriter.ts     .icns container
    display.ts        file sizes, the zip name, the containers in a selection
    theme.ts          the theme choice and its order
    resize.ts         canvas and pica
    pipeline.ts       runs the plan and builds the zip
    *.svelte          Stage, PresetPanel, OutputGrid, ColorSwatches, Icon
tests/                Node tests, browser suites, the Windows .ico check
```

## Dependencies

`pica` for resampling (noticeably better than the browser's own at 16 px),
`jszip` for the archive, `file-saver` to hand it to the browser, and the
Bricolage Grotesque and JetBrains Mono variable fonts from Fontsource, bundled
into the build.

## Licence

Source-available under a personal-use licence; it is not open source. You may
use, study and modify it for yourself, not commercially, and you may not share
or publish it, original or modified. See [LICENSE](LICENSE).
