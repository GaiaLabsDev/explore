// Builds the page into dist/: npm run build
// The maps are made from `main` of gaia-games (sources.ts). All addresses are relative, so the result works at any path.
// Files are overwritten, never removed: publish from a fresh checkout, as the workflow does.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundle as bundleIn, gameFiles, gameFolders, moduleFiles, packed, readJson } from '@gaialabs/library/build';
import { encodePng } from '@gaialabs/view';
import { coverCells, type Covers } from '../src/cover.ts';
import { RegionIndex } from '../src/region-index.ts';
import { makeIndex } from './lib/make-index.ts';
import { previewPicture } from './lib/preview-picture.ts';
import { fetchGames, stampOf } from './sources.ts';

const root = join(import.meta.dirname, '..'), dist = join(root, 'dist');

/** The page and its workers, and the code of each game: `bundle` of @gaialabs/library, so that every GaiaLabs tool builds them alike */
const bundle = (entries: Record<string, string>, dir: string) => bundleIn(entries, dir, { cwd: root });

const games = fetchGames(), stamp = games.commit === 'local folder' ? String(Date.now()) : stampOf(games.commit);
console.log(`gaia-games: ${games.dir} (${games.commit})`);
mkdirSync(join(dist, 'spike'), { recursive: true });
const write = (path: string, value: unknown) => { const text = JSON.stringify(value); writeFileSync(join(dist, path), text); return text; };

/** The game's own codecs and types, by the path of the bundle */
const codes: Record<string, string> = {};
async function maps() {
    const list = [], covers: Covers = {};
    for (const { id, folder, regions, code } of gameFolders(join(games.dir, 'games'))) {
        if (code) codes[`maps/${id}/code`] = code;
        for (const region of regions) {
            // A map is finished once its ROM rebuilds byte-exact: the metrics report of gaia-games says so (game.json no
            // longer has `unfinished`)
            const report = existsSync(join(games.dir, 'metrics', id, `${region}.json`)) ? readJson(join(games.dir, 'metrics', id, `${region}.json`)) : undefined;
            const { index, notes, warnings } = makeIndex(gameFiles(folder, region), region, report?.lists?.mixedFillers), dir = `maps/${id}/${region}`;
            index.unfinished ||= !(report?.test === 'pass' && report.rom?.sha1 === index.sha1);
            mkdirSync(join(dist, dir, 'notes'), { recursive: true });
            const text = write(`${dir}/index.json`, index);
            // What the look worker gives to core: the map without its notes, which decoding does not need
            const map = write(`${dir}/module.json`, moduleFiles(folder, region));
            for (const [bank, file] of notes) write(`${dir}/notes/${bank}.json`, file);
            covers[`${id}/${region}`] = coverCells(new RegionIndex(index), report?.rom?.size ?? Math.max(...index.rows.map(r => r[3])));
            list.push({ game: id, region, title: index.title, sha1: index.sha1, unfinished: index.unfinished });
            console.log(`${id} ${region}: ${index.rows.length} regions, ${packed(text)}, for decoding ${packed(map)}, notes for ${notes.size} banks${warnings.map(w => `\n  ${w}`).slice(0, 8).join('')}`);
        }
    }
    write('maps/index.json', { stamp, maps: list });
    console.log(`Covers of the library: ${packed(write('maps/covers.json', covers))}`);
    writeFileSync(join(dist, 'preview.png'), await encodePng(previewPicture(covers)));
}

await maps();
await Promise.all([
    // The two small workers are whole scripts of @gaialabs/library; the page starts them by these names
    bundle({ main: 'src/main.ts', 'rom-worker': '@gaialabs/library/rom-worker', 'copy-worker': '@gaialabs/library/copy-worker', 'look-worker': 'src/look/worker.ts' }, dist),
    ...Object.entries(codes).map(([name, file]) => bundle({ [name]: file }, dist)),
    bundle({ spike: 'spike/spike.ts', 'core-worker': 'spike/core-worker.ts' }, join(dist, 'spike')),
]);
for (const file of ['index.html', 'style.css']) cpSync(join(root, 'src', file), join(dist, file));
cpSync(join(root, 'theme'), join(dist, 'theme'), { recursive: true, filter: file => !file.endsWith('README.md') });
cpSync(join(root, 'spike/index.html'), join(dist, 'spike/index.html'));
write('spike/iog-files.json', gameFiles(join(games.dir, 'games/iog'), 'us'));
// What is deployed. The news of the main site list a version of CHANGELOG.md once the live page says here that it runs it
{
    const { name, version } = readJson(join(root, 'package.json'));
    let sha: string | null = null;
    try { sha = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not a checkout */ }
    write('version.json', { name, version, sha, builtAt: new Date().toISOString(), includes: { 'GaiaLabsDev/gaia-games': games.commit } });
}
