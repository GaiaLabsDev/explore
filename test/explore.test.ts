// No ROM is needed: everything here runs on made-up bytes and a made-up map.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { crc32 as zlibCrc } from 'node:zlib';
import { renderNote } from '../scripts/lib/notes.ts';
import { makeIndex, splitRanges } from '../scripts/lib/make-index.ts';
import { bankSize, romOffset, snesAddress } from '../src/address.ts';
import { Grid } from '../src/grid.ts';
import { KINDS, kindOf, kindOfFile } from '../src/kinds.ts';
import { RegionIndex } from '../src/region-index.ts';
import { crc32, inspect, sha1Slow, varietyOf } from '../src/rom.ts';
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

test('kinds: pointers are tables, structs with code are code', () => {
    assert.equal(kindOf('Code'), 'code');
    assert.equal(kindOf('&Code$2'), 'data');
    assert.equal(kindOf('actor-def', new Set(['actor-def'])), 'code');
    assert.equal(kindOf('DialogString'), 'text');
    assert.equal(kindOf('Binary(10)'), 'binary');
    assert.equal(kindOf('Tilemap'), 'map');
    assert.equal(kindOf('Tileset'), 'map');
    assert.equal(kindOf('Palette'), 'palette');
    assert.equal(kindOf('actor-def'), 'data');
});

test('kinds of files: the type of their file type, then its view, then its name', () => {
    const want: Array<[string, { type?: string; view?: unknown } | undefined, string]> = [
        ['Graphics', { type: 'Bitmap' }, 'gfx'],
        ['SpriteTile', { type: 'Tileset', view: { codec: 'snes-planar' } }, 'map'],   // the type wins over the view
        ['Spritemap', { type: 'Spritemap' }, 'gfx'],
        ['Metatiles', { type: 'Tileset' }, 'map'],
        ['RoomMap', { type: 'Tilemap' }, 'map'],
        ['Palette', { type: 'Palette' }, 'palette'],
        ['Song', { type: 'Music' }, 'sound'],
        ['Sample', { type: 'Sound' }, 'sound'],
        ['SpcUpload', { type: 'SoundProgram' }, 'sound'],
        ['Padding', { type: 'Filler' }, 'filler'],
        ['Mode7Map', { type: 'Binary', view: { codec: 'mode7-map' } }, 'map'],
        ['PackedGraphics', { type: 'Binary', view: { codec: 'snes-planar', bpp: 4 } }, 'gfx'],
        ['Colors', { type: 'Binary', view: { codec: 'bgr555' } }, 'palette'],
        ['SoundDriver', { type: 'Binary' }, 'sound'],
        ['SpcProgram', { type: 'Binary' }, 'sound'],
        ['Filler', { type: 'Unknown' }, 'filler'],
        ['WorldMap', { type: 'Binary' }, 'map'],
        ['DemoInput', { type: 'Binary' }, 'binary'],
        ['Unknown', { type: 'Binary' }, 'binary'],
        ['PackedActorTable', { type: 'Binary' }, 'binary'],
        ['Gone', undefined, 'binary'],
        ['Odd', { type: 'Gfx' }, 'binary'],
        ['TitleGraphics', { type: 'Binary', view: false }, 'gfx'],
    ];
    for (const [name, type, kind] of want) assert.equal(kindOfFile(name, type), kind, name);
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
        'block boot 8000-8100', 'block tables 8100-58100', 'part first_table 8100-8200', 'part second_table 58000-58100', 'file song 57f00-60100', 'block snes_header ffb0-10000',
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
    assert.equal(index.totals(0x60100, KINDS.length).reduce((a, b) => a + b), 0x60100);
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
