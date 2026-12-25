// Where each byte of a ROM is on the stage: one tile per bank, 256 bytes per row. One unit is one byte.
export const ROW = 256, GAP = 20, HEAD = 26;
export interface Rect { x: number; y: number; w: number; h: number }

export class Grid {
    readonly size: number; readonly bankSize: number; readonly banks: number; readonly columns: number;
    readonly tileHeight: number; readonly width: number; readonly height: number;

    /** @param aspect width / height of the screen, which decides the number of columns */
    constructor(size: number, bankSize: number, aspect: number) {
        this.size = size; this.bankSize = bankSize;
        this.banks = Math.ceil(size / bankSize);
        this.tileHeight = bankSize / ROW;
        let columns = 1, best = Infinity;
        // Powers of two keep the bank numbers in columns: $C0 to $C7, then $C8
        for (const n of [2, 4, 8, 16]) {
            const shape = (n * (ROW + GAP)) / (Math.ceil(this.banks / n) * (this.tileHeight + HEAD)), off = Math.abs(Math.log(shape / aspect));
            if (off < best) { best = off; columns = n; }
        }
        this.columns = Math.min(columns, this.banks);
        this.width = this.columns * (ROW + GAP) - GAP;
        this.height = Math.ceil(this.banks / this.columns) * (this.tileHeight + HEAD);
    }

    /** Top left corner of the bytes of a bank */
    tile(bank: number): { x: number; y: number } {
        return { x: bank % this.columns * (ROW + GAP), y: Math.floor(bank / this.columns) * (this.tileHeight + HEAD) + HEAD };
    }
    offsetAt(x: number, y: number): number | undefined {
        const column = Math.floor(x / (ROW + GAP)), line = Math.floor(y / (this.tileHeight + HEAD));
        if (column < 0 || column >= this.columns || line < 0) return undefined;
        const bank = line * this.columns + column, tile = this.tile(bank), dx = Math.floor(x - tile.x), dy = Math.floor(y - tile.y);
        const offset = bank * this.bankSize + dy * ROW + dx;
        return dx >= 0 && dx < ROW && dy >= 0 && dy < this.tileHeight && offset < this.size ? offset : undefined;
    }

    /** [start, end) cut at the ends of banks */
    split(start: number, end: number): [number, number][] {
        const out: [number, number][] = [];
        end = Math.min(end, this.size);
        while (start < end) { const stop = Math.min(end, (Math.floor(start / this.bankSize) + 1) * this.bankSize); out.push([start, stop]); start = stop; }
        return out;
    }
    /** Corners of a range within one bank: a rectangle, or a rectangle with a step at its first and last row */
    outline(start: number, end: number): [number, number][] {
        const { x, y } = this.tile(Math.floor(start / this.bankSize)), from = start % this.bankSize, to = (end - 1) % this.bankSize;
        const top = y + Math.floor(from / ROW), bottom = y + Math.floor(to / ROW) + 1, left = x + from % ROW, right = x + to % ROW + 1, full = x + ROW;
        if (bottom - top === 1) return [[left, top], [right, top], [right, bottom], [left, bottom]];
        return [[left, top], [full, top], [full, bottom - 1], [right, bottom - 1], [right, bottom], [x, bottom], [x, top + 1], [left, top + 1]];
    }
    /** The largest rectangle in a range of one bank, for its name */
    labelRect(start: number, end: number): Rect {
        const { x, y } = this.tile(Math.floor(start / this.bankSize)), from = start % this.bankSize, to = (end - 1) % this.bankSize;
        const first = Math.floor(from / ROW), last = Math.floor(to / ROW);
        const list: Rect[] = first === last ? [{ x: x + from % ROW, y: y + first, w: to - from + 1, h: 1 }] : [
            { x: x + from % ROW, y: y + first, w: ROW - from % ROW, h: to % ROW === ROW - 1 ? last - first + 1 : last - first },
            { x, y: y + first + (from % ROW ? 1 : 0), w: ROW, h: last - first + 1 - (from % ROW ? 1 : 0) - (to % ROW === ROW - 1 ? 0 : 1) },
            { x, y: y + first + 1, w: to % ROW + 1, h: last - first },
        ];
        return list.reduce((a, b) => b.w * b.h > a.w * a.h ? b : a);
    }
    bounds(ranges: [number, number][]): Rect {
        let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
        for (const range of ranges) for (const [a, b] of this.split(...range)) for (const [x, y] of this.outline(a, b)) {
            left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
        }
        return { x: left, y: top, w: right - left, h: bottom - top };
    }
}
