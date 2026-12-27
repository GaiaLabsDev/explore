import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kindIndex } from '../src/kinds.ts';
import { INDEX_FORMAT, RegionIndex, type Row } from '../src/region-index.ts';
import { distance, Finder, wordsOf } from '../src/search.ts';

const names = ['load_palette', 'palette_town', 'PaletteStep', 'chest_table', 'hero_walk'], code = kindIndex('code');
const index = new RegionIndex({ format: INDEX_FORMAT, game: 'made', region: 'up', title: '', version: '', sha1: '', unfinished: false, layout: 'Hi', fast: true, credits: [], types: [''], groups: [''], scenes: [''], views: {}, fileViews: {}, packed: [], code: false, rows: names.map((n, i): Row => [0, n, i * 256, i * 256 + 256, code, 0, -1, 0, 0, 0]) });
const finder = () => new Finder(index, 'Hi'), found = (f: Finder, text: string) => f.find(text).hits.map(h => h.region.name);

test('search: names, best first, and addresses', () => {
    assert.deepEqual(found(finder(), 'palette'), ['PaletteStep', 'palette_town', 'load_palette']);
    assert.deepEqual(found(finder(), '@000310'), ['chest_table']); assert.deepEqual(found(finder(), '$C0:0401'), ['hero_walk']);
});
test('search: a misspelled word finds the close one and says so', () => {
    assert.deepEqual(finder().find('pallete').instead, 'palette'); assert.equal(found(finder(), 'pallete').length, 3);
    assert.equal(finder().find('palette').instead, undefined); assert.deepEqual(finder().find('zzzzzz'), { hits: [] });
    assert.equal(distance('pallete', 'palette', 2), 2); assert.equal(distance('hreo', 'hero', 1), 1); assert.equal(distance('a', 'abcdef', 2), 3);
});
test('search: notes come after names, with the place that was found', () => {
    const f = finder(); assert.deepEqual(found(f, 'treasure'), []);
    f.setNotes(new Map([[index.regions[3], `${'Before. '.repeat(20)}What each treasure chest holds, one entry per chest.`]]));
    const { hits } = f.find('treasure chest'); assert.equal(hits.length, 1); assert.match(hits[0].note!, /^….*treasure chest holds/);
    assert.equal(f.find('chest').hits[0].note, undefined, 'the name says it already'); assert.equal(f.find('tresure').instead, 'treasure');
});
test('search: words of a name', () => assert.deepEqual(wordsOf('load_paletteBundle2'), ['load', 'palette', 'bundle']));
