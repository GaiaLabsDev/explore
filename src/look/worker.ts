// Unpacks and decodes the files of a ROM with @gaialabs/core and the codecs of its game, away from the page.
// The bytes stay on the device: this worker only fetches the public map and the game's code.
import * as core from '@gaialabs/core';
import type { DbFile, DbFileType, DbRoot, ViewCodec } from '@gaialabs/core';
import { displayTable, shiftedIn } from '../scene/commands.ts';
import { scan } from './scan.ts';
import type { Decoded, Scan, Sound, Source, Start, ViewSpec } from './types.ts';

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

const jobs = {
    async start(start: Start) { rom = start.rom; ready = load(start); await ready; },
    async decode({ source, spec }: { source: Source; spec?: ViewSpec }): Promise<Decoded> {
        const game = await ready, { bytes, file, type } = bytesOf(game, source), use = spec ?? (file && type && core.viewOf(file, type));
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
