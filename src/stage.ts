// Draws the ROM as a grid of banks, and turns pointers, wheel and keys into moves of the camera.
// Plain Canvas 2D: the spike (spike/) showed no gain from WebGL for this view.
import { bankSize, hex, snesBank, type Layout } from './address.ts';
import { Grid, HEAD, ROW, type Rect } from './grid.ts';
import { KINDS } from './kinds.ts';
import { indexBefore, type Region, type RegionIndex } from './region-index.ts';

export type Layer = 'kind' | 'variety';
export interface Scene { rom: Uint8Array; variety: Uint8Array; layout: Layout; fast: boolean; index?: RegionIndex; /** Only a map: the bytes are not known, so none are written out */ bare?: boolean }
interface Events {
    hover(offset: number | undefined, x: number, y: number): void;
    select(offset: number | undefined): void;
    zoomTo(offset: number): void;
    moved(): void;
}
/** Scales from which single bytes are written out, and from which a name fits above the digits */
export const HEX = 24;
const NAMES_OVER_HEX = 40;
const MAX_SCALE = 48, BACK = '#07294a', INK = '#050f1c', LIGHT = '#eaf3fb', GOLD = '#ffc61a';   // navy, scrim, ink and gold of the theme. The map is navy in every theme
/** The fonts of the theme: --gl-copy for names, --gl-label for bank numbers, --gl-code for bytes */
const FONT = '"Atkinson Hyperlegible Next","Segoe UI",system-ui,sans-serif', LABEL = '"GaiaLabs Cut Mono",ui-monospace,Consolas,monospace', MONO = 'Consolas,"GaiaLabs Code",ui-monospace,monospace';
const TAG = 'rgba(5,15,28,.85)';
/** Colors of the other layer, from blank to random bytes */
export const VARIETY = [{ name: 'Blank', color: '#1c4d7c' }, { name: 'Repeating', color: '#17a77b' }, { name: 'Mixed', color: '#0a86dd' }, { name: 'Dense, often packed data or sound', color: '#ffc61a' }];
const rgb = (color: string) => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
const SHADES = VARIETY.map(v => rgb(v.color));
/** Whether white digits are easier to read than dark ones on a color of ImageData */
const isDark = (color: number) => { const [r, g, b] = [0, 8, 16].map(s => ((color >> s & 255) / 255) ** 2.2); return .2126 * r + .7152 * g + .0722 * b < .19; };
const pack = (r: number, g: number, b: number) => (0xFF000000 | b << 16 | g << 8 | r) >>> 0;

/** Second signal beside the color: 1 where the pattern of a kind is darker */
function inPattern(kind: number, x: number, y: number): boolean {
    switch (KINDS[kind].id) {
        case 'data': return x % 8 < 2;
        case 'text': return y % 6 < 2;
        case 'script': return y % 6 < 2 && x % 12 < 8;
        case 'gfx': return ((x >> 3) + (y >> 3)) % 2 === 0;
        case 'sprite': return ((x >> 2) + (y >> 2)) % 2 === 0;
        case 'tileset': return x % 16 < 2 || y % 16 < 2;
        case 'tilemap': return (x + y) % 10 < 3;
        case 'screen': return (x + y) % 20 < 3;
        case 'palette': return x % 8 < 2 || y % 8 < 2;
        case 'music': return x % 16 < 6 && y % 8 < 3;
        case 'sound': return x % 8 < 3 && y % 8 < 3;
        case 'spc': return x % 16 < 2;
        case 'other': return (x - y & 7) < 2;
        case 'unknown': return (x - y & 15) < 2;
        case 'mixed': return (x - y & 15) < 2 || (x + y & 15) < 2;
        case 'header': return y % 2 === 0;
        default: return false;
    }
}

export class Stage {
    readonly canvas: HTMLCanvasElement;
    layer: Layer = 'kind';
    patterns = matchMedia('(prefers-contrast: more), (forced-colors: active)').matches;
    /** Kinds that stay bright while the others are dark. Empty: all are bright */
    readonly only = new Set<number>();
    selected?: Region; hovered?: Region;
    /** CSS pixels at the bottom that a sheet covers */
    inset = 0;
    /** CSS pixels at the right that the details cover */
    right = 0;
    /** Room for the controls above the grid when the whole ROM is shown */
    top = 60;
    grid!: Grid;
    #scene?: Scene;
    #g: CanvasRenderingContext2D;
    #on: Events;
    #x = 0; #y = 0; #scale = 1; #w = 0; #h = 0; #ratio = 1;
    #tiles: (HTMLCanvasElement | undefined)[] = [];
    #colors = new Uint32Array(KINDS.length * 512); #dark = new Uint32Array(256);
    #widths = new Map<string, number>();
    #dirty = false; #flight = 0;

    constructor(canvas: HTMLCanvasElement, on: Events) {
        this.canvas = canvas; this.#on = on;
        this.#g = canvas.getContext('2d', { alpha: false })!;
        KINDS.forEach(({ color }, kind) => {
            const [r, g, b] = rgb(color);
            for (let v = 0; v < 512; v++) { const light = (.62 + (v & 255) / 255 * .38) * (v > 255 ? .68 : 1); this.#colors[kind * 512 + v] = pack(r * light, g * light, b * light); }
        });
        for (let v = 0; v < 256; v++) { const light = .62 + v / 255 * .38; this.#dark[v] = pack(16 * light, 50 * light, 82 * light); }   // a little lighter than the navy behind the banks
        new ResizeObserver(() => this.#resize()).observe(canvas);
        // A canvas does not wait for fonts: draw again once they are here
        Promise.all([`12px ${FONT}`, `600 12px ${FONT}`, `12px ${LABEL}`, `12px ${MONO}`].map(f => document.fonts.load(f))).then(() => { this.#widths.clear(); this.draw(); }, () => { /* the fonts of the system stay */ });
        this.#pointers();
    }

    show(scene: Scene) {
        this.#scene = scene; this.selected = this.hovered = undefined;
        this.#stop();
        this.#measure();
        this.#layOut();
    }
    #layOut() {
        const { rom, layout } = this.#scene!;
        this.grid = new Grid(rom.length, bankSize(layout), (this.#w - this.right) / Math.max(1, this.#h - this.inset - this.top));
        this.repaint();
        this.home(false);
    }
    /** After a change of layer or patterns */
    repaint() { this.#tiles = []; this.draw(); }

    #measure() { this.#w = this.canvas.clientWidth; this.#h = this.canvas.clientHeight; this.#ratio = devicePixelRatio || 1; }
    #resize() {
        const w = this.#w, h = this.#h, atHome = this.#scene && Math.abs(this.#scale / this.#homeView().scale - 1) < .01;
        this.#measure();
        if (!this.#scene || !this.#w || !this.#h) return;
        if (atHome || !w) this.#layOut();
        else { this.#x += (w - this.#w) / 2 / this.#scale; this.#y += (h - this.#h) / 2 / this.#scale; this.draw(); }
    }

    // ---- Camera ----
    get scale() { return this.#scale; }
    get #max() { return this.#scene?.bare ? HEX - 4 : MAX_SCALE; }
    #homeView() {
        const view = this.#fitView({ x: 0, y: 0, w: this.grid.width, h: this.grid.height }, 12, MAX_SCALE, this.top);
        return { ...view, y: view.y - this.top / 2 / view.scale };
    }
    #fitView({ x, y, w, h }: Rect, margin: number, max = MAX_SCALE, top = 0) {
        const high = Math.max(60, this.#h - this.inset), wide = this.#w - this.right, scale = Math.min(max, this.#max, Math.max(1, wide - 2 * margin) / w, Math.max(1, high - top - 2 * margin) / h);
        return { x: x + w / 2 - wide / 2 / scale, y: y + h / 2 - high / 2 / scale, scale };
    }
    home(animate = true) { if (this.#scene) this.#go(this.#homeView(), animate); }
    fit(region: Region, animate = true) {
        // Data in several places, such as a block with parts across the ROM: the place where it starts
        const bank = Math.floor(region.start / this.grid.bankSize), near = region.ranges.filter(r => Math.floor(r[0] / this.grid.bankSize) === bank);
        const rect = this.grid.bounds(near), pad = Math.max(3, Math.max(rect.w, rect.h) * .12);
        this.#go(this.#fitView({ x: rect.x - pad, y: rect.y - pad, w: rect.w + 2 * pad, h: rect.h + 2 * pad }, 12, 24), animate);
    }
    /** Moves only as far as needed to see a region, without a change of zoom */
    reveal(region: Region) {
        const { x, y, w, h } = this.grid.bounds([region.ranges[0]]), s = this.#scale, high = this.#h - this.inset;
        const px = (x - this.#x) * s, py = (y - this.#y) * s, margin = 24;
        const move = (p: number, size: number, room: number) => p >= margin && p + size <= room - margin ? 0 : size > room - 2 * margin ? (p > room - margin || p + size < margin ? p - margin : 0) : p < margin ? p - margin : p + size - room + margin;
        const dx = move(px, w * s, this.#w - this.right), dy = move(py, h * s, high);
        if (dx || dy) this.#go({ x: this.#x + dx / s, y: this.#y + dy / s, scale: s }, true);
    }
    /** Where a region is on the screen, from the corner of the canvas */
    box(region: Region): Rect {
        const { x, y, w, h } = this.grid.bounds([region.ranges[0]]), s = this.#scale;
        return { x: (x - this.#x) * s, y: (y - this.#y) * s, w: w * s, h: h * s };
    }
    zoom(factor: number, px = (this.#w - this.right) / 2, py = (this.#h - this.inset) / 2) {
        if (!this.#scene) return;
        this.#stop();
        const scale = Math.min(this.#max, Math.max(this.#homeView().scale * .7, this.#scale * factor));
        this.#x += px / this.#scale - px / scale; this.#y += py / this.#scale - py / scale; this.#scale = scale;
        this.#clamp(); this.draw(); this.#on.moved();
    }
    pan(dx: number, dy: number) { this.#stop(); this.#x -= dx / this.#scale; this.#y -= dy / this.#scale; this.#clamp(); this.draw(); }
    #clamp() {
        if (!this.grid) return;
        // The middle of the screen stays on the grid
        const cx = this.#w / 2 / this.#scale, cy = (this.#h - this.inset) / 2 / this.#scale;
        this.#x = Math.min(this.grid.width - cx, Math.max(-cx, this.#x)); this.#y = Math.min(this.grid.height - cy, Math.max(-cy, this.#y));
    }
    #stop() { cancelAnimationFrame(this.#flight); this.#flight = 0; }
    #go(to: { x: number; y: number; scale: number }, animate: boolean) {
        this.#stop();
        const done = () => { this.#x = to.x; this.#y = to.y; this.#scale = to.scale; this.draw(); this.#on.moved(); };
        if (!animate || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return done();
        const from = { s: this.#scale, x: this.#x + this.#w / 2 / this.#scale, y: this.#y + this.#h / 2 / this.#scale }, target = { x: to.x + this.#w / 2 / to.scale, y: to.y + this.#h / 2 / to.scale };
        const start = performance.now(), zooms = Math.abs(Math.log(to.scale / from.s)) > .01;
        const step = (now: number) => {
            const p = Math.min(1, Math.max(0, now - start) / 380), t = p * p * (3 - 2 * p);
            if (p === 1) { this.#flight = 0; return done(); }
            const scale = from.s * (to.scale / from.s) ** t;
            // Moves in step with the zoom, so that the target does not swing out of the picture
            const m = zooms ? (1 / from.s - 1 / scale) / (1 / from.s - 1 / to.scale) : t;
            this.#scale = scale; this.#x = from.x + (target.x - from.x) * m - this.#w / 2 / scale; this.#y = from.y + (target.y - from.y) * m - this.#h / 2 / scale;
            this.#paint();
            this.#flight = requestAnimationFrame(step);
        };
        this.#flight = requestAnimationFrame(step);
    }

    // ---- Drawing ----
    draw() {
        if (this.#dirty || !this.#scene) return;
        this.#dirty = true;
        requestAnimationFrame(() => { this.#dirty = false; this.#paint(); });
    }

    #kindColor(kind: number, inBank: number, byte: number) { return this.only.size && !this.only.has(kind) ? this.#dark[byte] : this.#colors[kind * 512 + (this.patterns && inPattern(kind, inBank % ROW, inBank / ROW | 0) ? 256 : 0) + byte]; }
    #varietyColor(at: number) {
        const { rom, variety } = this.#scene!, v = variety[at >> 8] / 255 * 3, i = Math.min(2, Math.floor(v)), f = v - i, light = .7 + rom[at] / 255 * .3, [a, b] = [SHADES[i], SHADES[i + 1]];
        return pack((a[0] + (b[0] - a[0]) * f) * light, (a[1] + (b[1] - a[1]) * f) * light, (a[2] + (b[2] - a[2]) * f) * light);
    }
    /** The bytes of one bank as a picture, one pixel per byte */
    #tile(bank: number): HTMLCanvasElement {
        const known = this.#tiles[bank];
        if (known) return known;
        const { rom, index } = this.#scene!, { bankSize, tileHeight } = this.grid, start = bank * bankSize, end = Math.min(start + bankSize, rom.length);
        const tile = document.createElement('canvas'), image = new ImageData(ROW, tileHeight), out = new Uint32Array(image.data.buffer);
        tile.width = ROW; tile.height = tileHeight;
        if (this.layer === 'variety' || !index) {
            for (let at = start; at < end; at++) out[at - start] = this.#varietyColor(at);
        } else {
            const paint = (from: number, to: number, kind: number) => {
                for (let at = from; at < to; at++) out[at - start] = this.#kindColor(kind, at - start, rom[at]);
            };
            paint(start, end, 0);
            this.#each(index.runs, start, end, r => paint(Math.max(start, r.start), Math.min(end, r.end), r.kind));
        }
        tile.getContext('2d')!.putImageData(image, 0, 0);
        return this.#tiles[bank] = tile;
    }
    #each<T extends { start: number; end: number }>(list: T[], start: number, end: number, use: (item: T) => void) {
        for (let i = Math.max(0, indexBefore(list, start)); i < list.length && list[i].start < end; i++) if (list[i].end > start) use(list[i]);
    }
    #path(start: number, end: number) {
        for (const [a, b] of this.grid.split(start, end)) {
            this.grid.outline(a, b).forEach(([x, y], i) => { const px = Math.round((x - this.#x) * this.#scale) + .5, py = Math.round((y - this.#y) * this.#scale) + .5; if (i) this.#g.lineTo(px, py); else this.#g.moveTo(px, py); });
            this.#g.closePath();
        }
    }
    #name(region: { start: number; end: number }, text: string, start: number, end: number) {
        const from = Math.max(start, region.start), to = Math.min(end, region.end), { x, y, w, h } = this.grid.labelRect(from, to), g = this.#g, s = this.#scale;
        if (h * s < 15 || w * s < 34) return;
        // The part of the rectangle that is on the screen, so that a name stays in view while its region is larger than it
        const left = Math.max(0, (x - this.#x) * s), top = Math.max(0, (y - this.#y) * s), right = Math.min(this.#w, (x + w - this.#x) * s), bottom = Math.min(this.#h, (y + h - this.#y) * s);
        if (right - left < 34 || bottom - top < 15) return;
        let width = this.#widths.get(text);
        if (width === undefined) this.#widths.set(text, width = g.measureText(text).width);
        const room = right - left - 8;
        if (width > room) { text = `${text.slice(0, Math.max(1, Math.floor(text.length * room / width) - 1))}…`; width = Math.min(room, width); }
        g.fillStyle = TAG; g.fillRect(left + 1, top + 1, width + 7, 15);
        g.fillStyle = LIGHT; g.fillText(text, left + 4, top + 12);
    }

    #paint() {
        const scene = this.#scene, g = this.#g, s = this.#scale, ratio = this.#ratio;
        if (!scene || !this.#w) return;
        const width = Math.round(this.#w * ratio), height = Math.round(this.#h * ratio);
        if (this.canvas.width !== width || this.canvas.height !== height) { this.canvas.width = width; this.canvas.height = height; }
        g.setTransform(ratio, 0, 0, ratio, 0, 0);
        g.fillStyle = BACK; g.fillRect(0, 0, this.#w, this.#h);
        g.imageSmoothingEnabled = s * ratio < 1.5;
        const { grid } = this, size = ROW * s, high = grid.tileHeight * s, seen: number[] = [];
        for (let bank = 0; bank < grid.banks; bank++) {
            const tile = grid.tile(bank), px = (tile.x - this.#x) * s, py = (tile.y - this.#y) * s;
            if (px > this.#w || py > this.#h || px + size < 0 || py + high < -HEAD * s) continue;
            seen.push(bank);
            g.drawImage(this.#tile(bank), px, py, size, high);
        }
        if (scene.index) this.#regions(scene.index, seen);
        if (s >= HEX) this.#bytes(scene, seen);
        g.font = `${Math.max(11, Math.min(17, HEAD * s * .85))}px ${LABEL}`; g.fillStyle = LIGHT;
        const small = HEAD * s < 9;   // no room above the tile, so the number goes on it
        if (!small || size >= 30) for (const bank of seen) {
            const tile = grid.tile(bank), text = `$${hex(snesBank(bank * grid.bankSize, scene.layout, scene.fast), 2)}`, px = Math.max(2, (tile.x - this.#x) * s), py = (tile.y - this.#y) * s;
            if (small) { g.fillStyle = TAG; g.fillRect(px, py, 23, 13); g.fillStyle = LIGHT; g.fillText(text, px + 2, py + 10); } else g.fillText(text, px, py - 4);
        }
        for (const [region, color, line] of [[this.hovered, '#fff', 1.5], [this.selected, GOLD, 3]] as const) if (region) {
            g.beginPath();
            for (const [a, b] of region.ranges) this.#path(a, b);
            g.lineJoin = 'miter'; g.strokeStyle = INK; g.lineWidth = line + 3; g.stroke(); g.strokeStyle = color; g.lineWidth = line; g.stroke();
        }
        if (this.selected) this.#tag(this.selected);
    }
    /** The name of the selected region above its outline, however thin the region is */
    #tag(region: Region) {
        const g = this.#g, s = this.#scale, [[x, y]] = this.grid.outline(region.start, region.start + 1);
        const width = (g.font = `600 13px ${FONT}`, g.measureText(region.name).width) + 12, px = (x - this.#x) * s, py = (y - this.#y) * s;
        if (px > this.#w || px < -ROW * s || py < 0 || py > this.#h) return;
        const left = Math.max(2, Math.min(px, this.#w - width - 2)), top = py >= 24 ? py - 23 : py + s + 4;
        g.fillStyle = GOLD; g.fillRect(left, top, width, 20); g.fillStyle = INK; g.fillText(region.name, left + 6, top + 14.5);
    }
    #regions(index: RegionIndex, banks: number[]) {
        const g = this.#g, s = this.#scale, { bankSize } = this.grid;
        if (s < .9) return;
        // Only rows on the screen: at a high zoom that is a small part of a bank
        const spans = banks.map(bank => {
            const { y } = this.grid.tile(bank), from = Math.max(0, Math.floor(this.#y - y)), to = Math.min(this.grid.tileHeight, Math.ceil(this.#y + this.#h / s - y));
            return [bank * bankSize + from * ROW, bank * bankSize + to * ROW];
        }).filter(([a, b]) => a < b);
        if (s >= 3) {
            g.beginPath();
            for (const [a, b] of spans) this.#each(index.labels, a, b, l => this.#path(l.start, l.end));
            g.strokeStyle = 'rgba(5,15,28,.4)'; g.lineWidth = 1; g.stroke();
        }
        g.beginPath();
        for (const [a, b] of spans) this.#each(index.pieces, a, b, p => this.#path(p.start, p.end));
        g.strokeStyle = 'rgba(5,15,28,.85)'; g.lineWidth = Math.min(2, Math.max(.6, s * .6)); g.stroke();
        if (s >= HEX && s < NAMES_OVER_HEX) return;
        g.font = `12px ${FONT}`;
        for (const [a, b] of spans) {
            const bank = Math.floor(a / bankSize) * bankSize;
            this.#each(index.pieces, a, b, p => { if (s < 3 || !p.region.children.length) this.#name(p, p.region.name, bank, bank + bankSize); });
            if (s >= 3) this.#each(index.labels, a, b, l => this.#name(l, l.name, bank, bank + bankSize));
        }
    }
    #bytes({ rom, index }: Scene, banks: number[]) {
        const g = this.#g, s = this.#scale;
        g.font = `${Math.floor(s * .52)}px ${MONO}`; g.textAlign = 'center'; g.textBaseline = 'middle';
        const kinds = this.layer === 'kind' ? index : undefined;
        for (const bank of banks) {
            const { x, y } = this.grid.tile(bank);
            for (let dy = Math.max(0, Math.floor(this.#y - y)); dy < Math.min(this.grid.tileHeight, this.#y + this.#h / s - y); dy++)
                for (let dx = Math.max(0, Math.floor(this.#x - x)); dx < Math.min(ROW, this.#x + this.#w / s - x); dx++) {
                    const at = bank * this.grid.bankSize + dy * ROW + dx;
                    if (at >= rom.length) continue;
                    const color = kinds ? this.#kindColor(kinds.kindAt(at), dy * ROW + dx, rom[at]) : this.#varietyColor(at);
                    g.fillStyle = isDark(color) ? '#fff' : INK;
                    g.fillText(hex(rom[at], 2), (x + dx + .5 - this.#x) * s, (y + dy + .5 - this.#y) * s);
                }
        }
        g.textAlign = 'start'; g.textBaseline = 'alphabetic';
    }

    // ---- Pointers ----
    #offset(e: PointerEvent | MouseEvent): [number | undefined, number, number] {
        const box = this.canvas.getBoundingClientRect(), px = e.clientX - box.left, py = e.clientY - box.top;
        return [this.grid?.offsetAt(this.#x + px / this.#scale, this.#y + py / this.#scale), px, py];
    }
    #pointers() {
        const { canvas } = this, down = new Map<number, { x: number; y: number }>();
        let moved = false, press = 0, held = false;
        canvas.addEventListener('pointerdown', e => {
            if (e.button) return;
            canvas.setPointerCapture(e.pointerId);
            down.set(e.pointerId, { x: e.clientX, y: e.clientY });
            clearTimeout(press); held = false;
            if (down.size === 1) moved = false; else moved = true;
            if (e.pointerType === 'touch' && down.size === 1) press = window.setTimeout(() => { if (!moved) { held = true; this.#on.hover(...this.#offset(e)); } }, 450);
        });
        canvas.addEventListener('pointermove', e => {
            const old = down.get(e.pointerId);
            if (!old) { if (e.pointerType !== 'touch') this.#on.hover(...this.#offset(e)); return; }
            if (!moved && Math.hypot(e.clientX - old.x, e.clientY - old.y) < (e.pointerType === 'touch' ? 9 : 4)) return;
            moved = true; clearTimeout(press);
            const others = [...down].filter(([id]) => id !== e.pointerId).map(([, p]) => p), now = { x: e.clientX, y: e.clientY };
            if (others.length) {
                const other = others[0], box = canvas.getBoundingClientRect(), before = Math.hypot(old.x - other.x, old.y - other.y), after = Math.hypot(now.x - other.x, now.y - other.y);
                this.pan((now.x - old.x) / 2, (now.y - old.y) / 2);
                if (before > 0 && after > 0) this.zoom(after / before, (now.x + other.x) / 2 - box.left, (now.y + other.y) / 2 - box.top);
            } else this.pan(now.x - old.x, now.y - old.y);
            down.set(e.pointerId, now);
            this.#on.hover(undefined, 0, 0);
        });
        const up = (e: PointerEvent) => {
            if (!down.delete(e.pointerId)) return;
            clearTimeout(press);
            if (e.type === 'pointerup' && !moved && !held && !down.size) this.#on.select(this.#offset(e)[0]);
            if (held && e.type === 'pointerup') this.#on.hover(undefined, 0, 0);
        };
        // The long press is ours; the browser's own menu would end the touch
        canvas.addEventListener('contextmenu', e => { if (down.size) e.preventDefault(); });
        canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
        canvas.addEventListener('pointerleave', () => { if (!down.size) this.#on.hover(undefined, 0, 0); });
        canvas.addEventListener('dblclick', e => { const [offset] = this.#offset(e); if (offset !== undefined) this.#on.zoomTo(offset); });
        canvas.addEventListener('wheel', e => {
            e.preventDefault();
            const [, px, py] = this.#offset(e), unit = e.deltaMode === 1 ? 16 : 1;
            if (e.shiftKey && !e.ctrlKey) this.pan(-(e.deltaX || e.deltaY) * unit, 0);
            else this.zoom(Math.exp(-Math.max(-240, Math.min(240, e.deltaY * unit)) * (e.ctrlKey ? .01 : .0022)), px, py);
        }, { passive: false });
    }
}
