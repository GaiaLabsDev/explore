// "Look inside" in the details panel: the pixels, colors, maps, texts, sounds and bytes of a region.
// Whatever a canvas shows is also there as text or as a control with a name, for screen readers and for programs that read the page.
import { Board, cellOf, greys, paintNumbers, paintTiles, seasoned, tileRows, toFloats, waveform, type Colors, type Picture, type Seasoning, type TilePalette, type Token } from '@gaialabs/view';
import { hex, snesAddress } from '../address.ts';
import { KINDS } from '../kinds.ts';
import { esc, regionHref, sizeText, type View as MapView } from '../panel.ts';
import type { Region } from '../region-index.ts';
import { Song } from '../music/output.ts';
import type { Metatile, Scene } from '@gaialabs/core';
import { scenesWith } from './scenes.ts';
import type { Look } from './client.ts';
import type { Decoded, IndexedImageView, PaletteView, Scan, Source, SpritesView, Text, TilemapView, ViewSpec } from './types.ts';

const PICKS = 'gaialabs-explore-palettes', MAX_RAW = 0x20000, MAX_SCENES = 60, HEX_STEP = 1024;
const kindName = (r: Region) => KINDS[r.kind].id;
const AUDIO = ['music', 'sound', 'spc'], NO_TEXT = [...AUDIO, 'filler', 'mixed', 'gfx', 'sprite', 'tileset', 'tilemap', 'screen', 'palette', 'header'];
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
const option = (value: string, text: string, on = false) => `<option value="${esc(value)}"${on ? ' selected' : ''}>${esc(text)}</option>`;
const field = (label: string, control: string) => `<label class="field">${label} ${control}</label>`;
const select = (name: string, options: string) => `<select data-look="${name}">${options}</select>`;

/** The view that the map gives a region, if any */
export function specOf({ index: { file }, match }: MapView, region: Region): ViewSpec | undefined {
    if (region.level !== 'file') return;
    return (Object.hasOwn(file.fileViews, region.name) ? file.fileViews[region.name] : file.views[region.type]) || undefined;
}

export class LookSection {
    readonly element = document.createElement('section');
    readonly region: Region;
    readonly #map: MapView; readonly #look: Look; readonly #rom: Uint8Array;
    readonly #spec?: ViewSpec;
    #raw = false; #zoom = 3; #decoded?: Decoded; #choice = ''; #row = 'auto'; #scale = 1; #hexShown = 0; #turn = 0;
    #scenes: Scene[] = []; #metatile?: Metatile; #board?: Board; #seasonings: Seasoning[] = []; readonly #files = new Map<number, Decoded>(); #audio?: { context: AudioContext; node: AudioBufferSourceNode }; #song?: Song; #clock?: ReturnType<typeof setInterval>;

    constructor(map: MapView, region: Region, look: Look, rom: Uint8Array) {
        this.#map = map; this.region = region; this.#look = look; this.#rom = rom; this.#spec = specOf(map, region);
        const el = this.element; el.className = 'look'; el.setAttribute('aria-label', `Inside ${region.name}`);
        const id = kindName(region), mapped = !!map.match, tiles = !this.#spec && id !== 'filler' && id !== 'header' && region.level !== 'label';
        el.innerHTML = `<div data-part="view"></div><div data-part="sound"></div><div data-part="texts"></div>
${tiles ? `<p data-part="offer"><button type="button" class="gl-button quiet small" data-look="raw">Show the bytes as tiles</button></p>` : ''}
<details data-part="bytes"><summary>Bytes</summary><p class="fine">As they are in the ROM${region.type && map.index.file.packed.includes(region.type) ? ', still packed' : ''}. Each line starts with its SNES address.</p><pre tabindex="0" aria-label="Bytes of ${esc(region.name)}"></pre><button type="button" class="gl-button quiet small" data-look="more">Show more bytes</button></details>`;
        el.addEventListener('change', e => this.#change(e.target as HTMLInputElement | HTMLSelectElement));
        el.addEventListener('input', e => { const t = e.target as HTMLInputElement; if (t.dataset.look === 'tile' || t.dataset.look === 'cell') this.#inspect(Number(t.value)); });
        el.addEventListener('click', e => this.#click(e));
        this.#part('bytes').addEventListener('toggle', () => { if (!this.#hexShown) this.#moreBytes(); });
        if (this.#spec) this.#show(this.#spec);
        if (mapped && id === 'music' && region.level === 'file') this.#music();
        else if (mapped && AUDIO.includes(id)) this.#sound();
        if (mapped && !NO_TEXT.includes(id)) this.#texts();
    }
    /** Stops what still runs when another region is shown */
    close() { this.#turn++; this.#stop(); this.#endSong(); }

    #part(name: string) { return this.element.querySelector<HTMLElement>(`[data-part=${name}]`)!; }
    #busy(part: HTMLElement, text: string) { part.setAttribute('aria-busy', 'true'); part.innerHTML = `<p class="fine">${text}</p>`; }
    #ready(part: HTMLElement, html: string) { part.removeAttribute('aria-busy'); part.innerHTML = html; }
    get #source(): Source { const r = this.region; return r.level === 'file' && this.#map.match ? { file: r.name } : { ranges: r.ranges }; }
    #fileAt(offset: number): Region | undefined { const r = this.#map.index.at(offset, false); return r?.level === 'file' && r.start === offset ? r : undefined; }
    #link(r: Region) { return `<a href="${regionHref(this.#map, r)}">${esc(r.name)}</a>`; }

    // ---- Pixels, colors and maps ----
    async #show(spec: ViewSpec) {
        const own = ++this.#turn, part = this.#part('view');
        this.#busy(part, 'Decoding');
        try {
            let source = this.#source;
            if (this.#raw && 'ranges' in source) source = { ranges: clip(source.ranges, MAX_RAW) };
            const decoded = await this.#look.decode(source, spec === this.#spec ? undefined : spec);
            if (own !== this.#turn) return;
            this.#decoded = decoded;
            const { view } = decoded;
            if (view.format === 'palette') return this.#ready(part, `<h3>Colors</h3>${paletteList(view)}`);
            if (view.format === 'sample') return this.#ready(part, '');
            if (view.format === 'sprites') return await this.#showSprites(view, own);
            this.#ready(part, this.#frame(view));
            this.#paint();   // at once in grey, or with the palette of the same place
            this.#inspect(0);
            if (!this.#map.match || this.#raw && this.region.level !== 'file') return;
            const { scenes, metatile } = await this.#look.scan();
            if (own !== this.#turn || this.#scenes.length) return;
            this.#metatile = metatile;
            this.#scenes = scenesWith(scenes, this.region.start);
            if (!this.#scenes.length) return;
            // A scene table says nothing about the rows of text and other tiles with few colors: they stay readable in grey
            if (!this.#picked() && (view.format === 'tilemap' || view.bpp === 4)) this.#choice = view.format === 'tilemap' ? 'scene:0' : 'all';
            await this.#setBoard();
            if (own !== this.#turn) return;
            // No scene names a tile of this sheet: the colors of one scene are the best there is
            if (this.#choice === 'all' && !this.#seasonings.length) { this.#choice = 'scene:0'; await this.#setBoard(); if (own !== this.#turn) return; }
            this.#paint();
            this.#inspect(this.#at);
        } catch (e) { if (own === this.#turn) this.#ready(part, `<p class="fine">This could not be decoded: ${esc((e as Error).message)}</p>`); }
    }
    /** The figures that a file of sprite frames makes. It has no pixels of its own: they come from a scene that loads it */
    async #showSprites(view: SpritesView, own: number) {
        const part = this.#part('view'), what = `${plural(view.drawings.length, 'figure')} in ${plural(view.animations.length, 'animation')}`;
        this.#busy(part, `${what}. Looking for a scene that shows them`);
        this.#scenes = scenesWith((await this.#look.scan()).scenes, this.region.start);
        if (own !== this.#turn) return;
        if (!this.#scenes.length) return this.#ready(part, `<h3>Figures</h3><p class="fine">${what}. The map does not say which tiles and colors belong to them.</p>`);
        // Some sprite setups load no tiles or colors, as another one did it before them
        this.#choice = `scene:${Math.max(0, this.#scenes.findIndex(s => ['tiles', 'palette'].every(kind => s.loads.some(l => l.kind === kind))))}`; this.#zoom = 2;
        this.#ready(part, `<h3>Figures</h3><p class="fine" data-out="about"></p><div class="fields">${field('Colors', select('colors', this.#scenes.map((s, i) => option(`scene:${i}`, s.name, this.#choice === `scene:${i}`)).join('')))}${field('Size', select('zoom', [1, 2, 3, 4].map(z => option(String(z), `${z}×`, z === this.#zoom)).join('')))}</div>
<div class="sheet" tabindex="0" role="group" aria-label="Picture, scrolls when it is large"><canvas role="img"></canvas><i hidden></i></div>`);
        await this.#setBoard();
        if (own === this.#turn) this.#paintSprites(view);
    }
    #paintSprites(view: SpritesView) {
        const board = this.#board, canvas = this.element.querySelector('canvas');
        if (!board || !canvas) return;
        const { picture } = board.paintDrawings(this.region.start, view), gaps = board.missing.size, pieces = view.drawings.reduce((n, d) => n + d.pieces.length, 0);
        const what = `${plural(view.drawings.length, 'figure')} in ${plural(view.animations.length, 'animation')}`, text = `${what}, made of ${plural(pieces, 'piece')} of 8 × 8 or 16 × 16 pixels, with the tiles and colors of this scene.`;
        const empty = picture.data.every((v, i) => i % 4 !== 3 || !v);
        this.element.querySelector('[data-out=about]')!.textContent = empty ? `${what}. This scene loads no tiles for them, so there is nothing to show.` : text + (gaps ? ` ${plural(gaps, 'tile')} that they use ${gaps === 1 ? 'is' : 'are'} not loaded by it and ${gaps === 1 ? 'stays' : 'stay'} empty.` : '');
        canvas.parentElement!.hidden = empty;
        this.#draw(canvas, picture);
        canvas.setAttribute('aria-label', `${this.region.name} as a picture: ${text}`);
        this.#zoomTo(canvas, this.#zoom);
    }
    #draw(canvas: HTMLCanvasElement, picture: Picture) {
        canvas.width = picture.width; canvas.height = picture.height;
        canvas.getContext('2d')!.putImageData(new ImageData(picture.data, picture.width, picture.height), 0, 0);
    }
    #zoomTo(canvas: HTMLCanvasElement, zoom: number) { canvas.style.width = `${canvas.width * this.#scale * zoom}px`; }
    #frame(view: IndexedImageView | TilemapView): string {
        const image = view.format === 'indexed-image', what = image ? 'Tiles' : this.#isBlocks() ? 'Metatiles' : 'Map';
        const zooms = [1, 2, 3, 4, 8].map(z => option(String(z), `${z}×`, z === this.#zoom)).join('');
        if (image && !this.#choice) this.#choice = this.#picked() ?? this.#near() ?? 'grey';
        return `<h3>${what}</h3><p class="fine" data-out="about"></p>
<div class="fields">${image ? field('Bits per pixel', select('bpp', [2, 3, 4, 8].map(b => option(String(b), String(b), view.bpp === b && this.#planar())).join('') + option('m7', '8, Mode 7', !this.#planar()))) : ''}${field('Colors', select('colors', ''))}<span data-out="row"></span>${field('Size', select('zoom', zooms))}</div>
<div class="sheet" tabindex="0" role="group" aria-label="Picture, scrolls when it is large"><canvas role="img"></canvas><i hidden></i></div>
<div class="one"><p>${field(image ? 'Tile' : 'Cell', `<input type="number" min="0" max="${(image ? view.tile.count : view.count) - 1}" value="0" data-look="${image ? 'tile' : 'cell'}">`)}<span class="fine">or point at the picture and click</span></p><div data-out="one" aria-live="off"></div></div>
${image ? '' : `<details data-numbers><summary>All ${plural(view.count, 'cell')} as numbers</summary><pre tabindex="0"></pre></details>`}`;
    }
    #planar() { const c = this.#decoded?.spec.codec; return c === 'snes-planar'; }
    /** A tile map whose cells are the tiles of 16 x 16 pixel blocks */
    #isBlocks() { const { spec } = this.#decoded!; return spec.codec === 'metatiles' || JSON.stringify(spec.block) === '[2,2]'; }

    // The palette that User picked for this region is remembered
    get #key() { return `${this.#map.info.sha1}/${this.region.start}`; }
    #picked(): string | undefined { try { const v = JSON.parse(localStorage.getItem(PICKS) ?? '{}')[this.#key]; return typeof v === 'string' && (v === 'grey' || this.#map.index.named(v.slice(4))) ? v : undefined; } catch { return undefined; } }
    #remember() {
        try { const all = JSON.parse(localStorage.getItem(PICKS) ?? '{}'); delete all[this.#key]; if (!this.#choice.startsWith('scene:') && this.#choice !== 'all') all[this.#key] = this.#choice; localStorage.setItem(PICKS, JSON.stringify(all)); } catch { /* no storage: the choice lasts until the page closes */ }
    }
    #palettes(): Region[] { return this.#map.index.regions.filter(r => specOf(this.#map, r)?.codec === 'bgr555'); }
    #near(): string | undefined { const { group, scene } = this.region, p = this.#palettes().find(p => p.group === group && p.scene === scene && !!(scene || group)); return p && `pal:${p.name}`; }

    async #setBoard() {
        this.#board = undefined; this.#seasonings = [];
        const view = this.#decoded?.view, own = this.#turn;
        if (this.#choice === 'all' && view?.format === 'indexed-image') {
            const known = new Set<number>(), found: Seasoning[] = [];
            for (const scene of this.#scenes.slice(0, MAX_SCENES)) {
                const s = (await this.#boardOf(scene, false)).seasoning(this.region.start);
                if (own !== this.#turn || this.#choice !== 'all') return;
                const before = known.size;
                s.rows.forEach((row, tile) => { if (row !== undefined) known.add(tile); });
                if (known.size > before) found.push(s);
                if (known.size >= view.tile.count) break;
            }
            this.#seasonings = found;
            return;
        }
        const choice = this.#choice, scene = this.#scenes[Number(choice.slice(6))];
        if (!choice.startsWith('scene:') || !scene) return;
        const board = await this.#boardOf(scene, true);
        if (choice === this.#choice) this.#board = board;
    }
    async #boardOf(scene: Scene, maps: boolean): Promise<Board> {
        const files = new Set(scene.loads.filter(l => maps || l.kind !== 'map').map(l => l.file));
        await Promise.all([...files].map(async at => { const file = this.#files.has(at) ? undefined : this.#fileAt(at); if (file && specOf(this.#map, file)) await this.#look.decode({ file: file.name }).then(d => this.#files.set(at, d), () => { /* the scene is shown without it */ }); }));
        return new Board(scene, this.#files, this.#metatile);
    }
    async #paint() {
        const view = this.#decoded?.view, own = this.#turn;
        if (view?.format === 'sprites') return this.#paintSprites(view);
        if (!view || view.format === 'palette' || view.format === 'sample') return;
        if (view.format === 'indexed-image' && !view.tile.count) { this.#ready(this.#part('view'), '<p class="fine">The map says that this file is packed, but nothing comes out when it is unpacked. The bytes are below.</p>'); return; }
        const image = view.format === 'indexed-image', colors = this.element.querySelector<HTMLSelectElement>('[data-look=colors]')!, near = this.#near();
        const palettes = image ? this.#palettes() : [], group = (label: string, options: string) => options && `<optgroup label="${label}">${options}</optgroup>`;
        colors.innerHTML = group('As the game loads it', (image && view.bpp === 4 && this.#scenes.length ? option('all', 'Each tile as the game uses it', this.#choice === 'all') : '') + this.#scenes.map((s, i) => option(`scene:${i}`, s.name, this.#choice === `scene:${i}`)).join(''))
            + (image ? option('grey', 'Grey', this.#choice === 'grey') : option('numbers', 'One color for each number', !this.#choice.startsWith('scene:')))
            + group('Palettes of the same place', palettes.filter(p => `pal:${p.name}` === near || p.group === this.region.group && p.scene === this.region.scene).map(p => option(`pal:${p.name}`, p.name, this.#choice === `pal:${p.name}`)).join(''))
            + group('Other palettes', palettes.filter(p => p.group !== this.region.group || p.scene !== this.region.scene).map(p => option(`pal:${p.name}`, p.name, this.#choice === `pal:${p.name}`)).join(''));
        let picture: Picture, how: string;
        if (image) {
            let from: Colors = greys(view.bpp), row: TilePalette = () => 0, rows = 0;
            const size = 1 << view.bpp;
            how = this.#choice === 'grey' ? 'Shown in grey: the map does not say which palette belongs to these tiles, so pick one.' : '';
            const across = view.width / view.tile.width, count = view.tile.count, share = (known: number) => known === count ? 'All tiles have the palette' : `${known.toLocaleString('en')} of ${plural(count, 'tile')} have the palette`, rest = (known: number) => known === count ? '' : ' The others have that of the nearest one, which is a guess.';
            const all = this.#choice === 'all' ? seasoned(this.#seasonings, across, count) : undefined;
            if (all) {
                row = all.palette;
                how = `${share(all.known)} that ${this.#seasonings.length === 1 ? 'the game gives them' : `the game gives them in ${this.#seasonings.length} scenes`}.${rest(all.known)}`;
            } else if (this.#choice === 'all') how = 'No scene of the map says how the game colors these tiles.';
            else if (this.#board && this.#choice.startsWith('scene:')) {
                const board = this.#board, known = view.bpp === 4 ? seasoned([board.seasoning(this.region.start)], across, count) : undefined, first = board.filled.findIndex(Boolean);
                from = { rgb: board.rgb }; rows = Math.max(1, 256 / size);
                const guess = (view.bpp === 4 ? Math.max(0, board.isAside(this.region.start) && board.filled.findIndex((f, i) => !!f && i >= 128) >> 4 || first >> 4) : 0);
                row = this.#row !== 'auto' ? () => Number(this.#row) : known ? known.palette : () => guess;
                how = first < 0 ? 'This scene loads no palette by itself.' : this.#row !== 'auto' ? 'With the colors of this scene.' : known ? `With the colors of this scene. ${share(known.known)} row that its ${board.isAside(this.region.start) ? 'sprites' : 'metatiles'} give them.${rest(known.known)}` : 'With the colors of this scene. Its table does not say which palette row these tiles use, so the row is a guess.';
                if (first < 0) from = greys(view.bpp), row = () => 0, rows = 0;
            } else if (this.#choice.startsWith('pal:')) {
                const palette = await this.#look.decode({ file: this.#choice.slice(4) }).catch(() => undefined);
                if (own !== this.#turn) return;
                if (palette?.view.format === 'palette') {
                    from = { rgb: palette.view.rgb }; rows = Math.ceil(palette.view.colors.length / size);
                    row = () => this.#row === 'auto' ? 0 : Math.min(rows - 1, Number(this.#row));
                    how = this.#choice === near && !this.#picked() ? 'With a palette of the same place in the map. That is a guess: pick another if it looks wrong.' : 'With the palette you picked.';
                }
            }
            this.element.querySelector('[data-out=row]')!.innerHTML = rows > 1 ? field('Palette row', select('row', option('auto', 'Automatic', this.#row === 'auto') + Array.from({ length: rows }, (_, i) => option(String(i), String(i), this.#row === String(i))).join(''))) : '';
            picture = paintTiles(view, from, row); this.#scale = 1;
        } else if (this.#board && this.#choice.startsWith('scene:')) {
            const load = this.#scenes[Number(this.#choice.slice(6))].loads.find(l => l.file === this.region.start), missing = !this.#board.tiles.length ? 'tiles' : !this.#board.filled.some(Boolean) ? 'palette' : load?.kind === 'map' && !this.#board.blocks.size ? 'metatiles' : '';
            const room = load?.kind === 'map';
            picture = missing ? paintNumbers(view, room ? 4 : 8) : room ? this.#board.paintMap(view, load.layers) : this.#board.paintBlocks(view, load?.layers ?? 1);
            this.#scale = missing && room ? 4 : 1;
            how = missing ? `This scene loads no ${missing}; it keeps those of the scene before it. Each number has a color of its own.` : room ? `One layer of the room, with the tiles and colors of this scene.` : 'With the tiles and colors of this scene.';
            const gaps = this.#board.missing.size;
            if (!missing && gaps) how += gaps === 1 ? ' One tile that it uses is not loaded by the script of the scene and stays empty.' : ` ${gaps} tiles that it uses are not loaded by the script of the scene and stay empty.`;
        } else { picture = paintNumbers(view, view.cell.width / 4 * 2); this.#scale = 1; how = 'Each number has a color of its own, because the map does not say which tiles belong to it.'; }
        const canvas = this.element.querySelector('canvas')!;
        this.#draw(canvas, picture);
        this.#cell = image ? { w: view.tile.width, h: view.tile.height } : { w: picture.width / view.width, h: picture.height / view.height };
        const { spec, bytes, packed } = this.#decoded!, count = image ? view.tile.count : view.count, size = image ? `${plural(count, 'tile')} of 8 × 8 pixels, ${this.#planar() ? `${view.bpp} bits per pixel in planes` : 'a byte per pixel (Mode 7)'}` : `${view.width} × ${view.height} cells of ${view.cell.width} × ${view.cell.height} pixels`;
        const clipped = this.#raw && this.region.size > MAX_RAW ? ` Only the first ${sizeText(MAX_RAW)} are shown.` : '';
        this.element.querySelector('[data-out=about]')!.textContent = `${size}. ${packed ? `${sizeText(bytes.length)} once unpacked, from ${sizeText(this.region.size)} in the ROM. ` : ''}${this.#raw ? 'The map does not say that these bytes are tiles. ' : ''}${how}${clipped}`;
        canvas.setAttribute('aria-label', `${this.region.name} as a picture: ${size}, colors: ${colors.selectedOptions[0]?.text ?? ''}, codec ${spec.codec}`);
        this.#resize();
    }
    #cell = { w: 8, h: 8 }; #at = 0;
    #across() { const v = this.#decoded!.view; return v.format === 'indexed-image' ? v.width / v.tile.width : v.format === 'tilemap' ? v.width : 1; }
    #resize() {
        const canvas = this.element.querySelector('canvas')!;
        this.#zoomTo(canvas, this.#zoom * (this.#decoded!.view.format === 'tilemap' && this.#cell.w >= 16 ? .5 : 1));
        if (this.#decoded!.view.format === 'sprites') return;
        this.#mark();
    }
    #mark() {
        const mark = this.element.querySelector<HTMLElement>('.sheet i')!, canvas = this.element.querySelector('canvas')!, k = parseFloat(canvas.style.width) / canvas.width, n = this.#across();
        mark.hidden = false;
        Object.assign(mark.style, { left: `${this.#at % n * this.#cell.w * k}px`, top: `${Math.floor(this.#at / n) * this.#cell.h * k}px`, width: `${this.#cell.w * k}px`, height: `${this.#cell.h * k}px` });
    }
    /** What one tile or cell is made of, as text */
    #inspect(n: number) {
        const decoded = this.#decoded, view = decoded?.view, out = this.element.querySelector('[data-out=one]');
        if (!view || !out || view.format !== 'indexed-image' && view.format !== 'tilemap') return;
        const count = view.format === 'indexed-image' ? view.tile.count : view.count;
        if (!Number.isInteger(n) || n < 0 || n >= count) { out.textContent = `There are ${count}, from 0 to ${count - 1}.`; return; }
        this.#at = n;
        const place = (at: number) => decoded.packed ? `byte $${hex(at, 4)} of the unpacked data` : this.region.ranges.length === 1 ? snesAddress(this.region.start + at, this.#map.layout, this.#map.fast) : `byte $${hex(at, 4)} of the region`;
        if (view.format === 'indexed-image') {
            const { at, size, rows } = tileRows(view, decoded.bytes, n, this.#planar());
            out.innerHTML = `<p>Tile ${n} ($${hex(n, 2)}), ${size} bytes at ${place(at)}</p><div class="scroll"><table><caption class="fine">Each pixel is the number of a color in its palette row${rows[0].planes.length ? '. Bit 0 of that number comes from plane 0, bit 1 from plane 1, and so on' : ''}.</caption><tr><th scope="col">Pixels</th>${rows[0].planes.map((_, p) => `<th scope="col">Plane ${p}</th>`).join('')}</tr>${rows.map(r => `<tr><td><code>${r.pixels.map(p => hex(p, view.bpp > 4 ? 2 : 1)).join(' ')}</code></td>${r.planes.map(b => `<td><code>${hex(b, 2)}</code></td>`).join('')}</tr>`).join('')}</table></div>`;
        } else {
            const c = cellOf(view, n), split = this.#isBlocks() && this.#scenes.length > 0 ? this.#metatile : undefined, tile = split ? c.tile & split.tile : c.tile, marks = (split?.marks ?? []).filter(m => c.tile & m.mask).map(m => m.name), extra = [view.palettes && `palette row ${c.palette}`, view.flags && c.flags & 1 && 'flipped sideways', view.flags && c.flags & 2 && 'upside down', view.flags && c.flags & 4 && 'in front', ...marks].filter(Boolean);
            const block = this.#isBlocks() ? `, part of metatile $${hex((Math.floor(n / view.width / 2) * view.width + (n % view.width & ~1)) / 2, 2)}` : '';
            out.innerHTML = `<p>Column ${n % view.width}, row ${Math.floor(n / view.width)}${block}: ${view.cell.width > 8 ? 'metatile' : 'tile'} $${hex(tile, 2)}${extra.length ? `, ${extra.join(', ')}` : ''}</p>`;
        }
        this.#mark();
    }

    // ---- Texts ----
    async #texts() {
        const part = this.#part('texts'), own = this.region;
        const wait = setTimeout(() => this.#busy(part, 'Reading the texts of this ROM. This happens once and takes some seconds.'), 150);
        try {
            const texts = inRanges((await this.#look.scan()).texts, own.ranges);
            clearTimeout(wait);
            this.#ready(part, texts.length ? `<h3>${plural(texts.length, 'text')}</h3><ol class="texts">${texts.map(t => `<li><a href="#${this.#map.index.file.game}/${this.#map.index.file.region}/@${hex(t.at, 6)}">${snesAddress(t.at, this.#map.layout, this.#map.fast)}</a><p>${tokensHtml(t.tokens) || '<i>Empty</i>'}</p></li>`).join('')}</ol>` : '');
        } catch (e) { clearTimeout(wait); this.#ready(part, `<p class="fine">The texts could not be read: ${esc((e as Error).message)}</p>`); }
    }

    // ---- Songs ----
    async #music() {
        const part = this.#part('sound'), own = this.#turn;
        if (!await this.#look.playable().catch(() => false) || own !== this.#turn) return;
        this.#ready(part, `<h3>Listen</h3><p class="fine">The sound program of the game plays this from your ROM, as the console does. A song that repeats in the game repeats here too.</p>
<div class="fields"><button type="button" class="gl-button sea small" data-look="song">Play</button><button type="button" class="gl-button quiet small" data-look="again" hidden>From the start</button><span data-out="time" hidden></span></div><p class="fine" data-out="song" role="status"></p>`);
    }
    #songState() {
        const part = this.#part('sound'), song = this.#song, time = part.querySelector<HTMLElement>('[data-out=time]')!, s = Math.floor(song?.time ?? 0);
        part.querySelector('[data-look=song]')!.textContent = song?.playing ? 'Pause' : 'Play';
        part.querySelector<HTMLElement>('[data-look=again]')!.hidden = time.hidden = !song;
        time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
        if (song && s >= 3) part.querySelector('[data-out=song]')!.textContent = song.notes ? '' : 'No note has started so far. Some entries are there to stop the music.';
    }
    async #playSong(again: boolean) {
        if (again) this.#endSong();
        if (this.#song) await (this.#song.playing ? this.#song.pause() : this.#song.resume());
        else {
            this.#song = new Song((from, seconds) => this.#look.music(this.region.name, from, seconds), e => { this.#endSong(); this.#songState(); this.#part('sound').querySelector('[data-out=song]')!.textContent = `This song could not be played: ${e.message}`; });
            this.#part('sound').querySelector('[data-out=song]')!.textContent = '';
            await this.#song.resume();
            this.#clock = setInterval(() => this.#songState(), 250);
        }
        if (this.#song) this.#songState();
    }
    #endSong() { clearInterval(this.#clock); this.#song?.close(); this.#song = undefined; }

    // ---- Sounds ----
    async #sound() {
        const part = this.#part('sound');
        const sound = await this.#look.sound(this.#source).catch(() => undefined);
        if (!sound) return;
        const { pcm, blocks } = sound, rates = [32000, 16000, 11025, 8000], seconds = (rate: number) => (pcm.length / rate).toFixed(2);
        this.#ready(part, `<h3>Sound</h3><p class="fine">A BRR sample: ${plural(blocks, 'block')} of 9 bytes, ${plural(pcm.length, 'sample')}. The ROM does not store a pitch with it: each song or effect chooses one.</p>
<canvas class="wave" width="720" height="120" role="img" aria-label="Waveform of ${esc(this.region.name)}"></canvas>
<div class="fields"><button type="button" class="gl-button sea small" data-look="play">Play</button>${field('Speed', select('rate', rates.map(r => option(String(r), `${r.toLocaleString('en')} Hz, ${seconds(r)} s`, r === 16000)).join('')))}</div>`);
        const g = part.querySelector('canvas')!.getContext('2d')!;
        g.fillStyle = getComputedStyle(this.element).getPropertyValue('--gl-link') || '#0a86dd';
        waveform(pcm, 720).forEach(({ low, high }, x) => g.fillRect(x, 60 - high * 60, 1, Math.max(1, (high - low) * 60)));
    }
    #stop() { try { this.#audio?.node.stop(); this.#audio?.context.close(); } catch { /* it has ended */ } this.#audio = undefined; }
    async #play(button: HTMLButtonElement) {
        if (this.#audio) return this.#stop();
        const sound = await this.#look.sound(this.#source);
        if (!sound) return;
        const context = new AudioContext(), rate = Number(this.element.querySelector<HTMLSelectElement>('[data-look=rate]')!.value), buffer = context.createBuffer(1, sound.pcm.length, rate), node = context.createBufferSource();
        buffer.copyToChannel(toFloats(sound.pcm), 0);
        node.buffer = buffer; node.connect(context.destination);
        node.onended = () => { button.textContent = 'Play'; if (this.#audio?.node === node) this.#stop(); };
        this.#audio = { context, node }; button.textContent = 'Stop'; node.start();
    }

    // ---- Bytes ----
    #moreBytes() {
        const { ranges, size } = this.region, pre = this.#part('bytes').querySelector('pre')!, lines: string[] = [];
        let skip = this.#hexShown;
        const end = Math.min(size, this.#hexShown + HEX_STEP);
        for (const [a, b] of ranges) {
            if (skip >= b - a) { skip -= b - a; continue; }
            for (let at = a + skip; at < b && this.#hexShown < end; at += 16) { const to = Math.min(b, at + 16, at + end - this.#hexShown); lines.push(`${snesAddress(at, this.#map.layout, this.#map.fast)}  ${Array.from(this.#rom.subarray(at, to), v => hex(v, 2)).join(' ')}`); this.#hexShown += to - at; }
            skip = 0;
        }
        pre.textContent += (pre.textContent ? '\n' : '') + lines.join('\n');
        this.#part('bytes').querySelector('button')!.hidden = this.#hexShown >= size;
    }

    // ---- Controls ----
    async #change(t: HTMLInputElement | HTMLSelectElement) {
        const own = this.#turn;
        if (t.dataset.look === 'bpp') { this.#row = 'auto'; await this.#show(t.value === 'm7' ? { codec: 'mode7-tiles' } : { codec: 'snes-planar', bpp: Number(t.value), ...this.#spec?.skip ? { skip: this.#spec.skip } : {} }); this.element.querySelector<HTMLElement>('[data-look=bpp]')?.focus(); }
        if (t.dataset.look === 'zoom') { this.#zoom = Number(t.value); this.#resize(); }
        if (t.dataset.look === 'row') { this.#row = t.value; await this.#paint(); this.element.querySelector<HTMLElement>('[data-look=row]')?.focus(); }
        if (t.dataset.look === 'colors') { this.#choice = t.value; this.#row = 'auto'; if (this.#decoded?.view.format === 'indexed-image') this.#remember(); await this.#setBoard(); if (own === this.#turn) await this.#paint(); }
    }
    #click(e: Event) {
        const t = e.target as HTMLElement, button = t.closest('button'), view = this.#decoded?.view;
        if (button?.dataset.look === 'raw') { this.#raw = true; this.#part('offer').hidden = true; this.#show({ codec: 'snes-planar', bpp: 4 }); }
        if (button?.dataset.look === 'more') this.#moreBytes();
        if (button?.dataset.look === 'play') this.#play(button);
        if (button?.dataset.look === 'song' || button?.dataset.look === 'again') this.#playSong(button.dataset.look === 'again');
        if (t instanceof HTMLCanvasElement && t.closest('.sheet') && (view?.format === 'indexed-image' || view?.format === 'tilemap')) {
            const box = t.getBoundingClientRect(), m = e as MouseEvent, x = Math.floor((m.clientX - box.left) / box.width * t.width / this.#cell.w), y = Math.floor((m.clientY - box.top) / box.height * t.height / this.#cell.h), n = y * this.#across() + x;
            const input = this.element.querySelector<HTMLInputElement>('[data-look=tile],[data-look=cell]')!;
            if (n <= Number(input.max)) { input.value = String(n); this.#inspect(n); }
        }
        const numbers = t.closest('summary')?.parentElement;
        if (numbers?.matches('[data-numbers]') && view?.format === 'tilemap') { const pre = numbers.querySelector('pre')!; if (!pre.textContent) { const wide = Math.max(2, Math.max(...view.tiles).toString(16).length); pre.textContent = Array.from({ length: view.height }, (_, y) => Array.from(view.tiles.subarray(y * view.width, Math.min(view.count, (y + 1) * view.width)), n => hex(n, wide)).join(' ')).join('\n'); } }
    }
}

/** The first bytes of a list of ranges */
export function clip(ranges: [number, number][], max: number): [number, number][] {
    const out: [number, number][] = [];
    for (const [a, b] of ranges) { if (max <= 0) break; out.push([a, Math.min(b, a + max)]); max -= b - a; }
    return out;
}
export const inRanges = (texts: Scan['texts'], ranges: [number, number][]): Text[] => texts.filter(t => ranges.some(([a, b]) => t.at >= a && t.at < b));
export const tokensHtml = (tokens: Token[]) => tokens.map(t => typeof t === 'string' ? esc(t) : 'line' in t ? '<br>' : `<span class="code">${esc(t.code)}</span>`).join('');
function paletteList({ colors, rgb }: PaletteView): string {
    const css = (i: number) => `#${[0, 1, 2].map(k => hex(rgb[i * 3 + k], 2)).join('')}`;
    return `<p class="fine">${plural(colors.length, 'color')}, ${Math.ceil(colors.length / 16)} rows of 16. The number after $ is the color as the SNES stores it.</p><ol class="colors" start="0">${Array.from(colors, (c, i) => `<li><i style="background:${css(i)}"></i><span>${i}</span> <code>${css(i)}</code> <code>$${hex(c, 4)}</code></li>`).join('')}</ol>`;
}
