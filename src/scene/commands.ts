// The scene scripts of the Quintet games: which tiles, colors, metatiles and maps a scene loads.
// After the scene loader of gaia-mapper (src/data/scene-loader.ts). Checked against the engines of Illusion of Gaia, Soul Blazer
// and Robotrek. What a scene loads is shown by Board of @gaialabs/view; this file knows the commands of the games, so it is not there.
import type { ViewSpec } from '@gaialabs/core';
import type { Load, Scene as Loaded } from '@gaialabs/view';

export type Step = Load | { kind: 'label' | 'jump' | 'display'; id: number } | { kind: 'branch'; flag: number; id: number };
/** What the ROM has for a scene */
export interface SceneScript { at: number; name: string; steps: Step[] }
/** What a scene loads once its script has run, with the files it shares with other scenes */
export interface Scene extends Loaded { at: number; name: string }

const LOADS: Record<string, Load['kind']> = { bitmap: 'tiles', graphics: 'tiles', palette: 'palette', tileset: 'blocks', tilemap: 'map', spritemap: 'sprites' };
/** The first tile for sprites, in units of 16 tiles of video memory */
const SPRITE_TILES = 32;
/** Reads a command as core parses it: a name, and parts with a value or the location of a file */
export function stepOf(entry: any): Step | undefined {
    if (typeof entry?.name !== 'string' || !Array.isArray(entry.parts)) return;
    const n: number[] = entry.parts.filter((p: any) => typeof p?.value === 'number').map((p: any) => p.value);
    switch (entry.name) {
        case 'label': case 'marker': return { kind: 'label', id: n[0] };
        case 'jump': return { kind: 'jump', id: n[0] };
        case 'branch': return { kind: 'branch', flag: n[0], id: n[1] };
        case 'display-mode': case 'state': return { kind: 'display', id: n[0] };
        // Soul Blazer has one command for the three: below $80 a display profile, below $C0 a jump, else a label
        case 'asset8': return n[0] < 0x80 ? { kind: 'display', id: n[0] } : { kind: n[0] < 0xC0 ? 'jump' : 'label', id: n[0] & 0x3F };
    }
    const kind = Object.hasOwn(LOADS, entry.name) ? LOADS[entry.name] : undefined, file = entry.parts.find((p: any) => typeof p?.location === 'number')?.location;
    if (!kind || file === undefined) return;
    // Soul Blazer has three numbers here, and its actors take their tiles from the second page of 256
    if (kind === 'sprites') return { kind, file, from: 0, to: 0, dest: n.length === 3 ? 256 : 0, layers: 0 };
    if (kind === 'map') return { kind, file, from: 0, to: 0, dest: 0, layers: n[0] ?? 0 };
    const load: Load = { kind, file, from: n[0] ?? 0, to: n[1] ?? 0, dest: n[2] ?? 0, layers: kind === 'blocks' ? n[3] ?? 0 : 0 };
    if (kind === 'tiles') {
        load.from &= 0x7F;   // bit 7: the file is not packed
        // Illusion of Gaia has a fourth number, 0 for the background. A metatile cannot name tiles from 512 on
        if (n[3]) load.aside = true;
        else if (load.dest >= SPRITE_TILES) { load.aside = true; load.dest -= SPRITE_TILES; }
    }
    return load;
}

/**
 * Robotrek sends tiles for sprites in strips of two rows, the halves of 16 x 16 pieces: up to 16 tiles of one row, and as
 * many of the row below. `count` counts the upper ones. After the first strip it goes on at the start of the next two rows.
 * @returns from, to and destination, in tiles
 */
export function stripsOf(from: number, dest: number, count: number): [number, number, number][] {
    const out: [number, number, number][] = [];
    const add = (a: number, b: number, d: number) => { const last = out.at(-1); if (last && last[1] === a && last[2] + a - last[0] === d) last[1] = b; else out.push([a, b, d]); };
    while (count > 0) {
        const n = Math.min(count, 16 - from % 16);
        add(from, from + n, dest); add(from + 16, from + 16 + n, dest + 16);
        count -= n; from = (from + 32) & ~31; dest = (dest + 32) & ~31;
    }
    return out;
}
/** Lists of files that the sprite setups of Robotrek name by a number, by the name of the part */
export const SETUP_LISTS = ['sprite_palette_list', 'sprite_tile_list'];
/**
 * A sprite setup of Robotrek: the frames, colors and tiles of one actor. In a scene of its own, since a room has many and
 * each may take the place of another. After LoadSpritePalette, LoadSpriteTiles and
 * code_00FE4B of the game: the last one moves the tile numbers and palette rows of the frames to where this setup loads them.
 */
export function setupOf(entry: any, lists: Record<string, number[] | undefined>): Scene | undefined {
    if (entry?.name !== 'sprite-setup' || !Array.isArray(entry.parts)) return;
    const loads: Load[] = [];
    let rows: Load['rows'], shift = 0;
    for (const part of entry.parts.flat()) {
        const n: number[] = (part?.parts ?? []).filter((p: any) => typeof p?.value === 'number').map((p: any) => p.value), named: number | undefined = part?.parts?.find((p: any) => typeof p?.location === 'number')?.location;
        if (part?.name === 'sprite-spritemap' && named !== undefined) loads.push({ kind: 'sprites', file: named, from: 0, to: 0, dest: 0, layers: 0 });
        if (/^sprite-palette/.test(part?.name) && n.length === 3) {
            // Rows are even numbers; the last word has the row to fill and how many times 16 bytes. A list counts in 3 bytes
            const file = named ?? lists.sprite_palette_list?.[(n[0] & 0x3F) / 3], from = (n[1] & 0xE) * 8 - (named === undefined ? 0 : (n[0] & 0x3F) * 8);
            // Bit 6: the row it comes from is the one that the frames name
            rows = { to: n[2] >> 9 & 7, ...n[0] & 0x40 && n[1] & 0xE ? { from: n[1] >> 1 & 7 } : {} };
            if (file !== undefined && from >= 0) loads.push({ kind: 'palette', file, from, to: from + (n[2] & 0xFF) * 8, dest: 128 + (n[2] >> 8 & 0xE) * 8, layers: 0 });
        }
        if (/^sprite-tiles/.test(part?.name) && n.length >= 3) {
            const file = named ?? lists.sprite_tile_list?.[n[3] / 3];
            shift = (n[1] - n[0]) * 2;
            if (file !== undefined) for (const [from, to, dest] of stripsOf(n[0] * 2, n[1] * 2, (n[2] & 0x7F) * 2)) loads.push({ kind: 'tiles', file, from: from / 16, to: to / 16, dest: dest / 16, layers: 0, aside: true });
        }
    }
    const sprites = loads.find(l => l.kind === 'sprites');
    if (sprites) { sprites.dest = shift; if (rows) sprites.rows = rows; }
    if (loads.length) return { at: entry.location ?? 0, name: `Sprite setup $${(entry.location ?? 0).toString(16).toUpperCase().padStart(6, '0')}`, loads, shifted: false };
}

/**
 * How the frames of sprites are stored, by game and file type. It belongs in the maps of the games ("view" of a file
 * type), and moves there once a released core knows the codec. A view of the map goes before it.
 */
const FRAMES: Record<string, Record<string, object>> = {
    iog: { Spritemap: { base: 0x4000 }, spm_credits: { base: 0x6000 } },
    blazer: { Spritemap: { base: 0x3800, step: 8, count: 2 }, up_above_unnamed_10_sprite_frames_0F0CEE: { base: 0xF000, step: 8, count: 2 }, spritemap_0F0CEE: { base: 0xF000, step: 8, count: 2 } },
    robotrek: { Spritemap: {}, RawSpritemap: {}, RawSpritemap2: { step: 8, head: 16, piece: 5 } },
};
export function framesOf(game: string, type: string, name: string): ViewSpec | undefined {
    const own = Object.hasOwn(FRAMES, game) ? FRAMES[game] : {}, key = Object.hasOwn(own, name) ? name : type;
    return Object.hasOwn(own, key) ? { codec: 'sprite-frames', ...own[key] } : undefined;
}

const MAX_PATHS = 16;
/**
 * Runs the scripts. A jump goes on behind its label, often in the script of another scene, and does not come back. A branch does the
 * same when its flag is set: each way through a script that loads other files is a scene of its own.
 * @param isShifted whether a display record adds 256 to the tile numbers of layer 2
 */
export function runScripts(scripts: SceneScript[], isShifted: (display: number | undefined) => boolean = () => true): Scene[] {
    const labels = new Map<number, { steps: Step[]; next: number }>();
    for (const { steps } of scripts) steps.forEach((s, i) => { if (s.kind === 'label' && !labels.has(s.id)) labels.set(s.id, { steps, next: i + 1 }); });
    const scenes: Scene[] = [];
    for (const { at, name, steps } of scripts) {
        const known = new Set<string>();
        const run = (steps: Step[], next: number, loads: Load[], display: number | undefined, flags: Map<number, boolean>, visited: Set<number>): void => {
            for (let i = next; i < steps.length; i++) {
                const s = steps[i];
                if (s.kind === 'label') continue;
                if (s.kind === 'display') { display = s.id; continue; }
                if ('file' in s) { loads.push(s); continue; }
                const target = visited.has(s.id) ? undefined : labels.get(s.id);
                if (s.kind === 'branch') {
                    if (flags.get(s.flag) === false || !target) continue;
                    if (!flags.has(s.flag)) {
                        run(steps, i + 1, [...loads], display, new Map(flags).set(s.flag, false), visited);
                        flags = new Map(flags).set(s.flag, true);
                    }
                }
                if (!target) break;
                return run(target.steps, target.next, loads, display, flags, new Set(visited).add(s.id));
            }
            const same = JSON.stringify([loads, display]), set = [...flags].filter(([, on]) => on).map(([f]) => `$${f.toString(16).toUpperCase().padStart(2, '0')}`);
            if (known.has(same) || known.size >= MAX_PATHS) return;
            known.add(same);
            scenes.push({ at, name: set.length ? `${name}, with flag ${set.join(' and ')}` : name, loads, shifted: isShifted(display) });
        };
        run(steps, 0, [], undefined, new Map(), new Set());
    }
    return scenes;
}

/** Tables of display records, by the name of the block or part. They start with a word for each record */
const DISPLAYS: Record<string, string> = { iog: 'display_preset_table', blazer: 'SceneProfileList', robotrek: 'unk13_list_0CEDA8' };
export const displayTable = (game: string): string | undefined => Object.hasOwn(DISPLAYS, game) ? DISPLAYS[game] : undefined;
/** Byte 4 of a display record: bit 7 is clear when layer 2 has its tiles in the second page (gaia-mapper: usesEffectTileOffset) */
export function shiftedIn(rom: Uint8Array, table: number): (display: number | undefined) => boolean {
    const word = (at: number) => rom[at] | rom[at + 1] << 8;
    return id => id === undefined || !(rom[table + ((word(table + id * 2) - table) & 0x7FFF) + 4] & 0x80);
}

/** The scenes that load a file, those that load the most kinds of things first */
export function scenesOf(scenes: Scene[], file: number): Scene[] {
    const kinds = (s: Scene) => new Set(s.loads.filter(l => !l.aside).map(l => l.kind)).size;
    return scenes.filter(s => s.loads.some(l => l.file === file)).sort((a, b) => kinds(b) - kinds(a));
}
