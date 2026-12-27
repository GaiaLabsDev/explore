// Plays a song on the speakers while it is still being made: asks for a stretch at a time and puts them one after the other.
import type { Music } from '../look/types.ts';

const RATE = 32000, STRETCH = 1, AHEAD = 4;

export class Song {
    readonly #ask: (from: number, seconds: number) => Promise<Music>;
    /** With the rate of the sound chip, so that the browser fits the whole stream to the speakers and not each piece */
    readonly #context = new AudioContext({ sampleRate: RATE });
    #made = 0; #at = 0; #start?: number; #asking = false; #closed = false; #failed?: (e: Error) => void;
    notes = 0;
    constructor(ask: (from: number, seconds: number) => Promise<Music>, failed: (e: Error) => void) { this.#ask = ask; this.#failed = failed; this.#fill(); }

    get playing() { return this.#context.state === 'running'; }
    /** Seconds heard so far */
    get time() { return this.#start === undefined ? 0 : Math.max(0, Math.min(this.#context.currentTime - this.#start, this.#made / RATE)); }
    async #fill() {
        if (this.#asking) return;
        this.#asking = true;
        try {
            while (!this.#closed && this.#at - this.#context.currentTime < AHEAD) {
                const { left, right, notes } = await this.#ask(this.#made, STRETCH);
                if (this.#closed) return;
                const buffer = this.#context.createBuffer(2, left.length, RATE), node = this.#context.createBufferSource();
                buffer.copyToChannel(left, 0); buffer.copyToChannel(right, 1);
                node.buffer = buffer; node.connect(this.#context.destination); node.onended = () => this.#fill();
                // Late: go on from now, and keep the clock right
                const now = this.#context.currentTime + .05;
                if (this.#at < now) { this.#start = (this.#start ?? 0) + now - this.#at; if (!this.#made) this.#start = now; this.#at = now; }
                node.start(this.#at); this.#at += left.length / RATE; this.#made += left.length; this.notes += notes;
            }
        } catch (e) { if (!this.#closed) this.#failed?.(e as Error); } finally { this.#asking = false; }
    }
    pause() { return this.#context.suspend(); }
    resume() { return this.#context.resume(); }
    close() { this.#closed = true; this.#context.close().catch(() => { /* it was closed */ }); }
}
