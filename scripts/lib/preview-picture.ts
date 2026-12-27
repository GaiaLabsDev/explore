// The picture that a chat or a social site shows beside a link to the explorer: the maps of all games as books on a shelf.
// It is drawn from the maps in gaia-games. Nothing in it comes from a ROM.
import { CELLS, kindOfCell, linesOf, type Covers } from '../../src/cover.ts';

export const WIDTH = 1200, HEIGHT = 630;
const rgb = (color: string) => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
const NAVY = rgb('#07294a'), BOARD = rgb('#5bc0ff'), GAP = 10, SIDE = 60, FLOOR = 560;

export function previewPicture(covers: Covers) {
    const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
    const fill = (x: number, y: number, w: number, h: number, [r, g, b]: number[]) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) data.set([r, g, b, 255], (j * WIDTH + i) * 4); };
    fill(0, 0, WIDTH, HEIGHT, NAVY); fill(0, FLOOR, WIDTH, 10, BOARD);
    // A map with hardly anything in it says nothing here
    const books = Object.values(covers).filter(c => new Set(c).size > 3), wide = Math.floor((WIDTH - 2 * SIDE + GAP) / books.length) - GAP;
    const left = Math.floor((WIDTH - books.length * (wide + GAP) + GAP) / 2);
    books.forEach((cells, n) => {
        const lines = linesOf(cells), high = Math.min(490, 360 + lines * 2), x0 = left + n * (wide + GAP), y0 = FLOOR - high;
        for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) {
            const at = Math.floor(y / high * lines) * CELLS + Math.floor(x / wide * CELLS);
            if (at < cells.length) fill(x0 + x, y0 + y, 1, 1, rgb(kindOfCell(cells, at).color));
        }
    });
    return { width: WIDTH, height: HEIGHT, data };
}
