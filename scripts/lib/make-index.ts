// Makes the region index and the notes of one region of a game from its folder in gaia-games.
import { gameModuleFromFiles } from '@gaialabs/core';
import { romOffset, type Layout } from '../../src/address.ts';
import { kindIndex, kindOf, kindOfFile, type KindId } from '../../src/kinds.ts';
import { INDEX_FORMAT, LEVELS, lastBefore, type IndexFile, type Level, type Row } from '../../src/region-index.ts';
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
function addHeader(drafts: Draft[], layout: Layout) {
    const at = layout === 'Hi' ? 0xFFC0 : 0x7FC0, taken = drafts.flatMap(d => d.ranges).filter(([a, b]) => b > at - 16 && a < at + 64);
    if (taken.some(([a, b]) => a < at + 64 && b > at)) return;
    drafts.push({ level: 'block', name: 'snes_header', group: '', scene: '', ranges: [[Math.max(at - 16, ...taken.map(r => r[1])), at + 64]], kind: 'data', type: '', blockNote: HEADER_NOTE });
}

interface Draft {
    level: Level; name: string; ranges: [number, number][]; kind: KindId; type: string;
    parent?: Draft; group: string; scene: string; blockNote?: string; partNote?: string;
}
/** Notes of the regions that start in one 64 KiB bank of the file, by id of the region */
export type NoteFile = Record<number, { block?: string; part?: string }>;
export interface MadeIndex { index: IndexFile; notes: Map<number, NoteFile>; warnings: string[] }

export function makeIndex(files: Record<string, unknown>, region: string): MadeIndex {
    const { manifest, module } = gameModuleFromFiles(files, region), data = module as any, warnings: string[] = [];
    const layout: Layout = data.config.memoryMode, info = manifest.regions[region];
    const codeStructs = new Set(Object.entries<any>(data.structs).filter(([, s]) => s.types?.some((t: string) => /^Code\b/.test(t))).map(([name]) => name));
    const views: IndexFile['views'] = {}, fileViews: IndexFile['fileViews'] = {};
    for (const [name, type] of Object.entries<any>(data.fileTypes ?? {})) if (type.view) views[name] = type.view;
    const drafts: Draft[] = [], kind = (type: string) => kindOf(type, codeStructs);
    const fileKind = (file: any) => { const type = data.fileTypes?.[file.type]; return kindOfFile(file.type, type && { type: type.type, view: file.view === undefined ? type.view : file.view }); };

    for (const [group, blocks] of Object.entries<any>(data.blocks)) for (const [name, block] of Object.entries<any>(blocks)) {
        const parts = Object.entries<any>(block.parts ?? { [name]: block }), scene = block.scene ?? '';
        const own: Draft = { level: 'block', name, group, scene, ranges: [], kind: 'data', type: '' };
        drafts.push(own);
        const sizes = new Map<KindId, number>();
        for (const [partName, part] of parts) {
            const range: [number, number] = [part.start, part.end], partKind = kind(part.type);
            own.ranges.push(range);
            sizes.set(partKind, (sizes.get(partKind) ?? 0) + part.end - part.start);
            // A block of a single part is that part
            if (parts.length === 1) own.type = part.type;
            if (parts.length > 1 || partName !== name) drafts.push({ level: 'part', name: partName, group, scene, ranges: [range], kind: partKind, type: part.type, parent: own });
        }
        own.ranges.sort((a, b) => a[0] - b[0]);
        own.kind = [...sizes].sort((a, b) => b[1] - a[1])[0][0];
    }
    for (const [group, scenes] of Object.entries<any>(data.files)) for (const [scene, list] of Object.entries<any>(scenes)) for (const [name, file] of Object.entries<any>(list)) {
        if (file.view !== undefined) fileViews[name] = file.view;
        if (file.end <= file.start) { warnings.push(`${name} is empty`); continue; }
        drafts.push({ level: 'file', name, group, scene, ranges: file.split ? splitRanges(file.start, file.end) : [[file.start, file.end]], kind: fileKind(file), type: file.type });
    }

    addHeader(drafts, layout);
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
        drafts.push({ level: 'label', name, group: draft.group, scene: draft.scene, ranges: [[start, Math.min(piece.end, starts[i + 1] ?? Infinity)]], kind: draft.kind, type: '', parent: draft });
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
            packed: Object.entries<any>(data.fileTypes ?? {}).filter(([, t]) => t.compressed).map(([name]) => name), rows,
        }, notes, warnings,
    };
}
