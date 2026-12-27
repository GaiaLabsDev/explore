// The page: opens a ROM, finds its map, and keeps stage, panel, outline, search and address bar in step.
import { bankSize, hex, romOffset, snesAddress } from './address.ts';
import { KINDS, kindIndex } from './kinds.ts';
import type { Covers } from './cover.ts';
import { ACCEPT, LibraryPage, troubleText } from './library-page.ts';
import { openLibrary, type Entry } from './library.ts';
import { forgetScans, Look, SCAN_FORMAT } from './look/client.ts';
import { LookSection } from './look/section.ts';
import { Outline } from './outline.ts';
import { esc, regionHref, regionPage, romPage, summary, verdict, where, type MapEntry, type Notes, type View } from './panel.ts';
import { INDEX_FORMAT, RegionIndex, indexBefore, type IndexFile, type Region, type Row } from './region-index.ts';
import { inspect, type Problem, type RomInfo } from './rom.ts';
import { sample } from './sample.ts';
import { HEX, Stage, VARIETY, type Layer } from './stage.ts';

/** The list the ROM check page and other GaiaLabs tools on this origin read too */
const VERIFIED = 'gaialabs-verified-roms';
const PROBLEMS: Record<Problem | 'map', string> = {
    archive: 'This file is an archive. Unpack it first, then open the .sfc or .smc file inside.',
    small: 'This file is too small. A SNES ROM has at least 32 KiB.',
    large: 'This file is too large. It is over 8 MiB, more than any SNES ROM.',
    read: 'This file could not be read. Try to open it again.',
    map: 'The map of this game could not be loaded. Check your connection, then open the ROM again.',
};
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const narrow = matchMedia('(max-width: 56rem)');
const TITLE = document.title;
const page = $('page'), panel = $('panel'), start = $('start'), message = $('message'), live = $('live'), card = $('card');

interface MapList { stamp: string; maps: MapEntry[] }
let stamp = '';
let view: View | undefined, selected: Region | undefined, maps: Promise<MapList> | undefined;
const loadMaps = (): Promise<MapList> => maps ??= fetch('maps/index.json', { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); }).catch(e => { maps = undefined; throw e; });

// ---- Notes, one file per 64 KiB of ROM ----
const noteFiles = new Map<string, Promise<Record<string, Notes>>>();
async function notesOf({ index: { file } }: View, region: Region): Promise<Notes> {
    if (!region.hasBlockNote && !region.hasPartNote) return {};
    const url = `maps/${file.game}/${file.region}/notes/${region.start >> 16}.json?v=${(await loadMaps()).stamp}`;
    let list = noteFiles.get(url);
    if (!list) noteFiles.set(url, list = fetch(url).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); }).catch(e => { noteFiles.delete(url); throw e; }));
    return (await list)[region.id] ?? {};
}

// ---- Stage and outline ----
const stage = new Stage($<HTMLCanvasElement>('stage'), {
    hover(offset, x, y) {
        const region = offset === undefined ? undefined : view?.index.at(offset, stage.scale >= 3);
        if (stage.hovered !== region) { stage.hovered = region; stage.draw(); }
        card.hidden = offset === undefined;
        if (offset === undefined || !view) return;
        card.innerHTML = `<b>${region ? esc(region.name) : 'Not mapped'}</b><span>${region ? esc(summary(view, region)) : 'No region covers this byte'}</span><code>${snesAddress(offset, view.layout, view.fast)} · offset $${hex(offset, 6)} · byte $${hex(rom[offset], 2)}</code>`;
        const { clientWidth, clientHeight } = stage.canvas, { offsetWidth, offsetHeight } = card;
        card.style.transform = `translate(${Math.max(8, Math.min(x + 16, clientWidth - offsetWidth - 8))}px,${y + 22 + offsetHeight > clientHeight ? Math.max(8, y - offsetHeight - 14) : y + 22}px)`;
    },
    select(offset) { select(offset === undefined ? undefined : view?.index.at(offset, stage.scale >= 3)); },
    zoomTo(offset) { const region = view?.index.at(offset, stage.scale >= 3); if (region) stage.fit(region); },
    moved() {
        // What was under the pointer has moved on
        card.hidden = true; stage.hovered = undefined;
        $('zoom').textContent = stage.scale >= HEX ? 'Bytes' : stage.scale >= 3 ? 'Routines' : stage.scale >= .9 ? 'Regions' : 'Banks';
    },
});
const outline = new Outline($('tree'), region => select(region, { move: 'fit', keepFocus: true }));
let rom = new Uint8Array(0), look: Look | undefined, inside: LookSection | undefined;

function select(region: Region | undefined, { move, push = true, keepFocus = false }: { move?: 'fit' | 'reveal'; push?: boolean; keepFocus?: boolean } = {}) {
    if (!view) return;
    if ($('toast').querySelector('button')) say('');
    const current = view, changed = selected !== region;
    selected = stage.selected = region;
    if (region) {
        if (move === 'fit') stage.fit(region); else if (move) stage.reveal(region);
        if (changed) live.textContent = `${where(view, region)}, ${region.name}, ${summary(view, region)}`;
    }
    if (region && view.match) visit(view.match.sha1, view.index.linkName(region));
    if (push && view.match) {
        const to = region ? regionHref(view, region) : `#${view.match.game}/${view.match.region}`;
        if (location.hash !== to) history.pushState(null, '', to);
    }
    stage.draw();
    outline.mark(region);
    if (!changed && $('details').childElementCount) return;
    render(region);
    if (region && narrow.matches && panel.dataset.height === 'peek') setSheet('half');
    if (!keepFocus && region && document.activeElement?.closest('#details')) $('details').querySelector('h2')?.focus();
    if (!region) return;
    const holders: Region[] = []; for (let at = region.parent; at; at = at.parent) holders.push(at);
    Promise.all([region, ...holders].map(r => notesOf(current, r))).then(([own, ...around]) => {
        if (selected !== region || view !== current) return;
        if (Object.keys(own).length || around.some(a => Object.keys(a).length)) render(region, own, around.map((notes, i) => ({ region: holders[i], notes })), true);
    }).catch(() => { if (selected === region && view === current) { render(region, {}, [], true); $('details').querySelector('.fine')!.textContent = 'The notes could not be loaded. Check your connection and select the region again.'; } });
}
function render(region: Region | undefined, notes?: Notes, around?: { region: Region; notes: Notes }[], keepScroll = false) {
    const details = $('details'), hadFocus = keepScroll && document.activeElement === details.querySelector('h2');
    details.innerHTML = region ? regionPage(view!, region, notes, around) : romPage(view!);
    if (inside?.region !== region) { inside?.close(); inside = region && look && new LookSection(view!, region, look, rom); }
    if (inside) details.querySelector('#look')?.replaceWith(inside.element);
    if (hadFocus) details.querySelector('h2')?.focus();
    if (!keepScroll) $('scroll').scrollTop = 0;
}
$('details').addEventListener('click', async e => {
    const button = (e.target as HTMLElement).closest('button'), home = (e.target as HTMLElement).closest('[data-home]');
    if (home) { e.preventDefault(); select(undefined); stage.home(); }
    if (!button || !selected) return;
    if ('fit' in button.dataset) stage.fit(selected);
    if ('copy' in button.dataset) {
        const url = new URL(regionHref(view!, selected), location.href).href;
        try { await navigator.clipboard.writeText(url); button.textContent = 'Link copied'; } catch { button.textContent = 'Copy it from the address bar'; }
    }
});

/** The arrow keys work at once. The outline of the focus appears with the first key, not before */
const focusStage = () => stage.canvas.focus({ preventScroll: true, focusVisible: false } as FocusOptions);

// ---- Opening a ROM ----
let turn = 0;
function inWorker(bytes: Uint8Array<ArrayBuffer>, name: string): ReturnType<typeof inspect> {
    return new Promise(done => {
        const worker = new Worker(new URL('./rom-worker.js', import.meta.url), { type: 'module' });
        worker.onmessage = e => { done(e.data); worker.terminate(); };
        worker.onerror = () => { done({ problem: 'read' }); worker.terminate(); };
        worker.postMessage({ bytes, name }, [bytes.buffer]);
    });
}
/** For a ROM without a map: its header, and the places its vectors lead to */
function bareIndex(info: RomInfo): IndexFile {
    const { header } = info, layout = header?.layout ?? 'Hi', rows: Row[] = [];
    if (header) {
        const row = (name: string, from: number, to: number, kind: 'header' | 'code') => rows.push([0, name, from, to, kindIndex(kind), 0, -1, 0, 0, 0]);
        row('header_and_vectors', header.at, header.at + 64, 'header');
        const targets = info.vectors.map(v => ({ name: `${v.name}_start`, at: romOffset(v.address, layout) })).filter((v): v is { name: string; at: number } => v.at !== undefined && v.at + 16 <= info.romSize && (v.at + 16 <= header.at || v.at >= header.at + 64)).sort((a, b) => a.at - b.at);
        targets.forEach((t, i) => { const next = targets[i + 1]?.at; if (next !== t.at) row(t.name, t.at, Math.min(t.at + 16, next ?? Infinity), 'code'); });
    }
    return { format: INDEX_FORMAT, game: '', region: '', title: header?.title ?? info.name, version: '', sha1: info.sha1, unfinished: false, layout, fast: header?.fast ?? true, credits: [], types: [''], groups: [''], scenes: [''], views: {}, fileViews: {}, packed: [], code: false, rows };
}

/** Where a file came from. entry: the ROM of the library that it should be, kept: it came from there and not from the visitor */
interface From { handle?: FileSystemFileHandle; entry?: Entry; kept?: boolean; /** The link to follow once it is open */ to?: string }
async function open(file: File, { handle, entry, kept, to }: From = {}) {
    const own = ++turn;
    say(`Reading ${file.name}`);
    if (file.size > 0x800200) return say(PROBLEMS.large, true);
    let result: Awaited<ReturnType<typeof inspect>>;
    try { result = await inWorker(new Uint8Array(await file.arrayBuffer()), file.name); } catch { result = { problem: 'read' }; }
    if (own !== turn) return;
    if ('problem' in result) { if (entry) library.fail(entry.sha1, PROBLEMS[result.problem]); return tell(entry, PROBLEMS[result.problem]); }
    const { info } = result;
    // A file can change, and a wrong one can be chosen: only the SHA-1 says that it is the same ROM
    if (entry && info.sha1 !== entry.sha1) {
        const text = `${kept && entry.copy ? `The copy of ${entry.title}` : file.name} is not the ROM that the library has as ${entry.title}: its SHA-1 differs. ${kept ? 'It was changed or replaced since then. Choose the file again.' : 'Choose another file, or use “Open a ROM” to look at this one.'}`;
        library.fail(entry.sha1, text);
        return tell(entry, text);
    }
    let match: MapEntry | undefined, index: IndexFile;
    try {
        const list = await loadMaps();
        match = list.maps.find(m => m.sha1 === info.sha1); stamp = list.stamp;
        if (match) {
            const response = await fetch(`maps/${match.game}/${match.region}/index.json?v=${list.stamp}-${INDEX_FORMAT}`);
            if (!response.ok) throw new Error(String(response.status));
            index = await response.json();
        } else index = bareIndex(info);
    } catch { if (own === turn) say(PROBLEMS.map, true); return; }
    if (own !== turn) return;
    if (match) {
        remember(match.sha1);
        // Without a place for the list the ROM opens all the same
        await (await opened).add({ sha1: match.sha1, game: match.game, region: match.region, title: match.title, file: kept ? entry!.file : file.name, size: info.romSize, handle: kept ? entry!.handle : handle }).catch(() => { });
        if (own !== turn) return;
    }
    show({ info, layout: index.layout, fast: index.fast, index: new RegionIndex(index), match, sample: false }, result.rom, to);
}
/** The SHA-1s of the verified ROMs, as all GaiaLabs tools on this address keep them */
function verified(): string[] {
    try { const old: unknown = JSON.parse(localStorage.getItem(VERIFIED) ?? '[]'); return Array.isArray(old) ? old : []; } catch { return []; }
}
function remember(sha1: string) {
    try {
        const list = verified();
        if (!list.includes(sha1)) localStorage.setItem(VERIFIED, JSON.stringify([...list, sha1]));
    } catch { /* No storage: the ROM opens all the same */ }
}

// ---- The library ----
const opened = openLibrary();
let covers: Promise<Covers> | undefined;
const library = new LibraryPage($('library'), opened, {
    covers: () => covers ??= loadMaps().then(({ stamp }) => fetch(`maps/covers.json?v=${stamp}`)).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); }).catch(e => { covers = undefined; throw e; }),
    async others() {
        const known = verified(), list = known.length ? (await loadMaps().catch(() => undefined))?.maps ?? [] : [];
        return list.filter(m => known.includes(m.sha1)).map(({ sha1, game, region, title }) => ({ sha1, game, region, title, file: '', size: 0, opened: 0 }));
    },
    open(entry, to) { if (view?.match?.sha1 === entry.sha1) backToMap(to.split('/').length > 2 ? to : undefined); else reopen(entry, to); },
    forget(sha1) {
        try { localStorage.setItem(VERIFIED, JSON.stringify(sha1 ? verified().filter(s => s !== sha1) : [])); } catch { /* No storage: nothing is remembered */ }
        forgetScans(sha1).catch(() => { /* the same */ });
        $('invite').querySelector('button')?.remove(); $('main-open').classList.remove('quiet');
    },
    announce(text) { live.textContent = text; },
});
/** Opens a ROM of the library. A click must lead here, as the browser may have to ask for permission */
async function reopen(entry: Entry, to?: string) {
    const own = ++turn;
    say(`Opening ${entry.title}${entry.handle && !entry.copy ? '. The browser may ask whether this page may read the file.' : ''}`);
    const got = await (await opened).file(entry).catch(() => ({ trouble: 'read' }) as const);
    if (own !== turn) return;
    if ('file' in got) return open(got.file, { entry, handle: entry.handle, kept: true, to });
    const text = troubleText(got.trouble, entry);
    library.fail(entry.sha1, text); tell(entry, text);
}
/** A problem with an entry of the library. Its page says it at the entry */
function tell(entry: Entry | undefined, text: string) { say(entry && atHome() ? '' : text, true); }
let visiting: ReturnType<typeof setTimeout> | undefined;
/** Remembers the last place, once the visitor stays there for a moment */
function visit(sha1: string, place: string) {
    clearTimeout(visiting);
    visiting = setTimeout(async () => { await (await opened).visit(sha1, place).catch(() => { /* No storage: nothing is remembered */ }); }, 600);
}

// ---- The page of the library: #library, and the first page for a visitor who has one ----
const HOME = '#library', home = $('library');
const atHome = () => !home.hidden;
function setHome(on: boolean) {
    home.hidden = !on; page.classList.toggle('home', on);
    for (const part of [$('view'), panel]) part.inert = on;
    marks();
    if (on) library.refresh();
    if (on) { $('toast').hidden = true; library.say(''); document.title = `Your library | ${TITLE}`; } else document.title = TITLE;
}
/** The buttons that lead to the library and back */
function marks() {
    const some = library.size > 0;
    $('shelf').hidden = atHome() || !some; $('own').hidden = !some;
    $('back').hidden = !atHome() || !view || view.sample;
}
/** The address of what the map shows */
const here = () => !view?.match ? location.pathname + location.search : selected ? regionHref(view, selected) : `#${view.match.game}/${view.match.region}`;
function backToMap(to = here()) { history.pushState(null, '', to); setHome(false); follow(); focusStage(); }
$('back').addEventListener('click', () => backToMap());
/** A button that opens a ROM of the library, for a link that leads to it */
function offer(entry: Entry): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'gl-button small'; button.textContent = `Open ${entry.title}`;
    button.addEventListener('click', () => reopen(entry));
    return button;
}
const linked = (to: { game: string; region: string }) => library.find(e => e.game === to.game && e.region === to.region && !!(e.copy || e.handle));

function show(next: View, bytes: Uint8Array<ArrayBuffer>, to?: string) {
    view = next; rom = bytes; selected = undefined;
    look?.close(); inside?.close(); inside = undefined;
    const { match, info } = next;
    look = new Look(() => ({ game: match?.game ?? '', region: match?.region ?? '', stamp, code: next.index.file.code, mapped: !!match, rom: bytes.slice() }), `${SCAN_FORMAT} ${info.sha1} ${stamp}`);
    page.dataset.state = next.sample ? 'start' : 'open';
    start.hidden = !next.sample;
    const layer: Layer = next.match || next.sample ? 'kind' : 'variety';
    $<HTMLSelectElement>('layer').value = stage.layer = layer;
    $<HTMLSelectElement>('layer').querySelector('option')!.disabled = layer === 'variety';
    const badge = verdict(next);
    $('title').textContent = next.sample ? '' : next.match?.title ?? next.info.header?.title ?? next.info.name;
    $('badge').textContent = next.sample ? '' : badge.label;
    $('badge').className = `gl-tag ${badge.tone === 'good' ? 'ok' : badge.tone === 'warn' ? 'open' : ''}`;
    legend();
    setSheet(next.sample ? 'peek' : 'half');
    stage.show({ rom: bytes, variety: next.info.variety, layout: next.layout, fast: next.fast, index: next.index });
    const size = bankSize(next.layout);
    outline.show(next.index, size, Math.ceil(next.info.romSize / size));
    $('details').replaceChildren(); render(undefined);
    if (next.sample) return;
    if (atHome()) { history.pushState(null, '', to || (match ? `#${match.game}/${match.region}` : location.pathname + location.search)); setHome(false); }
    say('');
    library.show(match && { sha1: match.sha1, title: match.title, bytes }).then(() => {
        marks();
        if (view !== next || !library.needsFile || atHome() || !$('toast').hidden) return;
        const keep = document.createElement('button');
        keep.type = 'button'; keep.className = 'gl-button small'; keep.textContent = 'Keep a copy';
        keep.addEventListener('click', async () => { keep.disabled = true; const kept = await library.keep(); if (view !== next) return; if (kept) say(`A copy of ${match!.title} is kept in this browser.`); else { say(''); location.hash = HOME; } });
        say(`Next time ${match!.title} needs its file again, unless this browser keeps a copy.`, false, keep);
    });
    live.textContent = `${badge.title}. ${badge.text}`;
    // A link that was opened before its ROM
    if (!follow(false)) history.replaceState(null, '', next.match ? `#${next.match.game}/${next.match.region}` : location.pathname + location.search);
    if (document.activeElement === document.body || document.activeElement?.closest('#start')) focusStage();
}
function say(text: string, problem = false, action?: HTMLElement) {
    if (atHome()) return library.say(text, problem);
    message.textContent = text; message.classList.toggle('problem', problem);
    $('toast').hidden = !text || !start.hidden; $('toast').textContent = text;
    if (action) $('toast').append(' ', action);
    else if (problem && start.hidden) setTimeout(() => { if ($('toast').textContent === text) $('toast').hidden = true; }, 8000);
}

// ---- Links: #game/region/name or #game/region/@offset ----
function readHash() {
    try { const [game, region, name] = location.hash.slice(1).split('/').map(decodeURIComponent); return game && region ? { game, region, name } : undefined; } catch { return undefined; }
}
/** Shows what the address names. False when it does not belong to the open ROM */
function follow(animate = true): boolean {
    const to = readHash();
    if (!to || !view?.match || to.game !== view.match.game || to.region !== view.match.region) return false;
    const region = to.name ? view.index.fromLink(to.name) : undefined;
    if (to.name && !region) say(`This map has nothing called ${to.name}. It may have been renamed.`, true);
    select(region, { move: animate && region === selected ? undefined : 'fit', push: false });
    return true;
}
async function invite() {
    const to = readHash();
    if (!to) return;
    const entry = (await loadMaps().catch(() => undefined))?.maps.find(m => m.game === to.game && m.region === to.region);
    await listed;
    if (!entry || !view?.sample) return;
    const own = linked(to);
    const text = `This link leads to ${to.name ? `${to.name} in ` : ''}${entry.title}. ${own ? 'It is in your library.' : 'Open your own copy of that ROM to see it.'}`;
    if (start.hidden) return say(text, true, own && offer(own));
    $('invite').textContent = text;
    if (own) $('invite').append(' ', offer(own));
    $('main-open').classList.toggle('quiet', !!own);   // one gold button: the next step
}
addEventListener('popstate', () => {
    if (location.hash === HOME || !readHash() && (!view || view.sample) && library.size) { if (!atHome()) { setHome(true); library.focus(); } return; }
    if (atHome()) { setHome(false); focusStage(); }
    if (!view || view.sample) invite(); else if (!follow()) if (readHash()) { const own = linked(readHash()!); say(own ? `This link leads to ${own.title}, which is in your library.` : 'This link belongs to another ROM. Open that ROM to see it.', true, own && offer(own)); } else select(undefined, { push: false });
});

// ---- Search ----
const search = $<HTMLInputElement>('search'), results = $('results');
let hits: Region[] = [], active = -1;
function find(text: string): Region[] {
    if (!view) return [];
    const { index, layout } = view, address = /^\$?([0-9a-f]{2}):?([0-9a-f]{4})$/i.exec(text), offset = /^@\$?([0-9a-f]{1,6})$/i.exec(text), list: Region[] = [];
    const at = offset ? parseInt(offset[1], 16) : address ? romOffset(parseInt(address[1] + address[2], 16), layout) : undefined, there = at === undefined ? undefined : index.at(at);
    if (there) list.push(there);
    const words = text.toLowerCase().split(/[\s_]+/).filter(Boolean);
    if (!words.length) return list;
    const found = index.regions.map(region => ({ region, name: region.name.toLowerCase() })).filter(({ region, name }) => words.every(w => name.includes(w) || region.scene.toLowerCase().includes(w)));
    const rank = (name: string) => name === words.join('_') ? 0 : name.startsWith(words[0]) ? 1 : name.includes(words[0]) ? 2 : 3;
    return [...list, ...found.sort((a, b) => rank(a.name) - rank(b.name) || a.name.length - b.name.length).slice(0, 40).map(f => f.region)];
}
function suggest() {
    hits = search.value.trim() ? find(search.value.trim()) : []; active = hits.length ? 0 : -1;
    results.innerHTML = hits.map((r, i) => `<li role="option" id="hit-${i}" aria-selected="${i === active}"><i class="swatch" style="background:${KINDS[r.kind].color}"></i><b>${esc(r.name)}</b><small>${esc(summary(view!, r))}</small></li>`).join('') || '<li class="none">Nothing found. Search for a name, a place, $C3:8000 or @038000.</li>';
    toggleResults(!!search.value.trim());
}
function toggleResults(on: boolean) { results.hidden = !on; search.setAttribute('aria-expanded', String(on)); if (on && active >= 0) search.setAttribute('aria-activedescendant', `hit-${active}`); else search.removeAttribute('aria-activedescendant'); }
function take(i: number) { if (!hits[i]) return; toggleResults(false); search.blur(); select(hits[i], { move: 'fit' }); focusStage(); }
search.addEventListener('input', suggest);
search.addEventListener('focus', () => { if (search.value.trim()) suggest(); });
search.addEventListener('blur', () => toggleResults(false));
search.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!hits.length) return;
        e.preventDefault();
        results.children[active]?.setAttribute('aria-selected', 'false');
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
        results.children[active].setAttribute('aria-selected', 'true'); results.children[active].scrollIntoView({ block: 'nearest' });
        toggleResults(true);
    } else if (e.key === 'Enter') { e.preventDefault(); take(active); } else if (e.key === 'Escape') { toggleResults(false); stage.canvas.focus(); }
});
results.addEventListener('pointerdown', e => e.preventDefault());   // keeps the focus in the field until the click
results.addEventListener('click', e => { const li = (e.target as HTMLElement).closest('li[id]'); if (li) take(Number(li.id.slice(4))); });

// ---- Controls ----
function legend() {
    const used = new Set(view!.index.totals([[0, view!.info.romSize]], KINDS.length).flatMap((n, kind) => n ? [kind] : []));
    $('legend').innerHTML = (stage.layer === 'variety' ? VARIETY : KINDS.filter((_, i) => used.has(i))).map(({ color, name }) => `<li><i class="swatch" style="background:${color}"></i>${name}</li>`).join('');
}
$<HTMLSelectElement>('layer').addEventListener('change', e => { stage.layer = (e.target as HTMLSelectElement).value as Layer; stage.repaint(); legend(); });
const patterns = $<HTMLInputElement>('patterns');
patterns.checked = stage.patterns;
patterns.addEventListener('change', () => { stage.patterns = patterns.checked; stage.repaint(); });

type Sheet = 'peek' | 'half' | 'full';
function setSheet(height: Sheet) {
    panel.dataset.height = height;
    $('sheet').setAttribute('aria-label', height === 'full' ? 'Make the details smaller' : 'Make the details larger');
    inset();
}
function inset() { stage.inset = narrow.matches && panel.dataset.height !== 'full' ? panel.offsetHeight : 0; if (view) stage.draw(); }
$('sheet').addEventListener('click', () => setSheet(({ peek: 'half', half: 'full', full: 'peek' } as const)[panel.dataset.height as Sheet]));
new ResizeObserver(inset).observe(panel);

for (const tab of ['details', 'tree'] as const) $(`tab-${tab}`).addEventListener('click', () => showTab(tab));
function showTab(tab: 'details' | 'tree') {
    for (const t of ['details', 'tree']) { $(t).hidden = t !== tab; $(`tab-${t}`).ariaSelected = String(t === tab); $(`tab-${t}`).tabIndex = t === tab ? 0 : -1; }
    if (tab === 'tree') outline.scroll();
    if (narrow.matches && panel.dataset.height === 'peek') setSheet('half');
}
$('tabs').addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const to = $('details').hidden ? 'details' : 'tree';
    showTab(to); $(`tab-${to}`).focus(); e.preventDefault(); e.stopPropagation();
});

const help = $<HTMLDialogElement>('help');
$('ask').addEventListener('click', () => help.showModal());
const fullscreen = () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => { }); };
$('full').addEventListener('click', fullscreen);
$('full').hidden = !document.fullscreenEnabled;
$('hide').addEventListener('click', () => { const off = page.classList.toggle('wide'); $('hide').ariaPressed = String(off); });
$('in').addEventListener('click', () => stage.zoom(1.6)); $('out').addEventListener('click', () => stage.zoom(1 / 1.6)); $('home').addEventListener('click', () => stage.home());

function step(by: 1 | -1) {
    if (!view) return;
    const { pieces, labels } = view.index, list: { start: number; region: Region }[] = selected?.level === 'label' ? labels.map(region => ({ start: region.start, region })) : pieces;
    const at = selected ? indexBefore(list, selected.start) : by > 0 ? -1 : list.length, to = list[Math.min(list.length - 1, Math.max(0, at + by))];
    if (to) select(to.region, { move: 'reveal' });
}
addEventListener('keydown', e => {
    const target = e.target as HTMLElement;
    if (atHome() || e.ctrlKey || e.metaKey || e.altKey || help.open || target.closest('input,select,textarea')) return;
    const onStage = target === stage.canvas || target === document.body;
    if (onStage && e.key.startsWith('Arrow')) step(e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1);
    else if (onStage && e.key === 'Enter' && selected) stage.fit(selected);
    else if (e.key === ']' || e.key === '+') stage.zoom(1.6);
    else if (e.key === '[' || e.key === '-') stage.zoom(1 / 1.6);
    else if (e.key === '0') stage.home();
    else if (e.key === '/') search.focus();
    else if (e.key === 'f') fullscreen();
    else if (e.key === '?') help.showModal();
    else if (e.key === 'Escape' && selected) select(undefined);
    else return;
    e.preventDefault();
});

/** Only Chrome and Edge have it, and it is not in the types of TypeScript */
const { showOpenFilePicker } = window as { showOpenFilePicker?: (options: object) => Promise<FileSystemFileHandle[]> };
const isFile = (e: Event) => { const input = e.target as HTMLInputElement; return input.matches?.('input.file') ? input : undefined; };
const wanted = (input: HTMLInputElement) => library.find(e => e.sha1 === input.dataset.sha);
/** Where the browser can give a handle, its own dialog takes the place of the one of the field. The field still takes a file that a program puts into it */
// An app with a browser inside, such as VS Code, may show that dialog and then refuse the file: VS Code has no such permission.
// The visitor would have to choose twice. Such an app names only the engine, a browser also names itself
const brands = (navigator as { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands ?? [], handles = !!showOpenFilePicker && brands.some(({ brand }) => brand !== 'Chromium' && !/^Not\W/i.test(brand));
let plain = !handles;
document.addEventListener('click', async e => {
    const input = isFile(e);
    if (!input || plain) return;
    e.preventDefault();
    const entry = wanted(input), asked = performance.now();
    try {
        const [handle] = await showOpenFilePicker!({ id: 'rom', types: [{ description: 'SNES ROM', accept: { 'application/octet-stream': ACCEPT.split(',') } }] });
        open(await handle.getFile(), { handle, entry });
    } catch (error) {
        if ((error as Error).name === 'AbortError') return;   // the visitor closed the dialog
        plain = true;
        // Only when no dialog was seen: a second one after a choice would look like a mistake
        if (performance.now() - asked < 400) setTimeout(() => input.click());   // a field ignores a click while it still handles one
        else say('This browser did not hand over the file. Press the button once more; from now on another dialog is used.', true);
    }
});
document.addEventListener('change', e => { const input = isFile(e); if (!input) return; if (input.files?.[0]) open(input.files[0], { entry: wanted(input) }); input.value = ''; });
let depth = 0;
const holds = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files'), over = (on: boolean) => page.classList.toggle('over', on);
addEventListener('dragenter', e => { if (holds(e)) { depth++; over(true); } });
addEventListener('dragleave', e => { if (holds(e) && --depth <= 0) { depth = 0; over(false); } });
addEventListener('dragover', e => { if (holds(e)) e.preventDefault(); });
addEventListener('drop', e => { if (!holds(e)) return; e.preventDefault(); depth = 0; over(false); const file = e.dataTransfer!.files[0], item = [...e.dataTransfer!.items].find(i => i.kind === 'file') as { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> } | undefined;
    // The handle has to be asked for before this event is over
    const handle = handles ? item?.getAsFileSystemHandle?.().catch(() => null) : undefined;
    if (file) Promise.resolve(handle).then(h => open(file, { handle: h?.kind === 'file' ? h as FileSystemFileHandle : undefined })); });
$('look').addEventListener('click', () => { start.hidden = true; focusStage(); });

// ---- Start ----
// The window waits for the list, so that a visitor with a library does not see it for a moment
const listed = Promise.race([library.show(), new Promise(r => setTimeout(r, 2500))]);
listed.then(() => {
    page.classList.remove('wait'); marks();
    if (turn || readHash() || atHome()) return;
    if (library.size) { history.replaceState(null, '', HOME); setHome(true); } else if (location.hash === HOME) history.replaceState(null, '', location.pathname + location.search);
});
const made = sample();
inspect(made.rom, 'Sample').then(result => {
    if ('problem' in result || turn) return;
    show({ info: result.info, layout: 'Hi', fast: true, index: new RegionIndex(made.index), sample: true }, result.rom);
    invite();
});
