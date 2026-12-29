// Checks what `npm run build` wrote: sizes, relative addresses, links in notes, and that no file could hold game data.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { RegionIndex, type IndexFile } from '../src/region-index.ts';

const dist = join(import.meta.dirname, '../dist'), problems: string[] = [];
const read = (path: string) => readFileSync(join(dist, path), 'utf-8');
const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => join(f.parentPath, f.name).slice(dist.length + 1).replaceAll('\\', '/'));

for (const file of files) if (!['.html', '.css', '.js', '.json', '.ico', '.png', '.svg', '.woff2', '.txt'].includes(extname(file))) problems.push(`${file}: unexpected kind of file`);
for (const file of files.filter(f => /\.(html|css|js)$/.test(f))) for (const [, address] of read(file).matchAll(/(?:\b(?:href|src)=["']|url\(["']?|fetch\(["'`])(\/[^"'`)]*)/g)) problems.push(`${file}: ${address} is not relative`);

/** A script and what it imports before it runs */
const withImports = (file: string, all = new Set<string>()): Set<string> => {
    if (!all.has(file)) { all.add(file); for (const [, next] of read(file).matchAll(/(?:from|import)\s*["']\.\/([^"']+)["']/g)) withImports(next, all); }
    return all;
};
const first = [...new Set([...withImports('main.js'), ...withImports('rom-worker.js')]), 'style.css', 'index.html', 'theme/theme.css', 'theme/theme.js', 'theme/early.js', 'theme/logo.svg'].reduce((sum, f) => sum + gzipSync(read(f)).length, 0) / 1024
    // The fonts of an English page on a computer without Consolas; woff2 is packed already
    + ['AtkinsonNext', 'GaiaLabsCutMono-BoldWide', 'GaiaLabsCutMono-Regular', 'JetBrainsMono'].reduce((sum, f) => sum + statSync(join(dist, `theme/fonts/${f}.woff2`)).size, 0) / 1024;
if (first > 150) problems.push(`The page has ${first.toFixed(0)} KiB before the map; the limit is 150`);

// A new version needs its text, or the news of the main site cannot show it
const { version } = JSON.parse(read('version.json')), newest = /^## (\S+) \(\d{4}-\d\d-\d\d\)$/m.exec(readFileSync(join(import.meta.dirname, '../CHANGELOG.md'), 'utf-8').replaceAll('\r', ''))?.[1];
if (version !== newest) problems.push(`package.json has version ${version}, but the newest one in CHANGELOG.md is ${newest}`);

const { maps } = JSON.parse(read('maps/index.json'));
let regions = 0, notes = 0;
for (const { game, region, unfinished } of maps) {
    const dir = `maps/${game}/${region}`, file: IndexFile = JSON.parse(read(`${dir}/index.json`)), index = new RegionIndex(file);
    regions += index.regions.length;
    if (!unfinished) index.pieces.forEach((p, i) => { if (index.pieces[i + 1]?.start < p.end) problems.push(`${dir}: ${p.region.name} overlaps ${index.pieces[i + 1].region.name}`); });
    for (const r of index.regions) {
        if (index.fromLink(index.linkName(r))?.start !== r.start) problems.push(`${dir}: the link to ${r.name} leads elsewhere`);
        if (r.end <= r.start) problems.push(`${dir}: ${r.name} is empty`);
    }
    const banks = new Map<number, Record<string, { block?: string; part?: string }>>();
    for (const r of index.regions) {
        if (!r.hasBlockNote && !r.hasPartNote) continue;
        const bank = r.start >> 16;
        if (!banks.has(bank)) banks.set(bank, JSON.parse(read(`${dir}/notes/${bank}.json`)));
        const note = banks.get(bank)![r.id];
        if (!!note?.block !== r.hasBlockNote || !!note?.part !== r.hasPartNote) { problems.push(`${dir}: the note of ${r.name} is missing`); continue; }
        notes++;
        for (const [, to] of `${note.block}${note.part}`.matchAll(/href="#[^/]+\/[^/]+\/([^"]+)"/g)) if (!index.fromLink(to)) problems.push(`${dir}: ${r.name} links to ${to}, which does not exist`);
    }
}
console.log(`${files.length} files, ${first.toFixed(1)} KiB before the map, ${maps.length} maps, ${regions} regions, ${notes} with notes`);
if (problems.length) { console.error(problems.slice(0, 40).join('\n')); process.exit(1); }
