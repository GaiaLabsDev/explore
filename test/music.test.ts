import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SoundDsp } from '../src/music/dsp.ts';
import { findSetup, Player, readStream } from '../src/music/player.ts';
import { Spc700 } from '../src/music/spc700.ts';

/** Runs a few bytes of code from $0400 until it stops */
function run(code: number[], before?: (c: Spc700) => void) { const c = new Spc700(new SoundDsp()); c.ram.set([...code, 0xff], 0x400); c.pc = 0x400; before?.(c); c.run(5000); assert.ok(c.stopped); return c; }

test('music: the processor calculates', () => {
    let c = run([0xe8, 0x7f, 0x60, 0x88, 0x01]);   // MOV A,#$7F  CLRC  ADC A,#1
    assert.equal(c.a, 0x80); assert.equal(c.psw & 0xcb, 0xc8, 'negative, overflow and half carry, no carry');
    c = run([0xe8, 0x10, 0x80, 0xa8, 0x20]); assert.equal(c.a, 0xf0); assert.equal(c.psw & 1, 0, 'SBC borrows');
    c = run([0xe8, 0x12, 0x8d, 0x34, 0xcf]); assert.equal(c.y << 8 | c.a, 0x12 * 0x34);
    c = run([0xe8, 0x39, 0x8d, 0x05, 0xcd, 0x10, 0x9e]); assert.deepEqual([c.a, c.y], [0x53, 0x09], '$0539 / $10');
    c = run([0xe8, 0xff, 0x8d, 0x00, 0x60, 0x7a, 0x10], c => c.ram.set([2, 1], 0x10)); assert.equal(c.y << 8 | c.a, 0x0201);
});
test('music: the processor loops, calls and reads through pointers', () => {
    let c = run([0x8d, 5, 0xe8, 0, 0xbc, 0xfe, 0xfd]); assert.deepEqual([c.a, c.y], [5, 0], 'INC A, DBNZ Y');
    c = run([0x3f, 0x10, 0x04, 0xfd], c => c.ram.set([0xe8, 0x42, 0x6f], 0x410)); assert.deepEqual([c.a, c.y, c.sp], [0x42, 0x42, 0xef]);
    c = run([0x8d, 3, 0xf7, 0x20], c => { c.ram.set([0x00, 0x05], 0x20); c.ram[0x503] = 0x99; }); assert.equal(c.a, 0x99);
    c = run([0xe2, 0x30, 0xf2, 0x31, 0xaa, 0x30, 0xe0], c => { c.ram[0x31] = 0xff; }); assert.deepEqual([c.ram[0x30], c.ram[0x31], c.psw & 1], [0x80, 0x7f, 1]);
});

/** A program for the tests: speaks the upload protocol on $FF, and on 1 starts a voice */
test('music: a voice plays a sample with its pitch, and stops on key off', () => {
    const d = new SoundDsp(), ram = new Uint8Array(0x10000); d.attach(ram);
    ram.set([0, 3, 0, 3], 0x200); ram.set([0xb3, 0x77, 0x77, 0x77, 0x77, 0x99, 0x99, 0x99, 0x99], 0x300);   // 16 samples: high, then low, for ever
    for (const [at, v] of [[0x6c, 0x20], [0x5d, 2], [0x0c, 127], [0x1c, 127], [0, 127], [1, 64], [2, 0], [3, 0x10], [4, 0], [5, 0], [7, 127], [0x4c, 1]]) d.write(at, v);
    const left: number[] = [], right: number[] = []; for (let i = 0; i < 3200; i++) { d.step(); left.push(d.left); right.push(d.right); }
    let ups = 0; for (let i = 1601; i < 3200; i++) if (left[i - 1] < 0 && left[i] >= 0) ups++;
    assert.ok(Math.abs(ups - 100) <= 1, `2,000 Hz give 100 waves in 1,600 samples, not ${ups}`);
    const loud = Math.max(...left), quiet = Math.max(...right); assert.ok(loud > 8000); assert.ok(Math.abs(loud / quiet - 2) < .1);
    d.write(0x5c, 1); for (let i = 0; i < 600; i++) d.step(); assert.equal(d.left, 0);
});
test('music: streams, and a ROM without the sound program', () => {
    const s = readStream(Uint8Array.from([2, 0, 0, 16, 7, 8, 0, 0, 2, 16, 2, 5, 0x80]))!;
    assert.deepEqual([s.records.length, s.records[0].to, [...s.records[0].data], s.end, s.samples], [1, 0x1000, [7, 8], 0x1002, [5, 0x80]]);
    assert.deepEqual(readStream(Uint8Array.from([0, 0, 1, 9]), 0, true)!.samples, [9]); assert.equal(readStream(Uint8Array.from([9, 0, 0, 16, 1])), undefined);
    assert.equal(findSetup(new Uint8Array(0x20000)), undefined);
    assert.throws(() => new Player({ program: [{ to: 0x400, data: Uint8Array.from([0x2f, 0xfe]) }], start: 0x400, early: false, play: 1 }, () => new Uint8Array(0)).load({ records: [], end: 0, samples: [] }, () => new Uint8Array(0)), /does not answer/);
});
