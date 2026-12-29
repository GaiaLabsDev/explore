// "Your library": a shelf with a book for each opened ROM. It is the first page for a visitor who has some.
// The back of a book is the map of its ROM. A click pulls it out and turns it to its cover, which opens the ROM at the place that is clicked.
import { CELL, CELLS, coverSvg, kindOfCell, linesOf, type Covers } from './cover.ts';
import type { Entry, Kept, Library, Trouble } from '@gaialabs/library';
import { hex } from './address.ts';
import { esc, sizeText } from './panel.ts';

/** The open ROM, when it has a map */
export interface Current { sha1: string; title: string; bytes: Uint8Array<ArrayBuffer> }
interface Uses {
    /** Entries that are not in the library itself: ROMs that another GaiaLabs tool on this address has seen */
    others(): Promise<Entry[]>;
    covers(): Promise<Covers>;
    /** @param to the link to follow once it is open */
    open(entry: Entry, to: string): void;
    /** Everything else that is remembered of a ROM, or of all */
    forget(sha1?: string): void;
    announce(text: string): void;
}
type Full = Kept & { result: 'full' };

export const ACCEPT = '.sfc,.smc,.fig,.swc,.bin';
export const troubleText = (trouble: Trouble, { title, file }: Entry): string => ({
    moved: `${file} is no longer where it was: it was moved, renamed or deleted. Choose the file of ${title} again.`,
    refused: `The browser was not allowed to read ${file}. Open it again and allow it, or choose the file.`,
    cleared: `The browser has cleared the copy of ${title}. Choose the file to open it.`,
    none: `Choose the file of ${title} to open it.`,
    read: `${file || title} could not be read. Try it again, or choose the file.`,
})[trouble];
/** "Romancing Sa-Ga (Japan) (Rev 1)": the name, and what stands in brackets */
export function nameParts(title: string): { name: string; notes: string[] } {
    const at = title.search(/ \([^()]*\)(?: \([^()]*\))*$/);
    return at < 0 ? { name: title, notes: [] } : { name: title.slice(0, at), notes: [...title.slice(at).matchAll(/\(([^()]*)\)/g)].map(m => m[1]) };
}
/** Today, yesterday, or the date */
export function dayText(time: number, now = Date.now()): string {
    const day = (t: number) => { const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5; }, ago = day(now) - day(time);
    return ago === 0 ? 'today' : ago === 1 ? 'yesterday' : `on ${new Date(time).toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric' })}`;
}
const button = (action: string, sha1: string, text: string, name = '', look = 'quiet small') => `<button type="button" class="gl-button ${look}" data-lib="${action}" data-sha="${sha1}"${name && ` aria-label="${esc(name)}"`}>${text}</button>`;
const linkTo = (e: Entry, place = '') => `#${[e.game, e.region, ...place ? [place] : []].map(part => encodeURIComponent(part).replace('%40', '@')).join('/')}`;

/** Books of one shelf differ a little, always in the same way */
const height = (sha1: string) => (parseInt(sha1[0], 16) % 5) * .4;

export class LibraryPage {
    readonly #el: HTMLElement; readonly #shelf: HTMLElement; readonly #about: HTMLElement; readonly #reading: HTMLElement; readonly #status: HTMLElement;
    readonly #library: Promise<Library>; readonly #uses: Uses;
    #entries: Entry[] = []; #covers: Covers = {}; #canCopy = false; #space = '';
    #current?: Current; #out = ''; #drawn = ''; #full?: Full; #trouble = new Map<string, string>(); #broken = false; #turn = 0;

    constructor(element: HTMLElement, library: Promise<Library>, uses: Uses) {
        this.#el = element; this.#library = library; this.#uses = uses;
        element.innerHTML = `<div><h2 id="library-title" tabindex="-1">Your library</h2><p class="status" role="status"></p>
<ul class="shelf"></ul><p class="reading" aria-hidden="true"></p><div class="about"></div></div>`;
        const part = (name: string) => element.querySelector<HTMLElement>(`.${name}`)!;
        this.#status = part('status'); this.#shelf = part('shelf'); this.#reading = part('reading'); this.#about = part('about');
        element.addEventListener('click', e => {
            const at = (e.target as HTMLElement).closest<HTMLElement>('[data-lib]');
            if (!at || at.tagName === 'A' && (e.ctrlKey || e.metaKey || e.shiftKey)) return;
            e.preventDefault();
            const { lib, sha = '' } = at.dataset, entry = this.find(e => e.sha1 === sha);
            if (lib === 'out') { if (sha !== this.#out) this.#pull(sha); else if (entry && this.#ready(entry)) this.#act('open', sha, linkTo(entry, entry.place)); }
            else if (lib === 'cover') { const offset = this.#at(e); if (entry && offset !== undefined && this.#ready(entry)) this.#act('open', sha, linkTo(entry, `@${hex(offset, 6)}`)); }
            else this.#act(lib!, sha, at.getAttribute('href') ?? '');
        });
        this.#shelf.addEventListener('pointermove', e => this.#read(this.#at(e)));
        this.#shelf.addEventListener('pointerleave', () => this.#read());
        this.#shelf.addEventListener('keydown', e => {
            const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key], all = [...this.#shelf.querySelectorAll<HTMLElement>('.spine')], now = all.indexOf(document.activeElement as HTMLElement);
            if (!by || now < 0) return;
            e.preventDefault(); all[(now + by + all.length) % all.length].focus();
        });
    }
    get size() { return this.#entries.length; }
    find(test: (entry: Entry) => boolean): Entry | undefined { return this.#entries.find(test); }
    /** Whether the open ROM will need its file again, and a copy could change that */
    get needsFile() { const e = this.#entries.find(e => e.sha1 === this.#current?.sha1); return this.#canCopy && !!e && !e.copy && !e.handle; }
    focus() { this.#el.scrollTop = 0; this.#center(); this.#el.querySelector('h2')!.focus({ preventScroll: true }); }
    say(text: string, problem = false) { this.#status.textContent = text; this.#status.classList.toggle('problem', problem); }

    /** @param current the ROM that is open now */
    async show(current?: Current) { this.#current = current; this.#full = undefined; this.#trouble.clear(); this.#out = current?.sha1 ?? this.#out; await this.refresh(); }
    /** Says at an entry why it did not open */
    fail(sha1: string, text: string) { this.#trouble.set(sha1, text); this.#out = sha1; return this.refresh(); }
    /** Keeps a copy of the open ROM. False when there is something to decide or to read on the page */
    async keep(): Promise<boolean> { const { sha1 } = this.#current ?? {}; if (!sha1) return false; await this.#act('keep', sha1); return !this.#full && !this.#trouble.has(sha1); }

    async refresh() {
        const own = ++this.#turn, library = await this.#library;
        let entries: Entry[] = [], broken = false;
        try { entries = await library.list(); } catch { broken = true; }
        for (const other of await this.#uses.others()) if (!entries.some(e => e.sha1 === other.sha1)) entries.push(other);
        const [room, covers] = await Promise.all([entries.some(e => e.copy) ? library.room() : undefined, entries.length ? this.#uses.covers().catch(() => ({})) : {}]);
        if (own !== this.#turn) return;
        // The book that was read last is out. The others keep their places, whatever is opened
        if (!entries.some(e => e.sha1 === this.#out)) this.#out = entries[0]?.sha1 ?? '';
        this.#entries = entries.sort((a, b) => a.title.localeCompare(b.title)); this.#broken = broken; this.#covers = covers; this.#canCopy = library.canCopy;
        const copies = entries.filter(e => e.copy).reduce((n, e) => n + e.size, 0);
        this.#space = copies ? `Copies of your ROMs take ${sizeText(copies)}.${room ? ` About ${sizeText(Math.max(room.used, copies))} of this browser’s space is used by this address, and about ${sizeText(room.left)} is left (an estimate).` : ''}` : '';
        this.#drawShelf(); this.#drawAbout(); this.#center();
    }

    #isOpen(e: Entry) { return e.sha1 === this.#current?.sha1; }
    /** A click is enough to open it */
    #ready(e: Entry) { return !!(e.copy || e.handle || this.#isOpen(e)); }
    #cells(e: Entry) { return this.#covers[`${e.game}/${e.region}`] ?? ''; }

    /** Pulls a book out, and puts the other one back */
    #pull(sha1: string) {
        this.#out = sha1;
        for (const li of this.#shelf.querySelectorAll<HTMLElement>('li[data-of]')) { const out = li.dataset.of === sha1; li.classList.toggle('out', out); li.querySelector('.spine')!.ariaPressed = String(out); }
        this.#read(); this.#drawAbout(); this.#center(); setTimeout(() => this.#center(), 380);
        const e = this.find(e => e.sha1 === sha1)!; this.#uses.announce(`${e.title}. ${this.#when(e)}.`);
    }
    /** Moves the shelf of a phone to the book that is out */
    #center() {
        const shelf = this.#shelf, li = shelf.querySelector<HTMLElement>('.out');
        if (li && shelf.scrollWidth > shelf.clientWidth) shelf.scrollLeft += li.getBoundingClientRect().left - shelf.getBoundingClientRect().left - (shelf.clientWidth - li.offsetWidth) / 2;
    }
    /** The place in the ROM under the pointer, when that is on a cover */
    #at(e: MouseEvent): number | undefined {
        const cover = e.target as HTMLElement, entry = cover.dataset?.lib === 'cover' ? this.find(e => e.sha1 === cover.dataset.sha) : undefined;
        if (!entry) return undefined;
        const cells = this.#cells(entry), cell = Math.floor(e.offsetY / cover.offsetHeight * linesOf(cells)) * CELLS + Math.floor(e.offsetX / cover.offsetWidth * CELLS);
        return cell >= 0 && cell < cells.length ? cell * CELL : undefined;
    }
    #read(offset?: number) {
        const e = this.find(e => e.sha1 === this.#out);
        this.#reading.textContent = !e || !this.#cells(e) ? '' : offset === undefined ? `Each line of a book is 64 KiB of its ROM.${this.#ready(e) ? ' Click a place on the cover to open the ROM there.' : ''}` : `$${hex(offset, 6)}: ${kindOfCell(this.#cells(e), offset / CELL).name}`;
    }
    #drawShelf() {
        const html = `${this.#entries.map(e => {
            const { name, notes } = nameParts(e.title), cells = this.#cells(e), art = coverSvg(cells);
            return `<li data-of="${e.sha1}" style="--t:${(2.9 + linesOf(cells) / 26).toFixed(2)}rem;--less:${height(e.sha1)}rem"><div class="book"><button type="button" class="spine" data-lib="out" data-sha="${e.sha1}" aria-label="${esc(e.title)}">${art}<span><b>${esc(name)}</b> ${esc(notes[0] ?? '')}</span></button><div class="front" data-lib="cover" data-sha="${e.sha1}" aria-hidden="true">${art}<b>${esc(name)}</b></div></div></li>`;
        }).join('')}<li class="new"><input type="file" class="file" id="file-new" accept="${ACCEPT}"><label for="file-new">Open another ROM</label></li>`;
        // Drawn only when the books differ: a book that is moving goes on
        if (html !== this.#drawn) {
            const { sha } = this.#shelf.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset : {};
            this.#shelf.innerHTML = this.#drawn = html;
            if (sha) (this.#shelf.querySelector<HTMLElement>(`.spine[data-sha="${sha}"]`) ?? this.#el.querySelector('h2'))!.focus();
        }
        for (const li of this.#shelf.querySelectorAll<HTMLElement>('li[data-of]')) { const out = li.dataset.of === this.#out; li.classList.toggle('out', out); li.querySelector('.spine')!.ariaPressed = String(out); }
        this.#read();
    }
    #when(e: Entry) { return this.#isOpen(e) ? 'Open now' : e.opened ? `Opened ${dayText(e.opened)}` : 'Seen by another GaiaLabs tool'; }
    /** The book that is out: how to open it, and where it is kept */
    #drawAbout() {
        const about = this.#about, focused = about.contains(document.activeElement) ? document.activeElement as HTMLElement : undefined, { lib, sha } = focused?.dataset ?? {}, e = this.find(e => e.sha1 === this.#out);
        about.innerHTML = `${e ? this.#book(e) : '<p>Your library is empty. Open a ROM, and it gets a book here.</p>'}
<p class="fine">${this.#broken ? 'This browser keeps no list for this page, for example in a private window. ' : ''}The library stays on this device; nothing of a ROM is uploaded. ${this.#full ? '' : this.#space}</p>${e ? `<p>${button('forget', '', 'Forget all', 'Forget all ROMs of the library')}</p>` : ''}`;
        if (focused && !focused.isConnected) (about.querySelector<HTMLElement>(`[data-lib="${lib}"][data-sha="${sha}"]`) ?? this.#el.querySelector('h2'))!.focus();
    }
    #book(e: Entry): string {
        const open = this.#isOpen(e), ready = e.copy || e.handle, trouble = this.#trouble.get(e.sha1), go = e.place && !open;
        const where = e.copy ? `A copy is kept in this browser, ${sizeText(e.size)}` : e.handle ? `It is on your device as ${esc(e.file)}; nothing is copied` : `Only its name is kept${e.file ? `, last opened from ${esc(e.file)}` : ''}. It needs the file`;
        const link = (to: string, text: string, label: string, look = '') => `<a class="gl-button ${look}" href="${to}" data-lib="open" data-sha="${e.sha1}" aria-label="${esc(label)}">${text}</a>`;
        const choose = (look: string) => `<span><input type="file" class="file" id="file-own" data-sha="${e.sha1}" accept="${ACCEPT}" aria-label="Choose the file of ${esc(e.title)}"><label class="gl-button ${look}" for="file-own">Choose the file</label></span>`;
        return `<h3>${esc(e.title)}</h3>${trouble ? `<p class="trouble">${esc(trouble)}</p>` : ''}
<p>${this.#when(e)}${go ? `, last at <b>${esc(e.place!)}</b>` : ''}. ${where}.</p>
<div class="gl-actions">${this.#ready(e) ? `${open ? link(linkTo(e), 'Back to the map', `Back to ${e.title}`) : go ? link(linkTo(e, e.place), 'Go on there', `Go on with ${e.title}`) + link(linkTo(e), 'Whole ROM', `Open the whole ROM of ${e.title}`, 'quiet') : link(linkTo(e), 'Open', `Open ${e.title}`)}${trouble ? choose('quiet') : ''}` : choose('')}
${e.copy && !this.#full ? button('remove', e.sha1, 'Remove the copy', `Remove the copy of ${e.title}`, 'quiet') : ''}${button('forget', e.sha1, 'Forget', `Forget ${e.title}`, 'quiet')}</div>
${open && !ready ? this.#offer(e) : ''}`;
    }
    #offer(e: Entry): string {
        if (!this.#canCopy) return '<p class="fine">This browser offers no place for a copy here, for example in a private window. Next time it needs the file again.</p>';
        const full = this.#full, kept = this.#entries.filter(k => k.copy);
        if (full) return `<div class="offer" role="group" aria-label="No room for a copy"><p><b>There is no room for a copy of ${esc(e.title)}.</b> It needs ${sizeText(full.need)}${full.room ? `, and about ${sizeText(full.room.left)} is left` : ''}. The ROM is open all the same.</p>
${kept.length ? `<p>Remove a copy that you no longer need, then try again:</p><ul>${kept.map(k => `<li><span>${esc(k.title)}, ${sizeText(k.size)}</span>${button('remove', k.sha1, 'Remove', `Remove the copy of ${k.title}`)}</li>`).join('')}</ul>` : '<p>No copy is kept here that could make room. More space on the device may help.</p>'}
<p>${button('keep', e.sha1, 'Try again', `Try again to keep a copy of ${e.title}`)}</p></div>`;
        return `<div class="offer"><p>${button('keep', e.sha1, 'Keep a copy in this browser')}</p><p>Then it opens next time without the file. The copy takes ${sizeText(this.#current!.bytes.length)} and stays on this device. A browser may still clear it, for example Safari after some days without a visit. Then the library asks for the file again.</p></div>`;
    }

    async #act(action: string, sha1: string, to = '') {
        const entry = this.#entries.find(e => e.sha1 === sha1), { announce } = this.#uses, body = this.#about;
        // The browser asks for permission only right after a click, so nothing may be waited for here
        if (action === 'open') return entry && this.#uses.open(entry, to);
        const library = await this.#library;
        if (body.ariaBusy === 'true') return;
        body.ariaBusy = 'true'; this.say('');
        try {
            if (action === 'keep' && this.#current?.sha1 === sha1) {
                const kept = await library.keep(sha1, this.#current.bytes);
                this.#full = kept.result === 'full' ? kept : undefined; this.#trouble.delete(sha1);
                if (kept.result === 'failed') this.#trouble.set(sha1, 'The copy could not be written. The ROM is open all the same.');
                announce(kept.result === 'kept' ? `A copy of ${entry?.title} is kept in this browser.` : kept.result === 'full' ? `There is no room for a copy of ${entry?.title}.` : this.#trouble.get(sha1)!);
            } else if (action === 'remove') { await library.removeCopy(sha1); announce(`The copy of ${entry?.title} is removed.`); }
            else if (action === 'forget') { this.#uses.forget(sha1 || undefined); await library.forget(sha1 || undefined); announce(sha1 ? `${entry?.title} is forgotten.` : 'The library is empty.'); }
        } catch { if (sha1) this.#trouble.set(sha1, 'This did not work: the browser did not allow the change. Try it again.'); announce('This did not work. Try it again.'); }
        body.ariaBusy = 'false';
        await this.refresh();
    }
}
