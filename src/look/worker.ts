// The look worker: the game worker of @gaialabs/library, with what only the explorer does: the scan of texts and scenes, songs and samples.
// The bytes stay on the device: this worker only fetches the public map and the game's code.
import * as core from '@gaialabs/core';
import { serve, type Desk, type Game } from '@gaialabs/library/worker';
import { findSetup, Player, RATE, readStream, type Setup } from '../music/player.ts';
import { displayTable, framesOf, shiftedIn } from '../scene/commands.ts';
import { scan } from './scan.ts';
import type { Music, Scan, Sound, Source } from './types.ts';

/** Where the map puts the display records of the scenes, if it names them */
function shifted({ id, root }: Game, rom: Uint8Array) {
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
const program = (rom: Uint8Array) => (setup === undefined ? setup = findSetup(rom) ?? null : setup) ?? undefined;
function play({ rom, bytesOf }: Desk, game: Game, file: string): NonNullable<typeof song> {
    const known = program(rom), stream = known && readStream(bytesOf(game, { file }).bytes, 0, known.early);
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

serve({
    // Until the games say it themselves (M2 of the plan for the tools), the explorer knows the sprite frames of the Quintet games
    view: (game, file) => framesOf(game.id, file.type, file.name),
    scan: (found): Scan => found ? scan(found.chunks, id => { const s = found.game.root.scenes?.[id]; return s?.description || s?.name?.replaceAll('_', ' '); }, shifted(found.game, found.rom)) : { texts: [], scenes: [] },
    jobs: {
        async playable(_: unknown, desk): Promise<boolean> { return !!await desk.game && !!program(desk.rom); },
        /** The next stretch of a song; it starts over when `from` is 0 */
        async music({ file, from, seconds }: { file: string; from: number; seconds: number }, desk): Promise<Music> {
            const game = await desk.game;
            if (!game) throw new Error('There is no map for this ROM');
            if (!from || song?.file !== file || song.player.time !== from) { song = play(desk, game, file); if (from) song.player.record(from); }
            song.notes = 0;
            const { left, right } = song.player.record(RATE * seconds);
            return { left, right, notes: song.notes };
        },
        async sound({ source }: { source: Source }, desk): Promise<Sound | undefined> {
            const brr = brrOf(desk.bytesOf(await desk.game, source).bytes);
            return brr && { pcm: core.decodeBrr(brr).pcm, blocks: brr.length / 9 };
        },
    },
});
