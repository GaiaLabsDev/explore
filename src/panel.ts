// The text of the details panel: the ROM when nothing is selected, else the selected region.
import { hex, romOffset, snesAddress, snesBank, type Layout } from './address.ts';
import { KINDS } from './kinds.ts';
import type { Region, RegionIndex } from './region-index.ts';
import type { RomInfo } from '@gaialabs/library';

export const esc = (s: unknown) => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const sizeText = (n: number) => n >= 0x40000000 ? `${+(n / 0x40000000).toFixed(1)} GiB` : n >= 0x100000 ? `${+(n / 0x100000).toFixed(2)} MiB` : n >= 10240 ? `${+(n / 1024).toFixed(1)} KiB` : `${n.toLocaleString('en')} ${n === 1 ? 'byte' : 'bytes'}`;
const swatch = (kind: number) => `<i class="swatch" style="background:${KINDS[kind].color}"></i>`;
const facts = (list: [string, string][]) => `<dl>${list.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>`;
/** Opens the file field in the menu of the page */
const OPEN = '<button type="button" class="gl-button small" data-open>Open a ROM</button>';
const LEVEL = { block: 'Block', part: 'Part of a block', file: 'File', label: 'Label' };

export interface MapEntry { game: string; region: string; title: string; sha1: string; unfinished: boolean }
export interface View { info: RomInfo; layout: Layout; fast: boolean; index: RegionIndex; match?: MapEntry; sample: boolean; /** Only the map is here, not the ROM */ bare?: boolean }

export const regionHref = (view: View, region: Region) => `#${view.index.file.game}/${view.index.file.region}/${encodeURIComponent(view.index.linkName(region))}`;
const regionLink = (view: View, region: Region) => `<a href="${regionHref(view, region)}">${esc(region.name)}</a>`;

export const where = (view: View, region: Region) => `Bank $${hex(snesBank(region.start, view.layout, view.fast), 2)}`;
/** One line, for the hover card and screen readers */
export const summary = (view: View, region: Region) => `${KINDS[region.kind].name}, ${sizeText(region.size)}${region.scene ? `, ${region.scene}` : ''}`;

/** @returns label: two words for the tag, tone: the look of its window in the theme */
export function verdict({ info, match, sample, bare }: View): { label: string; tone: '' | 'good' | 'warn'; title: string; text: string } {
    if (bare) return { label: 'Map only', tone: '', title: match!.title, text: `This is the map without the game: its names, notes and kinds of data${match!.unfinished ? ', as far as they are known' : ''}. Open your own ROM of it to see its pixels, sounds, texts and bytes too.` };
    if (sample) return { label: 'Sample', tone: '', title: 'This is a sample', text: 'Made-up bytes with a made-up map, to try the controls. Open a ROM of your own to explore a game.' };
    if (match) return {
        label: match.unfinished ? 'Unfinished map' : 'Exact match', tone: match.unfinished ? 'warn' : 'good', title: match.title,
        text: `An exact match${info.copier ? ', apart from a copier header of 512 bytes, which is left out here' : ''}. ${match.unfinished ? 'The map of this version is not finished, so many names and notes are missing.' : 'The map covers this ROM.'}`,
    };
    if (!info.header) return { label: 'No map', tone: 'warn', title: 'No SNES header found', text: 'This is probably not a SNES ROM, or its bytes are in a different order. The colors show how varied the bytes are.' };
    return {
        label: 'No map', tone: info.header.sumOk ? '' : 'warn', title: 'GaiaLabs has no map of this ROM',
        text: `${info.header.sumOk ? 'Its checksum is right, so the dump looks intact. It may be another game, region or revision.' : 'Its checksum is wrong: it was probably patched, or the dump is damaged.'} You can still see its header, its vectors and how varied its bytes are.`,
    };
}

const share = (n: number, of: number) => { const p = n / of * 100; return p < .1 ? 'under 0.1%' : n < of && p >= 99.95 ? '99.9%' : `${p.toFixed(1)}%`; };
export function romPage(view: View): string {
    const { info, index, layout, fast, match, sample, bare } = view, h = info.header, v = verdict(view), totals = index.totals([[0, info.romSize]], KINDS.length);
    const word = (n: number) => `$${hex(n, 4)}`;
    const shares = totals.map((bytes, kind) => ({ bytes, kind })).filter(t => t.bytes > 0).sort((a, b) => b.bytes - a.bytes), percent = (n: number) => share(n, info.romSize);
    // An exact match is what everybody expects: only what is not gets a window
    return `${v.tone === 'good' ? `<h2 tabindex="-1">${esc(v.title)}</h2><p>${esc(v.text)}</p>` : `<div class="gl-window ${v.tone}"><strong>${v.label}</strong><h2 tabindex="-1">${esc(v.title)}</h2><p>${esc(v.text)}</p>${bare ? `<p>${OPEN}</p>` : ''}</div>`}
${facts(bare ? [['ROM size', sizeText(info.romSize)], ['Layout', `${layout}ROM, ${fast ? 'fast' : 'slow'}`], ['SHA-1', `<code>${info.sha1}</code>`]] : [
        ['Header title', h ? esc(h.title) : 'Not found'], ['Layout', h ? `${h.mode}, ${h.fast ? 'fast' : 'slow'}` : 'Unknown'], ['Region and version', h ? `${h.country}, ${h.version}` : 'Unknown'],
        ['ROM size', sizeText(info.romSize)], ['Save memory', h ? h.save : 'Unknown'],
        ['Checksum', !h ? 'Unknown' : h.sumOk ? `Correct, ${word(h.stored)}` : `Wrong: says ${word(h.stored)}, should be ${word(h.computed)}`],
        ['CRC32', `<code>${info.crc32}</code>`], ['SHA-1', `<code>${info.sha1}</code>`],
    ])}
${match || sample ? `<h3>What it is made of</h3><div class="shares" aria-hidden="true">${shares.map(t => `<i style="flex:${t.bytes};background:${KINDS[t.kind].color}"></i>`).join('')}</div>
<ul class="plain">${shares.map(t => `<li>${swatch(t.kind)}${KINDS[t.kind].name}<span>${percent(t.bytes)}</span></li>`).join('')}</ul>` : ''}
${info.vectors.length ? `<h3>Where the CPU starts</h3><p>The header ends with vectors: addresses in bank $00 that the CPU jumps to by itself.</p><ul class="vectors">${info.vectors.map(({ name, address, about }) => {
        const offset = romOffset(address, layout), target = offset !== undefined && offset < info.romSize ? index.at(offset) : undefined;
        return `<li><b>${name}</b> <code>$00:${hex(address, 4)}</code>${target ? ` ${regionLink(view, target)}` : ''}<br>${about}.</li>`;
    }).join('')}</ul>` : ''}
${match && index.file.credits.length ? `<h3>Credits of the map</h3><ul>${index.file.credits.map(c => `<li>${c.url && /^https:/.test(c.url) ? `<a href="${esc(c.url)}">${esc(c.name)}</a>` : esc(c.name)}${c.role ? `: ${esc(c.role)}` : ''}</li>`).join('')}</ul>` : ''}
${match ? `<p class="fine">Map: ${esc(index.file.game)} ${esc(index.file.version)} from <a href="https://github.com/GaiaLabsDev/gaia-games/tree/main/games/${esc(index.file.game)}">gaia-games</a>. First bank: ${snesAddress(0, layout, fast)}.</p>` : ''}`;
}

/** What is said on the map about the selected region. The details have all of it */
export function regionCard(view: View, region: Region, notes?: Notes): string {
    const note = (notes?.part ?? notes?.block)?.replace(/<[^>]*>/g, ' '), holder = region.parent;
    return `<h2>${esc(region.name)}</h2><p class="kind">${swatch(region.kind)}${esc(KINDS[region.kind].name)}, ${sizeText(region.size)}${holder ? `, in ${esc(holder.name)}` : ''}</p>
${note ? `<p class="lead">${note}</p>` : ''}<div class="gl-actions"><button type="button" class="gl-button small" data-more aria-label="More about ${esc(region.name)}">More</button> <button type="button" class="gl-button quiet small" data-fit>Zoom to it</button></div>
<button type="button" class="x" data-shut aria-label="Close, and select nothing"></button>`;
}
/** The same place, for what has to be said about a ROM before anything is selected */
export function romCard(view: View): string {
    const { title, text } = verdict(view);
    return `<h2>${esc(title)}</h2><p class="lead full">${esc(text)}</p><div class="gl-actions">${view.bare ? `${OPEN} ` : ''}<button type="button" class="gl-button ${view.bare ? 'quiet ' : ''}small" data-more>About this ${view.bare ? 'map' : 'ROM'}</button></div>
<button type="button" class="x" data-shut aria-label="Close"></button>`;
}

export interface Notes { block?: string; part?: string }
/** @param notes of the region, @param around those of what holds it, from the inside out; undefined while they load */
export function regionPage(view: View, region: Region, notes?: Notes, around: { region: Region; notes: Notes }[] = []): string {
    const { index, layout, fast } = view, pieces = region.ranges.length;
    const path = []; for (let at = region.parent; at; at = at.parent) path.unshift(at);
    // A table can hold a palette, and a block all sorts of parts: what the map shows as colors
    const mix = index.totals(region.ranges, KINDS.length).map((bytes, kind) => ({ bytes, kind })).filter(t => t.bytes).sort((a, b) => b.bytes - a.bytes);
    const loading = !notes && [region, ...path].some(r => r.hasBlockNote || r.hasPartNote);
    const own = [notes?.part, notes?.block].filter(Boolean), outer = around.filter(a => a.notes.part || a.notes.block);
    const list = region.children, SHORT = 12;
    const item = (c: Region) => `<li>${swatch(c.kind)}${regionLink(view, c)}<span>${snesAddress(c.start, layout, fast)}</span></li>`;
    return `<nav class="crumbs" aria-label="Where this is"><a href="#" data-home>ROM</a> › ${where(view, region)}${path.map(p => ` › ${regionLink(view, p)}`).join('')}</nav>
<h2 tabindex="-1">${esc(region.name)}</h2>
<p class="kind">${swatch(region.kind)}${KINDS[region.kind].name}${region.type && region.type !== KINDS[region.kind].name ? `, type <code>${esc(region.type)}</code>` : ''}</p>
<div class="gl-actions"><button type="button" class="gl-button quiet small" data-fit>Zoom to it</button>${view.match ? '<button type="button" class="gl-button quiet small" data-copy>Copy link</button>' : ''}</div>
${loading ? '<p class="fine">Loading the notes</p>' : own.length ? `<h3>What it is</h3><div class="note">${own.join('<hr>')}</div>` : view.match ? `<p class="fine">Nobody has written a note about this ${region.level} yet.</p>` : ''}
${outer.map(a => `<details${own.length ? '' : ' open'}><summary>About ${esc(a.region.name)}, which holds it</summary><div class="note">${[a.notes.part, a.notes.block].filter(Boolean).join('<hr>')}</div></details>`).join('')}
${view.bare ? `<p class="fine">What is in it comes from the ROM: open your own to see it here.</p><p>${OPEN}</p>` : '<div id="look"></div>'}
${list.length ? `<details class="inside"${list.length > SHORT ? '' : ' open'}><summary>Inside it: ${list.length} ${list.length === 1 ? 'region' : 'regions'}</summary><ul class="plain">${list.map(item).join('')}</ul></details>` : ''}
<h3>Where it is</h3>
${facts([
        ['What', LEVEL[region.level]], ['Size', sizeText(region.size)], ['SNES address', `<code>${snesAddress(region.start, layout, fast)}</code>`], ['Offset in the file', `<code>$${hex(region.start, 6)}</code> to <code>$${hex(region.end - 1, 6)}</code>${pieces > 1 ? `, in ${pieces} pieces` : ''}`],
        ...(mix.length > 1 ? [['Made of', mix.map(t => `${KINDS[t.kind].name} ${share(t.bytes, region.size)}`).join(', ')] as [string, string]] : []),
        ...(region.group ? [['Group', esc(region.group)] as [string, string]] : []), ...(region.scene ? [['Scene', esc(region.scene)] as [string, string]] : []),
    ])}`;
}
