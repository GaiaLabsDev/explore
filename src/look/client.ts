// The page's side of the look worker: starts it when something is first looked at, and keeps what it gave.
import type { Decoded, Music, Scan, Sound, Source, Start, ViewSpec } from './types.ts';

const DB = 'gaialabs-explore', STORE = 'scans', KEEP = 4;
const done = <T>(r: IDBRequest<T>) => new Promise<T>((yes, no) => { r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
async function store(): Promise<IDBObjectStore> {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    return (await done(open)).transaction(STORE, 'readwrite').objectStore(STORE);
}

/** Removes the kept texts and scenes of a ROM, or of all */
export async function forgetScans(sha1?: string): Promise<void> {
    const s = await store();
    if (!sha1) s.clear(); else for (const key of await done(s.getAllKeys())) if (String(key).includes(sha1)) s.delete(key);
}

/** Raise it when a scan holds something else than before, so that stored ones are made again */
export const SCAN_FORMAT = 2;

export class Look {
    readonly #start: () => Start; readonly #key: string;
    #worker?: Worker; #next = 0; #scan?: Promise<Scan>;
    readonly #open = new Map<number, { yes(v: any): void; no(e: Error): void }>();
    readonly #kept = new Map<string, Promise<unknown>>();

    /** @param start called once, when the worker is first needed, @param key names the ROM and the version of the map */
    constructor(start: () => Start, key: string) { this.#start = start; this.#key = key; }

    #ask<T>(job: string, data?: unknown): Promise<T> {
        if (!this.#worker) {
            this.#worker = new Worker(new URL('./look-worker.js', import.meta.url), { type: 'module' });
            const fail = (text: string) => { for (const { no } of this.#open.values()) no(new Error(text)); this.#open.clear(); };
            this.#worker.onmessage = ({ data: { id, result, error } }) => { const w = this.#open.get(id); this.#open.delete(id); if (error === undefined) w?.yes(result); else w?.no(new Error(error)); };
            this.#worker.onerror = () => { fail('The decoder could not be loaded. Check your connection.'); this.close(); };
            this.#ask('start', this.#start()).catch(() => this.close());   // the jobs after it fail with the same reason
        }
        return new Promise((yes, no) => { this.#open.set(++this.#next, { yes, no }); this.#worker!.postMessage({ id: this.#next, job, data }); });
    }
    /** The last 60 answers stay in memory: decoding is quicker than reading them from a store */
    #keep<T>(key: string, make: () => Promise<T>): Promise<T> {
        let value = this.#kept.get(key) as Promise<T> | undefined;
        this.#kept.delete(key);
        this.#kept.set(key, value ??= make());
        value.catch(() => this.#kept.delete(key));
        if (this.#kept.size > 60) this.#kept.delete(this.#kept.keys().next().value!);
        return value;
    }
    decode(source: Source, spec?: ViewSpec): Promise<Decoded> { return this.#keep(JSON.stringify([source, spec]), () => this.#ask('decode', { source, spec })); }
    sound(source: Source): Promise<Sound | undefined> { return this.#keep(JSON.stringify(['sound', source]), () => this.#ask('sound', { source })); }

    /** Whether the songs of this ROM can be played */
    playable(): Promise<boolean> { return this.#keep('playable', () => this.#ask('playable')); }
    /** @param from in samples: 0 or where the last stretch ended */
    music(file: string, from: number, seconds: number): Promise<Music> { return this.#ask('music', { file, from, seconds }); }

    /** All texts and scenes of the ROM. It takes seconds, so the result is kept in the browser's own store */
    scan(): Promise<Scan> {
        return this.#scan ??= (async () => {
            const saved = await store().then(s => done<Scan | undefined>(s.get(this.#key))).catch(() => undefined);
            if (saved) return saved;
            const made = await this.#ask<Scan>('scan');
            store().then(async s => { const keys = await done(s.getAllKeys()); for (const old of keys.slice(0, Math.max(0, keys.length - KEEP + 1))) s.delete(old); s.put(made, this.#key); }).catch(() => { /* no store: it is made again next time */ });
            return made;
        })().catch(e => { this.#scan = undefined; throw e; });
    }
    close() { this.#worker?.terminate(); this.#worker = undefined; }
}
