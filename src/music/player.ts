// Plays a song with the game's own sound program: puts both into the sound chip of @gaialabs/view the way the game does. No DOM here.
import { CHIP_RATE, SoundChip, type Stereo, type Upload } from '@gaialabs/view';

export const RATE = CHIP_RATE;
const word = (b: Uint8Array, at: number) => b[at] | b[at + 1] << 8;

/** Records for the memory of the chip, the place behind them, and the numbers of the samples that follow there */
export interface Stream { records: Upload[]; end: number; samples: number[] }

/** Reads [size][address][bytes] until a size of 0, then a list of samples if there is one.
 *  @param early the list begins in the place of the last address, as in Soul Blazer */
export function readStream(b: Uint8Array, at = 0, early = false): Stream | undefined {
    const records: Upload[] = [];
    while (at + 4 <= b.length) {
        const size = word(b, at), to = word(b, at + 2); at += 4;
        if (!size) { if (early) at -= 2; const n = b[at] ?? 0; return { records, end: to, samples: at + 1 + n <= b.length ? [...b.subarray(at + 1, at + 1 + n)] : [] }; }
        if (at + size > b.length || to + size > 0x10000) return;
        records.push({ to, data: b.subarray(at, at + size) }); at += size;
    }
}

/** What the sound chip gets before the first song */
export interface Setup {
    program: Upload[]; start: number;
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
    readonly #chip: SoundChip; #free?: number; readonly #play: number; #began = 0;

    constructor({ program, start, base, free, play }: Setup, sampleOf: SampleOf) {
        this.#chip = new SoundChip(program, start); this.#free = free; this.#play = play;
        if (base) { const end = this.load(base, sampleOf); if (free) this.#free = end; }
    }
    /** Samples made since the song started */
    get time() { return this.#chip.frames - this.#began; }
    /** The voices, to hear of each note that starts */
    get dsp() { return this.#chip.dsp; }
    /** @param sampleOf the bytes of a sample by its number */
    load({ records, end, samples }: Stream, sampleOf: SampleOf): number {
        this.#chip.send(records, end);
        let to = this.#free ?? end, size = 0;
        const list: Upload[] = [];
        for (const n of samples) { to += size; if (n & 128) continue; const data = sampleOf(n); size = data.length; list.push({ to, data }); }
        this.#chip.send(list, to + size);
        return to + size;
    }
    start() { this.#chip.port(0, this.#play); this.#began = this.#chip.frames; }
    /** The next stretch of the song */
    record(samples: number): Stereo { return this.#chip.render(samples); }
}
