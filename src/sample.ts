// What the page shows before a ROM is chosen: made-up bytes with a valid header, and a made-up map of them.
import { checksumOf } from '@gaialabs/library';
import { INDEX_FORMAT, type IndexFile, type Row } from './region-index.ts';
import { kindIndex, type KindId } from './kinds.ts';

const SIZE = 0x100000, BANK = 0x10000;
const PLAN: [KindId, string, number][] = [
    ['code', 'sample_code', 7], ['data', 'sample_table', 3], ['text', 'sample_text', 2], ['gfx', 'sample_tiles', 6],
    ['tilemap', 'sample_room', 3], ['palette', 'sample_colors', 1], ['music', 'sample_song', 5], ['filler', 'sample_blank', 2],
];

export function sample(): { rom: Uint8Array<ArrayBuffer>; index: IndexFile } {
    const rom = new Uint8Array(SIZE), rows: Row[] = [];
    let seed = 12345;
    const next = () => (seed = Math.imul(seed, 1103515245) + 12345 | 0) >>> 16 & 255;
    for (let at = 0, n = 0; at < SIZE; n++) {
        const bank = Math.floor(at / BANK), left = (bank + 1) * BANK - at;
        // Banks lean towards one kind, as they do in a real cartridge
        const [kind, name, weight] = PLAN[next() < 150 ? Math.floor(bank / 2) % PLAN.length : next() % PLAN.length];
        let size = Math.min(left, (next() + 40) * 16 * weight);
        if (left - size < 1024) size = left;
        for (let i = at; i < at + size; i++) rom[i] = kind === 'filler' ? 255 : kind === 'text' ? 0x40 + next() % 48 : kind === 'code' || kind === 'data' ? next() & next() : kind === 'palette' ? next() & 0x7F : next();
        rows.push([0, `${name}_${n + 1}`, at, at + size, kindIndex(kind), 0, -1, 0, 0, 0]);
        at += size;
    }
    rom.set([...'GAIALABS SAMPLE      '].map(c => c.charCodeAt(0)), 0xFFC0);
    rom.set([0x31, 0, 10, 0, 1, 0x33, 0, 255, 255, 0, 0], 0xFFD5);
    for (const at of [0x24, 0x26, 0x2A, 0x2E, 0x3C]) rom.set([next(), 0x80 | next()], 0xFFC0 + at);
    const sum = checksumOf(rom, 0xFFC0);
    rom.set([~sum & 255, ~sum >> 8 & 255, sum & 255, sum >> 8], 0xFFDC);
    return {
        rom, index: {
            format: INDEX_FORMAT, game: 'sample', region: 'sample', title: 'Sample', version: '', sha1: '', unfinished: false, layout: 'Hi', fast: true,
            credits: [], types: [''], groups: ['sample'], scenes: [''], views: {}, fileViews: {}, packed: [], code: false, rows,
        },
    };
}
