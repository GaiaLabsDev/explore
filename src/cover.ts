// The map of a ROM as a small picture, for the books of the library: one line for each 64 KiB, from top to bottom.
// The build makes the cells from the map in gaia-games (maps/covers.json). Nothing in them comes from a ROM.
import { KINDS } from './kinds.ts';
import type { RegionIndex } from './region-index.ts';

/** Cells in a line, and bytes in a cell */
export const CELLS = 64, CELL = 0x10000 / CELLS;
/** The cells of each map, by `game/region` */
export type Covers = Record<string, string>;

/** What most bytes of each KiB are: one character per cell, the index in KINDS in base 36 */
export function coverCells(index: RegionIndex, size: number): string {
    let cells = '';
    for (let at = 0; at < size; at += CELL) { const sums = index.totals([[at, Math.min(at + CELL, size)]], KINDS.length); cells += sums.indexOf(Math.max(...sums)).toString(36); }
    return cells;
}
export const kindOfCell = (cells: string, at: number) => KINDS[parseInt(cells[at], 36)] ?? KINDS[0];
export const linesOf = (cells: string) => Math.max(1, Math.ceil(cells.length / CELLS));
/** Its color in the theme */
const token = (kind: string) => `--gl-kind-${kind}`;
/** @param cells from coverCells; without them the picture is blank */
export function coverSvg(cells = ''): string {
    const paths = KINDS.map(() => '');
    for (let at = 0; at < cells.length;) {
        const line = Math.floor(at / CELLS), limit = Math.min(cells.length, (line + 1) * CELLS); let end = at + 1;
        while (end < limit && cells[end] === cells[at]) end++;
        paths[KINDS.indexOf(kindOfCell(cells, at))] += `M${at % CELLS} ${line}h${end - at}v.94h-${end - at}z`;
        at = end;
    }
    return `<svg viewBox="0 0 ${CELLS} ${linesOf(cells)}" preserveAspectRatio="none" aria-hidden="true">${paths.map((d, i) => d && `<path style="fill:var(${token(KINDS[i].id)})" d="${d}"/>`).join('')}</svg>`;
}
