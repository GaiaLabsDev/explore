// Finds regions by name, scene, address or note, also when a word is misspelled. No DOM here.
import { romOffset, type Layout } from './address.ts';
import type { Region, RegionIndex } from './region-index.ts';

export interface Hit { region: Region; /** The place in the note that was found, when the name does not say why this is a hit */ note?: string }
export interface Found { hits: Hit[]; /** What was looked for instead, when nothing had the words as they were typed */ instead?: string }

const plain = (s: string) => s.toLowerCase();
/** The words in a name: load_paletteBundle2 has load, palette and bundle */
export const wordsOf = (name: string) => plain(name.replace(/([a-z])([A-Z])/g, '$1 $2')).split(/[^\p{L}]+/u).filter(w => w.length > 3);

/** Letters to change, add, drop or swap to get from one word to the other; anything over the limit counts as limit + 1 */
export function distance(a: string, b: string, limit: number): number {
    if (Math.abs(a.length - b.length) > limit) return limit + 1;
    let before: number[] = [], last = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const row = [i];
        for (let j = 1; j <= b.length; j++) {
            row[j] = Math.min(row[j - 1] + 1, last[j] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
        }
        if (Math.min(...row) > limit) return limit + 1;
        before = last; last = row;
    }
    return last[b.length];
}

/** About a line of the note around the first of the words */
function excerpt(note: string, words: string[]): string {
    const low = plain(note), at = Math.max(0, Math.min(...words.map(w => low.indexOf(w)).filter(i => i >= 0)));
    let from = Math.max(0, at - 40); const to = Math.min(note.length, at + 80);
    if (from) from = note.indexOf(' ', from) + 1 || from;
    return `${from ? '…' : ''}${note.slice(from, to)}${to < note.length ? '…' : ''}`;
}

/** Looks in one ROM. Notes come later, so they are given when they are there: plain text by the id of the region */
export class Finder {
    readonly #index: RegionIndex; readonly #layout: Layout;
    #notes = new Map<Region, string>(); #vocabulary?: Map<string, number>;
    constructor(index: RegionIndex, layout: Layout) { this.#index = index; this.#layout = layout; }

    setNotes(notes: Map<Region, string>) { this.#notes = notes; this.#vocabulary = undefined; }

    find(text: string): Found {
        const hits: Hit[] = [], address = /^\$?([0-9a-f]{2}):?([0-9a-f]{4})$/i.exec(text), offset = /^@\$?([0-9a-f]{1,6})$/i.exec(text);
        const at = offset ? parseInt(offset[1], 16) : address ? romOffset(parseInt(address[1] + address[2], 16), this.#layout) : undefined, there = at === undefined ? undefined : this.#index.at(at);
        if (there) hits.push({ region: there });
        const words = plain(text).split(/[\s_]+/).filter(Boolean);
        if (!words.length) return { hits };
        hits.push(...this.#match(words));
        if (hits.length) return { hits };
        const near = words.map(w => this.#near(w));
        return near.every((w, i) => w === words[i]) || near.includes(undefined) ? { hits } : { hits: this.#match(near as string[]), instead: near.join(' ') };
    }
    #match(words: string[]): Hit[] {
        const names: { region: Region; name: string }[] = [], notes: Hit[] = [];
        for (const region of this.#index.regions) {
            const name = plain(region.name), scene = plain(region.scene);
            if (words.every(w => name.includes(w) || scene.includes(w))) { names.push({ region, name }); continue; }
            // Two letters are in every note
            const note = words.some(w => w.length > 2) ? this.#notes.get(region) : undefined, low = note && plain(note);
            if (low && words.every(w => low.includes(w) || name.includes(w))) notes.push({ region, note: excerpt(note!, words) });
        }
        const rank = (name: string) => name === words.join('_') ? 0 : name.startsWith(words[0]) ? 1 : name.includes(words[0]) ? 2 : 3;
        return [...names.sort((a, b) => rank(a.name) - rank(b.name) || a.name.length - b.name.length).map(({ region }) => ({ region })), ...notes];
    }
    /** The word itself when it occurs, else the most common one that is close to it */
    #near(word: string): string | undefined {
        if (!this.#vocabulary) {
            this.#vocabulary = new Map();
            const add = (text: string) => { for (const w of wordsOf(text)) this.#vocabulary!.set(w, (this.#vocabulary!.get(w) ?? 0) + 1); };
            for (const region of this.#index.regions) { add(region.name); add(region.scene); }
            for (const note of this.#notes.values()) add(note);
        }
        if (this.#vocabulary.has(word)) return word;
        const limit = word.length < 4 ? 0 : word.length < 6 ? 1 : 2;
        let best: string | undefined, score = limit + 1, count = 0;
        if (limit) for (const [w, n] of this.#vocabulary) { const d = distance(word, w, limit); if (d < score || d === score && d <= limit && n > count) { best = w; score = d; count = n; } }
        // Part of a word is no mistake
        return best ?? ([...this.#vocabulary.keys()].some(w => w.includes(word)) ? word : undefined);
    }
}
