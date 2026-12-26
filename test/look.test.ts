// Looking inside regions, on made-up tiles, colors, tables and texts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeView } from '@gaialabs/core';
import { Board } from '../src/scene/board.ts';
import { runScripts, scenesOf, shiftedIn, stepOf, type Scene, type Step } from '../src/scene/commands.ts';
import { greys, numberColor, paintNumbers, paintTiles, tileRows } from '../src/scene/draw.ts';
import { scan, tokens } from '../src/look/scan.ts';
import { clip, inRanges, tokensHtml } from '../src/look/section.ts';
import type { Decoded, IndexedImageView, TilemapView } from '../src/look/types.ts';

const decoded = (bytes: Uint8Array, spec: any): Decoded => ({ view: decodeView(bytes, spec), spec, bytes, packed: false });
/** Two 4bpp tiles: the first is all color 1, but for its top left pixel, which is 3; the second is all color 2 */
const tiles = new Uint8Array(64);
for (let y = 0; y < 8; y++) { tiles[y * 2] = 0xFF; tiles[32 + y * 2 + 1] = 0xFF; }
tiles[1] = 0x80;
const image = decoded(tiles, { codec: 'snes-planar', bpp: 4 });
/** 32 colors; color 17 is red, color 18 green */
const colors = new Uint8Array(64); colors.set([0x1F, 0], 34); colors.set([0xE0, 3], 36);
const pixel = (p: { width: number; data: Uint8ClampedArray }, x: number, y: number) => [...p.data.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)];

test('a tile as text: its pixels and the bytes of its planes', () => {
    const { at, size, rows } = tileRows(image.view as IndexedImageView, tiles, 0, true);
    assert.deepEqual([at, size, rows.length], [0, 32, 8]);
    assert.deepEqual(rows[0], { pixels: [3, 1, 1, 1, 1, 1, 1, 1], planes: [0xFF, 0x80, 0, 0] });
    assert.equal(tileRows(image.view as IndexedImageView, tiles, 1, true).at, 32);
});

test('a tile of 3 bits: its last plane comes after the pairs', () => {
    const bytes = new Uint8Array(24); bytes[16] = 0xF0;
    const { view } = decoded(bytes, { codec: 'snes-planar', bpp: 3 });
    assert.deepEqual(tileRows(view as IndexedImageView, bytes, 0, true).rows[0], { pixels: [4, 4, 4, 4, 0, 0, 0, 0], planes: [0, 0, 0xF0] });
});

test('painting: grey shows color 0, a palette leaves it see-through', () => {
    const view = image.view as IndexedImageView, grey = paintTiles(view, greys(4), () => 0);
    assert.deepEqual(pixel(grey, 1, 0), [17, 17, 17, 255]);
    const empty = decoded(new Uint8Array(32), { codec: 'snes-planar', bpp: 4 }).view as IndexedImageView;
    assert.equal(pixel(paintTiles(empty, { rgb: new Uint8Array(48) }, () => 0), 0, 0)[3], 0);
    assert.equal(pixel(paintTiles(empty, greys(4), () => 0), 0, 0)[3], 255);
});

test('a scene: metatiles and maps get their tiles, flips and palette rows', () => {
    // Metatile 0: tile 0, tile 0 flipped sideways, tile 1, tile 1, all with palette row 1
    const words = [0x0400, 0x4400, 0x0401, 0x0401], set = new Uint8Array(2048);
    words.forEach((w, i) => set.set([w & 255, w >> 8], i * 2));
    const views = new Map([[100, image], [200, decoded(colors, { codec: 'bgr555' })], [300, decoded(set, { codec: 'snes-tilemap', width: 32, block: [2, 2] })]]);
    const scene: Scene = { at: 0, name: 'x', shifted: true, loads: [
        { kind: 'tiles', file: 100, from: 0, to: 16, dest: 0, layers: 0 }, { kind: 'palette', file: 200, from: 0, to: 32, dest: 0, layers: 0 },
        { kind: 'blocks', file: 300, from: 0, to: 32, dest: 0, layers: 1 }, { kind: 'map', file: 400, from: 0, to: 0, dest: 0, layers: 1 }] };
    const board = new Board(scene, views), map: TilemapView = { format: 'tilemap', width: 2, height: 1, cell: { width: 16, height: 16 }, count: 2, tiles: Uint16Array.of(0, 9) };
    const out = board.paintMap(map, 1);
    assert.deepEqual([out.width, out.height], [32, 16]);
    assert.deepEqual(pixel(out, 1, 0), [255, 0, 0, 255]);
    assert.deepEqual(pixel(out, 0, 8), [0, 255, 0, 255]);
    assert.deepEqual(pixel(out, 0, 0), pixel(out, 15, 0));       // color 3 of tile 0, and of its mirror image
    assert.notDeepEqual(pixel(out, 0, 0), pixel(out, 1, 0));
    assert.equal(board.rowsFor(100)[1], 1);
    assert.equal(board.filled[31], 1);
    assert.equal(board.filled[32], 0);
    assert.deepEqual(scenesOf([{ ...scene, name: 'less', loads: scene.loads.slice(0, 1) }, scene], 100).map(s => s.name), ['x', 'less']);
});

test('numbers: equal cells look equal, others differ', () => {
    assert.deepEqual(numberColor(5), numberColor(5));
    assert.equal(new Set(Array.from({ length: 200 }, (_, n) => numberColor(n).join())).size > 190, true);
    const map: TilemapView = { format: 'tilemap', width: 2, height: 2, cell: { width: 8, height: 8 }, count: 3, tiles: Uint16Array.of(1, 2, 1, 0) }, out = paintNumbers(map, 4);
    assert.deepEqual([out.width, pixel(out, 0, 0), pixel(out, 0, 4)], [8, pixel(out, 3, 3), pixel(out, 0, 0)]);
    assert.equal(pixel(out, 4, 4)[3], 0);   // room after the last cell
});

test('texts: codes, line breaks, and dictionary words in place', () => {
    const word = (code: string) => ({ 'D:1F': 'the ', '80': '{D:1F}cat' } as Record<string, string>)[code];
    assert.deepEqual(tokens('[NAM:0]See {D:1F}dog[N]\\\r\n{80} {77}\\x', word), [{ code: 'NAM:0' }, 'See the dog', { code: 'N' }, { line: true }, 'the cat ', { code: '77' }, '\\x']);
    assert.equal(tokensHtml(['a<b', { code: 'N' }, { line: true }]), 'a&#60;b<span class="code">N</span><br>');
    const texts = [10, 20, 30].map(at => ({ at, type: 'T', tokens: [] }));
    assert.deepEqual(inRanges(texts, [[10, 11], [25, 31]]).map(t => t.at), [10, 30]);
});

test('scan: finds texts inside other data once, and the loads of a scene', () => {
    const type = { name: 'T', layers: [], dictionaries: { d: { base: 0x80, entries: ['ab'] } }, commandLookup: {} }, text = { string: '{80}c', type, location: 50 };
    const entry = { location: 7, parts: [{ value: 3 }, [{ name: 'bitmap', parts: [{ value: 0 }, { value: 16 }, { value: 16 }, { location: 900 }, { value: 0 }] }, { name: 'tilemap', parts: [{ value: 2 }, { location: 901 }] }, { name: 'music', parts: [{ location: 5 }] }]] };
    const result = scan([{ parts: [{ objList: [{ object: [text, { operands: [text] }] }, { object: [entry] }] }] }], id => id === 3 ? 'The cave' : undefined);
    assert.deepEqual(result.texts, [{ at: 50, type: 'T', tokens: ['abc'] }]);
    assert.deepEqual(result.scenes, [{ at: 7, name: 'Scene $03, The cave', shifted: true, loads: [{ kind: 'tiles', file: 900, from: 0, to: 16, dest: 16, layers: 0 }, { kind: 'map', file: 901, from: 0, to: 0, dest: 0, layers: 2 }] }]);
});

const file = (kind: 'tiles' | 'palette' | 'map', at: number): Step => ({ kind, file: at, from: 0, to: 1, dest: 0, layers: 0 });
const files = (s: Scene) => s.loads.map(l => l.file);

test('scripts: a jump goes on behind the label of another scene and does not come back', () => {
    const scenes = runScripts([
        { at: 0, name: 'a', steps: [file('map', 1), { kind: 'jump', id: 7 }, file('map', 99)] },
        { at: 1, name: 'b', steps: [file('map', 2), { kind: 'label', id: 7 }, file('tiles', 3), { kind: 'jump', id: 8 }] },
        { at: 2, name: 'c', steps: [{ kind: 'label', id: 8 }, file('palette', 4), { kind: 'jump', id: 7 }] },
        { at: 3, name: 'd', steps: [file('map', 5), { kind: 'jump', id: 55 }, file('map', 99)] }]);
    assert.deepEqual(scenes.map(files), [[1, 3, 4], [2, 3, 4, 3], [4, 3, 4], [5]]);
    assert.deepEqual(scenesOf(scenes, 4).map(s => s.name), ['a', 'b', 'c']);
});

test('scripts: a branch makes a scene of each way, and only where the files differ', () => {
    const branch: Step = { kind: 'branch', flag: 0x21, id: 1 };
    const [plain, set, ...none] = runScripts([{ at: 0, name: 'a', steps: [branch, file('tiles', 1), { kind: 'jump', id: 2 }, { kind: 'label', id: 1 }, file('tiles', 9), { kind: 'label', id: 2 }, file('map', 3)] }]);
    assert.deepEqual([files(plain), files(set), none.length], [[1, 3], [9, 3], 0]);
    assert.deepEqual([plain.name, set.name], ['a', 'a, with flag $21']);
    assert.equal(runScripts([{ at: 0, name: 'a', steps: [branch, { kind: 'label', id: 1 }, file('map', 3)] }]).length, 1);
});

test('scripts: the commands of each engine', () => {
    const step = (name: string, ...values: number[]) => stepOf({ name, parts: values.map(value => ({ value })) });
    assert.deepEqual([0x0D, 0x81, 0xC1].map(v => step('asset8', v)), [{ kind: 'display', id: 13 }, { kind: 'jump', id: 1 }, { kind: 'label', id: 1 }]);
    assert.deepEqual([step('marker', 3), step('state', 2, 8), step('branch', 4, 5), step('music', 1)], [{ kind: 'label', id: 3 }, { kind: 'display', id: 2 }, { kind: 'branch', flag: 4, id: 5 }, undefined]);
    const tiles = (...v: number[]) => stepOf({ name: 'bitmap', parts: [...v.slice(0, 3).map(value => ({ value })), { location: 9 }, ...v.slice(3).map(value => ({ value }))] });
    assert.deepEqual(tiles(0x80, 16, 0), { kind: 'tiles', file: 9, from: 0, to: 16, dest: 0, layers: 0 });
    assert.equal((tiles(0, 16, 16, 1) as any).aside, true);
    assert.equal((tiles(0, 16, 48) as any).aside, true);
    const table = new Uint8Array(64); table[2] = 20; table[24] = 0x80; table[0] = 4;   // record 0 at 4, record 1 at 20
    assert.deepEqual([undefined, 0, 1].map(shiftedIn(table, 0)), [true, true, false]);
});

test('a board: the solid flag is no tile, layer 2 has its own page, and tiles for sprites stay out', () => {
    const set = new Uint8Array(2048); set.set([0x01, 0x02], 0);
    const views = new Map([[1, image], [2, decoded(set, { codec: 'snes-tilemap', width: 32, block: [2, 2] })]]), load = { kind: 'tiles', file: 1, from: 0, to: 16, layers: 0 } as const;
    const blocks = { kind: 'blocks', file: 2, from: 0, to: 32, dest: 0, layers: 3 } as const, view = views.get(2)!.view as TilemapView;
    const board = new Board({ at: 0, name: '', shifted: true, loads: [{ ...load, dest: 16, aside: true }, { ...load, dest: 0 }, blocks] }, views);
    assert.deepEqual([board.tiles[1]?.tile, board.tiles[256], board.isAside(1)], [1, undefined, true]);
    const cell = board.blocks.get(2)![0][0];
    assert.deepEqual([board.tileOf(cell, 1), board.tileOf(cell, 2)], [1, 257]);
    assert.deepEqual([board.paintBlocks(view, 1).data[3], board.paintBlocks(view, 2).data[3]], [255, 0]);
    assert.equal(board.rowsFor(1)[1], 0);
});

test('clip keeps the first bytes of several ranges', () => assert.deepEqual(clip([[0, 10], [20, 40]], 15), [[0, 10], [20, 25]]));
