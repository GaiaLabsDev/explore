// The region index: what the map of a game says about each part of a ROM, small enough to load at once.
// scripts/lib/make-index.ts writes it from gaia-games; the page reads it here. No bytes of a ROM are in it.
import type { Layout } from './address.ts';
import type { ViewSpec } from './look/types.ts';

export const LEVELS = ['block', 'part', 'file', 'label'] as const;
export type Level = typeof LEVELS[number];
export const INDEX_FORMAT = 3;

/**
 * level (LEVELS), name, start, end, kind (KINDS), type, parent (-1: none), group, scene,
 * notes (1: block note, 2: part note), and the pieces when they are not just [start, end)
 */
export type Row = [number, string, number, number, number, number, number, number, number, number, [number, number][]?];
export interface IndexFile {
    format: number;
    game: string; region: string; title: string; version: string; sha1: string;
    unfinished: boolean; layout: Layout; fast: boolean;
    credits: { name: string; role?: string; url?: string }[];
    types: string[]; groups: string[]; scenes: string[];
    /** How to show the files of a type, and single files that differ (false: not at all) */
    views: Record<string, ViewSpec>; fileViews: Record<string, ViewSpec | false>;
    /** Types whose files are packed in the ROM */
    packed: string[];
    /** The game brings code of its own (code.js), for example a view codec */
    code: boolean;
    rows: Row[];
    /** The kind of every byte of the ROM as runs: length, kind, length, kind. It is more exact than the rows, as a table can hold a palette. Without it each region is of one kind */
    kinds?: number[];
}
export interface Region {
    id: number; level: Level; name: string; start: number; end: number; size: number;
    kind: number; type: string; group: string; scene: string;
    hasBlockNote: boolean; hasPartNote: boolean;
    /** [start, end) pieces in the ROM: several for a block with parts, or data that keeps to one half of each bank */
    ranges: [number, number][];
    parent?: Region; children: Region[];
}
export interface Piece { start: number; end: number; region: Region }
export interface Run { start: number; end: number; kind: number }

export class RegionIndex {
    readonly regions: Region[] = [];
    /** Blocks without parts, parts and files, piece by piece, in ROM order. Only unfinished maps have some that overlap */
    readonly pieces: Piece[] = [];
    readonly labels: Region[] = [];
    /** What the bytes are, in ROM order and without overlaps. Gaps are not in the map */
    readonly runs: Run[] = [];
    readonly file: IndexFile;
    readonly #byName = new Map<string, Region>();

    constructor(file: IndexFile) {
        if (file.format !== INDEX_FORMAT) throw new Error(`Region index format ${file.format} is not supported`);
        this.file = file;
        file.rows.forEach(([level, name, start, end, kind, type, , group, scene, notes, ranges], id) => {
            const list = ranges ?? [[start, end]];
            this.regions.push({
                id, level: LEVELS[level], name, start, end, size: list.reduce((n, [a, b]) => n + b - a, 0), kind,
                type: file.types[type] ?? '', group: file.groups[group] ?? '', scene: file.scenes[scene] ?? '',
                hasBlockNote: !!(notes & 1), hasPartNote: !!(notes & 2), ranges: list, children: [],
            });
        });
        file.rows.forEach((row, id) => {
            const region = this.regions[id], parent = this.regions[row[6]];
            if (parent) { region.parent = parent; parent.children.push(region); }
        });
        const rank = { block: 0, file: 1, part: 2, label: 3 };
        for (const region of [...this.regions].sort((a, b) => rank[a.level] - rank[b.level])) {
            if (!this.#byName.has(region.name)) this.#byName.set(region.name, region);
            if (region.level === 'label') this.labels.push(region);
            else if (region.level !== 'block' || !region.children.some(c => c.level === 'part'))
                for (const [start, end] of region.ranges) this.pieces.push({ start, end, region });
        }
        this.pieces.sort((a, b) => a.start - b.start);
        this.labels.sort((a, b) => a.start - b.start);
        for (const region of this.regions) region.children.sort((a, b) => a.start - b.start);
        if (!file.kinds) for (const { start, end, region } of this.pieces) this.runs.push({ start, end, kind: region.kind });
        else for (let i = 0, start = 0; i < file.kinds.length; i += 2) { const end = start + file.kinds[i]; this.runs.push({ start, end, kind: file.kinds[i + 1] }); start = end; }
    }

    named(name: string): Region | undefined { return this.#byName.get(name); }

    /** The block, part or file at an offset, or the label in it that starts last before the offset */
    at(offset: number, labels = true): Region | undefined {
        const piece = lastBefore(this.pieces, offset);
        if (!piece || offset >= piece.end) return undefined;
        const label = labels ? lastBefore(this.labels, offset) : undefined;
        return label && label.parent === piece.region && offset < label.end ? label : piece.region;
    }

    /** The name in a link. Where two regions share a name, all but one go by their offset */
    linkName(region: Region): string {
        return this.named(region.name) === region ? region.name : `@${region.start.toString(16).toUpperCase()}`;
    }
    /** The region a link names. An offset leads to what holds it */
    fromLink(name: string): Region | undefined {
        const offset = /^@([0-9a-f]{1,6})$/i.exec(name);
        return offset ? this.at(parseInt(offset[1], 16)) : this.named(name);
    }

    /** The kind of a byte; 0 where the map says nothing */
    kindAt(offset: number): number { const run = lastBefore(this.runs, offset); return run && offset < run.end ? run.kind : 0; }

    /** Bytes of each kind in some ranges; entry 0 also counts what the map does not mention */
    totals(ranges: [number, number][], kinds: number): number[] {
        const sums = new Array<number>(kinds).fill(0);
        for (const [from, to] of ranges) {
            let known = 0;
            for (let i = Math.max(0, indexBefore(this.runs, from)); i < this.runs.length && this.runs[i].start < to; i++) {
                const { start, end, kind } = this.runs[i], n = Math.max(0, Math.min(end, to) - Math.max(start, from));
                sums[kind] += n; known += n;
            }
            sums[0] += to - from - known;
        }
        return sums;
    }
}

/** The last entry that starts at or before an offset */
export const lastBefore = <T extends { start: number }>(list: T[], offset: number): T | undefined => list[indexBefore(list, offset)];
/** Its index, or -1 */
export function indexBefore(list: { start: number }[], offset: number): number {
    let low = 0, high = list.length;
    while (low < high) { const mid = low + high >> 1; if (list[mid].start <= offset) low = mid + 1; else high = mid; }
    return low - 1;
}
