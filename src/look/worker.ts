// Unpacks and decodes the files of a ROM with @gaialabs/core and the codecs of its game, away from the page.
// The bytes stay on the device: this worker only fetches the public map and the game's code.
import * as core from '@gaialabs/core';
import type { DbFile, DbFileType, DbRoot, ViewCodec } from '@gaialabs/core';
import { findSetup, Player, RATE, readStream, type Setup } from '../music/player.ts';
import { displayTable, framesOf, shiftedIn } from '../scene/commands.ts';
import { scan } from './scan.ts';
import type { Decoded, Music, Scan, Sound, Source, Start, ViewSpec } from './types.ts';

let rom = new Uint8Array(0), ready: Promise<Game | undefined>;
interface Game { id: string; root: DbRoot; files: Map<string, DbFile>; codecs?: Record<string, ViewCodec>; compression?: any }

async function load({ game, region, stamp, code: hasCode, mapped }: Start): Promise<Game | undefined> {
    if (!mapped) return;
    const at = (path: string) => new URL(`./maps/${game}/${path}?v=${stamp}`, self.location.href).href;
    const [response, code]: [Response, any] = await Promise.all([fetch(at(`${region}/module.json`)), hasCode ? import(at('code.js')) : {}]);
    if (!response.ok) throw new Error(`The map could not be loaded (${response.status})`);
    const { module } = core.gameModuleFromFiles(await response.json(), region, await code.default?.(region));
    // As loadGameFolder of core does it from a disk
    const made = async (x: any) => typeof x === 'function' ? await x(region) : x;
    if (code.compression) module.compression = await made(code.compression);
    if (code.codecs) module.codecs = await made(code.codecs);
    const root = core.DbRootUtils.fromGameModule(module);
    return { id: game, root, files: new Map(root.files.map(f => [f.name, f])), codecs: module.codecs, compression: module.compression };
}

/** The bytes of a file as the game sees them, unpacked, or any bytes of the ROM */
function bytesOf(game: Game | undefined, source: Source): { bytes: Uint8Array; file?: DbFile; type?: DbFileType } {
    if ('ranges' in source) {
        const bytes = new Uint8Array(source.ranges.reduce((n, [a, b]) => n + b - a, 0));
        let at = 0; for (const [a, b] of source.ranges) { bytes.set(rom.subarray(a, b), at); at += b - a; }
        return { bytes };
    }
    const file = game?.files.get(source.file), type = file && game!.root.fileTypes[file.type];
    if (!file || !type) throw new Error(`The map has no file called ${source.file}`);
    return { bytes: core.readRomFile(rom, file, type, { compression: game!.root.compression, codecs: game!.compression }).slice(), file, type };
}

/** Where the map puts the display records of the scenes, if it names them */
function shifted({ id, root }: Game) {
    const name = displayTable(id), at = name && root.blocks.flatMap(b => b.name === name ? b.parts : b.parts.filter(p => p.name === name))[0]?.start;
    return at ? shiftedIn(rom, at) : undefined;
}

/** BRR samples are blocks of 9 bytes; only the last one has the end mark */
export function brrOf(bytes: Uint8Array): Uint8Array | undefined {
    for (const skip of [0, 2]) {
        const data = bytes.subarray(skip);
        if (data.length < 9 || data.length % 9) continue;
        let end = 0; while (end < data.length && !(data[end] & 1)) end += 9;
        if (end === data.length - 9) return data;
    }
}

// ---- Songs ----
let setup: Setup | undefined | null, song: { file: string; player: Player; notes: number } | undefined;
/** Undefined when the sound program of this game is not one that is known here */
const program = () => (setup === undefined ? setup = findSetup(rom) ?? null : setup) ?? undefined;
function play(game: Game, file: string): NonNullable<typeof song> {
    const known = program(), stream = known && readStream(bytesOf(game, { file }).bytes, 0, known.early);
    if (!stream) throw new Error('This song has a form that is not known yet');
    // A song names its samples by their place in the row of all samples of the game
    const samples = [...game.files.values()].filter(f => f.type === 'Sound' || f.type === 'Sample').sort((a, b) => a.start - b.start);
    const sample = (n: number) => {
        if (!samples[n]) throw new Error(`The map has no sample ${n}`);
        const { bytes } = bytesOf(game, { file: samples[n].name });
        return bytes.length % 9 === 2 ? bytes.subarray(2) : bytes;   // its size comes first
    };
    const player = new Player(known, sample), made = { file, player, notes: 0 };
    player.load(stream, sample); player.dsp.onNote = () => { made.notes++; }; player.start();
    return made;
}

const jobs = {
    async playable(): Promise<boolean> { return !!await ready && !!program(); },
    /** The next stretch of a song; it starts over when `from` is 0 */
    async music({ file, from, seconds }: { file: string; from: number; seconds: number }): Promise<Music> {
        const game = await ready;
        if (!game) throw new Error('There is no map for this ROM');
        if (!from || song?.file !== file || song.player.time !== from) { song = play(game, file); if (from) song.player.record(from); }
        song.notes = 0;
        const { left, right } = song.player.record(RATE * seconds);
        return { left, right, notes: song.notes };
    },
    async start(start: Start) { rom = start.rom; ready = load(start); await ready; },
    async decode({ source, spec }: { source: Source; spec?: ViewSpec }): Promise<Decoded> {
        const game = await ready, { bytes, file, type } = bytesOf(game, source), use = spec ?? (file && type && (core.viewOf(file, type) ?? framesOf(game!.id, file.type, file.name)));
        if (!use) throw new Error('This region has no view');
        return { view: core.decodeView(bytes, use, game?.codecs), spec: use, bytes, packed: !!file && !!(file.compressed ?? type!.compressed) };
    },
    async sound({ source }: { source: Source }): Promise<Sound | undefined> {
        const brr = brrOf(bytesOf(await ready, source).bytes);
        return brr && { pcm: core.decodeBrr(brr).pcm, blocks: brr.length / 9 };
    },
    async scan(): Promise<Scan> {
        const game = await ready;
        if (!game) return { texts: [], scenes: [] };
        const { log, warn } = console; console.log = console.warn = () => { };   // core reports its progress
        try { return scan(new core.BlockReader(rom, game.root).analyzeAndResolve(), id => { const s = game.root.scenes?.[id]; return s?.description || s?.name?.replaceAll('_', ' '); }, shifted(game)); } finally { Object.assign(console, { log, warn }); }
    },
};
export type Jobs = typeof jobs;

addEventListener('message', async (e: MessageEvent<{ id: number; job: keyof Jobs; data: any }>) => {
    const { id, job, data } = e.data;
    try { postMessage({ id, result: await jobs[job](data) }); } catch (error) { postMessage({ id, error: String((error as Error).message ?? error) }); }
});
