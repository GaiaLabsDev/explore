// Makes the region index and the notes of one region of a game from its folder in gaia-games.
import { gameModuleFromFiles } from '@gaialabs/core';
import { romOffset, type Layout } from '../../src/address.ts';
import { KINDS, kindIndex, kindOfFile, kindOfPart, type KindId } from '../../src/kinds.ts';
import { INDEX_FORMAT, LEVELS, indexBefore, lastBefore, type IndexFile, type Level, type Row } from '../../src/region-index.ts';
import { renderNote } from './notes.ts';

const HALF = 0x8000;
/** Data with `split` stays in one half of each 64 KiB bank and goes on in the same half of the next (halves.ts in core) */
export function splitRanges(start: number, end: number): [number, number][] {
    const ranges: [number, number][] = [];
    for (let at = start; at < end; at = (at & ~(HALF - 1)) + 2 * HALF) ranges.push([at, Math.min(end, (at & ~(HALF - 1)) + HALF)]);
    return ranges;
}

const HEADER_NOTE = `The header of the cartridge. It tells the console and emulators what they have in front of them: title, memory layout, size, region and checksum.

It ends with the vectors, the addresses that the CPU jumps to when it starts, once per frame, and on interrupts.`;
/** The maps leave the header out, because core writes it from config.json. Here it gets a region like everything else */
function addHeader(drafts: Draft[], [start, end]: [number, number]) {
    const at = end - 64, taken = drafts.flatMap(d => d.ranges).filter(([a, b]) => b > start && a < end);
    if (taken.some(([a, b]) => a < end && b > at)) return;
    drafts.push({ level: 'block', name: 'snes_header', group: '', scene: '', ranges: [[Math.max(start, ...taken.map(r => r[1])), end]], kind: 'header', type: '', blockNote: HEADER_NOTE });
}
/** Where the header is. The 16 bytes before the 64 of every cartridge belong to it when the maker's code is 0x33 */
const headerRange = (config: { memoryMode: Layout; developerId?: number }): [number, number] => { const end = config.memoryMode === 'Hi' ? 0x10000 : 0x8000; return [end - (config.developerId === 0x33 ? 80 : 64), end]; };

/**
 * The kind of every byte, in the order of gaia-analysis and of the main site (readRegion in scripts/lib/games.mjs there):
 * a part of a block, then an entry of types.json inside it, then a file, then the header of the cartridge.
 */
function kindsOfBytes(data: any, drafts: Draft[], partKind: (type: string) => KindId, size: number): Uint8Array {
    const bytes = new Uint8Array(size), put = (kind: KindId, from: number, to: number) => bytes.fill(kindIndex(kind), from, to);
    const parts = drafts.filter(d => d.level === 'part' || d.level === 'block' && d.type).map(d => ({ start: d.ranges[0][0], end: d.ranges[0][1], kind: d.kind })).sort((a, b) => a.start - b.start);
    for (const p of parts) put(p.kind, p.start, p.end);
    const isOffset = (key: string) => /^\d+$/.test(key), entries = Object.entries<string>(data.types ?? {}).filter(([at]) => isOffset(at)).map(([at, type]) => ({ start: Number(at), type })).sort((a, b) => a.start - b.start);
    // An entry goes on to the next entry or name, or to the end of its part
    const stops = [...new Set([...entries.map(e => e.start), ...Object.keys(data.names).filter(isOffset).map(Number)])].sort((a, b) => a - b).map(start => ({ start }));
    for (const { start, type } of entries) {
        const part = lastBefore(parts, start);
        if (part && start < part.end) put(partKind(type), start, Math.min(part.end, stops[indexBefore(stops, start) + 1]?.start ?? size));
    }
    for (const d of drafts) if (d.level === 'file') for (const [from, to] of d.ranges) put(d.kind, from, to);
    put('header', ...headerRange(data.config));
    return bytes;
}
/** Length and kind of each run of bytes */
function runsOf(bytes: Uint8Array): number[] {
    const runs: number[] = [];
    for (let at = 0, from = 0; at < bytes.length; from = at) { while (at < bytes.length && bytes[at] === bytes[from]) at++; runs.push(at - from, bytes[from]); }
    return runs;
}

interface Draft {
    level: Level; name: string; ranges: [number, number][]; kind: KindId; type: string;
    parent?: Draft; group: string; scene: string; blockNote?: string; partNote?: string;
}
/** Notes of the regions that start in one 64 KiB bank of the file, by id of the region */
export type NoteFile = Record<number, { block?: string; part?: string }>;
export interface MadeIndex { index: IndexFile; notes: Map<number, NoteFile>; warnings: string[] }

/** @param mixed names of filler that holds more than one value and that nobody has checked (`lists.mixedFillers` of the metrics report): a kind of its own */
export function makeIndex(files: Record<string, unknown>, region: string, mixed: readonly string[] = []): MadeIndex {
    const { manifest, module } = gameModuleFromFiles(files, region), data = module as any, warnings: string[] = [];
    const layout: Layout = data.config.memoryMode, info = manifest.regions[region];
    const views: IndexFile['views'] = {}, fileViews: IndexFile['fileViews'] = {};
    for (const [name, type] of Object.entries<any>(data.fileTypes ?? {})) if (type.view) views[name] = type.view;
    const drafts: Draft[] = [], unchecked = new Set(mixed), partKind = (type: string) => kindOfPart(type, data.structs, data.strings);
    const checked = (kind: KindId, name: string): KindId => kind === 'filler' && unchecked.has(name) ? 'mixed' : kind;
    const fileKind = (file: any) => { const type = data.fileTypes?.[file.type]; return kindOfFile(file.type, { type: type?.type, view: file.view || type?.view }); };

    for (const [group, blocks] of Object.entries<any>(data.blocks)) for (const [name, block] of Object.entries<any>(blocks)) {
        const parts = Object.entries<any>(block.parts ?? { [name]: block }), scene = block.scene ?? '';
        const own: Draft = { level: 'block', name, group, scene, ranges: [], kind: 'data', type: '' };
        drafts.push(own);
        for (const [partName, part] of parts) {
            const range: [number, number] = [part.start, part.end], kind = checked(partKind(part.type), partName);
            own.ranges.push(range);
            // A block of a single part is that part
            if (parts.length === 1) { own.type = part.type; own.kind = kind; }
            if (parts.length > 1 || partName !== name) drafts.push({ level: 'part', name: partName, group, scene, ranges: [range], kind, type: part.type, parent: own });
        }
        own.ranges.sort((a, b) => a[0] - b[0]);
    }
    for (const [group, scenes] of Object.entries<any>(data.files)) for (const [scene, list] of Object.entries<any>(scenes)) for (const [name, file] of Object.entries<any>(list)) {
        if (file.view !== undefined) fileViews[name] = file.view;
        if (file.end <= file.start) { warnings.push(`${name} is empty`); continue; }
        drafts.push({ level: 'file', name, group, scene, ranges: file.split ? splitRanges(file.start, file.end) : [[file.start, file.end]], kind: checked(fileKind(file), name), type: file.type });
    }

    const size = (info as { rom?: { size?: number } }).rom?.size ?? Math.ceil(Math.max(0x10000, ...drafts.flatMap(d => d.ranges.map(r => r[1]))) / 0x10000) * 0x10000;
    const bytes = kindsOfBytes(data, drafts, partKind, size);
    // A block is what most of its bytes are
    for (const d of drafts) if (d.level === 'block') {
        const sums = KINDS.map(() => 0);
        for (const [from, to] of d.ranges) for (let at = from; at < to; at++) sums[bytes[at]]++;
        d.kind = KINDS[sums.indexOf(Math.max(...sums))].id;
    }
    addHeader(drafts, headerRange(data.config));
    const hasParts = new Set(drafts.filter(d => d.level === 'part').map(d => d.parent));
    const pieces = drafts.filter(d => !hasParts.has(d)).flatMap(draft => draft.ranges.map(([start, end]) => ({ start, end, draft }))).sort((a, b) => a.start - b.start);
    pieces.forEach((p, i) => { if (pieces[i + 1]?.start < p.end) warnings.push(`${p.draft.name} and ${pieces[i + 1].draft.name} overlap at ${pieces[i + 1].start}`); });
    const pieceAt = (offset: number) => { const p = lastBefore(pieces, offset); return p && offset < p.end ? p : undefined; };

    // Labels: the named addresses, and the unnamed ones that have a note (the extractor makes their names from the address)
    const labels = new Map<number, string>(Object.entries<string>(data.names).map(([offset, name]) => [Number(offset), name]));
    const known = new Set([...drafts.map(d => d.name), ...labels.values()]);
    for (const name of Object.keys(data.partNotes)) {
        const address = /_([0-9A-F]{6})$/.exec(name);
        const offset = !known.has(name) && address ? romOffset(parseInt(address[1], 16) | (layout === 'Hi' ? 0xC00000 : 0), layout) : undefined;
        if (offset !== undefined && pieceAt(offset) && !labels.has(offset)) labels.set(offset, name);
    }
    const starts = [...labels.keys()].sort((a, b) => a - b);
    starts.forEach((start, i) => {
        const piece = pieceAt(start), name = labels.get(start)!;
        if (!piece) return void warnings.push(`${name} at ${start} is in no region`);
        const { draft } = piece;
        if (draft.name === name && draft.ranges[0][0] === start) return;   // the name of the part itself
        drafts.push({ level: 'label', name, group: draft.group, scene: draft.scene, ranges: [[start, Math.min(piece.end, starts[i + 1] ?? Infinity)]], kind: KINDS[bytes[start]]?.id ?? draft.kind, type: '', parent: draft });
    });

    // Notes go by name. A block note belongs to a block or file, a part note to the most exact region of that name
    const attach = (notes: Record<string, string>, key: 'blockNote' | 'partNote', order: Level[]) => {
        const byName = new Map<string, Draft>();
        for (const level of order) for (const d of drafts) if (d.level === level && !byName.has(d.name)) byName.set(d.name, d);
        let lost = 0;
        for (const [name, note] of Object.entries(notes)) { const d = byName.get(name); if (d) d[key] = note; else lost++; }
        if (lost) warnings.push(`${lost} ${key}s name no region`);
    };
    attach(data.blockNotes, 'blockNote', ['block', 'file']);
    attach(data.partNotes, 'partNote', ['part', 'label', 'block', 'file']);

    const list = () => { const values: string[] = []; return { values, id: (v: string) => { const at = values.indexOf(v); return at < 0 ? values.push(v) - 1 : at; } }; };
    const types = list(), groups = list(), scenes = list(), ids = new Map(drafts.map((d, i) => [d, i]));
    // A block can belong to a scene of another group; then only a scene that exists once is certain
    const sceneNames = new Map<string, Set<string>>();
    for (const g of Object.values<any>(data.groups ?? {})) for (const [key, s] of Object.entries<any>(g.scenes ?? {})) if (s.description) sceneNames.set(key, (sceneNames.get(key) ?? new Set()).add(s.description));
    const sceneName = (d: Draft) => data.groups?.[d.group]?.scenes?.[d.scene]?.description ?? (sceneNames.get(d.scene)?.size === 1 ? [...sceneNames.get(d.scene)!][0] : d.scene.replaceAll('_', ' '));
    const rows = drafts.map((d): Row => {
        const row: Row = [LEVELS.indexOf(d.level), d.name, d.ranges[0][0], d.ranges.at(-1)![1], kindIndex(d.kind), types.id(d.type), d.parent ? ids.get(d.parent)! : -1,
            groups.id(d.group.replaceAll('_', ' ')), scenes.id(sceneName(d)), (d.blockNote ? 1 : 0) | (d.partNote ? 2 : 0)];
        if (d.ranges.length > 1) row.push(d.ranges);
        return row;
    });

    const notes = new Map<number, NoteFile>(), names = new Set(drafts.map(d => d.name));
    drafts.forEach((d, id) => {
        if (!d.blockNote && !d.partNote) return;
        const bank = d.ranges[0][0] >> 16, link = (name: string) => name !== d.name && names.has(name) ? `#${manifest.id}/${region}/${name}` : undefined;
        if (!notes.has(bank)) notes.set(bank, {});
        notes.get(bank)![id] = { ...d.blockNote && { block: renderNote(d.blockNote, link) }, ...d.partNote && { part: renderNote(d.partNote, link) } };
    });
    return {
        index: {
            format: INDEX_FORMAT, game: manifest.id, region, title: info.title ?? manifest.title, version: manifest.version, sha1: info.sha1,
            unfinished: !!info.unfinished, layout, fast: data.config.cpuMode === 'Fast', credits: manifest.credits ?? [],
            types: types.values, groups: groups.values, scenes: scenes.values, views, fileViews, code: manifest.code !== undefined,
            packed: Object.entries<any>(data.fileTypes ?? {}).filter(([, t]) => t.compressed).map(([name]) => name), rows, kinds: runsOf(bytes),
        }, notes, warnings,
    };
}
