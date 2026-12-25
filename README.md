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

| Folder | What it holds |
|---|---|
| `src/` | The page: `rom.ts` reads a ROM, `region-index.ts` says what is where, `grid.ts` and `stage.ts` draw it, `panel.ts` and `outline.ts` describe it, `main.ts` connects them |
| `scripts/` | The build. `lib/make-index.ts` turns a game folder into a region index and notes, with `@gaialabs/core` |
| `spike/` | A test page, `/explore/spike/`, that compares two ways to draw 4 MiB and runs core in a worker |
| `test/` | Tests on made-up bytes and a made-up map |

## How it works

- **The map is made at build time.** `dist/maps/<game>/<region>/index.json` lists every block, part, file and label. The notes are in one file per 64 KiB of ROM and are fetched when a region is opened.
- **Links** are `#game/region/name`, or `#game/region/@offset` in hexadecimal. They hold no ROM data.
- **Addresses are relative**, so the same build works at any path.
- **Matched ROMs** are remembered by their SHA-1 in `localStorage`, under `gaialabs-verified-roms`, the list that the other GaiaLabs tools use.
- **The stage is plain Canvas 2D.** The spike measured no gain from WebGL for this view.

## Rules

- No ROM, and nothing made from one, goes into this repository: no graphics, text, music, or screenshots of a game. Tests use made-up bytes.
- The page sends nothing of a ROM anywhere and never helps to find one.
- Longer quotes in notes are left out by the build (`withoutQuotes` in `scripts/lib/notes.ts`), because they are lines of the game.
- What a region is called or means is corrected in gaia-games, not here.

## Publishing

Work goes to `dev`, and a merge to `main` publishes the page through [the workflow](.github/workflows/site.yml). Once, on GitHub: Settings, Pages, set the source to "GitHub Actions". The repository must be called `explore` to be served at `/explore/`. Start the workflow by hand after a merge to `main` in gaia-games, to take over the new maps.

## License

[GPL-3.0-or-later](LICENSE), like `@gaialabs/core`. The maps and notes come from gaia-games and keep their MIT license. Games belong to their rights holders; no ROMs are provided, and GaiaLabs is not affiliated with them.
