// No ROM is needed: everything here runs on made-up bytes and a made-up map.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { crc32 as zlibCrc } from 'node:zlib';
import { renderNote } from '../scripts/lib/notes.ts';
import { makeIndex, splitRanges } from '../scripts/lib/make-index.ts';
import { bankSize, romOffset, snesAddress } from '../src/address.ts';
import { Grid } from '../src/grid.ts';
import { KINDS, kindOfFile, kindOfPart } from '../src/kinds.ts';
import { RegionIndex } from '../src/region-index.ts';
import { crc32, inspect, sha1Slow, varietyOf } from '@gaialabs/library';
import { sample } from '../src/sample.ts';

test('addresses: HiROM and LoROM, both ways', () => {
    assert.equal(snesAddress(0x38000, 'Hi'), '$C3:8000');
    assert.equal(snesAddress(0x3FFFFF, 'Hi'), '$FF:FFFF');
    assert.equal(snesAddress(0x400000, 'Hi'), '$40:0000');
    assert.equal(snesAddress(0x18000, 'Lo', true), '$83:8000');
    assert.equal(snesAddress(0x18000, 'Lo', false), '$03:8000');
    assert.equal(romOffset(0x008000, 'Hi'), 0x8000);
    assert.equal(romOffset(0xC30000, 'Hi'), 0x30000);
    assert.equal(romOffset(0x838001, 'Lo'), 0x18001);
    assert.equal(romOffset(0x7E2000, 'Hi'), undefined);
    assert.equal(romOffset(0x002100, 'Lo'), undefined);
});

test('ROM: header, checksum and hashes of the sample', async () => {
    const { rom } = sample(), result = await inspect(rom, 'x');
    assert.ok('info' in result);
    const { info } = result;
    assert.equal(info.header?.title, 'GAIALABS SAMPLE');
    assert.equal(info.header?.layout, 'Hi');
    assert.equal(info.header?.sumOk, true);
    assert.equal(info.sha1, createHash('sha1').update(rom).digest('hex'));
    assert.equal(sha1Slow(rom), info.sha1);
    assert.equal(info.crc32, zlibCrc(rom).toString(16).padStart(8, '0'));
    assert.equal(crc32(new Uint8Array(0)), '00000000');
});

test('ROM: a copier header is left out, other files are refused', async () => {
    const { rom } = sample(), file = new Uint8Array(rom.length + 512);
    file.set(rom, 512);
    const result = await inspect(file, 'x');
    assert.ok('info' in result && result.info.copier);
    assert.deepEqual(result.rom, rom);
    assert.deepEqual(await inspect(Uint8Array.of(0x50, 0x4B, 3, 4), 'x'), { problem: 'archive' });
    assert.deepEqual(await inspect(new Uint8Array(1024), 'x'), { problem: 'small' });
});

test('variety: blank is 0, random is near the top', () => {
    const bytes = new Uint8Array(512);
    crypto.getRandomValues(bytes.subarray(256));
    const [blank, random] = varietyOf(bytes);
    assert.equal(blank, 0);
    assert.ok(random > 230);
});

test('grid: every offset is found again where it is drawn', () => {
    for (const [size, layout] of [[0x200000, 'Hi'], [0x100000, 'Lo'], [0x180000, 'Hi']] as const) for (const aspect of [.45, 1.7]) {
        const grid = new Grid(size, bankSize(layout), aspect);
        for (let offset = 0; offset < size; offset += 997) {
            const [[x, y]] = grid.outline(offset, offset + 1);
            assert.equal(grid.offsetAt(x + .5, y + .5), offset);
        }
        const last = grid.tile(grid.banks - 1);
        assert.ok(last.y + grid.tileHeight <= grid.height && last.x + 256 <= grid.width);
        assert.equal(grid.offsetAt(-1, 40), undefined);
    }
});

test('grid: an outline encloses as many bytes as its range has', () => {
    const grid = new Grid(0x20000, 0x10000, 1);
    const area = (points: [number, number][]) => Math.abs(points.reduce((sum, [x, y], i) => { const [nx, ny] = points[(i + 1) % points.length]; return sum + x * ny - nx * y; }, 0)) / 2;
    for (const [start, end] of [[0, 1], [10, 20], [250, 270], [0, 0x10000], [0x10005, 0x10900], [300, 1024]]) assert.equal(area(grid.outline(start, end)), end - start);
    assert.deepEqual(grid.split(0xFFF0, 0x10010), [[0xFFF0, 0x10000], [0x10000, 0x10010]]);
    for (const [start, end] of [[250, 270], [0x10005, 0x10900]]) {
        const { x, y, w, h } = grid.labelRect(start, end);
        for (const [px, py] of [[x, y], [x + w - 1, y + h - 1], [x, y + h - 1], [x + w - 1, y]]) { const at = grid.offsetAt(px + .5, py + .5)!; assert.ok(at >= start && at < end, `${at} is outside ${start}-${end}`); }
    }
});

test('kinds of parts: structs with code are code, strings are text, and names decide the rest', () => {
    const structs = { 'actor-def': { types: ['Byte', 'Code'] }, shop: { types: ['Word'] } }, strings = { Dialogue: {} };
    const want: Array<[string, string]> = [
        ['Code', 'code'], ['actor-def', 'code'], ['&actor-def', 'code'], ['shop', 'data'], ['Dialogue', 'text'], ['DialogString', 'text'],
        ['Binary(10)', 'unknown'], ['Unknown', 'unknown'], ['Filler', 'filler'], ['Word', 'data'], ['&Word$2', 'data'], ['SpriteRef', 'data'], ['Palette', 'palette'], ['map-colour', 'palette'],
        ['EventScript', 'script'], ['Tileset', 'tileset'], ['tile-anim', 'tileset'], ['Tilemap', 'tilemap'], ['frame_def', 'sprite'], ['Bitmap', 'gfx'], ['song-samples', 'sound'], ['Song', 'music'],
    ];
    for (const [name, kind] of want) assert.equal(kindOfPart(name, structs, strings), kind, name);
});

test('kinds of files: the type of their file type, then its view', () => {
    const want: Array<[string, { type?: string; view?: unknown } | undefined, string]> = [
        ['Graphics', { type: 'Bitmap' }, 'gfx'],
        ['SpriteTile', { type: 'Tileset', view: { codec: 'snes-planar' } }, 'tileset'],   // the type wins over the view
        ['Spritemap', { type: 'Spritemap' }, 'sprite'],
        ['RoomMap', { type: 'Tilemap' }, 'tilemap'],
        ['Inventory', { type: 'Meta17' }, 'screen'],
        ['Colors', { type: 'Palette' }, 'palette'],
        ['Song', { type: 'Music' }, 'music'],
        ['Sample', { type: 'Sound' }, 'sound'],
        ['SpcUpload', { type: 'SoundProgram' }, 'spc'],
        ['Padding', { type: 'Filler' }, 'filler'],
        ['Mode7Map', { type: 'Binary', view: { codec: 'mode7-map' } }, 'tilemap'],
        ['Blocks', { type: 'Binary', view: { codec: 'metatiles' } }, 'tileset'],
        ['PackedGraphics', { type: 'Binary', view: { codec: 'snes-planar', bpp: 4 } }, 'gfx'],
        ['MapStream', { type: 'Binary' }, 'tilemap'],
        ['DemoInput', { type: 'Binary' }, 'other'],
        ['TitleGraphics', { type: 'Binary', view: false }, 'other'],
        ['Gone', undefined, 'other'],
        ['Filler', { type: 'Unknown' }, 'filler'],
        ['Unknown', { type: 'Binary' }, 'unknown'],
        ['Binary', { type: 'Binary', view: { codec: 'bgr555' } }, 'unknown'],
    ];
    for (const [name, type, kind] of want) assert.equal(kindOfFile(name, type), kind, name);
});

test('kinds of bytes: parts, then types.json inside them, then files, then the header', () => {
    const made = (extra: object, mixed?: string[]) => new RegionIndex(makeIndex({ ...files, ...extra }, 'us', mixed).index), id = (index: RegionIndex, at: number) => KINDS[index.kindAt(at)].id;
    const index = made({ 'regions/us/types.json': { 0x8110: 'Palette', 0x8140: 'EventScript', 0x9000: 'Text', bad: 'Text' }, 'regions/us/names/bank00.json': { 0x8000: 'boot', 0x8120: 'colors_end' } });
    assert.deepEqual([0x8000, 0x810F, 0x8110, 0x811F, 0x8120, 0x8140, 0x81FF, 0x8200, 0x9000, 0x57F00, 0x58050, 0xFFBF, 0xFFC0, 0xFFFF].map(at => id(index, at)),
        ['code', 'data', 'palette', 'palette', 'data', 'script', 'script', 'raw', 'raw', 'other', 'code', 'raw', 'header', 'header']);
    assert.equal(id(made({ 'regions/us/config.json': { memoryMode: 'Hi', developerId: 0x33 } }), 0xFFB0), 'header');
    const filler = { 'regions/us/blocks.json': { system: { pad: { start: 0x8000, end: 0x8100, type: 'Filler' }, odd: { start: 0x8100, end: 0x8200, type: 'Filler' } } } };
    const padded = made(filler, ['odd']);
    assert.deepEqual([id(padded, 0x8000), id(padded, 0x8100), KINDS[padded.named('odd')!.kind].id], ['filler', 'mixed', 'mixed']);
    const totals = index.totals([[0x8100, 0x8200]], KINDS.length);
    assert.deepEqual(totals.flatMap((n, k) => n ? [[KINDS[k].id, n]] : []), [['script', 0xC0], ['data', 0x30], ['palette', 0x10]]);
});

test('split data keeps to one half of each bank', () => {
    assert.deepEqual(splitRanges(0x57000, 0x62000), [[0x57000, 0x58000], [0x60000, 0x62000]]);
    assert.deepEqual(splitRanges(0x9000, 0x9100), [[0x9000, 0x9100]]);
});

const files = {
    'game.json': { format: 1, id: 'demo', title: 'Demo', version: '1.2.0', regions: { us: { sha1: 'a'.repeat(40), title: 'Demo (USA)' } } },
    'regions/us/config.json': { memoryMode: 'Hi', cpuMode: 'Fast' },
    'regions/us/structs.json': { actor: { types: ['Byte', 'Code'] } },
    'regions/us/groups.json': { town: { scenes: { inn: { id: 1, description: 'The Inn' } } } },
    'regions/us/blocks.json': { system: {
        boot: { start: 0x8000, end: 0x8100, type: 'Code' },
        tables: { scene: 'inn', parts: { first_table: { start: 0x8100, end: 0x8200, type: 'Word' }, second_table: { start: 0x58000, end: 0x58100, type: 'actor' } } },
    } },
    'regions/us/files.json': { town: { inn: { song: { start: 0x57F00, end: 0x60100, type: 'Sound', split: true } } } },
    'regions/us/names/bank00.json': { 0x8000: 'boot', 0x8040: 'WaitForFrame', 0x8100: 'first_table' },
    'notes/us/blockNotes/bank00.json': { boot: 'Starts the game.\n\n=== STEPS ===\n\nCalls WaitForFrame and <b>code_008080</b>.', song: 'A song.' },
    'notes/us/partNotes/bank00.json': { WaitForFrame: 'Used by boot.', code_008080: 'No name yet.', gone_part: 'Lost.' },
};

test('index: blocks, parts, files and labels, with the notes on the right ones', () => {
    const { index: file, notes, warnings } = makeIndex(files, 'us'), index = new RegionIndex(JSON.parse(JSON.stringify(file)));
    assert.deepEqual(index.regions.map(r => `${r.level} ${r.name} ${r.start.toString(16)}-${r.end.toString(16)}`), [
        'block boot 8000-8100', 'block tables 8100-58100', 'part first_table 8100-8200', 'part second_table 58000-58100', 'file song 57f00-60100', 'block snes_header ffc0-10000',
        'label WaitForFrame 8040-8080', 'label code_008080 8080-8100']);
    assert.equal(index.named('song')!.size, 0x200, 'a split file counts only its own half');
    assert.equal(index.at(0x58010)!.name, 'second_table');
    assert.equal(KINDS[index.at(0x58010)!.kind].id, 'code');
    assert.equal(index.at(0x60010)!.name, 'song');
    assert.equal(index.at(0x8041)!.name, 'WaitForFrame');
    assert.equal(index.at(0x8041, false)!.name, 'boot');
    assert.equal(index.at(0x8010)!.name, 'boot');
    assert.equal(index.at(0x9000), undefined);
    assert.equal(index.named('second_table')!.parent!.name, 'tables');
    assert.equal(index.named('first_table')!.scene, 'The Inn');
    assert.deepEqual(warnings, ['1 partNotes name no region']);
    const bank0 = notes.get(0)!, boot = bank0[index.named('boot')!.id];
    assert.match(boot.block!, /<h4>STEPS<\/h4>/);
    assert.match(boot.block!, /<a href="#demo\/us\/WaitForFrame">WaitForFrame<\/a>/);
    assert.match(boot.block!, /&lt;b&gt;/, 'HTML in a note is text');
    assert.ok(notes.get(5)![index.named('song')!.id].block);
    assert.equal(index.totals([[0, 0x60100]], KINDS.length).reduce((a, b) => a + b), 0x60100);
});

test('links: by name, by offset, and nothing for a name that is gone', () => {
    const index = new RegionIndex(makeIndex(files, 'us').index);
    for (const region of index.regions) assert.equal(index.fromLink(index.linkName(region)), region);
    assert.equal(index.fromLink('@8045')!.name, 'WaitForFrame');
    assert.equal(index.fromLink('nothing_here'), undefined);
});

test('notes: the text is complete, and names in it are links, but not in code', () => {
    assert.match(renderNote('Says "Hello there, my friend!" and more.', () => undefined), /Hello there, my friend!/);
    assert.match(renderNote('```\nfoo_bar1\n```\nfoo_bar1', () => '#x'), /<code>foo_bar1\n<\/code>[\s\S]*<a href="#x">foo_bar1<\/a>/);
});
