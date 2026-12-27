import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BANK, CELL, coverCells, coverSvg, ROWS } from '../src/cover.ts';
import { kindIndex } from '../src/kinds.ts';
import { dayText, nameParts } from '../src/library-page.ts';
import { INDEX_FORMAT, RegionIndex } from '../src/region-index.ts';

test('library page: a title splits into the name and its notes', () => {
    assert.deepEqual(nameParts('Romancing Sa-Ga (Japan) (Rev 1)'), { name: 'Romancing Sa-Ga', notes: ['Japan', 'Rev 1'] });
    assert.deepEqual(nameParts('Demo'), { name: 'Demo', notes: [] });
});
test('library page: days go by the calendar, not by 24 hours', () => {
    const now = new Date(2026, 0, 2, 0, 5).getTime();
    assert.equal(dayText(now, now), 'today');
    assert.equal(dayText(now - 10 * 60000, now), 'yesterday');
    assert.equal(dayText(new Date(2025, 11, 30).getTime(), now), 'on December 30, 2025');
});
test('library page: a cover has a cell per KiB with what most of it is', () => {
    const code = kindIndex('code'), text = kindIndex('text');
    const index = new RegionIndex({ format: INDEX_FORMAT, game: '', region: '', title: '', version: '', sha1: '', unfinished: false, layout: 'Hi', fast: true, credits: [], types: [], groups: [], scenes: [], views: {}, fileViews: {}, packed: [], code: false, rows: [], kinds: [BANK, code, CELL + 600, text] });
    const cells = coverCells(index, BANK * 2);
    assert.equal(cells.length, ROWS * 2);
    assert.equal(cells, code.toString(36).repeat(ROWS) + text.toString(36).repeat(2) + '0'.repeat(ROWS - 2));
    const svg = coverSvg(cells);
    assert.ok(svg.includes(`viewBox="0 0 2 ${ROWS}"`) && svg.includes(`d="M0 0h.94v${ROWS}h-.94z"`) && svg.includes('d="M1 0h.94v2h-.94z"'));
});
