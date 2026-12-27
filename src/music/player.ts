// Plays a song with the game's own sound program: puts both into the sound chip the way the game does, and records what comes out. No DOM here.
import { SoundDsp } from './dsp.ts';
import { Spc700 } from './spc700.ts';

export const RATE = 32000;
const CYCLES = 32;   // of the processor for each sample
const word = (b: Uint8Array, at: number) => b[at] | b[at + 1] << 8;

export interface Record { to: number; data: Uint8Array }
/** Records for the memory of the chip, the place behind them, and the numbers of the samples that follow there */
export interface Stream { records: Record[]; end: number; samples: number[] }

/** Reads [size][address][bytes] until a size of 0, then a list of samples if there is one.
 *  @param early the list begins in the place of the last address, as in Soul Blazer */
export function readStream(b: Uint8Array, at = 0, early = false): Stream | undefined {
    const records: Record[] = [];
    while (at + 4 <= b.length) {
        const size = word(b, at), to = word(b, at + 2); at += 4;
        if (!size) { if (early) at -= 2; const n = b[at] ?? 0; return { records, end: to, samples: at + 1 + n <= b.length ? [...b.subarray(at + 1, at + 1 + n)] : [] }; }
        if (at + size > b.length || to + size > 0x10000) return;
        records.push({ to, data: b.subarray(at, at + size) }); at += size;
    }
}

/** What the sound chip gets before the first song */
export interface Setup {
    program: Record[]; start: number;
    /** A stream that every song builds on: more code, sounds that all songs share */
    base?: Stream;
    /** Where samples go when the streams do not say it */
    free?: number;
    early: boolean;
    /** The number that starts the song */
    play: number;
}

/** Where the sound program of a game by Quintet lies in the ROM: records, then the address that starts it */
export function findSetup(rom: Uint8Array): Setup | undefined {
    for (let at = 0; at + 0x800 < rom.length; at++) {
        const to = word(rom, at + 2), size = word(rom, at);
        if (!(to === 0x400 && size >= 0x800 && size < 0x1000) && !(to === 0x1e0 && size === 0x20)) continue;
        const found = readStream(rom.subarray(at, at + 0x1800));
        if (!found || found.end !== (to === 0x400 ? 0x400 : 0x300) || found.records.length > 3) continue;
        const setup: Setup = { program: found.records, start: found.end, early: false, play: 1 };
        // Soul Blazer: sounds for all songs, sent as a second stream right after the program
        const driver = readStream(rom.subarray(0x30000, 0x31000), 0, true);
        if (driver && driver.records.some(r => r.to === 0x2c00) && driver.samples.length === 13) return { ...setup, base: driver, free: 0x3000, early: true };
        // Terranigma: the same, but the program does not lie beside it
        if (to === 0x1e0) for (let i = 0; i + 0x1000 < rom.length; i++) {
            if (rom[i] !== 0x48 || rom[i + 1] || rom[i + 2] || rom[i + 3] !== 0x10) continue;
            const base = readStream(rom.subarray(i, i + 0x1000));
            if (base?.records.length === 4 && base.samples.length === 12) return { ...setup, base, play: 0xf4 };
        }
        return setup;
    }
}

export type SampleOf = (n: number) => Uint8Array;

export class Player {
    readonly dsp = new SoundDsp(); readonly cpu = new Spc700(this.dsp);
    /** Samples made so far */
    time = 0;
    #owed = 0;

    #free?: number; readonly #play: number;

    constructor({ program, start, base, free, play }: Setup, sampleOf: SampleOf) {
        this.dsp.attach(this.cpu.ram); this.cpu.pc = start; this.#free = free; this.#play = play;
        for (const { to, data } of program) this.cpu.ram.set(data, to);
        this.#run(RATE / 10);
        if (base) { const end = this.load(base, sampleOf); if (free) this.#free = end; }
    }
    #step() { this.#owed += CYCLES; if (this.#owed > 0) this.#owed -= this.cpu.run(this.#owed); this.dsp.step(); }
    #run(samples: number) { for (let i = 0; i < samples; i++) this.#step(); }
    /** Goes on a little after the answer: the program answers before it reads the byte, and the console is slower than this */
    #until(what: string, done: () => boolean) { for (let i = 0; i < RATE; i++) { const there = done(); this.cpu.run(CYCLES); this.dsp.step(); if (there) return; } throw new Error(`The sound program does not answer (${what})`); }

    /** One session of the upload protocol. The program hands over to its loader when it reads $FF */
    #send(records: Record[], end: number) {
        const { toChip: out, fromChip: back } = this.cpu;
        out[0] = 0xff;
        this.#until('start', () => back[0] === 0xaa && back[1] === 0xbb);
        let count = 0xcc;
        for (const { to, data } of [...records, { to: end, data: new Uint8Array(0) }]) {
            out[2] = to & 255; out[3] = to >> 8; out[1] = data.length ? 1 : 0; out[0] = count;
            this.#until('record', () => back[0] === count);
            for (let i = 0; i < data.length; i++) { out[1] = data[i]; out[0] = i; this.#until('byte', () => back[0] === (i & 255)); }
            count = data.length + 2 & 255 || 2;
        }
        out.fill(0);
        this.#run(RATE / 60 * 3);
    }
    /** @param sampleOf the bytes of a sample by its number */
    load({ records, end, samples }: Stream, sampleOf: SampleOf): number {
        this.#send(records, end);
        let to = this.#free ?? end, size = 0;
        const list: Record[] = [];
        for (const n of samples) { to += size; if (n & 128) continue; const data = sampleOf(n); size = data.length; list.push({ to, data }); }
        this.#send(list, to + size);
        return to + size;
    }
    start() { this.cpu.toChip[0] = this.#play; this.time = 0; }
    /** The next stretch of the song */
    record(samples: number): { left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> } {
        const left = new Float32Array(samples), right = new Float32Array(samples);
        for (let i = 0; i < samples; i++) { this.#step(); left[i] = this.dsp.left / 32768; right[i] = this.dsp.right / 32768; this.time++; }
        return { left, right };
    }
}
