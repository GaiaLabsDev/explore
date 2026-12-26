// The scene scripts of the Quintet games: which tiles, colors, metatiles and maps a scene loads.
// After the scene loader of gaia-mapper (src/data/scene-loader.ts). This folder knows nothing of the page or of the explorer,
// so that both projects can share it as a library later. Checked against the engines of Illusion of Gaia, Soul Blazer and Robotrek.

/** A command that loads a file. Units: 16 tiles, 1 color, 8 metatiles. `layers`: 1, 2 or both (3) */
export interface Load { kind: 'tiles' | 'palette' | 'blocks' | 'map'; file: number; from: number; to: number; dest: number; layers: number; /** The tiles are for sprites or a text layer, not for the background */ aside?: boolean }
export type Step = Load | { kind: 'label' | 'jump' | 'display'; id: number } | { kind: 'branch'; flag: number; id: number };
/** What the ROM has for a scene */
export interface SceneScript { at: number; name: string; steps: Step[] }
/** What a scene loads once its script has run, with the files it shares with other scenes */
export interface Scene { at: number; name: string; loads: Load[]; /** The game adds 256 to the tile numbers of layer 2 */ shifted: boolean }

const LOADS: Record<string, Load['kind']> = { bitmap: 'tiles', graphics: 'tiles', palette: 'palette', tileset: 'blocks', tilemap: 'map' };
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
    if (kind === 'map') return { kind, file, from: 0, to: 0, dest: 0, layers: n[0] ?? 0 };
    const load: Load = { kind, file, from: n[0] ?? 0, to: n[1] ?? 0, dest: n[2] ?? 0, layers: kind === 'blocks' ? n[3] ?? 0 : 0 };
    if (kind === 'tiles') {
        load.from &= 0x7F;   // bit 7: the file is not packed
        // Illusion of Gaia has a fourth number, 0 for the background. A metatile cannot name tiles from 512 on
        if (n[3] || load.dest >= 32) load.aside = true;
    }
    return load;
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
