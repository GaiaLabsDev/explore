# GaiaLabs ROM explorer

Open your own SNES ROM and fly over it: a zoomable map of every bank, down to single bytes. For the games in [gaia-games](https://github.com/GaiaLabsDev/gaia-games), each region shows its name, its place in memory and the notes of the people who mapped it.

It is a static page without a server. The ROM is read in the browser and never leaves the device.

## Work on it

You need Git and Node.js 24 or later.

```bash
npm install --no-package-lock
npm run build      # fetches gaia-games into .sources/ and writes dist/
npm run preview    # http://localhost:4174/explore/
npm run check      # types, tests, build, and a check of what was built
```

`npm run preview -- --lan` also serves the page to a phone in your network.

To see a map that is not merged yet, name your own folder:

```bash
GAIA_GAMES=../gaia-games npm run build
```

`@gaialabs/core`, `@gaialabs/view` and `@gaialabs/library` come from npm. To try a change to one of them before its release, build gaia-kit next to this folder and link all three, so that the page and the library use the same core:

```bash
npm install --no-save --no-package-lock ../gaia-kit/packages/core ../gaia-kit/packages/view ../gaia-kit/packages/library
```

Code that shows a view format to people belongs in `@gaialabs/view`. What every GaiaLabs tool needs to open a visitor's ROM and to decode it belongs in `@gaialabs/library`: the library, the ROM checks, the game worker and the build step of its maps. Both READMEs have the full division. What is here is the page.

| Folder | What it holds |
|---|---|
| `src/` | The page: `region-index.ts` says what is where, `grid.ts` and `stage.ts` draw it, `panel.ts` and `outline.ts` describe it, `main.ts` connects them. Reading a ROM (`inspect`) comes from `@gaialabs/library` |
| `src/library-page.ts` | The page of "Your library", a bookshelf; `cover.ts` draws the books. The library itself (the opened ROMs, their file handles and copies) is `@gaialabs/library` |
| `src/look/` | "Look inside": `worker.ts` makes the game worker of `@gaialabs/library` the explorer's own, with the scan of texts and scenes (`scan.ts`), songs and samples; `client.ts` asks it from the page; `section.ts` shows the answers with `@gaialabs/view` as tiles, colors, maps, texts, sound and bytes |
| `src/music/` | Songs: puts the game's sound program, a song and its samples into the sound chip of `@gaialabs/view` |
| `src/scene/` | The scene scripts of the Quintet games: which files a scene loads. After [gaia-mapper](https://github.com/Azarem/gaia-mapper). `Board` of `@gaialabs/view` makes pictures of them |
| `theme/` | The look of all GaiaLabs sites, a copy. `npm run theme` takes over a newer one from GaiaLabsDev.github.io, next to this folder |
| `scripts/` | The build. `lib/make-index.ts` turns a game folder into a region index and notes, with `@gaialabs/core`. What the worker fetches (`module.json`, `code.js`) and the bundles are made with `@gaialabs/library/build`, as in every GaiaLabs tool |
| `spike/` | A test page, `/explore/spike/`, that compares two ways to draw 4 MiB and runs core in a worker |
| `test/` | Tests on made-up bytes and a made-up map |

## How it works

- **The map is made at build time.** `dist/maps/<game>/<region>/index.json` lists every block, part, file and label, and says of what kind each byte is. The notes are in one file per 64 KiB of ROM and are fetched when a region is opened.
- **The kinds are those of the main site** (`scripts/lib/kinds.mjs` there): the same ids, names, colors and rules, so both maps of a ROM look alike. A new kind goes into both. `src/kinds.ts` sorts the types, and `scripts/lib/make-index.ts` goes from parts to entries of `types.json`, files and the header, in the order of the site.
- **A map needs no ROM.** A link to a game, or the list in the start window (`#maps`), shows its map from `index.json` with all names and notes. Every kind then has one even color, no bytes are written out at any zoom, and the page says that pixels, sounds, texts and bytes come from the visitor's own ROM. Opening the ROM goes on at the same place. A ROM that is open is not replaced by a link to another game without a click.
- **The map has the screen.** A click on a region shows a card with its name, kind and the first lines of its note. "More" opens the details over the map; "Keep open" puts them beside it, which is remembered in `localStorage` (`gaialabs-explore-details`). On an upright phone the card is a strip at the bottom, and the details are a sheet that a finger pulls up or down; the buttons do the same. The details begin with the note and end with the addresses. They are only made when they are open, as decoding takes time.
- **Songs** (`src/music/`) are played by the game's own sound program in the emulator of the sound chip from `@gaialabs/view` (`SoundChip`), which runs in the look worker. `player.ts` puts program, song and samples into it with the upload protocol of the game. It knows the four games by Quintet; the others need their own `Setup`. The sound is made while it plays and kept nowhere.
- **The search** (`src/search.ts`) looks in names and scenes at once and in the notes as soon as they are loaded, which starts with the third letter. When nothing has a word, it takes the closest one that occurs and says so.
- **The picture for shared links**, `preview.png`, is drawn at build time from the maps. Its address in `index.html` is the one that is not relative, because the sites that show it ask for that: change it when the page moves.
- **Pictures are decoded on demand.** The map says how to show a file (`view`, guide 10 of core). Codecs of one game are in its `types/` folder in gaia-games and are bundled to `dist/maps/<game>/code.js`.
- **Colors come from the scene scripts** of the ROM where the game has them. Where a palette is a guess, the page says so. A sheet of tiles is colored tile by tile: the metatiles and sprite frames of all scenes that load it say which palette row each tile has (`seasoned` in `@gaialabs/view`). `src/scene/commands.ts` knows which command of which game loads what.
- **The first look into a ROM** reads all its texts and scenes, which takes seconds. The result is kept in IndexedDB, on the device, in the store that all GaiaLabs tools share (`gaialabs-scans-v1`), under a key that begins with `explore`.
- **Links** are `#game/region/name`, or `#game/region/@offset` in hexadecimal. They hold no ROM data.
- **Addresses are relative**, so the same build works at any path.
- **Matched ROMs** are remembered by their SHA-1 in `localStorage`, under `gaialabs-verified-roms`, the list that the other GaiaLabs tools use.
- **The library is a page**, `#library`. A visitor who has opened a ROM before lands there; a first visit shows the start window, and a link to a game its map. It is a bookshelf, after the shelf in style guide 2 of the main site: the back of a book is the map of its ROM, one line for each 64 KiB, and a larger ROM is a thicker book. A click turns a book to its cover, and a click on the cover opens the ROM at that place. The pictures are in `maps/covers.json`, made at build time from the maps of gaia-games. The last region looked at is remembered for each ROM.
- **Your library** lists the verified ROMs that were opened, so that they open again without a search for the file, also from a link. The list is in IndexedDB, under `gaialabs-library`; `@gaialabs/library` keeps it, and every GaiaLabs tool on this address reads it. A page never learns the path of a file, so Chrome and Edge keep a file handle there, and elsewhere the visitor can choose to keep a copy (OPFS, folder `roms`). The SHA-1 is checked at every opening. A copy is never removed to make room for another: the page lists them, and the visitor decides. "Forget" also removes the SHA-1 from `gaialabs-verified-roms` and the kept texts and scenes.
- **One file dialog.** Chrome and Edge give a file handle through a dialog of their own. An app with a browser inside, such as VS Code, can show that dialog and then refuse the file, so the page uses it only where the browser names itself (`userAgentData`), and never opens a second dialog after one was seen.
- **A file field is always there**, also where Chrome's own dialog opens on a click: a program can put a file into it. A file that comes that way has no handle, so the page offers a copy, when the ROM opens and in the library.
- **The stage is plain Canvas 2D.** The spike measured no gain from WebGL for this view.

## The look

Colors, fonts, buttons, tags, windows and the map cursor come from `theme/`; when to use what is in the style guide of the main site, `/design/`. `src/style.css` holds the layout only. `test/theme.test.ts` checks that it has no colors of its own and that the kinds of data have the same colors as on the main site.

- The map, and what lies on it, is navy in every theme (`gl-deep`). The details follow the theme.
- The theme is chosen in the menu. Without a choice it follows the computer. The choice is a cookie with the name of the theme, which the GaiaLabs sites on the same address share.
- One gold button per view: the next step. The others are `quiet`.

## Rules

- No ROM, and nothing made from one, goes into this repository: no graphics, text, music, or screenshots of a game. Tests use made-up bytes.
- The page sends nothing of a ROM anywhere and never helps to find one.
- Text is shown in full: notes, and the texts in the visitor's own ROM. Do not shorten, summarize or hide any, unless the page cannot be used otherwise.
- What a region is called or means is corrected in gaia-games, not here.

## Made for people and for programs

An LLM must be able to explore the site through a browser connector, such as Claude in Chrome or Playwright, as well as a person can with a mouse. So for every change:

- What a canvas shows is also there as text, or as a control that gives it as text: the pixels and bytes of a tile, the numbers of a map, the values of a color.
- Every control is a real `button`, `select`, `input`, `summary` or link with a name of its own. Nothing works only by hovering, dragging or pointing at a pixel.
- A part that is still loading has `aria-busy="true"`, so that a program knows when to read on.
- Every region has a stable link, and links work when they are typed into the address bar.
- Test a change by role and name first, and look at a picture second. Real ROMs are for local tests only: never commit their screenshots.

## Publishing

Work goes to `dev`, and a merge to `main` publishes the page through [the workflow](.github/workflows/site.yml). Once, on GitHub: Settings, Pages, set the source to "GitHub Actions". The repository must be called `explore` to be served at `/explore/`. The workflow also looks every hour whether `main` of gaia-games has changed (`scripts/changed.ts`), and rebuilds the page with the new maps if so; start it by hand to have them at once. GitHub turns the schedule off after 60 days without activity in this repository; the Actions tab turns it on again.

### A new version

When visitors will notice what a merge to `main` brings:

1. Raise `version` in `package.json`.
2. Add a section for it at the top of [CHANGELOG.md](CHANGELOG.md), such as `## 0.3.0 (2026-12-30)`, with a line for each thing they notice. `npm run check` fails when the two versions differ.

The build writes `version.json` with the version and the commit. Once the live page has it, the main site lists the version on [What's new](https://gaialabsdev.github.io/news/) and in its feeds, within about an hour. A merge without a new version is no news.

## License

[GPL-3.0-or-later](LICENSE), like `@gaialabs/core`. The maps and notes come from gaia-games and keep their MIT license. Games belong to their rights holders; no ROMs are provided, and GaiaLabs is not affiliated with them.
