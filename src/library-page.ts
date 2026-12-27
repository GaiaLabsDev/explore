// "Your library": the page with all opened ROMs as cartridges. It is the first page for a visitor who has some.
import { coverSvg, type Share, type ShelfFile } from './cover.ts';
import type { Entry, Kept, Library, Trouble } from './library.ts';
import { esc, share, sizeText, type MapEntry } from './panel.ts';

/** The open ROM, when it has a map */
export interface Current { sha1: string; title: string; bytes: Uint8Array<ArrayBuffer> }
interface Uses {
    /** Entries that are not in the library itself: ROMs that another GaiaLabs tool on this address has seen */
    others(): Promise<Entry[]>;
    /** All maps, and what their cartridges show */
    maps(): Promise<MapEntry[]>;
    shelf(): Promise<ShelfFile>;
    /** @param to the link to follow once it is open */
    open(entry: Entry, to: string): void;
    /** Everything else that is remembered of a ROM, or of all */
    forget(sha1?: string): void;
    announce(text: string): void;
}
type Full = Kept & { result: 'full' };

/** Where the main site describes a game */
const GAMES = 'https://gaialabsdev.github.io/games/';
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
const linkTo = (e: Entry, place = '') => `#${[e.game, e.region, ...place ? [place] : []].map(encodeURIComponent).join('/')}`;

export class LibraryPage {
    readonly #el: HTMLElement; readonly #body: HTMLElement; readonly #status: HTMLElement;
    readonly #library: Promise<Library>; readonly #uses: Uses;
    #entries: Entry[] = []; #maps: MapEntry[] = []; #shelf: ShelfFile = {}; #canCopy = false;
    #current?: Current; #full?: Full; #trouble = new Map<string, string>(); #broken = false; #turn = 0;

    constructor(element: HTMLElement, library: Promise<Library>, uses: Uses) {
        this.#el = element; this.#library = library; this.#uses = uses;
        element.innerHTML = '<div><h2 id="library-title" tabindex="-1">Your library</h2><p class="lead">The ROMs that you have opened in this browser. The list stays on this device, and nothing of a ROM is uploaded.</p><p class="status" role="status"></p><div></div></div>';
        this.#status = element.querySelector('.status')!; this.#body = element.firstElementChild!.lastElementChild as HTMLElement;
        element.addEventListener('click', e => {
            const at = (e.target as HTMLElement).closest<HTMLElement>('[data-lib]');
            if (!at || at.tagName === 'SUMMARY' || at.tagName === 'A' && (e.ctrlKey || e.metaKey || e.shiftKey)) return;
            e.preventDefault();
            this.#act(at.dataset.lib!, at.dataset.sha!, at.getAttribute('href') ?? '');
        });
    }
    get size() { return this.#entries.length; }
    find(test: (entry: Entry) => boolean): Entry | undefined { return this.#entries.find(test); }
    /** Whether the open ROM will need its file again, and a copy could change that */
    get needsFile() { const e = this.#entries.find(e => e.sha1 === this.#current?.sha1); return this.#canCopy && !!e && !e.copy && !e.handle; }
    focus() { this.#el.scrollTop = 0; this.#el.querySelector('h2')!.focus({ preventScroll: true }); }
    say(text: string, problem = false) { this.#status.textContent = text; this.#status.classList.toggle('problem', problem); }

    /** @param current the ROM that is open now */
    async show(current?: Current) { this.#current = current; this.#full = undefined; this.#trouble.clear(); await this.refresh(); }
    /** Says at an entry why it did not open */
    fail(sha1: string, text: string) { this.#trouble.set(sha1, text); return this.refresh(); }
    /** Keeps a copy of the open ROM. False when there is something to decide or to read on the page */
    async keep(): Promise<boolean> { const { sha1 } = this.#current ?? {}; if (!sha1) return false; await this.#act('keep', sha1); return !this.#full && !this.#trouble.has(sha1); }

    async refresh() {
        const own = ++this.#turn, library = await this.#library;
        let entries: Entry[] = [], broken = false;
        try { entries = await library.list(); } catch { broken = true; }
        for (const other of await this.#uses.others()) if (!entries.some(e => e.sha1 === other.sha1)) entries.push(other);
        const [room, maps, shelf] = await Promise.all([
            entries.some(e => e.copy) ? library.room() : undefined,
            entries.length ? this.#uses.maps().catch(() => []) : [], entries.length ? this.#uses.shelf().catch(() => ({})) : {},
        ]);
        if (own !== this.#turn) return;
        this.#entries = entries; this.#broken = broken; this.#maps = maps; this.#shelf = shelf; this.#canCopy = library.canCopy;
        this.#render(room && `About ${sizeText(Math.max(room.used, entries.reduce((n, e) => n + (e.copy ? e.size : 0), 0)))} of this browser’s space is used by this address, and about ${sizeText(room.left)} is left (an estimate).`);
    }

    #render(space = '') {
        const body = this.#body, focused = body.contains(document.activeElement) ? document.activeElement as HTMLElement : undefined, { lib, sha } = focused?.dataset ?? {};
        const opened = new Set([...body.querySelectorAll<HTMLElement>('details[open]')].map(d => d.dataset.of));
        const [first, ...rest] = this.#entries, copies = this.#entries.filter(e => e.copy), missing = this.#maps.filter(m => !this.#entries.some(e => e.sha1 === m.sha1));
        body.innerHTML = `${first ? this.#first(first) : '<p>Your library is empty. Open a ROM, and it is listed here.</p>'}
<h3>${rest.length ? 'More of your games' : 'Add a game'}</h3><ul class="covers">${rest.map(e => `<li>${this.#cart(e)}${this.#below(e)}</li>`).join('')}<li><input type="file" class="file" id="file-new" accept="${ACCEPT}"><label class="slot" for="file-new"><b>Open another ROM</b><span>Choose a file, or drop it anywhere on this page</span></label></li></ul>
${missing.length ? `<h3>Also mapped by GaiaLabs</h3><p>These are not in your library yet. With your own copy of the ROM you can explore them the same way.</p><ul class="missing">${missing.map(m => `<li><a href="${GAMES}${encodeURIComponent(m.game)}/">${esc(m.title)}</a></li>`).join('')}</ul>` : ''}
${first ? `<h3>On this device</h3>${copies.length ? `<p>Copies: ${sizeText(copies.reduce((n, e) => n + e.size, 0))}. ${this.#full ? '' : space}</p>` : ''}<p>“Forget” removes a ROM from this list, with its copy if there is one. Your own file stays as it is.</p><p>${button('forget', '', 'Forget all', 'Forget all ROMs of the library')}</p>` : ''}
${this.#broken ? '<p class="fine">This browser keeps no list for this page, for example in a private window.</p>' : ''}`;
        for (const d of body.querySelectorAll<HTMLDetailsElement>('details')) d.open = opened.has(d.dataset.of);
        if (focused && !focused.isConnected) (body.querySelector<HTMLElement>(`[data-lib="${lib}"][data-sha="${sha}"]`) ?? this.#el.querySelector('h2'))!.focus();
    }
    #isOpen(e: Entry) { return e.sha1 === this.#current?.sha1; }
    #tags(e: Entry) {
        const map = this.#maps.find(m => m.sha1 === e.sha1);
        return `<span class="tags">${nameParts(e.title).notes.map(n => `<span class="gl-tag">${esc(n)}</span>`).join('')}${map ? map.unfinished ? '<span class="gl-tag open">map unfinished</span>' : '<span class="gl-tag ok">byte-exact</span>' : ''}</span>`;
    }
    #when(e: Entry) { return this.#isOpen(e) ? 'Open now' : e.opened ? `Opened ${dayText(e.opened)}` : 'Seen by another GaiaLabs tool'; }
    /** A cartridge. It is a link when a click is enough to open the ROM */
    #cart(e: Entry) {
        const art = coverSvg(this.#shelf[`${e.game}/${e.region}`]?.cells), face = `<h4>${esc(nameParts(e.title).name)}</h4>${this.#tags(e)}<span class="when">${this.#when(e)}</span>`;
        return e.copy || e.handle || this.#isOpen(e) ? `<a class="gl-cart" href="${linkTo(e)}" data-lib="open" data-sha="${e.sha1}">${art}${face}</a>` : `<div class="gl-cart">${art}${face}</div>`;
    }
    /** The ROM that was opened last, large: what to go on with */
    #first(e: Entry) {
        const { mapped, named, documented, cells } = this.#shelf[`${e.game}/${e.region}`] ?? {}, open = this.#isOpen(e), ready = e.copy || e.handle || open;
        const meters = ([['Mapped', mapped], ['Named', named], ['Documented', documented]] as [string, Share | undefined][]).filter((m): m is [string, Share] => !!m[1]?.[1]);
        return `<article class="entry"><div><p class="when">${this.#when(e)}</p><h3>${esc(nameParts(e.title).name)}</h3>
${meters.length ? `<p>How far its map is:</p><div class="gl-meters">${meters.map(([name, [part, of]]) => `<span class="gl-meter" style="--n:${(100 * part / of).toFixed(1)}%">${name} ${share(part, of)}</span>`).join('')}</div>` : ''}
${e.place && !open ? `<p>You were last at <b>${esc(e.place)}</b>.</p>` : ''}
<div class="gl-actions">${ready ? `<a class="gl-button" href="${linkTo(e, e.place)}" data-lib="open" data-sha="${e.sha1}" aria-label="${open ? 'Back to' : e.place ? 'Go on with' : 'Open'} ${esc(e.title)}">${open ? 'Back to the map' : e.place ? 'Go on there' : 'Open'}</a>${e.place && !open ? `<a class="gl-button quiet" href="${linkTo(e)}" data-lib="open" data-sha="${e.sha1}" aria-label="Open the whole ROM of ${esc(e.title)}">Whole ROM</a>` : ''}` : this.#choose(e, '')}<a class="gl-button quiet" href="${GAMES}${encodeURIComponent(e.game)}/">About this game</a></div>
${this.#below(e, true)}</div><div class="gl-cart">${coverSvg(cells)}${this.#tags(e)}</div></article>`;
    }
    #choose(e: Entry, look: string) { return `<span><input type="file" class="file" id="file-${e.sha1}" data-sha="${e.sha1}" accept="${ACCEPT}" aria-label="Choose the file of ${esc(e.title)}"><label class="gl-button ${look}" for="file-${e.sha1}">Choose the file</label></span>`; }
    /** What went wrong, and where the ROM is kept */
    #below(e: Entry, first = false): string {
        const open = this.#isOpen(e), trouble = this.#trouble.get(e.sha1), ready = e.copy || e.handle;
        const where = e.copy ? `A copy in this browser, ${sizeText(e.size)}.` : e.handle ? `On your device: ${esc(e.file)}. Nothing is copied.` : `Only its name is kept${e.file ? `, last opened from ${esc(e.file)}` : ''}. It needs the file.`;
        return `${trouble ? `<p class="trouble">${esc(trouble)}</p>` : ''}${!open && (trouble && ready || !ready && !first) ? `<p>${this.#choose(e, 'quiet small')}</p>` : ''}${open && !ready ? this.#offer(e) : ''}
<details data-of="${e.sha1}"><summary data-lib="where" data-sha="${e.sha1}">Where it is kept<span class="sr">: ${esc(e.title)}</span></summary><p>${where}</p><div class="gl-actions">${e.copy && !this.#full ? button('remove', e.sha1, 'Remove the copy', `Remove the copy of ${e.title}`) : ''}${button('forget', e.sha1, 'Forget', `Forget ${e.title}`)}</div></details>`;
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
        const entry = this.#entries.find(e => e.sha1 === sha1), { announce } = this.#uses, body = this.#body;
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
