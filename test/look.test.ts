// Looking inside regions, on made-up tables and texts. Pictures, colors and tokens are tested in @gaialabs/view.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { framesOf, runScripts, scenesOf, setupOf, shiftedIn, stepOf, stripsOf, type Scene, type Step } from '../src/scene/commands.ts';
import { scan } from '../src/look/scan.ts';
import { clip, inRanges, tokensHtml } from '../src/look/section.ts';

test('texts: codes and line breaks as HTML, and the texts of a region', () => {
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

test('clip keeps the first bytes of several ranges', () => assert.deepEqual(clip([[0, 10], [20, 40]], 15), [[0, 10], [20, 25]]));

test('sprites: where a scene puts their tiles, and which page their frames use', () => {
    const parts = (values: number[], location: number, more: number[] = []) => [...values.map(value => ({ value })), { location }, ...more.map(value => ({ value }))];
    assert.equal((stepOf({ name: 'graphics', parts: parts([0, 16, 48], 9) }) as any).dest, 16);            // counted from the first tile for sprites
    assert.equal((stepOf({ name: 'bitmap', parts: parts([0, 16, 16], 9, [1]) }) as any).dest, 16);
    assert.deepEqual([[6132, 0], [0, 0, 0]].map(n => { const s = stepOf({ name: 'spritemap', parts: parts(n, 9) }) as any; return [s.kind, s.file, s.dest]; }), [['sprites', 9, 0], ['sprites', 9, 256]]);
    assert.deepEqual([framesOf('iog', 'Spritemap', 'x'), framesOf('iog', 'Spritemap', 'spm_credits'), framesOf('rs1', 'Spritemap', 'x'), framesOf('iog', 'constructor', 'x')], [{ codec: 'sprite-frames', base: 0x4000 }, { codec: 'sprite-frames', base: 0x6000 }, undefined, undefined]);
});

test('a sprite setup: tiles go in strips of two rows, and the frames move along', () => {
    assert.deepEqual(stripsOf(0, 0, 128), [[0, 256, 0]]);
    assert.deepEqual(stripsOf(38, 166, 22), [[38, 48, 166], [54, 76, 182], [80, 92, 208]]);
    const part = (name: string, ...parts: object[]) => [{ name, parts }], v = (value: number) => ({ value });
    const setup = setupOf({ name: 'sprite-setup', location: 0x2DC58, parts: [part('sprite-spritemap', { location: 7 }, v(0xC1), v(1)), part('sprite-palette-listed', v(0x83), v(0x0C), v(0x0A02)), part('sprite-tiles-listed', v(0), v(8), v(0x88), v(3))] }, { sprite_palette_list: [100, 101], sprite_tile_list: [200, 201] })!;
    assert.equal(setup.name, 'Sprite setup $02DC58');
    assert.deepEqual(setup.loads, [
        { kind: 'sprites', file: 7, from: 0, to: 0, dest: 16, layers: 0, rows: { to: 5 } },
        { kind: 'palette', file: 101, from: 96, to: 112, dest: 208, layers: 0 },
        { kind: 'tiles', file: 201, from: 0, to: 2, dest: 1, layers: 0, aside: true }]);
    assert.equal(setupOf({ name: 'map-spawn', parts: [] }, {}), undefined);
});
