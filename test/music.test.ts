import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findSetup, Player, readStream } from '../src/music/player.ts';

test('music: streams, and a ROM without the sound program', () => {
    const s = readStream(Uint8Array.from([2, 0, 0, 16, 7, 8, 0, 0, 2, 16, 2, 5, 0x80]))!;
    assert.deepEqual([s.records.length, s.records[0].to, [...s.records[0].data], s.end, s.samples], [1, 0x1000, [7, 8], 0x1002, [5, 0x80]]);
    assert.deepEqual(readStream(Uint8Array.from([0, 0, 1, 9]), 0, true)!.samples, [9]); assert.equal(readStream(Uint8Array.from([9, 0, 0, 16, 1])), undefined);
    assert.equal(findSetup(new Uint8Array(0x20000)), undefined);
    assert.throws(() => new Player({ program: [{ to: 0x400, data: Uint8Array.from([0x2f, 0xfe]) }], start: 0x400, early: false, play: 1 }, () => new Uint8Array(0)).load({ records: [], end: 0, samples: [] }, () => new Uint8Array(0)), /does not answer/);
});
