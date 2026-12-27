// "Your library": the list of opened ROMs, on the start page and in the details of an open ROM.
import type { Entry, Kept, Library, Trouble } from './library.ts';
import { esc, sizeText } from './panel.ts';

/** The open ROM, when it has a map */
export interface Current { sha1: string; title: string; bytes: Uint8Array<ArrayBuffer> }
interface Uses {
    /** Entries that are not in the library itself: ROMs that another GaiaLabs tool on this address has seen */
    others(): Promise<Entry[]>;
    open(entry: Entry): void;
    /** Everything else that is remembered of a ROM, or of all */
    forget(sha1?: string): void;
    announce(text: string): void;
}
type Full = Kept & { result: 'full' };

export const ACCEPT = '.sfc,.smc,.fig,.swc,.bin';
export const troubleText = (trouble: Trouble, { title, file }: Entry): string => ({
    moved: `${file} is no longer where it was: it was moved, renamed or deleted. Choose the file of ${title} again.`,
    refused: `The browser was not allowed to read ${file}. Press “Open” again and allow it, or choose the file.`,
    cleared: `The browser has cleared the copy of ${title}. Choose the file to open it.`,
    none: `Choose the file of ${title} to open it.`,
    read: `${file || title} could not be read. Try it again, or choose the file.`,
})[trouble];
const button = (action: string, sha1: string, text: string, name = '', look = 'quiet small') => `<button type="button" class="gl-button ${look}" data-lib="${action}" data-sha="${sha1}"${name && ` aria-label="${esc(name)}"`}>${text}</button>`;

export class LibrarySection {
    readonly element = document.createElement('section');
    readonly #library: Promise<Library>; readonly #uses: Uses;
    #entries: Entry[] = []; #current?: Current; #full?: Full; #trouble = new Map<string, string>(); #broken = false; #turn = 0;

    constructor(library: Promise<Library>, uses: Uses) {
        this.#library = library; this.#uses = uses;
        const el = this.element; el.className = 'library'; el.setAttribute('aria-labelledby', 'library-title'); el.hidden = true;
        el.innerHTML = '<h3 id="library-title" tabindex="-1">Your library</h3><p class="fine">ROMs that you have opened in this browser. The list stays on this device.</p><div></div>';
        el.addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-lib]'); if (b) this.#act(b.dataset.lib!, b.dataset.sha!); });
    }
    find(test: (entry: Entry) => boolean): Entry | undefined { return this.#entries.find(test); }

    /** @param current the ROM that is open now; without it the list is on the start page */
    async show(current?: Current) { this.#current = current; this.#full = undefined; this.#trouble.clear(); await this.refresh(); }
    /** Says at an entry why it did not open */
    fail(sha1: string, text: string) { this.#trouble.set(sha1, text); return this.refresh(); }

    async refresh() {
        const own = ++this.#turn, library = await this.#library;
        let entries: Entry[] = [], broken = false;
        try { entries = await library.list(); } catch { broken = true; }
        for (const other of await this.#uses.others()) if (!entries.some(e => e.sha1 === other.sha1)) entries.push(other);
        const room = entries.some(e => e.copy) || this.#offered(library, entries) ? await library.room() : undefined;
        if (own !== this.#turn) return;
        this.#entries = entries; this.#broken = broken;
        this.#render(library, room && `About ${sizeText(Math.max(room.used, entries.reduce((n, e) => n + (e.copy ? e.size : 0), 0)))} of this browser’s space is used by this address, and about ${sizeText(room.left)} is left (an estimate).`);
    }
    #offered(library: Library, entries: Entry[]) { const e = entries.find(e => e.sha1 === this.#current?.sha1); return library.canCopy && !!e && !e.copy && !e.handle; }

    #render(library: Library, space = '') {
        const el = this.element, body = el.lastElementChild!, focused = body.contains(document.activeElement) ? document.activeElement as HTMLElement : undefined, { lib, sha } = focused?.dataset ?? {};
        el.hidden = !this.#entries.length;
        const copies = this.#entries.filter(e => e.copy), full = this.#full;
        body.innerHTML = `<ul>${this.#entries.map(e => this.#item(library, e)).join('')}</ul>
${copies.length ? `<p class="fine">Copies: ${sizeText(copies.reduce((n, e) => n + e.size, 0))}. ${full ? '' : space}</p>` : space && !full ? `<p class="fine">${space}</p>` : ''}
${this.#broken ? '<p class="fine">This browser keeps no list for this page, for example in a private window.</p>' : ''}
<p>${button('forget', '', 'Forget all', 'Forget all ROMs of the library')}</p>`;
        if (focused && !focused.isConnected) (body.querySelector<HTMLElement>(`[data-lib="${lib}"][data-sha="${sha}"]`) ?? el.querySelector('h3'))!.focus();
    }
    #item(library: Library, e: Entry): string {
        const open = e.sha1 === this.#current?.sha1, id = `file-${e.sha1}`, trouble = this.#trouble.get(e.sha1), ready = e.copy || e.handle;
        const where = e.copy ? `A copy in this browser, ${sizeText(e.size)}` : e.handle ? `On your device: ${esc(e.file)}. Nothing is copied` : `Only its name is kept${e.file ? `, last opened from ${esc(e.file)}` : ''}. It needs the file`;
        return `<li><b>${esc(e.title)}</b><span class="fine">${where}${open ? '. Open now' : ''}</span>
${trouble ? `<p class="trouble">${esc(trouble)}</p>` : ''}
<div class="gl-actions">${ready && !open ? button('open', e.sha1, 'Open', `Open ${e.title}`) : ''}${!open && (!ready || trouble) ? `<input type="file" class="file" id="${id}" data-sha="${e.sha1}" accept="${ACCEPT}" aria-label="Choose the file of ${esc(e.title)}"><label class="gl-button quiet small" for="${id}">Choose the file</label>` : ''}${e.copy && !this.#full ? button('remove', e.sha1, 'Remove the copy', `Remove the copy of ${e.title}`) : ''}${button('forget', e.sha1, 'Forget', `Forget ${e.title}`)}</div>
${open && !ready ? this.#offer(library, e) : ''}</li>`;
    }
    #offer(library: Library, e: Entry): string {
        if (!library.canCopy) return '<p class="fine">This browser offers no place for a copy here, for example in a private window. Next time it needs the file again.</p>';
        const full = this.#full, kept = this.#entries.filter(k => k.copy);
        if (full) return `<div class="offer" role="group" aria-label="No room for a copy"><p><b>There is no room for a copy of ${esc(e.title)}.</b> It needs ${sizeText(full.need)}${full.room ? `, and about ${sizeText(full.room.left)} is left` : ''}. The ROM is open all the same.</p>
${kept.length ? `<p>Remove a copy that you no longer need, then try again:</p><ul>${kept.map(k => `<li class="row"><span>${esc(k.title)}, ${sizeText(k.size)}</span>${button('remove', k.sha1, 'Remove', `Remove the copy of ${k.title}`)}</li>`).join('')}</ul>` : '<p>No copy is kept here that could make room. More space on the device may help.</p>'}
<p>${button('keep', e.sha1, 'Try again', `Try again to keep a copy of ${e.title}`)}</p></div>`;
        return `<div class="offer"><p>${button('keep', e.sha1, 'Keep a copy in this browser')}</p><p class="fine">Then it opens next time without the file. The copy takes ${sizeText(this.#current!.bytes.length)} and stays on this device. A browser may still clear it, for example Safari after some days without a visit. Then the list asks for the file again.</p></div>`;
    }

    async #act(action: string, sha1: string) {
        const library = await this.#library, entry = this.#entries.find(e => e.sha1 === sha1), { announce } = this.#uses;
        if (action === 'open') return entry && this.#uses.open(entry);
        const body = this.element.lastElementChild!;
        if (body.ariaBusy === 'true') return;
        body.ariaBusy = 'true';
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
