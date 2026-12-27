// The picture on a cartridge of the library: the map of its ROM, one column for each 64 KiB, as on the covers of the main site.
// The build makes the cells from the map in gaia-games (maps/shelf.json). Nothing in them comes from a ROM.
import { KINDS } from './kinds.ts';
import type { RegionIndex } from './region-index.ts';

export const BANK = 0x10000, ROWS = 64, CELL = BANK / ROWS;
/** What the library shows of a map: its cover, and how far the map is. Shares are [part, of] */
export interface Shown { cells: string; mapped?: Share; named?: Share; documented?: Share }
export type Share = [number, number];
/** By `game/region` */
export type ShelfFile = Record<string, Shown>;

/** What most bytes of each KiB are: one character per cell, the index in KINDS in base 36, bank after bank */
export function coverCells(index: RegionIndex, size: number): string {
    let cells = '';
    for (let at = 0; at < size; at += CELL) { const sums = index.totals([[at, Math.min(at + CELL, size)]], KINDS.length); cells += sums.indexOf(Math.max(...sums)).toString(36); }
    return cells;
}
/** Its color in the theme. On a cartridge some differ from those of the page */
const token = (kind: string) => `--gl-kind-${kind}`;
/** @param cells from coverCells; without them the label is blank */
export function coverSvg(cells = ''): string {
    const banks = Math.max(1, Math.ceil(cells.length / ROWS)), paths = KINDS.map(() => '');
    for (let at = 0; at < cells.length;) {
        const bank = Math.floor(at / ROWS), limit = Math.min(cells.length, (bank + 1) * ROWS); let end = at + 1;
        while (end < limit && cells[end] === cells[at]) end++;
        const kind = parseInt(cells[at], 36);
        if (kind < paths.length) paths[kind] += `M${bank} ${at % ROWS}h.94v${end - at}h-.94z`;
        at = end;
    }
    return `<svg class="cover" viewBox="0 0 ${banks} ${ROWS}" preserveAspectRatio="none" aria-hidden="true">${paths.map((d, i) => d && `<path style="fill:var(${token(KINDS[i].id)})" d="${d}"/>`).join('')}</svg>`;
}
