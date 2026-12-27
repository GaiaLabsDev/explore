import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kindIndex } from '../src/kinds.ts';
import { regionCard, regionPage, romCard, romPage, type View } from '../src/panel.ts';
import { INDEX_FORMAT, RegionIndex, type IndexFile, type Row } from '../src/region-index.ts';

const code = kindIndex('code'), rows: Row[] = [[0, 'block_a', 0, 0x100, code, 0, -1, 0, 0, 1], ...Array.from({ length: 14 }, (_, i): Row => [3, `label_${i}`, i * 16, i * 16 + 16, code, 0, 0, 0, 0, 0])];
const file: IndexFile = { format: INDEX_FORMAT, game: 'made', region: 'up', title: 'Made up', version: '1', sha1: 'ab', unfinished: false, layout: 'Hi', fast: true, credits: [], types: [''], groups: [''], scenes: [''], views: {}, fileViews: {}, packed: [], code: false, rows };
const view = (bare: boolean): View => ({ info: { name: 'Made up', size: 0x8000, copier: false, romSize: 0x8000, vectors: [], sha1: 'ab', crc32: '', variety: new Uint8Array(0) }, layout: 'Hi', fast: true, index: new RegionIndex(file), match: { game: 'made', region: 'up', title: 'Made up', sha1: 'ab', unfinished: false }, sample: false, bare });
const notes = { block: '<p>Moves the <a href="#made/up/label_1">hero</a>.</p>' };

test('card: name, kind, size and the note as plain text', () => {
    const v = view(false), card = regionCard(v, v.index.regions[0], notes);
    assert.match(card, /<h2>block_a<\/h2>/); assert.match(card, /Code, 256 bytes/); assert.match(card, /class="lead">[^<]*Moves the\s+hero/);
    assert.ok(!card.includes('<a '), 'a cut text holds no links that cannot be seen');
    assert.match(regionCard(v, v.index.regions[1]), /in block_a/);
});

test('details: the note comes first and the addresses last, and a long list says how long it is', () => {
    const v = view(false), html = regionPage(v, v.index.regions[0], notes), at = ['What it is', 'id="look"', 'Inside it: 14 regions', 'Where it is', 'SNES address'].map(t => html.indexOf(t));
    assert.ok(at.every(n => n > 0)); assert.deepEqual(at, [...at].sort((a, b) => a - b));
    assert.equal(html.match(/label_\d+<\/a>/g)!.length, 14, 'nothing of it is left out');
});

test('a map without its ROM: says so, asks for the ROM, and claims nothing about bytes', () => {
    const v = view(true), page = romPage(v);
    assert.match(romCard(v), /map without the game/); assert.match(romCard(v), /data-open/);
    assert.ok(!/CRC32|Checksum|vectors/.test(page));
    assert.ok(!regionPage(v, v.index.regions[0], notes).includes('id="look"'));
    assert.ok(!romCard(view(false)).includes('data-open'));
});
